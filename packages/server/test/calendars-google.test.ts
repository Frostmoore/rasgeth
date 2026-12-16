// Google calendars with the person's own OAuth app, and moving and deleting events (p3.18.0), end
// to end with a fake model and a fake Google and CalDAV server (a function, never the network).
import type { CompletionRequest } from "@redgiant/providers";
import { afterEach, describe, expect, it } from "vitest";
import { startServer, wsClient } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
afterEach(async () => {
  await s?.close();
  s = undefined;
});

const ROOM = { contextWindow: 65_536 };
const CLIENT_ID = "1234-abc.apps.googleusercontent.com";
const CLIENT_SECRET = "GOCSPX-client-secret-42";
const REFRESH = "1//refresh-token-SECRET";
const ACCOUNT = "anna@example.com";
const DAV = "https://dav.example.test/cal/home/";
const USER = "marta";
const PASS = "dav-password-42";

interface GEvent {
  id: string;
  summary: string;
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  status?: string;
}

/** Google's token endpoint and Calendar API in a function: it records what it was asked. */
function fakeGoogle() {
  const calls: { method: string; url: string; body: string; auth: string | null }[] = [];
  const events: Record<string, GEvent[]> = {
    [ACCOUNT]: [
      {
        id: "ev1",
        summary: "Dentist",
        start: { dateTime: "2026-12-20T09:00:00Z" },
        end: { dateTime: "2026-12-20T09:30:00Z" },
      },
      {
        id: "ev2",
        summary: "Holiday",
        start: { date: "2026-12-24" },
        end: { date: "2026-12-27" },
      },
    ],
    "family@group.calendar.google.com": [],
    "it.italian#holiday@group.v.calendar.google.com": [],
  };
  let refreshes = 0;
  const fetcher = async (url: string, init: RequestInit): Promise<Response> => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    const body = typeof init.body === "string" ? init.body : "";
    calls.push({ method: init.method ?? "GET", url, body, auth: headers.authorization ?? null });
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
    if (url === "https://oauth2.googleapis.com/token") {
      const q = new URLSearchParams(body);
      if (q.get("client_id") !== CLIENT_ID || q.get("client_secret") !== CLIENT_SECRET)
        return json({ error: "invalid_client" }, 401);
      if (q.get("grant_type") === "authorization_code") {
        if (q.get("code") !== "good-code" || !q.get("code_verifier"))
          return json({ error: "invalid_grant" }, 400);
        return json({ access_token: "access-1", expires_in: 3600, refresh_token: REFRESH });
      }
      if (q.get("refresh_token") !== REFRESH) return json({ error: "invalid_grant" }, 400);
      refreshes++;
      return json({ access_token: `access-r${refreshes}`, expires_in: 3600 });
    }
    if (!url.startsWith("https://www.googleapis.com/calendar/v3/")) return json({}, 404);
    if (!headers.authorization?.startsWith("Bearer access-")) return json({}, 401);
    const path = new URL(url).pathname.replace("/calendar/v3", "");
    if (path === "/users/me/calendarList")
      return json({
        items: [
          { id: ACCOUNT, summary: ACCOUNT, primary: true, accessRole: "owner" },
          { id: "family@group.calendar.google.com", summary: "Famiglia", accessRole: "writer" },
          {
            id: "it.italian#holiday@group.v.calendar.google.com",
            summary: "Festività",
            accessRole: "reader",
          },
          { id: "boss@example.com", summary: "Boss", accessRole: "freeBusyReader" },
        ],
      });
    const m = /^\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/.exec(path);
    if (!m) return json({}, 404);
    const cal = decodeURIComponent(m[1] ?? "");
    const list = events[cal];
    if (!list) return json({}, 404);
    const id = m[2] && decodeURIComponent(m[2]);
    if (!id && (init.method ?? "GET") === "GET") return json({ items: list });
    if (!id && init.method === "POST") {
      const ev = { id: `new${list.length}`, ...(JSON.parse(body) as Omit<GEvent, "id">) };
      list.push(ev);
      return json(ev);
    }
    const ev = list.find((e) => e.id === id);
    if (!ev) return json({ error: { message: "Not Found" } }, 404);
    if ((init.method ?? "GET") === "GET") return json(ev);
    if (init.method === "PATCH") {
      Object.assign(ev, JSON.parse(body));
      return json(ev);
    }
    if (init.method === "DELETE") {
      list.splice(list.indexOf(ev), 1);
      return new Response(null, { status: 204 });
    }
    return json({}, 405);
  };
  return { fetcher, calls, events };
}

