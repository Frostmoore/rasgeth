// p3.20.7: no screen downloads a whole conversation. `GET /api/sessions/:id/events?types=a,b`
// reads only those event types (owner checked, forks followed); opening a ~50 MB conversation the
// way the app and the page do (the history page, the typed reads) moves a small bounded amount.
import { randomBytes } from "node:crypto";
import type { Event } from "@redgiant/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { OTHER, startServer, wsClient } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
afterEach(async () => {
  const server = s;
  s = undefined;
  await server?.close();
}, 60_000);

const metrics = {
  startedAt: "2026-12-26T10:00:00.000Z",
  inputTokens: 1,
  cachedReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 1,
  contextUsed: 1,
  contextWindow: 1000,
  source: "server",
};

describe("typed reads of a conversation", () => {
  it("opens a ~50 MB conversation moving only a small bounded amount", async () => {
    s = await startServer(() => ({ text: "ok" }), { contextWindow: 65_536 });
    const server = s;
    const god = await server.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    const agentId = god.body.id;
    const { body } = await server.api<{ sessionId: string }>("POST", "/api/sessions", { agentId });
    const sessionId = body.sessionId;
    const add = async (type: string, payload: unknown) =>
      (await server.core.store.append({
        ownerId: "me",
        agentId,
        sessionId,
        body: { type, payload },
      } as Parameters<Server["core"]["store"]["append"]>[0])) as Event;
    // One 256 KB block of noise, reused: the size is what matters, not the bytes.
    const noise = randomBytes(192 * 1024).toString("base64");
    const turns = 100;
    for (let i = 0; i < turns; i++) {
      await add("message.user", { text: `question ${i} ${noise}` });
      await add("message.assistant", {
        parts: [{ type: "text", text: `thinking ${i}` }],
        native: { provider: "fake", model: "m", content: noise },
        stopReason: "tool_use",
        provider: "fake",
        model: "m",
        metrics,
        costUsd: 0,
      });
      await add("tool.call", { callId: `c${i}`, tool: "bash", input: { command: `echo ${i}` } });
      await add("tool.result", { callId: `c${i}`, ok: true, output: `${i}\n` });
      await add("message.assistant", {
        parts: [{ type: "text", text: `answer ${i}` }],
        stopReason: "end_turn",
        provider: "fake",
        model: "m",
        metrics,
        costUsd: 0,
      });
    }
    await add("variants.proposed", {
      proposalId: "0123456789ab",
      title: "T",
      variants: [],
    });
    for (let i = 0; i < 3; i++) await server.api("GET", "/api/sessions").catch(() => undefined);
    const wholeBytes = JSON.stringify(await server.core.history("me", sessionId)).length;
    expect(wholeBytes).toBeGreaterThan(50_000_000);

    // What the app and the page do on opening: the follow with history (newest page only)...
    const p = await wsClient(server.url);
    p.send({ type: "session.follow", sessionId, history: true });
    const h = await p.waitFor("session.history", (m) => m.sessionId === sessionId);
    let moved = JSON.stringify(h).length;
    // ...and the typed reads: the app's commands, a board.
    const cmds = await server.api<Event[]>(
      "GET",
      `/api/sessions/${sessionId}/events?types=tool.call,tool.result`,
    );
    expect(cmds.status).toBe(200);
    expect(cmds.body.length).toBe(turns * 2);
    expect(new Set(cmds.body.map((e) => e.type))).toEqual(new Set(["tool.call", "tool.result"]));
    moved += JSON.stringify(cmds.body).length;
    const board = await server.api<Event[]>(
      "GET",
      `/api/sessions/${sessionId}/variants/0123456789ab`,
    );
    expect(board.body.map((e) => e.type)).toEqual(["variants.proposed"]);
    moved += JSON.stringify(board.body).length;
    expect(moved).toBeLessThan(wholeBytes / 20);
    expect(moved).toBeLessThan(2_500_000);
  }, 180_000);

  it("refuses unknown types and other people's conversations, and follows a fork's origin", async () => {
    s = await startServer(() => ({ text: "ok" }));
    const server = s;
    const god = await server.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    const sid = (
      await server.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: god.body.id })
    ).body.sessionId;
    await (await server.core.send("me", sid, "first")).done;
    await (await server.core.send("me", sid, "second")).done;
    const users = (await server.core.history("me", sid)).filter((e) => e.type === "message.user");
    const get = (id: string, q: string, token?: string) =>
      server.api<Event[]>("GET", `/api/sessions/${id}/events?types=${q}`, undefined, token);
    const mine = await get(sid, "message.user");
    expect(mine.status).toBe(200);
    expect(mine.body.map((e) => e.type)).toEqual(["message.user", "message.user"]);
    expect((await get(sid, "nope.type")).status).toBe(400);
    expect((await get(sid, "message.user", OTHER)).status).toBe(404);
    expect((await get("missing", "message.user")).status).toBe(404);
    // The whole-log read is unchanged.
    const whole = await server.api<Event[]>("GET", `/api/sessions/${sid}/events`);
    expect(whole.body.length).toBeGreaterThan(mine.body.length);
    // A conversation continued from this one: the origin's part first, no fork mark.
    const copy = await server.core.forkSession("me", sid, { beforeSeq: users[1]?.seq ?? 0 });
    const branch = await get(copy, "message.user");
    expect(branch.body.map((e) => e.seq)).toEqual([users[0]?.seq]);
    expect((await get(copy, "session.forked")).body.map((e) => e.type)).toEqual(["session.forked"]);
  }, 60_000);
});
