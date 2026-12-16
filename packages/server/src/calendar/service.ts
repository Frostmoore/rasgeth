// The person's calendars (3.12.3): CalDAV accounts (read and write), read-only iCal addresses
// and (p3.18.0) Google accounts signed in with the person's own OAuth app (read and write, see
// google.ts; the app's ID and secret are in the keychain as `google:calendar-app`).
// What identifies a calendar (its name, kind, the CalDAV address and user) is kept in the settings;
// the secret (a CalDAV password, a Google refresh token, or a whole iCal address, which is itself a
// secret for Google's «secret address») lives only in the keychain as `calendar:<id>`, never in a file, a log or an
// answer. Without an open keychain a calendar cannot be added. Plain HTTP only: PROPFIND to try a
// CalDAV account, REPORT to list, PUT to write; the fetch is a parameter, so tests use a fake.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { SqlClient } from "@redgiant/events";
import {
  type CalendarEvent,
  type CalendarInfo,
  type GoogleCalendarApp,
  type GoogleSignedIn,
  type GoogleSignIn,
  PRODUCT_NAME,
} from "@redgiant/protocol";
import type { Vault } from "../vault.js";
import {
  authUrl,
  codeOf,
  deleteEvent,
  type EventFields,
  exchangeCode,
  GOOGLE_PASTE_REDIRECT,
  type GoogleClient,
  GoogleError,
  getEvent,
  insertEvent,
  listCalendars,
  listEvents,
  patchEvent,
  pkce,
  refreshAccess,
} from "./google.js";
import { buildIcs, eventsBetween, parseIcs, type RawEvent } from "./ics.js";

export class CalendarError extends Error {}
export class CalendarNotFoundError extends CalendarError {}

export type CalendarFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface CalendarInput {
  name: string;
  /** A Google account is signed in (`startGoogle`), never added with an address. */
  kind: "caldav" | "ics";
  /** CalDAV: the calendar's collection address. iCal: the iCal address (https:// or webcal://). */
  url: string;
  user?: string | undefined;
  password?: string | undefined;
  agents?: boolean | undefined;
}

type Stored = CalendarInfo;

const KEY = "calendars";
const TIMEOUT_MS = 20_000;
const MAX_BYTES = 8 * 1024 * 1024;

const keyOf = (id: string) => `calendar:${id}`;
const GOOGLE_APP = "google:calendar-app";
const SIGNIN_TTL_MS = 15 * 60_000;
const LOOPBACK = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