/** A CalDAV collection that finds objects by UID, with addresses and versions. */
function fakeDav() {
  const objects = new Map<string, { etag: string; data: string }>([
    [
      `${DAV}a.ics`,
      {
        etag: '"v1"',
        data: "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:a@x\r\nDTSTART:20261220T090000Z\r\nDTEND:20261220T100000Z\r\nSUMMARY:Gym\r\nLOCATION:Via Roma\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
      },
    ],
    [
      `${DAV}r.ics`,
      {
        etag: '"v1"',
        data: "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:r@x\r\nDTSTART:20261220T090000Z\r\nDTEND:20261220T100000Z\r\nRRULE:FREQ=WEEKLY\r\nSUMMARY:Choir\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
      },
    ],
  ]);
  const calls: { method: string; url: string; body: string; ifMatch?: string }[] = [];
  const fetcher = async (url: string, init: RequestInit): Promise<Response> => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    const body = typeof init.body === "string" ? init.body : "";
    calls.push({
      method: init.method ?? "GET",
      url,
      body,
      ...(headers["if-match"] && { ifMatch: headers["if-match"] }),
    });
    const ok = `Basic ${Buffer.from(`${USER}:${PASS}`).toString("base64")}`;
    if (headers.authorization !== ok) return new Response("denied", { status: 401 });
    if (init.method === "PROPFIND") return new Response("<multistatus/>", { status: 207 });
    if (init.method === "REPORT") {
      const uid = /<c:text-match[^>]*>([^<]*)</.exec(body)?.[1];
      const parts = [...objects]
        .filter(([, o]) => !uid || o.data.includes(`UID:${uid}\r\n`))
        .map(
          ([href, o]) =>
            `<d:response><d:href>${new URL(href).pathname}</d:href><d:propstat><d:prop><d:getetag>${o.etag.replace(/"/g, "&quot;")}</d:getetag><c:calendar-data>${o.data}</c:calendar-data></d:prop></d:propstat></d:response>`,
        );
      return new Response(
        `<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${parts.join("")}</d:multistatus>`,
        { status: 207 },
      );
    }
    const have = objects.get(url);
    if (init.method === "PUT") {
      if (have && headers["if-match"] && headers["if-match"] !== have.etag)
        return new Response("", { status: 412 });
      objects.set(url, { etag: '"v2"', data: body });
      return new Response("", { status: have ? 204 : 201 });
    }
    if (init.method === "DELETE") {
      if (!have) return new Response("", { status: 404 });
      objects.delete(url);
      return new Response("", { status: 204 });
    }
    return new Response("", { status: 405 });
  };
  return { fetcher, calls, objects };
}

const both =
  (g: ReturnType<typeof fakeGoogle>, d: ReturnType<typeof fakeDav>) =>
  async (url: string, init: RequestInit) =>
    url.startsWith(DAV) ? d.fetcher(url, init) : g.fetcher(url, init);

const resultOf = (req: CompletionRequest) => {
  const part = req.messages.at(-1)?.parts.find((p) => p.type === "tool_result") as
    | { content: string }
    | undefined;
  return part?.content;
};

function script(calls: { name: string; input: unknown }[]) {
  const seen: string[] = [];
  return {
    seen,
    fn: (req: CompletionRequest) => {
      const r = resultOf(req);
      if (r !== undefined) seen.push(r);
      const next = calls[seen.length];
      return next ? { toolCalls: [next] } : { text: "Done." };
    },
  };
}

