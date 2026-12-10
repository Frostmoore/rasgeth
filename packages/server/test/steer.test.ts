import { rebuildHistory } from "@redgiant/agent";
import { type CompletionRequest, FakeProvider, ProviderRegistry } from "@redgiant/providers";
import { afterEach, describe, expect, it } from "vitest";
import { startServer } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
afterEach(async () => {
  await s?.close();
  s = undefined;
});

describe("a message written while the agent works (2026-11-05, as in Officina)", () => {
  it("joins the turn after the tool results, in the message the model reads next", async () => {
    const seen: CompletionRequest[] = [];
    s = await startServer((req) => {
      seen.push(req);
      const last = req.messages.at(-1);
      if (last?.parts.some((p) => p.type === "tool_result")) return { text: "Done, and noted." };
      return { toolCalls: [{ name: "bash", input: { command: "sleep 1; echo slow" } }] };
    });
    const god = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    const sid = (
      await s.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: god.body.id })
    ).body.sessionId;
    const first = await s.core.send("me", sid, "run the slow thing");
    await new Promise((r) => setTimeout(r, 300));
    const second = await s.core.send("me", sid, "also check the logs", {
      queue: true,
      steer: true,
    });
    expect(second.queued).toBe(true);
    await first.done;
    // It ends with the turn it joined: no turn of its own.
    expect((await second.done).stopReason).toBe("end_turn");
    expect(seen).toHaveLength(2);
    const parts = seen[1]?.messages.at(-1)?.parts ?? [];
    expect(parts.map((p) => p.type)).toEqual(["tool_result", "text"]);
    expect(parts[1]).toMatchObject({ text: "also check the logs" });
    // The log says the same when the conversation is read again.
    const events = await s.core.history("me", sid);
    const rebuilt = rebuildHistory(events);
    const withResults = rebuilt.find((h) => h.message.parts.some((p) => p.type === "tool_result"));
    expect(withResults?.message.parts.map((p) => p.type)).toEqual(["tool_result", "text"]);
  });

  it("joins the turn the same way when sent through the REST route (p3.15.14)", async () => {
    const seen: CompletionRequest[] = [];
    s = await startServer((req) => {
      seen.push(req);
      const last = req.messages.at(-1);
      if (last?.parts.some((p) => p.type === "tool_result")) return { text: "Done, and noted." };
      return { toolCalls: [{ name: "bash", input: { command: "sleep 1; echo slow" } }] };
    });
    const god = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    const sid = (
      await s.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: god.body.id })
    ).body.sessionId;
    const first = await s.core.send("me", sid, "run the slow thing");
    await new Promise((r) => setTimeout(r, 300));
    expect(
      (await s.api("POST", `/api/sessions/${sid}/messages`, { text: "also check the logs" }))
        .status,
    ).toBe(202);
    await first.done;
    expect(seen).toHaveLength(2);
    const parts = seen[1]?.messages.at(-1)?.parts ?? [];
    expect(parts.map((p) => p.type)).toEqual(["tool_result", "text"]);
    expect(parts[1]).toMatchObject({ text: "also check the logs" });
  });

  it("takes back a message still waiting: the model never sees it", async () => {
    const seen: CompletionRequest[] = [];
    s = await startServer((req) => {
      seen.push(req);
      const last = req.messages.at(-1);
      if (last?.parts.some((p) => p.type === "tool_result")) return { text: "Done." };
      return { toolCalls: [{ name: "bash", input: { command: "sleep 1; echo slow" } }] };
    });
    const god = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    const sid = (
      await s.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: god.body.id })
    ).body.sessionId;
    const first = await s.core.send("me", sid, "run the slow thing");
    await new Promise((r) => setTimeout(r, 300));
    const second = await s.core.send("me", sid, "never mind this", {
      queue: true,
      steer: true,
      clientId: "c1",
    });
    expect(await s.core.unqueue("me", sid, "c1")).toBe(true);
    expect((await second.done).stopReason).toBe("aborted");
    await first.done;
    expect(JSON.stringify(seen)).not.toContain("never mind this");
    expect(await s.core.unqueue("me", sid, "c1")).toBe(false);
  });

  it("forks a conversation before a message, to send it edited (the original stays)", async () => {
    let n = 0;
    s = await startServer(() => ({ text: `answer ${++n}` }));
    const god = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    const sid = (
      await s.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: god.body.id })
    ).body.sessionId;
    await (await s.core.send("me", sid, "first")).done;
    await (await s.core.send("me", sid, "second, badly put")).done;
    const events = await s.core.history("me", sid);
    const second = events.find(
      (e) => e.type === "message.user" && (e.payload as { text: string }).text.startsWith("second"),
    );
    const fork = await s.api<{ sessionId: string }>("POST", `/api/sessions/${sid}/fork`, {
      beforeSeq: second?.seq,
    });
    expect(fork.status).toBe(201);
    const copy = fork.body.sessionId;
    const texts = async (id: string) =>
      (await s?.core.history("me", id))
        ?.filter((e) => e.type === "message.user")
        .map((e) => (e.payload as { text: string }).text);
    expect(await texts(copy)).toEqual(["first"]);
    await (await s.core.send("me", copy, "second, put better")).done;
    expect(await texts(copy)).toEqual(["first", "second, put better"]);
    expect(await texts(sid)).toEqual(["first", "second, badly put"]);
  });
});

