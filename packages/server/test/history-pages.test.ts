// p3.15.15: a big conversation opens on a phone. `session.follow` with history sends only the
// newest events within a byte budget (starting where a page can be drawn), older pages come with
// `session.page`, pictures travel as references served by their own route, and a reconnection
// with `afterSeq` is unchanged.
import { randomBytes } from "node:crypto";
import type { Event } from "@redgiant/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { CUT_FIELD, CUT_TEXT, HISTORY_BUDGET, pageBefore, slimEvent } from "../src/history-page.js";
import { OTHER, startServer, wsClient } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
afterEach(async () => {
  const server = s;
  s = undefined;
  await server?.close();
}, 60_000);

const metrics = {
  startedAt: "2026-12-11T10:00:00.000Z",
  inputTokens: 1,
  cachedReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 1,
  contextUsed: 1,
  contextWindow: 1000,
  source: "server",
};

/** A conversation of `turns` turns of five events each, every fourth with a big picture. */
async function seed(server: Server, agentId: string, turns: number) {
  const { body } = await server.api<{ sessionId: string }>("POST", "/api/sessions", { agentId });
  const sessionId = body.sessionId;
  const pictures = new Map<number, string>();
  const add = async (type: string, payload: unknown) =>
    (await server.core.store.append({
      ownerId: "me",
      agentId,
      sessionId,
      body: { type, payload },
    } as Parameters<Server["core"]["store"]["append"]>[0])) as Event;
  for (let i = 0; i < turns; i++) {
    const data = randomBytes(24_000).toString("base64");
    const user = await add("message.user", {
      text: `question ${i}`,
      ...(i % 4 === 0 && { images: [{ type: "image", mediaType: "image/png", data }] }),
    });
    if (i % 4 === 0) pictures.set(user.seq, data);
    await add("message.assistant", {
      parts: [{ type: "text", text: `thinking about ${i} ${"x".repeat(600)}` }],
      native: { provider: "fake", model: "m", content: "y".repeat(900) },
      stopReason: "tool_use",
      provider: "fake",
      model: "m",
      metrics,
      costUsd: 0,
    });
    await add("tool.call", { callId: `c${i}`, tool: "list_files", input: { path: "." } });
    await add("tool.result", { callId: `c${i}`, ok: true, output: "z".repeat(500) });
    await add("message.assistant", {
      parts: [{ type: "text", text: `answer ${i}` }],
      stopReason: "end_turn",
      provider: "fake",
      model: "m",
      metrics,
      costUsd: 0,
    });
  }
  return { sessionId, pictures };
}

async function boot(turns: number) {
  s = await startServer(() => ({ text: "ok" }), { contextWindow: 65_536 });
  const server = s;
  const god = await server.api<{ id: string }>("POST", "/api/agents", {
    kind: "god",
    parentId: null,
    name: "God",
  });
  const seeded = await seed(server, god.body.id, turns);
  // Seeding takes seconds: the server closed the idle connections the client still pools.
  for (let i = 0; i < 3; i++) await server.api("GET", "/api/sessions").catch(() => undefined);
  const full = (await server.core.history("me", seeded.sessionId)) as Event[];
  return { server, full, ...seeded };
}

/** No tool result without its call, in a page read on its own. */
function orphans(events: Event[]): number {
  const calls = new Set<string>();
  let n = 0;
  for (const e of events) {
    const p = e.payload as { callId?: string } | null;
    if (e.type === "tool.call" && p?.callId) calls.add(p.callId);
    if (e.type === "tool.result" && p?.callId && !calls.has(p.callId)) n++;
  }
  return n;
}

