// Google Calendar with the person's own OAuth app (p3.18.0): the person creates a "Desktop app"
// client in Google Cloud (a guide in the product walks them through it), RedGiant signs in with it
// (PKCE, offline access) and keeps the refresh token in the keychain. Desktop clients accept any
// loopback address without registering it: when the page is opened on the server's own machine the
// sign-in comes straight back, otherwise Google lands on an address that does not open and the
// person pastes it. Plain REST (Calendar API v3); the fetch is a parameter, so tests use a fake.
import { createHash, randomBytes } from "node:crypto";
import type { CalendarEvent } from "@redgiant/protocol";

export const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
export const GOOGLE_API = "https://www.googleapis.com/calendar/v3";
export const GOOGLE_SCOPE = "https://www.googleapis.com/auth/calendar";
/** Where Google goes back when the page is not on the server's machine: nothing answers there. */
export const GOOGLE_PASTE_REDIRECT = "http://127.0.0.1:53682/";

export interface GoogleClient {
  clientId: string;
  clientSecret: string;
}

export class GoogleError extends Error {}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const b64url = (b: Buffer) =>
  b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** A PKCE pair: the verifier stays on the server, the challenge goes to Google. */
export function pkce(): { verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash("sha256").update(verifier).digest()) };
}

/** The address of Google's consent page. */
export function authUrl(
  client: GoogleClient,
  redirectUri: string,
  state: string,
  challenge: string,
): string {
  const q = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: GOOGLE_SCOPE,
    access_type: "offline",
    // Always the consent page: it is what gives a refresh token again on a second sign-in.
    prompt: "consent",
    include_granted_scopes: "true",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return `${GOOGLE_AUTH}?${q}`;
}

/** The code and state of the address Google went back to (pasted by the person, or the callback). */
export function codeOf(pasted: string): { code: string; state: string } | undefined {
  const s = pasted.trim();
  let q: URLSearchParams;
  try {
    q = new URL(s).searchParams;
  } catch {
    q = new URLSearchParams(s.replace(/^[^?]*\?/, ""));
  }
  const code = q.get("code");
  const state = q.get("state");
  return code && state ? { code, state } : undefined;
}

async function tokenCall(
  fetcher: Fetch,
  body: Record<string, string>,
): Promise<{ access_token: string; expires_in?: number; refresh_token?: string }> {
  const res = await fetcher(GOOGLE_TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof j.access_token !== "string") {
    const why = typeof j.error === "string" ? j.error : String(res.status);
    if (why === "invalid_grant")
      throw new GoogleError("Google no longer accepts this sign-in: sign in with Google again");
    if (why === "invalid_client")
      throw new GoogleError("Google refused the app's ID or secret: check them in the settings");
    throw new GoogleError(`Google refused the sign-in (${why})`);
  }
  return j as { access_token: string; expires_in?: number; refresh_token?: string };
}

export async function exchangeCode(
  fetcher: Fetch,
  client: GoogleClient,
  code: string,
  redirectUri: string,
  verifier: string,
): Promise<{ refreshToken: string; accessToken: string; expiresAt: number }> {
  const t = await tokenCall(fetcher, {
    client_id: client.clientId,
    client_secret: client.clientSecret,
    code,
    code_verifier: verifier,
    grant_type: "authorization_code",
    redirect_uri: redirectUri,
  });
  if (!t.refresh_token)
    throw new GoogleError("Google gave no lasting access: sign in again and allow the calendar");
  return {
    refreshToken: t.refresh_token,
    accessToken: t.access_token,
    expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000,
  };
}

export async function refreshAccess(
  fetcher: Fetch,
  client: GoogleClient,
  refreshToken: string,
): Promise<{ accessToken: string; expiresAt: number }> {
  const t = await tokenCall(fetcher, {
    client_id: client.clientId,
    client_secret: client.clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });
  return { accessToken: t.access_token, expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000 };
}

export interface GoogleCalendarEntry {
  id: string;
  summary: string;
  primary: boolean;
  /** owner and writer can add, move and delete events. */
  writable: boolean;
}