describe("a message written while an engine runs its own loop (p3.15.13)", () => {
  const metrics = {
    startedAt: "2026-12-09T10:00:00.000Z",
    endedAt: "2026-12-09T10:00:01.000Z",
    inputTokens: 1,
    cachedReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 1,
    contextUsed: 2,
    contextWindow: 200_000,
    prefillMs: 0,
    decodeMs: 0,
    tokPerSec: 0,
    source: "server" as const,
  };

  /** An engine that pauses at a step boundary, asks for the person's words, then answers. */
  async function engineServer(outcome: "taken" | "refused") {
    const turns: string[] = [];
    let atBoundary!: () => void;
    const reached = new Promise<void>((ok) => {
      atBoundary = ok;
    });
    let go!: () => void;
    const proceed = new Promise<void>((ok) => {
      go = ok;
    });
    const provider = new FakeProvider({ text: "unused" });
    Object.assign(provider, {
      engine: {
        id: "fake",
        async turn(t: import("@redgiant/agent").EngineTurn) {
          turns.push(t.text);
          if (turns.length === 1) {
            atBoundary();
            await proceed;
            const m = await t.interject?.();
            if (m) {
              if (outcome === "taken") await m.taken();
              else m.refused();
            }
          }
          await t.onMessage({
            parts: [{ type: "text", text: `answer ${turns.length}` }],
            metrics,
            stopReason: "end_turn",
            model: "m",
          });
          return { resume: "conv", stopReason: "end_turn" as const };
        },
      },
    });
    s = await startServer(
      { text: "unused" },
      {},
      { providers: new ProviderRegistry().register(provider) },
    );
    const god = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    const sid = (
      await s.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: god.body.id })
    ).body.sessionId;
    return { sid, turns, reached, go };
  }

  it("folds it into the running turn once the engine took it", async () => {
    const { sid, turns, reached, go } = await engineServer("taken");
    const first = await s?.core.send("me", sid, "run the thing");
    await reached;
    const second = await s?.core.send("me", sid, "also check the logs", {
      queue: true,
      steer: true,
    });
    go();
    await first?.done;
    expect((await second?.done)?.stopReason).toBe("end_turn");
    expect(turns).toEqual(["run the thing"]);
    const users = (await s?.core.history("me", sid))?.filter((e) => e.type === "message.user");
    expect(users?.map((e) => (e.payload as { text: string; steer?: boolean }).steer)).toEqual([
      undefined,
      true,
    ]);
  });

  it("keeps it in line when the engine refuses, and sends it as the next turn", async () => {
    const { sid, turns, reached, go } = await engineServer("refused");
    const first = await s?.core.send("me", sid, "run the thing");
    await reached;
    const second = await s?.core.send("me", sid, "also check the logs", {
      queue: true,
      steer: true,
    });
    go();
    await first?.done;
    expect((await second?.done)?.stopReason).toBe("end_turn");
    expect(turns).toHaveLength(2);
    expect(turns[1]).toContain("also check the logs");
    const users = (await s?.core.history("me", sid))?.filter((e) => e.type === "message.user");
    expect(users).toHaveLength(2);
  });
});