describe("history in pages", () => {
  it("opens a ~4000-event conversation with only the newest page, then pages back to the start", async () => {
    const { server, full, sessionId } = await boot(800);
    expect(full.length).toBe(4001);
    const bigJson = JSON.stringify(full).length;
    expect(bigJson).toBeGreaterThan(3_000_000);
    const budget = 200_000;
    server.core.historyBudget = budget;

    const p = await wsClient(server.url);
    p.send({ type: "session.follow", sessionId, history: true });
    const h = await p.waitFor("session.history", (m) => m.sessionId === sessionId);
    const size = (events: Event[]) => events.reduce((n, e) => n + JSON.stringify(e).length, 0);
    const biggest = Math.max(...h.events.map((e) => JSON.stringify(e).length));
    expect(size(h.events)).toBeLessThanOrEqual(2 * budget + biggest);
    expect(JSON.stringify(h).length).toBeLessThan(bigJson / 10);
    expect(h.hasMore).toBe(true);
    expect(h.incremental).toBe(false);
    expect(h.lastSeq).toBe(full.at(-1)?.seq);
    // A page starts at the person's own message, whole turns, nothing orphaned.
    expect(h.events[0]?.type).toBe("message.user");
    expect(orphans(h.events)).toBe(0);
    expect(h.events.at(-1)?.seq).toBe(full.at(-1)?.seq);

    // Back to the start: contiguous pages, each ending where the next begins.
    let first = h.events[0] as Event;
    let got = [...h.events];
    let pages = 0;
    for (;;) {
      p.send({ type: "session.page", sessionId, beforeSeq: first.seq });
      const page = await p.waitFor(
        "session.history",
        (m) => m.sessionId === sessionId && m.beforeSeq === first.seq,
      );
      expect(page.events.length).toBeGreaterThan(0);
      expect(page.events.at(-1)?.seq).toBe(
        full[full.findIndex((e) => e.seq === first.seq) - 1]?.seq,
      );
      expect(orphans(page.events)).toBe(0);
      got = [...page.events, ...got];
      first = page.events[0] as Event;
      pages++;
      if (!page.hasMore) break;
      expect(page.events[0]?.type).toBe("message.user");
    }
    expect(pages).toBeGreaterThan(5);
    expect(got.map((e) => e.seq)).toEqual(full.map((e) => e.seq));
    p.close();
  }, 120_000);

  it("the default budget keeps the first message within 1.5 MB and one event", async () => {
    const { server, full, sessionId } = await boot(500);
    const p = await wsClient(server.url);
    p.send({ type: "session.follow", sessionId, history: true });
    const h = await p.waitFor("session.history", (m) => m.sessionId === sessionId);
    const biggest = Math.max(...h.events.map((e) => JSON.stringify(e).length));
    expect(JSON.stringify(h.events).length).toBeLessThanOrEqual(2 * HISTORY_BUDGET + biggest);
    expect(JSON.stringify(h).length).toBeLessThan(full.length * 700);
    p.close();
  }, 120_000);

  it("pictures are references, served exactly by the image route to their owner only", async () => {
    const { server, full, sessionId, pictures } = await boot(60);
    server.core.historyBudget = 20_000;
    const p = await wsClient(server.url);
    p.send({ type: "session.follow", sessionId, history: true });
    const h = await p.waitFor("session.history", (m) => m.sessionId === sessionId);
    const withPicture = h.events.filter((e) => (e.payload as { images?: unknown })?.images);
    expect(withPicture.length).toBeGreaterThan(0);
    for (const e of withPicture) {
      // New events keep the bytes in the blob store (p3.20.7): a small reference, no data.
      const im = (
        e.payload as { images: { data?: string; blob: string; ref: string; size: number }[] }
      ).images[0];
      expect(im?.data).toBeUndefined();
      expect(im?.blob).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(im?.ref).toBe(`${e.seq}/0`);
      expect(im?.size).toBe(Buffer.from(pictures.get(e.seq) as string, "base64").length);
      const r = await fetch(`${server.url}/api/sessions/${sessionId}/images/${e.seq}/0`, {
        headers: { authorization: "Bearer test-token-0123456789" },
      });
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toBe("image/png");
      expect(r.headers.get("cache-control")).toContain("immutable");
      expect(Buffer.from(await r.arrayBuffer()).toString("base64")).toBe(pictures.get(e.seq));
      const other = await fetch(`${server.url}/api/sessions/${sessionId}/images/${e.seq}/0`, {
        headers: { authorization: `Bearer ${OTHER}` },
      });
      expect([403, 404]).toContain(other.status);
    }
    // An event without that picture, and a picture that is not there.
    const none = await fetch(
      `${server.url}/api/sessions/${sessionId}/images/${full.find((e) => e.type === "tool.call")?.seq}/0`,
      {
        headers: { authorization: "Bearer test-token-0123456789" },
      },
    );
    expect(none.status).toBe(404);
    // The model's history reads the real bytes back from the blob store.
    const log = (await server.core.history("me", sessionId)) as Event[];
    const real = (await server.core.store.withImageBytes(log)).find((e) => pictures.has(e.seq));
    expect(((real?.payload ?? {}) as { images: { data: string }[] }).images[0]?.data).toBe(
      pictures.get(real?.seq as number),
    );
    // Live events too: a picture sent while followed arrives as a reference.
    const live = await server.core.store.append({
      ownerId: "me",
      agentId: full[0]?.agentId ?? null,
      sessionId,
      body: {
        type: "message.user",
        payload: {
          text: "now",
          images: [{ type: "image", mediaType: "image/jpeg", data: "QUJD" }],
        },
      },
    } as Parameters<Server["core"]["store"]["append"]>[0]);
    const ev = await p.waitFor("event", (m) => m.event.seq === live.seq);
    expect(
      (ev.event.payload as { images: { blob: string; ref: string }[] }).images[0],
    ).toMatchObject({ ref: `${live.seq}/0` });
    p.close();
  }, 120_000);

  it("an old event with its data (before p3.20.7) still serves and slims; a blob one serves its owner only", async () => {
    const { server, sessionId } = await boot(2);
    const db = (server.core as unknown as { o: { db: import("@redgiant/events").SqlClient } }).o.db;
    const data = randomBytes(3_000).toString("base64");
    const [{ m } = { m: 0 }] = await db.query<{ m: string | number }>(
      "SELECT max(seq) AS m FROM rg_events",
    );
    const seq = Number(m) + 1;
    await db.query(
      `INSERT INTO rg_events (seq, id, ts, owner_id, session_id, type, payload, payload_hash, hash)
       VALUES ($1, 'old-form', '2026-01-01T00:00:00.000Z', 'me', $2, 'message.user', $3, 'h', 'h')`,
      [
        seq,
        sessionId,
        JSON.stringify({ text: "old", images: [{ type: "image", mediaType: "image/png", data }] }),
      ],
    );
    const auth = { authorization: "Bearer test-token-0123456789" };
    const r = await fetch(`${server.url}/api/sessions/${sessionId}/images/${seq}/0`, {
      headers: auth,
    });
    expect(r.status).toBe(200);
    expect(Buffer.from(await r.arrayBuffer()).toString("base64")).toBe(data);
    const old = ((await server.core.history("me", sessionId)) as Event[]).find(
      (e) => e.seq === seq,
    );
    expect(slimEvent(old as Event).payload).toMatchObject({
      images: [{ data: "", ref: `${seq}/0` }],
    });
    // A blob one: its owner gets the bytes, another owner nothing.
    const blobbed = await server.core.store.append({
      ownerId: "me",
      sessionId,
      body: {
        type: "message.user",
        payload: { text: "new", images: [{ type: "image", mediaType: "image/png", data }] },
      },
    } as Parameters<Server["core"]["store"]["append"]>[0]);
    expect(JSON.stringify(blobbed.payload)).not.toContain(data);
    const ok = await fetch(`${server.url}/api/sessions/${sessionId}/images/${blobbed.seq}/0`, {
      headers: auth,
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toContain("immutable");
    expect(Buffer.from(await ok.arrayBuffer()).toString("base64")).toBe(data);
    const no = await fetch(`${server.url}/api/sessions/${sessionId}/images/${blobbed.seq}/0`, {
      headers: { authorization: `Bearer ${OTHER}` },
    });
    expect([403, 404]).toContain(no.status);
  }, 120_000);

  it("a reconnection with afterSeq is unchanged: all that came since, in one incremental message", async () => {
    const { server, full, sessionId } = await boot(60);
    server.core.historyBudget = 10_000;
    const from = full[full.length - 100]?.seq as number;
    const p = await wsClient(server.url);
    p.send({ type: "session.follow", sessionId, afterSeq: from, history: true });
    const h = await p.waitFor("session.history", (m) => m.sessionId === sessionId);
    expect(h.incremental).toBe(true);
    expect(h.hasMore).toBeUndefined();
    expect(h.events.map((e) => e.seq)).toEqual(full.filter((e) => e.seq > from).map((e) => e.seq));
    p.close();
  }, 120_000);

  it("a follower that does not ask for the history gets every event as before", async () => {
    const { server, full, sessionId } = await boot(10);
    server.core.historyBudget = 5_000;
    const p = await wsClient(server.url);
    p.send({ type: "session.follow", sessionId });
    await p.waitFor("session.synced", (m) => m.sessionId === sessionId);
    const events = p.messages.flatMap((m) => (m.type === "event" ? [m.event] : []));
    expect(events.map((e) => e.seq)).toEqual(full.map((e) => e.seq));
    const first = events.find((e) => e.type === "message.user");
    expect(JSON.stringify(first)).toContain("question 0");
    // Not slimmed: the event as the log keeps it (a reference to the blob, p3.20.7).
    expect(JSON.stringify(first)).toContain('"blob":"sha256:');
    expect(JSON.stringify(first)).not.toContain('"truncated"');
    p.close();
  }, 60_000);
});

describe("heavy fields are cut for followers", () => {
  it("cuts long inputs, outputs and texts; the whole event comes on demand, to its owner only", async () => {
    const { server, sessionId, full } = await boot(3);
    const agentId = full[0]?.agentId ?? null;
    const add = async (type: string, payload: unknown) =>
      (await server.core.store.append({
        ownerId: "me",
        agentId,
        sessionId,
        body: { type, payload },
      } as Parameters<Server["core"]["store"]["append"]>[0])) as Event;
    const long = (c: string) => c.repeat(50_000);
    const user = await add("message.user", { text: long("u") });
    const call = await add("tool.call", {
      callId: "big",
      tool: "write_file",
      input: { path: "a.txt", content: long("i") },
    });
    const result = await add("tool.result", { callId: "big", ok: true, output: long("o") });
    const said = await add("message.assistant", {
      parts: [{ type: "text", text: long("a") }],
      stopReason: "end_turn",
      provider: "fake",
      model: "m",
      metrics,
      costUsd: 0,
    });
    const small = await add("tool.result", { callId: "s", ok: true, output: "short" });
    const p = await wsClient(server.url);
    p.send({ type: "session.follow", sessionId, history: true });
    const h = await p.waitFor("session.history", (m) => m.sessionId === sessionId);
    const by = (seq: number) => h.events.find((e) => e.seq === seq) as Event;
    const body = (e: Event) => e.payload as Record<string, any>;
    expect(body(by(user.seq)).text.length).toBeLessThan(CUT_TEXT + 10);
    expect(body(by(user.seq)).truncated).toBe(true);
    expect(body(by(call.seq)).input.content.length).toBeLessThan(CUT_FIELD + 10);
    expect(body(by(call.seq)).input.path).toBe("a.txt");
    expect(body(by(call.seq)).truncated).toBe(true);
    expect(body(by(result.seq)).output.length).toBeLessThan(CUT_FIELD + 10);
    expect(body(by(result.seq)).truncated).toBe(true);
    expect(body(by(said.seq)).parts[0].text.length).toBeLessThan(CUT_TEXT + 10);
    expect(body(by(said.seq)).truncated).toBe(true);
    // Short fields are left alone, with no flag.
    expect(body(by(small.seq))).toEqual({ callId: "s", ok: true, output: "short" });
    // Live events too.
    const live = await add("tool.result", { callId: "l", ok: true, output: long("l") });
    const ev = await p.waitFor("event", (m) => m.event.seq === live.seq);
    expect((ev.event.payload as Record<string, any>).truncated).toBe(true);
    // The whole event, for its owner.
    const get = (seq: number, token = "test-token-0123456789") =>
      fetch(`${server.url}/api/sessions/${sessionId}/events/${seq}`, {
        headers: { authorization: `Bearer ${token}` },
      });
    const whole = await get(result.seq);
    expect(whole.status).toBe(200);
    expect(((await whole.json()) as { payload: { output: string } }).payload.output).toBe(
      long("o"),
    );
    expect([403, 404]).toContain((await get(result.seq, OTHER)).status);
    expect((await get(999_999)).status).toBe(404);
    // The log is unchanged.
    const log = (await server.core.history("me", sessionId)) as Event[];
    expect(
      ((log.find((e) => e.seq === result.seq)?.payload ?? {}) as { output: string }).output,
    ).toBe(long("o"));
    p.close();
  }, 120_000);
});

describe("pageBefore (pure)", () => {
  const ev = (seq: number, type: string, payload: unknown) =>
    ({ seq, type, payload, ts: "", ownerId: "me", id: String(seq) }) as unknown as Event;

  it("never starts between a call and its result, even with no person's message nearby", () => {
    const log: Event[] = [ev(0, "message.user", { text: "go" })];
    for (let i = 0; i < 40; i++) {
      log.push(ev(log.length, "tool.call", { callId: `c${i}`, tool: "t", input: "i".repeat(200) }));
      log.push(
        ev(log.length, "tool.result", { callId: `c${i}`, ok: true, output: "o".repeat(200) }),
      );
    }
    const { events, hasMore } = pageBefore(log, log.length, 2_000);
    expect(hasMore).toBe(true);
    expect(events[0]?.type).toBe("tool.call");
    expect(orphans(events)).toBe(0);
  });

  it("steering messages do not start a page; a log that fits comes whole", () => {
    const log = [
      ev(0, "message.user", { text: "a" }),
      ev(1, "tool.call", { callId: "c", tool: "t", input: 1 }),
      ev(2, "message.user", { text: "steer", steer: true }),
      ev(3, "tool.result", { callId: "c", ok: true, output: "" }),
    ];
    expect(pageBefore(log, 4, 1_000_000)).toEqual({ events: log, hasMore: false });
    const small = pageBefore(log, 4, 100);
    expect(orphans(small.events)).toBe(0);
    expect(small.events[0]?.seq).not.toBe(3);
  });

  it("slimEvent leaves an event with no picture as it is", () => {
    const e = ev(0, "message.user", { text: "x" });
    expect(slimEvent(e)).toBe(e);
  });
});