/** The person's app, then a sign-in finished by pasting the address Google landed on. */
async function signIn(server: Server) {
  const app = await server.api("PUT", "/api/settings/calendars/google/app", {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
  });
  expect(app.status).toBe(200);
  const start = await server.api<{ url: string; paste: boolean }>(
    "POST",
    "/api/settings/calendars/google/start",
    { origin: "https://rasgeth.lan:7600" },
  );
  expect(start.status).toBe(200);
  const state = new URL(start.body.url).searchParams.get("state");
  return server.api<{ account: string; added: { id: string; name: string }[]; renewed: number }>(
    "POST",
    "/api/settings/calendars/google/finish",
    { address: `http://127.0.0.1:53682/?state=${state}&code=good-code&scope=x` },
  );
}

describe("Google calendars in Settings", () => {
  it("keeps the person's app in the keychain, and a sign-in adds the account's calendars", async () => {
    const g = fakeGoogle();
    s = await startServer({ text: "x" }, ROOM, { calendarFetch: g.fetcher });
    // Without the app there is no sign-in.
    expect((await s.api("POST", "/api/settings/calendars/google/start", {})).status).toBe(400);
    const wrong = await s.api("PUT", "/api/settings/calendars/google/app", {
      clientId: "not-a-google-id",
      clientSecret: CLIENT_SECRET,
    });
    expect(wrong.status).toBe(400);
    const r = await signIn(s);
    expect(r.status).toBe(200);
    expect(r.body.account).toBe(ACCOUNT);
    // Free/busy-only calendars are not added.
    expect(r.body.added.map((c) => c.name)).toEqual([`Google ${ACCOUNT}`, "Famiglia", "Festività"]);
    const list = await s.api<{ calendars: Record<string, unknown>[] }>(
      "GET",
      "/api/settings/calendars",
    );
    expect(list.body.calendars).toEqual([
      expect.objectContaining({ kind: "google", user: ACCOUNT, writable: true, agents: true }),
      expect.objectContaining({ name: "Famiglia", writable: true, agents: true }),
      expect.objectContaining({ name: "Festività", writable: false }),
    ]);
    expect(list.body.calendars[2]?.agents).toBeUndefined();
    // The secrets never leave: not in the list, not in the app's status, not in the keychain's view.
    const shown = JSON.stringify([
      list.body,
      (await s.api("GET", "/api/settings/calendars/google/app")).body,
      (await s.api("GET", "/api/vault")).body,
    ]);
    expect(shown).not.toContain(REFRESH);
    expect(shown).not.toContain(CLIENT_SECRET);
    expect(shown).toContain(CLIENT_ID);
    const id = r.body.added[0]?.id ?? "";
    expect(s.core.vault.systemValue("me", `calendar:${id}`)).toBe(REFRESH);
    // The code went with its PKCE verifier and the paste address.
    const exchange = g.calls.find((c) => c.body.includes("authorization_code"));
    expect(exchange?.body).toContain("code_verifier=");
    expect(exchange?.body).toContain(encodeURIComponent("http://127.0.0.1:53682/"));
    // A second sign-in renews the same calendars, never doubles them.
    const again = await signIn(s);
    expect(again.body).toMatchObject({ added: [], renewed: 3 });
    expect(
      (await s.api<{ calendars: unknown[] }>("GET", "/api/settings/calendars")).body.calendars,
    ).toHaveLength(3);
  });

  it("a page on the server's own machine comes straight back; a used or foreign state is refused", async () => {
    const g = fakeGoogle();
    s = await startServer({ text: "x" }, ROOM, { calendarFetch: g.fetcher });
    await s.api("PUT", "/api/settings/calendars/google/app", {
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
    });
    const start = await s.api<{ url: string; paste: boolean }>(
      "POST",
      "/api/settings/calendars/google/start",
      { origin: "http://localhost:7600" },
    );
    expect(start.body.paste).toBe(false);
    const auth = new URL(start.body.url);
    expect(auth.searchParams.get("redirect_uri")).toBe(
      "http://localhost:7600/api/calendars/google/callback",
    );
    expect(auth.searchParams.get("access_type")).toBe("offline");
    expect(auth.searchParams.get("code_challenge_method")).toBe("S256");
    const state = auth.searchParams.get("state") ?? "";
    // The callback needs no sign-in to RedGiant: the state is the credential.
    const back = await fetch(
      `${s.url}/api/calendars/google/callback?state=${state}&code=good-code`,
    );
    expect(back.status).toBe(200);
    expect(await back.text()).toContain(ACCOUNT);
    // The same state twice, or one never given, adds nothing.
    const twice = await fetch(
      `${s.url}/api/calendars/google/callback?state=${state}&code=good-code`,
    );
    expect(twice.status).toBe(400);
    const pasted = await s.api("POST", "/api/settings/calendars/google/finish", {
      address: "http://127.0.0.1:53682/?state=made-up&code=good-code",
    });
    expect(pasted.status).toBe(400);
    expect(
      (await s.api<{ calendars: unknown[] }>("GET", "/api/settings/calendars")).body.calendars,
    ).toHaveLength(3);
  });

  it("a refused sign-in is said plainly and keeps nothing", async () => {
    const g = fakeGoogle();
    s = await startServer({ text: "x" }, ROOM, { calendarFetch: g.fetcher });
    await s.api("PUT", "/api/settings/calendars/google/app", {
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
    });
    const start = await s.api<{ url: string }>("POST", "/api/settings/calendars/google/start", {});
    const state = new URL(start.body.url).searchParams.get("state");
    const r = await s.api<{ error: string }>("POST", "/api/settings/calendars/google/finish", {
      address: `http://127.0.0.1:53682/?state=${state}&code=bad-code`,
    });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/sign in with Google again/);
    expect(
      (await s.api<{ calendars: unknown[] }>("GET", "/api/settings/calendars")).body.calendars,
    ).toEqual([]);
  });
});