const httpUrl = (u: string) => u.trim().replace(/^webcal:\/\//i, "https://");

/** An iCal address as it may be shown: the host only, the rest is a secret. */
export function icsShown(url: string): string {
  try {
    return new URL(httpUrl(url)).host;
  } catch {
    return "";
  }
}

const decodeXml = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#13;/g, "\r")
    .replace(/&#10;/g, "\n")
    .replace(/&amp;/g, "&");

/** Each object of a CalDAV multistatus answer: its address, its version and its iCalendar text. */
export function calendarObjects(xml: string): { href: string; etag?: string; data: string }[] {
  const out: { href: string; etag?: string; data: string }[] = [];
  const re = /<([\w-]+:)?response\b[^>]*>([\s\S]*?)<\/([\w-]+:)?response>/gi;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const part = m[2] ?? "";
    const href = /<([\w-]+:)?href\b[^>]*>([\s\S]*?)<\//i.exec(part)?.[2]?.trim();
    const etag = /<([\w-]+:)?getetag\b[^>]*>([\s\S]*?)<\//i.exec(part)?.[2]?.trim();
    const data = calendarData(part)[0];
    if (href && data)
      out.push({ href: decodeXml(href), ...(etag && { etag: decodeXml(etag) }), data });
  }
  return out;
}

const escapeXml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** An event's new fields over its current ones: moving the start keeps its length. */
export function mergeEvent(
  old: { summary: string; start: string; end?: string | undefined; allDay: boolean },
  p: EventFields,
): EventFields & { summary: string; start: string; allDay: boolean } {
  const allDay = p.allDay ?? old.allDay;
  const start = p.start ?? old.start;
  let end = p.end;
  if (end === undefined && p.start === undefined) end = old.end;
  else if (end === undefined && old.end && allDay === old.allDay) {
    const length = new Date(old.end).getTime() - new Date(old.start).getTime();
    const e = new Date(
      new Date(allDay ? `${start.slice(0, 10)}T00:00:00Z` : start).getTime() + length,
    );
    end = allDay ? e.toISOString().slice(0, 10) : e.toISOString();
  }
  return {
    summary: p.summary ?? old.summary,
    start,
    ...(end !== undefined && { end }),
    allDay,
    ...(p.location !== undefined && { location: p.location }),
    ...(p.description !== undefined && { description: p.description }),
  };
}

/** The calendar objects of a CalDAV multistatus answer. */
export function calendarData(xml: string): string[] {
  const out: string[] = [];
  const re = /<([\w-]+:)?calendar-data\b[^>]*>([\s\S]*?)<\/([\w-]+:)?calendar-data>/gi;
  for (let m = re.exec(xml); m; m = re.exec(xml)) if (m[2]) out.push(decodeXml(m[2]));
  return out;
}

const rangeStamp = (d: Date) =>
  d
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");

export class CalendarService {
  private readonly fetcher: CalendarFetch;
  /** Google sign-ins in progress, by state. */
  private readonly signins = new Map<
    string,
    { owner: string; redirectUri: string; verifier: string; until: number; agents: boolean }
  >();
  /** Google access tokens, by a hash of their refresh token (never the token itself). */
  private readonly access = new Map<string, { token: string; until: number }>();

  constructor(
    private readonly o: {
      db: SqlClient;
      vault?: Vault | undefined;
      fetch?: CalendarFetch;
      now?: () => Date;
    },
  ) {
    this.fetcher = o.fetch ?? ((url, init) => fetch(url, init));
  }

  private async stored(owner: string): Promise<Stored[]> {
    const [r] = await this.o.db.query<{ value: unknown }>(
      "SELECT value FROM rg_settings WHERE owner_id = $1 AND key = $2",
      [owner, KEY],
    );
    if (!r) return [];
    return (typeof r.value === "string" ? JSON.parse(r.value) : r.value) as Stored[];
  }

  private async save(owner: string, list: Stored[]): Promise<void> {
    await this.o.db.query(
      `INSERT INTO rg_settings (owner_id, key, value) VALUES ($1, $2, $3)
       ON CONFLICT (owner_id, key) DO UPDATE SET value = EXCLUDED.value`,
      [owner, KEY, JSON.stringify(list)],
    );
  }

  /** Every calendar of the person, as shown (an iCal address only by its host). */
  async list(owner: string): Promise<CalendarInfo[]> {
    return this.stored(owner);
  }

  /** The calendars open to the agents (and, with `ids`, only those). */
  async open(owner: string, ids?: readonly string[]): Promise<CalendarInfo[]> {
    return (await this.stored(owner)).filter(
      (c) => c.agents === true && (!ids || ids.includes(c.id)),
    );
  }

  private secret(owner: string, id: string): string | undefined {
    return this.o.vault?.systemValue(owner, keyOf(id));
  }

  private request(url: string, init: RequestInit): Promise<Response> {
    return this.fetcher(url, {
      ...init,
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  private auth(user: string | undefined, password: string | undefined): Record<string, string> {
    return user && password
      ? { authorization: `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}` }
      : {};
  }

  private async text(res: Response): Promise<string> {
    const t = await res.text();
    if (t.length > MAX_BYTES) throw new CalendarError("The calendar answered with too much data");
    return t;
  }

  /** Tries a calendar before it is kept: a wrong address or password fails here. */
  private async probe(i: CalendarInput): Promise<void> {
    try {
      if (i.kind === "ics") {
        const res = await this.request(httpUrl(i.url), { method: "GET" });
        if (!res.ok) throw new CalendarError(`The address answered ${res.status}`);
        if (!/BEGIN:VCALENDAR/i.test(await this.text(res)))
          throw new CalendarError("That address is not an iCal calendar");
        return;
      }
      const res = await this.request(i.url, {
        method: "PROPFIND",
        headers: {
          ...this.auth(i.user, i.password),
          depth: "0",
          "content-type": "application/xml; charset=utf-8",
        },
        body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>',
      });
      if (res.status === 401 || res.status === 403)
        throw new CalendarError("The server refused the user or the password");
      if (res.status !== 207 && !res.ok)
        throw new CalendarError(`The server answered ${res.status}`);
    } catch (err) {
      if (err instanceof CalendarError) throw err;
      throw new CalendarError(`The calendar did not answer: ${(err as Error).message}`);
    }
  }

  async add(owner: string, i: CalendarInput): Promise<CalendarInfo> {
    const vault = this.o.vault;
    if (!vault?.ready)
      throw new CalendarError(
        "The keychain is closed: open it first, a calendar's secret is kept there",
      );
    if (i.kind === "caldav" && (!i.user || !i.password))
      throw new CalendarError("A CalDAV calendar needs its user and password");
    const url = i.kind === "ics" ? httpUrl(i.url) : i.url.trim();
    if (!/^https?:\/\//i.test(url)) throw new CalendarError("The address must start with https://");
    await this.probe({ ...i, url });
    const id = `cal_${randomUUID().slice(0, 8)}`;
    const secret = i.kind === "ics" ? url : (i.password ?? "");
    const host = icsShown(url) || url;
    await vault.setSystem(owner, keyOf(id), secret, {
      name: `calendar-${id}`,
      service: i.name.trim() || host,
      category: "other",
      ...(i.user && { username: i.user }),
      hosts: [host.toLowerCase()],
      inject: { header: "", format: "{value}" },
      section: "calendars",
      kind: "other",
      what: i.kind === "ics" ? host : (i.user ?? host),
    });
    const box: Stored = {
      id,
      name: i.name.trim() || host,
      kind: i.kind,
      // An iCal address is only in the keychain: the settings keep its host.
      url: i.kind === "ics" ? host : url,
      ...(i.kind === "caldav" && i.user && { user: i.user }),
      writable: i.kind === "caldav",
      ...(i.agents === true && { agents: true }),
      createdAt: (this.o.now?.() ?? new Date()).toISOString(),
    };
    await this.save(owner, [...(await this.stored(owner)), box]);
    return { ...box };
  }

  async update(
    owner: string,
    id: string,
    patch: { name?: string | undefined; agents?: boolean | undefined },
  ): Promise<CalendarInfo> {
    const list = await this.stored(owner);
    const c = list.find((x) => x.id === id);
    if (!c) throw new CalendarNotFoundError(`Calendar "${id}" not found`);
    if (patch.name !== undefined) c.name = patch.name.trim() || c.name;
    if (patch.agents !== undefined) {
      if (patch.agents) c.agents = true;
      else delete c.agents;
    }
    await this.save(owner, list);
    return { ...c };
  }

  async remove(owner: string, id: string): Promise<void> {
    const list = await this.stored(owner);
    if (!list.some((c) => c.id === id)) return;
    await this.save(
      owner,
      list.filter((c) => c.id !== id),
    );
    if (this.o.vault?.ready) await this.o.vault.setSystem(owner, keyOf(id), null);
  }

  private async rawEvents(owner: string, c: Stored, from: Date, to: Date): Promise<RawEvent[]> {
    const secret = this.secret(owner, c.id);
    if (secret === undefined)
      throw new CalendarError(`The secret of "${c.name}" is missing: the person adds it again`);
    if (c.kind === "ics") {
      const res = await this.request(httpUrl(secret), { method: "GET" });
      if (!res.ok) throw new CalendarError(`"${c.name}" answered ${res.status}`);
      return parseIcs(await this.text(res));
    }
    const body = `<?xml version="1.0" encoding="utf-8"?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${rangeStamp(from)}" end="${rangeStamp(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
    const res = await this.request(c.url, {
      method: "REPORT",
      headers: {
        ...this.auth(c.user, secret),
        depth: "1",
        "content-type": "application/xml; charset=utf-8",
      },
      body,
    });
    if (res.status !== 207 && !res.ok)
      throw new CalendarError(`"${c.name}" answered ${res.status}`);
    return calendarData(await this.text(res)).flatMap((d) => parseIcs(d));
  }

  /**
   * The events from `from` to `to` of the calendars given (all the open ones when none): one
   * calendar failing is said and does not hide the others.
   */
  async events(
    owner: string,
    from: Date,
    to: Date,
    ids?: readonly string[],
  ): Promise<{ events: CalendarEvent[]; problems: string[] }> {
    const mine = (await this.stored(owner)).filter(
      (c) => c.agents === true && (!ids || ids.includes(c.id)),
    );
    const events: CalendarEvent[] = [];
    const problems: string[] = [];
    for (const c of mine) {
      try {
        if (c.kind === "google")
          events.push(
            ...(await listEvents(
              this.fetcher,
              await this.token(owner, c),
              c.url,
              from,
              to,
              c.name,
            )),
          );
        else
          events.push(...eventsBetween(await this.rawEvents(owner, c, from, to), from, to, c.name));
      } catch (err) {
        problems.push(`${c.name}: ${(err as Error).message}`);
      }
    }
    return { events: events.sort((a, b) => a.start.localeCompare(b.start)), problems };
  }

  /** A calendar the agents may write to, or why not. */
  private async writable(owner: string, id: string): Promise<Stored> {
    const c = (await this.stored(owner)).find((x) => x.id === id);
    if (!c) throw new CalendarNotFoundError(`Calendar "${id}" not found`);
    if (c.agents !== true)
      throw new CalendarError(`"${c.name}" is not open to the agents: only the person opens it`);
    if (c.kind === "ics" || !c.writable)
      throw new CalendarError(
        `"${c.name}" is read only${c.kind === "ics" ? " (an iCal address)" : ""}: its events cannot be changed`,
      );
    return c;
  }

  /** The CalDAV password, or why it is missing. */
  private password(owner: string, c: Stored): string {
    const secret = this.secret(owner, c.id);
    if (secret === undefined) throw new CalendarError(`The password of "${c.name}" is missing`);
    return secret;
  }

  /** Writes one event (the person's choices have already let it through). */
  async create(
    owner: string,
    id: string,
    ev: {
      summary: string;
      start: string;
      end?: string | undefined;
      allDay: boolean;
      location?: string | undefined;
      description?: string | undefined;
    },
  ): Promise<{ uid: string; url: string }> {
    const c = await this.writable(owner, id);
    if (c.kind === "google") {
      const uid = await insertEvent(this.fetcher, await this.token(owner, c), c.url, ev).catch(
        rethrow,
      );
      return { uid, url: "" };
    }
    const secret = this.password(owner, c);
    const uid = `${randomUUID()}@${PRODUCT_NAME.toLowerCase()}`;
    const url = `${c.url.replace(/\/+$/, "")}/${uid}.ics`;
    const res = await this.request(url, {
      method: "PUT",
      headers: {
        ...this.auth(c.user, secret),
        "content-type": "text/calendar; charset=utf-8",
        "if-none-match": "*",
      },
      body: buildIcs(
        {
          uid,
          summary: ev.summary,
          start: ev.start,
          allDay: ev.allDay,
          ...(ev.end && { end: ev.end }),
          ...(ev.location && { location: ev.location }),
          ...(ev.description && { description: ev.description }),
        },
        this.o.now?.() ?? new Date(),
      ),
    });
    if (!res.ok) throw new CalendarError(`"${c.name}" refused the event (${res.status})`);
    return { uid, url };
  }

  /** One CalDAV event by its UID: where it is, its version and what it says. */
  private async caldavFind(
    owner: string,
    c: Stored,
    uid: string,
  ): Promise<{ href: string; etag?: string; event: RawEvent }> {
    const body = `<?xml version="1.0" encoding="utf-8"?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:prop-filter name="UID"><c:text-match collation="i;octet">${escapeXml(uid)}</c:text-match></c:prop-filter></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
    const res = await this.request(c.url, {
      method: "REPORT",
      headers: {
        ...this.auth(c.user, this.password(owner, c)),
        depth: "1",
        "content-type": "application/xml; charset=utf-8",
      },
      body,
    });
    if (res.status !== 207 && !res.ok)
      throw new CalendarError(`"${c.name}" answered ${res.status}`);
    for (const o of calendarObjects(await this.text(res))) {
      const event = parseIcs(o.data).find((e) => e.uid === uid);
      if (event)
        return { href: new URL(o.href, c.url).toString(), ...(o.etag && { etag: o.etag }), event };
    }
    throw new CalendarError(`There is no event "${uid}" in "${c.name}"`);
  }

  /** Moves or changes one event: what is not given stays, a new start keeps its length. */
  async changeEvent(
    owner: string,
    id: string,
    uid: string,
    patch: EventFields,
    title?: string,
  ): Promise<{ summary: string; start: string }> {
    const c = await this.writable(owner, id);
    if (c.kind === "google") {
      const token = await this.token(owner, c);
      const old = await getEvent(this.fetcher, token, c.url, uid).catch(rethrow);
      if (!old) throw new CalendarError(`There is no event "${uid}" in "${c.name}"`);
      sameTitle(old.summary, title);
      const next = mergeEvent(old, patch);
      await patchEvent(this.fetcher, token, c.url, uid, next).catch(rethrow);
      return { summary: next.summary, start: next.start };
    }
    const found = await this.caldavFind(owner, c, uid);
    sameTitle(found.event.summary, title);
    if (found.event.rrule)
      throw new CalendarError(
        `"${found.event.summary}" repeats: on this calendar the person changes repeating events`,
      );
    const e = found.event;
    const old = {
      summary: e.summary,
      start: e.allDay ? e.start.toISOString().slice(0, 10) : e.start.toISOString(),
      ...(e.end && {
        end: e.allDay
          ? new Date(e.end.getTime() - 86_400_000).toISOString().slice(0, 10)
          : e.end.toISOString(),
      }),
      allDay: e.allDay,
    };
    const next = mergeEvent(old, patch);
    const location = patch.location ?? e.location;
    const description = patch.description ?? e.description;
    const res = await this.request(found.href, {
      method: "PUT",
      headers: {
        ...this.auth(c.user, this.password(owner, c)),
        "content-type": "text/calendar; charset=utf-8",
        ...(found.etag && { "if-match": found.etag }),
      },
      body: buildIcs(
        {
          uid,
          summary: next.summary,
          start: next.start,
          allDay: next.allDay,
          ...(next.end && { end: next.end }),
          ...(location && { location }),
          ...(description && { description }),
        },
        this.o.now?.() ?? new Date(),
      ),
    });
    if (!res.ok) throw new CalendarError(`"${c.name}" refused the change (${res.status})`);
    return { summary: next.summary, start: next.start };
  }

  /** Deletes one event (on Google it stays in the calendar's bin for 30 days). */
  async removeEvent(
    owner: string,
    id: string,
    uid: string,
    title?: string,
  ): Promise<{ summary: string }> {
    const c = await this.writable(owner, id);
    if (c.kind === "google") {
      const token = await this.token(owner, c);
      const old = await getEvent(this.fetcher, token, c.url, uid).catch(rethrow);
      if (!old) throw new CalendarError(`There is no event "${uid}" in "${c.name}"`);
      sameTitle(old.summary, title);
      await deleteEvent(this.fetcher, token, c.url, uid).catch(rethrow);
      return { summary: old.summary };
    }
    const found = await this.caldavFind(owner, c, uid);
    sameTitle(found.event.summary, title);
    if (found.event.rrule)
      throw new CalendarError(
        `"${found.event.summary}" repeats: on this calendar the person deletes repeating events`,
      );
    const res = await this.request(found.href, {
      method: "DELETE",
      headers: {
        ...this.auth(c.user, this.password(owner, c)),
        ...(found.etag && { "if-match": found.etag }),
      },
    });
    if (!res.ok && res.status !== 404)
      throw new CalendarError(`"${c.name}" refused to delete it (${res.status})`);
    return { summary: found.event.summary };
  }

  // Google (p3.18.0): the person's own app, a sign-in, and the calendars of the account.

  private googleApp(owner: string): GoogleClient | undefined {
    const raw = this.o.vault?.systemValue(owner, GOOGLE_APP);
    if (!raw) return undefined;
    try {
      const j = JSON.parse(raw) as GoogleClient;
      return j.clientId && j.clientSecret ? j : undefined;
    } catch {
      return undefined;
    }
  }

  googleStatus(owner: string): GoogleCalendarApp {
    const app = this.googleApp(owner);
    return app ? { configured: true, clientId: app.clientId } : { configured: false };
  }

  /** Keeps (or, with null, forgets) the person's Google app: its secret only in the keychain. */
  async setGoogleApp(owner: string, app: GoogleClient | null): Promise<GoogleCalendarApp> {
    const vault = this.o.vault;
    if (!vault?.ready)
      throw new CalendarError(
        "The keychain is closed: open it first, the app's secret is kept there",
      );
    if (app === null) {
      await vault.setSystem(owner, GOOGLE_APP, null);
      return { configured: false };
    }
    const clientId = app.clientId.trim();
    const clientSecret = app.clientSecret.trim();
    if (!/\.apps\.googleusercontent\.com$/.test(clientId))
      throw new CalendarError(
        "That is not a Google client ID (it ends with .apps.googleusercontent.com)",
      );
    if (clientSecret.length < 8) throw new CalendarError("The client secret is missing");
    await vault.setSystem(owner, GOOGLE_APP, JSON.stringify({ clientId, clientSecret }), {
      name: "google-calendar-app",
      service: "Google Calendar",
      brand: "google",
      category: "other",
      username: clientId,
      hosts: ["oauth2.googleapis.com", "www.googleapis.com"],
      inject: { header: "", format: "{value}" },
      section: "calendars",
      kind: "other",
      what: "Google Calendar",
    });
    return { configured: true, clientId };
  }

  /**
   * Starts a Google sign-in. With the page on the server's machine (`origin` a loopback address)
   * Google comes straight back to it; otherwise the person pastes the address Google lands on.
   */
  startGoogle(owner: string, origin?: string, agents = true): GoogleSignIn {
    const app = this.googleApp(owner);
    if (!app)
      throw new CalendarError(
        "First add your Google app (its client ID and secret) in the settings",
      );
    const now = Date.now();
    for (const [k, v] of this.signins) if (v.until < now) this.signins.delete(k);
    const base = origin?.replace(/\/+$/, "");
    const direct = !!base && LOOPBACK.test(base);
    const redirectUri = direct ? `${base}/api/calendars/google/callback` : GOOGLE_PASTE_REDIRECT;
    const state = randomBytes(18).toString("hex");
    const { verifier, challenge } = pkce();
    this.signins.set(state, { owner, redirectUri, verifier, until: now + SIGNIN_TTL_MS, agents });
    return { url: authUrl(app, redirectUri, state, challenge), paste: !direct };
  }

  /** The address the person pasted (or Google's callback): the sign-in finished. */
  async finishGooglePasted(owner: string, pasted: string): Promise<GoogleSignedIn> {
    const got = codeOf(pasted);
    if (!got)
      throw new CalendarError(
        "That address has no code: paste the whole address of the page that did not open",
      );
    return this.finishGoogle(got.state, got.code, owner);
  }

  async finishGoogle(state: string, code: string, owner?: string): Promise<GoogleSignedIn> {
    const s = this.signins.get(state);
    if (!s || s.until < Date.now() || (owner !== undefined && s.owner !== owner))
      throw new CalendarError("This sign-in has expired or is not yours: start it again");
    this.signins.delete(state);
    const vault = this.o.vault;
    if (!vault?.ready) throw new CalendarError("The keychain is closed: open it first");
    const app = this.googleApp(s.owner);
    if (!app) throw new CalendarError("The Google app is no longer in the settings");
    const t = await exchangeCode(this.fetcher, app, code, s.redirectUri, s.verifier).catch(rethrow);
    this.access.set(hashOf(t.refreshToken), { token: t.accessToken, until: t.expiresAt - 60_000 });
    const found = await listCalendars(this.fetcher, t.accessToken).catch(rethrow);
    const account = found.find((c) => c.primary)?.id ?? found[0]?.id ?? "Google";
    const list = await this.stored(s.owner);
    const added: CalendarInfo[] = [];
    let renewed = 0;
    for (const g of found) {
      const had = list.find((c) => c.kind === "google" && c.user === account && c.url === g.id);
      const id = had?.id ?? `cal_${randomUUID().slice(0, 8)}`;
      await vault.setSystem(s.owner, keyOf(id), t.refreshToken, {
        name: `calendar-${id}`,
        service: `Google Calendar: ${g.summary}`,
        brand: "google",
        category: "other",
        username: account,
        hosts: ["www.googleapis.com"],
        inject: { header: "", format: "{value}" },
        section: "calendars",
        kind: "other",
        what: account,
      });
      if (had) {
        had.writable = g.writable;
        renewed++;
        continue;
      }
      const box: Stored = {
        id,
        name: g.primary ? `Google ${account}` : g.summary,
        kind: "google",
        url: g.id,
        user: account,
        writable: g.writable,
        // The account's own calendars are opened to the agents when the person asked so.
        ...(s.agents && (g.primary || g.writable) && { agents: true }),
        createdAt: (this.o.now?.() ?? new Date()).toISOString(),
      };
      list.push(box);
      added.push({ ...box });
    }
    await this.save(s.owner, list);
    return { account, added, renewed };
  }

  /** A fresh access token for a Google calendar. */
  private async token(owner: string, c: Stored): Promise<string> {
    const refresh = this.secret(owner, c.id);
    if (refresh === undefined)
      throw new CalendarError(`The sign-in of "${c.name}" is missing: sign in with Google again`);
    const key = hashOf(refresh);
    const have = this.access.get(key);
    if (have && have.until > Date.now()) return have.token;
    const app = this.googleApp(owner);
    if (!app) throw new CalendarError("The Google app is no longer in the settings: add it again");
    const t = await refreshAccess(this.fetcher, app, refresh).catch(rethrow);
    this.access.set(key, { token: t.accessToken, until: t.expiresAt - 60_000 });
    return t.accessToken;
  }
}

/**
 * The title the person was shown in the request is the event's own: a wrong one changes nothing
 * (an agent cannot ask about one event and touch another).
 */
function sameTitle(actual: string, shown: string | undefined): void {
  if (shown === undefined) return;
  const norm = (t: string) => t.trim().replace(/\s+/g, " ").toLowerCase();
  if (norm(actual) !== norm(shown))
    throw new CalendarError(
      `That id is the event "${actual}", not "${shown}": nothing was changed. List the events again.`,
    );
}

const hashOf = (s: string) => createHash("sha256").update(s).digest("hex");

/** Google's errors as calendar errors (the tools and the page say them as they are). */
function rethrow(err: unknown): never {
  if (err instanceof GoogleError) throw new CalendarError(err.message);
  throw err;
}