async function api<T>(
  fetcher: Fetch,
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const res = await fetcher(`${GOOGLE_API}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      ...(init.body ? { "content-type": "application/json" } : {}),
    },
  });
  if (res.status === 204) return undefined as T;
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown> & {
    error?: { message?: string };
  };
  if (!res.ok) {
    if (res.status === 404) throw new GoogleError("Google does not know that event or calendar");
    if (res.status === 410) throw new GoogleError("That event was already deleted");
    throw new GoogleError(`Google answered ${res.status}: ${j.error?.message ?? ""}`.trim());
  }
  return j as T;
}

/** The calendars of the signed-in account that hold events (not the free/busy-only ones). */
export async function listCalendars(fetcher: Fetch, token: string): Promise<GoogleCalendarEntry[]> {
  const out: GoogleCalendarEntry[] = [];
  let page: string | undefined;
  do {
    const j = await api<{
      items?: { id: string; summary?: string; primary?: boolean; accessRole?: string }[];
      nextPageToken?: string;
    }>(
      fetcher,
      token,
      `/users/me/calendarList?maxResults=250${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`,
    );
    for (const c of j.items ?? []) {
      if (c.accessRole === "freeBusyReader") continue;
      out.push({
        id: c.id,
        summary: c.summary ?? c.id,
        primary: c.primary === true,
        writable: c.accessRole === "owner" || c.accessRole === "writer",
      });
    }
    page = j.nextPageToken;
  } while (page);
  return out;
}

interface GEvent {
  id: string;
  status?: string;
  summary?: string;
  location?: string;
  description?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
}

const iso = (s: string) => new Date(s).toISOString();

/** A Google event as the agents see it (the uid is Google's event id: it moves and deletes it). */
export function fromGoogle(e: GEvent, calendar?: string): CalendarEvent | undefined {
  if (e.status === "cancelled" || !e.start) return undefined;
  const allDay = !!e.start.date;
  const start = allDay ? (e.start.date as string) : iso(e.start.dateTime as string);
  // Google's whole-day end is the day after the last day; ours is the last day.
  const end = e.end?.date
    ? new Date(new Date(`${e.end.date}T00:00:00Z`).getTime() - 86_400_000)
        .toISOString()
        .slice(0, 10)
    : e.end?.dateTime
      ? iso(e.end.dateTime)
      : undefined;
  return {
    uid: e.id,
    summary: e.summary ?? "",
    start,
    ...(end && end !== start && { end }),
    allDay,
    ...(e.location && { location: e.location }),
    ...(e.description && { description: e.description }),
    ...(calendar && { calendar }),
  };
}

export async function listEvents(
  fetcher: Fetch,
  token: string,
  calendarId: string,
  from: Date,
  to: Date,
  calendar?: string,
): Promise<CalendarEvent[]> {
  const out: CalendarEvent[] = [];
  let page: string | undefined;
  do {
    const q = new URLSearchParams({
      timeMin: from.toISOString(),
      timeMax: to.toISOString(),
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "2500",
      ...(page && { pageToken: page }),
    });
    const j = await api<{ items?: GEvent[]; nextPageToken?: string }>(
      fetcher,
      token,
      `/calendars/${encodeURIComponent(calendarId)}/events?${q}`,
    );
    for (const e of j.items ?? []) {
      const ev = fromGoogle(e, calendar);
      if (ev) out.push(ev);
    }
    page = j.nextPageToken;
  } while (page);
  return out;
}

export interface EventFields {
  summary?: string | undefined;
  start?: string | undefined;
  end?: string | undefined;
  allDay?: boolean | undefined;
  location?: string | undefined;
  description?: string | undefined;
}

/** Our fields as Google's body (a whole day ends, for Google, the day after its last day). */
export function toGoogle(ev: EventFields): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (ev.summary !== undefined) body.summary = ev.summary;
  if (ev.location !== undefined) body.location = ev.location;
  if (ev.description !== undefined) body.description = ev.description;
  if (ev.start !== undefined) {
    if (ev.allDay) {
      const first = ev.start.slice(0, 10);
      const last = (ev.end ?? ev.start).slice(0, 10);
      const after = new Date(new Date(`${last}T00:00:00Z`).getTime() + 86_400_000)
        .toISOString()
        .slice(0, 10);
      body.start = { date: first };
      body.end = { date: after };
    } else {
      const start = new Date(ev.start);
      body.start = { dateTime: start.toISOString() };
      body.end = {
        dateTime: (ev.end ? new Date(ev.end) : new Date(start.getTime() + 3_600_000)).toISOString(),
      };
    }
  } else if (ev.end !== undefined) {
    body.end = ev.allDay
      ? {
          date: new Date(new Date(`${ev.end.slice(0, 10)}T00:00:00Z`).getTime() + 86_400_000)
            .toISOString()
            .slice(0, 10),
        }
      : { dateTime: new Date(ev.end).toISOString() };
  }
  return body;
}

export async function insertEvent(
  fetcher: Fetch,
  token: string,
  calendarId: string,
  ev: EventFields,
): Promise<string> {
  const j = await api<{ id: string }>(
    fetcher,
    token,
    `/calendars/${encodeURIComponent(calendarId)}/events`,
    { method: "POST", body: JSON.stringify(toGoogle(ev)) },
  );
  return j.id;
}

export async function patchEvent(
  fetcher: Fetch,
  token: string,
  calendarId: string,
  eventId: string,
  ev: EventFields,
): Promise<void> {
  await api(
    fetcher,
    token,
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    { method: "PATCH", body: JSON.stringify(toGoogle(ev)) },
  );
}

export async function getEvent(
  fetcher: Fetch,
  token: string,
  calendarId: string,
  eventId: string,
): Promise<CalendarEvent | undefined> {
  const e = await api<GEvent>(
    fetcher,
    token,
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
  );
  return fromGoogle(e);
}

/** Deleted events stay in Google Calendar's bin for 30 days. */
export async function deleteEvent(
  fetcher: Fetch,
  token: string,
  calendarId: string,
  eventId: string,
): Promise<void> {
  await api(
    fetcher,
    token,
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    { method: "DELETE" },
  );
}