describe("an agent writes, moves and deletes events", () => {
  async function setup(calls: { name: string; input: unknown }[]) {
    const g = fakeGoogle();
    const d = fakeDav();
    const sc = script(calls);
    s = await startServer(sc.fn, ROOM, { calendarFetch: both(g, d) });
    const r = await signIn(s);
    const home = await s.api<{ id: string }>("POST", "/api/settings/calendars", {
      name: "Home",
      kind: "caldav",
      url: DAV,
      user: USER,
      password: PASS,
      agents: true,
    });
    const refs = [...r.body.added.map((c) => c.id), home.body.id].map((ref) => ({
      kind: "calendar",
      ref,
    }));
    const god = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    const a = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "assistant",
      parentId: god.body.id,
      name: "Agenda",
      role: "Keeps the diary",
      connections: refs,
    });
    const { body } = await s.api<{ sessionId: string }>("POST", "/api/sessions", {
      agentId: a.body.id,
    });
    return { g, d, sc, sessionId: body.sessionId };
  }

  /** Runs one turn answering every request with yes, and returns what was asked. */
  async function turnSayingYes(sessionId: string, text: string) {
    const c = await wsClient((s as Server).url);
    c.send({ type: "session.follow", sessionId });
    await c.waitFor("session.synced");
    c.send({ type: "session.send", sessionId, text });
    const asked: { tool: string; danger: string[] }[] = [];
    const answered = new Set<string>();
    // At most 15 seconds, looking every 50 ms: every request gets a yes until the turn ends.
    for (let i = 0; i < 300; i++) {
      for (const m of c.messages)
        if (m.type === "permission.request" && !answered.has(m.request.requestId)) {
          answered.add(m.request.requestId);
          asked.push(m.request);
          c.send({
            type: "permission.resolve",
            requestId: m.request.requestId,
            decision: "allow",
            remember: false,
          });
        }
      const ended = c.messages.some(
        (m) =>
          m.type === "event" &&
          m.event.type === "message.assistant" &&
          (m.event.payload as { stopReason?: string } | undefined)?.stopReason === "end_turn",
      );
      if (ended) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    c.close();
    return asked;
  }

  it("lists Google events with their ids, moves one keeping its length and deletes another", async () => {
    const a = await setup([
      { name: "calendar_list_events", input: { from: "2026-12-19", to: "2026-12-31" } },
      {
        name: "calendar_update_event",
        input: {
          calendar: `Google ${ACCOUNT}`,
          id: "ev1",
          title: "Dentist",
          start: "2026-12-21T15:00:00Z",
        },
      },
      {
        name: "calendar_delete_event",
        input: { calendar: `Google ${ACCOUNT}`, id: "ev2", title: "Holiday" },
      },
    ]);
    const asked = await turnSayingYes(a.sessionId, "Move the dentist to Monday, drop the holiday");
    expect(asked.map((r) => [r.tool, r.danger.includes("calendar-write")])).toEqual([
      ["calendar_update_event", true],
      ["calendar_delete_event", true],
    ]);
    expect(a.sc.seen[0]).toContain("Dentist");
    expect(a.sc.seen[0]).toContain("id: ev1");
    expect(a.sc.seen[0]).toContain("2026-12-24 to 2026-12-26 (all day): Holiday");
    expect(a.sc.seen[0]).toContain("Gym");
    expect(a.sc.seen[1]).toMatch(/Changed "Dentist"/);
    expect(a.sc.seen[2]).toMatch(/Deleted "Holiday"/);
    const patch = a.g.calls.find((c) => c.method === "PATCH");
    expect(JSON.parse(patch?.body ?? "{}")).toMatchObject({
      start: { dateTime: "2026-12-21T15:00:00.000Z" },
      end: { dateTime: "2026-12-21T15:30:00.000Z" },
    });
    expect(a.g.events[ACCOUNT]?.map((e) => e.id)).toEqual(["ev1"]);
  });

  it("a title that is not the event's own changes nothing", async () => {
    const a = await setup([
      {
        name: "calendar_delete_event",
        input: { calendar: `Google ${ACCOUNT}`, id: "ev1", title: "Lunch with Bob" },
      },
    ]);
    await turnSayingYes(a.sessionId, "Delete lunch with Bob");
    expect(a.sc.seen[0]).toMatch(/That id is the event "Dentist", not "Lunch with Bob"/);
    expect(a.g.calls.filter((c) => c.method === "DELETE")).toEqual([]);
    expect(a.g.events[ACCOUNT]).toHaveLength(2);
  });

  it("on CalDAV an event is found by its UID, changed at its own address and deleted; a repeating one is left to the person", async () => {
    const a = await setup([
      {
        name: "calendar_update_event",
        input: { calendar: "Home", id: "a@x", title: "Gym", start: "2026-12-22T18:00:00Z" },
      },
      { name: "calendar_delete_event", input: { calendar: "Home", id: "r@x", title: "Choir" } },
      { name: "calendar_delete_event", input: { calendar: "Home", id: "a@x", title: "Gym" } },
    ]);
    await turnSayingYes(a.sessionId, "Move the gym, drop choir and gym");
    expect(a.sc.seen[0]).toMatch(/Changed "Gym" in "Home" \(starts 2026-12-22T18:00:00/);
    const put = a.d.calls.find((c) => c.method === "PUT");
    expect(put?.url).toBe(`${DAV}a.ics`);
    expect(put?.ifMatch).toBe('"v1"');
    expect(put?.body).toContain("DTSTART:20261222T180000Z");
    // The length (one hour) and the place stay.
    expect(put?.body).toContain("DTEND:20261222T190000Z");
    expect(put?.body).toContain("LOCATION:Via Roma");
    expect(a.sc.seen[1]).toMatch(/repeats/);
    expect(a.d.objects.has(`${DAV}r.ics`)).toBe(true);
    expect(a.sc.seen[2]).toMatch(/Deleted "Gym" from "Home"/);
    expect(a.d.objects.has(`${DAV}a.ics`)).toBe(false);
  });

  it("adds an event to a Google calendar", async () => {
    const a = await setup([
      {
        name: "calendar_create_event",
        input: { calendar: "Famiglia", summary: "Dinner", start: "2026-12-23T19:00:00Z" },
      },
    ]);
    await turnSayingYes(a.sessionId, "Dinner on the 23rd in the family calendar");
    expect(a.sc.seen[0]).toMatch(/Added "Dinner" to "Famiglia"/);
    expect(a.g.events["family@group.calendar.google.com"]?.[0]).toMatchObject({
      summary: "Dinner",
      start: { dateTime: "2026-12-23T19:00:00.000Z" },
      end: { dateTime: "2026-12-23T20:00:00.000Z" },
    });
  });
});
