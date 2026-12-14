import { EventStore, migrate } from "@redgiant/events";
import { FakeProvider, ProviderRegistry } from "@redgiant/providers";
import { beforeEach, describe, expect, it } from "vitest";
import {
  AgentSession,
  type AgentSessionOptions,
  catchUpBlock,
  type Engine,
  engineLost,
} from "../src/index.js";
import { memoryDb } from "./pglite.js";

let store: EventStore;
beforeEach(async () => {
  const { db } = await memoryDb();
  await migrate(db);
  store = new EventStore(db);
});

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

interface Seen {
  resume: string | undefined;
  text: string;
}

/** An engine that answers «<id> heard N» and keeps its own conversation id. */
function fakeEngine(id: string, seen: Seen[], opts: { lostOnce?: boolean } = {}): Engine {
  let n = 0;
  const known = new Set<string>();
  let lost = opts.lostOnce === true;
  return {
    id,
    async turn(t) {
      seen.push({ resume: t.resume, text: t.text });
      if (t.resume && lost) {
        lost = false;
        throw new Error(`Codex: no rollout found for thread id ${t.resume}`);
      }
      if (t.resume && !known.has(t.resume)) throw new Error("unknown conversation");
      const conv = t.resume ?? `${id}-conv-${++n}`;
      known.add(conv);
      await t.onMessage({
        parts: [{ type: "text", text: `${id} answers ${seen.length}` }],
        metrics,
        stopReason: "end_turn",
        model: "m",
      });
      return { resume: conv, stopReason: "end_turn" };
    },
  };
}

function setup(extra: Partial<AgentSessionOptions> = {}, script: { text: string }[] = []) {
  const providers = new ProviderRegistry().register(new FakeProvider(script));
  const options: AgentSessionOptions = {
    store,
    providers,
    model: { provider: "fake", model: "m1", effort: "medium" },
    system: "You are a test agent.",
    tools: [],
    sessionId: "s1",
    projectId: "p1",
    ...extra,
  };
  return options;
}

const typesOf = async () => (await store.list({ sessionId: "s1" })).map((e) => e.type);

/** An engine that asks for the person's messages once, in the middle of its turn (p3.15.13). */
function steeredEngine(id: string, outcome: "taken" | "refused", seen: Seen[]): Engine {
  return {
    id,
    async turn(t) {
      seen.push({ resume: t.resume, text: t.text });
      await t.onMessage({
        parts: [{ type: "text", text: `${id} step one` }],
        metrics,
        stopReason: "end_turn",
        model: "m",
      });
      const m = await t.interject?.();
      if (m) {
        if (outcome === "taken") await m.taken();
        else m.refused();
      }
      await t.onMessage({
        parts: [{ type: "text", text: `${id} step two (${m ? "read" : "nothing"})` }],
        metrics,
        stopReason: "end_turn",
        model: "m",
      });
      return { resume: `${id}-conv`, stopReason: "end_turn" };
    },
  };
}

describe("messages in the middle of an engine's turn (p3.15.13)", () => {
  const claimOf = (log: string[]): AgentSessionOptions["interjectClaim"] => {
    let given = false;
    return () => {
      if (given) return undefined;
      given = true;
      return {
        items: [{ text: "use b.txt", images: [] }],
        delivered: () => log.push("delivered"),
        refused: () => log.push("refused"),
      };
    };
  };

  it("records the message once with steer, in place, and never resends it to the engine that read it", async () => {
    const log: string[] = [];
    const seen: Seen[] = [];
    const engine = steeredEngine("claude-sub", "taken", seen);
    const other: Seen[] = [];
    let current: Engine = engine;
    const options = setup({ engine: () => current, interjectClaim: claimOf(log) });
    const s = await AgentSession.start(options);
    await s.send("first question");
    const events = await store.list({ sessionId: "s1" });
    const users = events.filter((e) => e.type === "message.user");
    expect(users.map((e) => (e.payload as { text: string; steer?: boolean }).text)).toEqual([
      "first question",
      "use b.txt",
    ]);
    expect((users[1]?.payload as { steer?: boolean } | undefined)?.steer).toBe(true);
    // It sits between the engine's two steps.
    expect(events.map((e) => e.type).filter((t) => t.startsWith("message"))).toEqual([
      "message.user",
      "message.assistant",
      "message.user",
      "message.assistant",
    ]);
    expect(log).toEqual(["delivered"]);
    // The same engine's next turn: nothing to catch up on.
    await s.send("second question");
    expect(seen[1]?.text).toBe("second question");
    // Another engine joining reads it once, in the catch-up.
    current = steeredEngine("codex-sub", "refused", other);
    await s.send("third question");
    const text = other[0]?.text ?? "";
    expect(text.split("Person: use b.txt")).toHaveLength(2);
    // A resumed session rebuilds the same history.
    const again = await AgentSession.resume(options);
    expect(again).toBeDefined();
  });

  it("records nothing when the engine refuses, and gives the message back", async () => {
    const log: string[] = [];
    const seen: Seen[] = [];
    const options = setup({
      engine: steeredEngine("claude-sub", "refused", seen),
      interjectClaim: claimOf(log),
    });
    const s = await AgentSession.start(options);
    await s.send("first question");
    const users = (await store.list({ sessionId: "s1" })).filter((e) => e.type === "message.user");
    expect(users).toHaveLength(1);
    expect(log).toEqual(["refused"]);
  });
});

describe("an engine joining a conversation (p3.15.12)", () => {
  it("keeps one conversation id per engine and tells the engine that joins what it missed", async () => {
    const claudeSeen: Seen[] = [];
    const codexSeen: Seen[] = [];
    const claude = fakeEngine("claude-sub", claudeSeen);
    const codex = fakeEngine("codex-sub", codexSeen);
    let current: Engine = claude;
    const options = setup({ engine: () => current });
    let s = await AgentSession.start(options);
    await s.send("first question");
    await s.send("second question");
    expect(claudeSeen.map((x) => x.resume)).toEqual([undefined, "claude-sub-conv-1"]);
    expect(claudeSeen[1]?.text).toBe("second question");

    current = codex;
    await s.send("third question");
    // Codex never gets Claude's id; it gets the earlier turns as text, before the message.
    expect(codexSeen[0]?.resume).toBeUndefined();
    expect(codexSeen[0]?.text).toContain("[The conversation so far, before you joined");
    expect(codexSeen[0]?.text).toContain("Person: first question");
    expect(codexSeen[0]?.text).toContain("Assistant: claude-sub answers 1");
    expect(codexSeen[0]?.text).toContain("Person: second question");
    expect(codexSeen[0]?.text.endsWith("third question")).toBe(true);
    const events = await store.list({ sessionId: "s1" });
    const catchUp = events.filter((e) => e.type === "engine.catch_up");
    expect(catchUp).toHaveLength(1);
    expect(catchUp[0]?.payload).toMatchObject({ engine: "codex-sub", turns: 4, fresh: true });

    // After a restart the ids are rebuilt per engine.
    s = await AgentSession.resume(options);
    await s.send("fourth question");
    expect(codexSeen[1]?.resume).toBe("codex-sub-conv-1");
    expect(codexSeen[1]?.text).toBe("fourth question");

    // Back to Claude: its own conversation, and only what it missed.
    current = claude;
    await s.send("fifth question");
    expect(claudeSeen[2]?.resume).toBe("claude-sub-conv-1");
    expect(claudeSeen[2]?.text).toContain(
      "[What happened in this conversation while you were away",
    );
    expect(claudeSeen[2]?.text).toContain("Person: third question");
    expect(claudeSeen[2]?.text).toContain("Person: fourth question");
    expect(claudeSeen[2]?.text).not.toContain("first question");
    expect(claudeSeen[2]?.text.endsWith("fifth question")).toBe(true);
    const last = (await store.list({ sessionId: "s1" })).filter(
      (e) => e.type === "engine.catch_up",
    );
    expect(last.at(-1)?.payload).toMatchObject({ engine: "claude-sub", fresh: false });

    // Nothing missed: no catch-up and no event.
    await s.send("sixth question");
    expect(claudeSeen[3]?.text).toBe("sixth question");
    expect((await typesOf()).filter((t) => t === "engine.catch_up")).toHaveLength(2);
  });

  it("catches an engine up after turns of an API model", async () => {
    const seen: Seen[] = [];
    const engine = fakeEngine("codex-sub", seen);
    let current: Engine | undefined;
    const options = setup({ engine: () => current }, [{ text: "api says hello" }]);
    const s = await AgentSession.start(options);
    await s.send("from the api");
    current = engine;
    await s.send("now the engine");
    expect(seen[0]?.text).toContain("Person: from the api");
    expect(seen[0]?.text).toContain("Assistant: api says hello");
  });

  it("starts the engine conversation again when its own is gone, once, and says so", async () => {
    const seen: Seen[] = [];
    const engine = fakeEngine("codex-sub", seen, { lostOnce: true });
    const options = setup({ engine });
    const s = await AgentSession.start(options);
    await s.send("one");
    await s.send("two");
    // First try with the old id fails; the second starts fresh with the history.
    expect(seen.map((x) => x.resume)).toEqual([undefined, "codex-sub-conv-1", undefined]);
    expect(seen[2]?.text).toContain("Person: one");
    expect(seen[2]?.text.endsWith("two")).toBe(true);
    const events = await store.list({ sessionId: "s1" });
    expect(events.filter((e) => e.type === "engine.lost")).toHaveLength(1);
    expect(events.filter((e) => e.type === "turn.failed")).toHaveLength(0);
    // The next message uses the new id.
    await s.send("three");
    expect(seen[3]?.resume).toBe("codex-sub-conv-2");
    const again = await AgentSession.resume(options);
    await again.send("four");
    expect(seen[4]?.resume).toBe("codex-sub-conv-2");
  });

  it("does not loop when the fresh conversation fails too, and other errors pass through", async () => {
    const seen: Seen[] = [];
    const engine: Engine = {
      id: "codex-sub",
      async turn(t) {
        seen.push({ resume: t.resume, text: t.text });
        if (seen.length === 1) {
          await t.onMessage({
            parts: [{ type: "text", text: "ok" }],
            metrics,
            stopReason: "end_turn",
            model: "m",
          });
          return { resume: "c1", stopReason: "end_turn" };
        }
        throw new Error("no rollout found for thread id x");
      },
    };
    const s = await AgentSession.start(setup({ engine }));
    await s.send("one");
    await expect(s.send("two")).rejects.toThrow(/no rollout found/);
    expect(seen).toHaveLength(3);
    const other: Engine = {
      id: "codex-sub",
      async turn() {
        throw new Error("rate limited");
      },
    };
    const s2 = await AgentSession.start(setup({ engine: other, sessionId: "s2" }));
    await expect(s2.send("hi")).rejects.toThrow(/rate limited/);
  });

  it("respects the size cap, keeping the newest messages", async () => {
    const seen: Seen[] = [];
    const engine = fakeEngine("codex-sub", seen);
    let current: Engine | undefined;
    const options = setup({ engine: () => current, catchUpChars: 250 }, [
      { text: "a".repeat(100) },
      { text: "b".repeat(100) },
      { text: "c".repeat(100) },
    ]);
    const s = await AgentSession.start(options);
    await s.send("q1");
    await s.send("q2");
    await s.send("q3");
    current = engine;
    await s.send("q4");
    const text = seen[0]?.text ?? "";
    expect(text).toContain("c".repeat(100));
    expect(text).not.toContain("a".repeat(100));
    expect(text).toMatch(/earlier messages? (is|are) left out/);
    const e = (await store.list({ sessionId: "s1" })).find((x) => x.type === "engine.catch_up");
    expect(e?.payload).toMatchObject({ engine: "codex-sub", fresh: true });
    expect((e?.payload as { cut?: number } | undefined)?.cut).toBeGreaterThan(0);
  });
});

describe("catchUpBlock", () => {
  const user = (text: string, firstSeq: number) => ({
    message: { role: "user" as const, parts: [{ type: "text" as const, text }] },
    firstSeq,
  });
  it("is nothing for nothing, and bounded by default at 40 000 characters", () => {
    expect(catchUpBlock([], { fresh: true })).toBeUndefined();
    const many = Array.from({ length: 100 }, (_, i) => user("x".repeat(3000), i));
    const b = catchUpBlock(many, { fresh: true });
    expect(b?.chars).toBeLessThan(41_000);
    expect(b?.cut).toBeGreaterThan(0);
    expect(b?.turns + (b?.cut ?? 0)).toBe(100);
  });
  it("summarises tool calls and results briefly", () => {
    const b = catchUpBlock(
      [
        {
          message: {
            role: "assistant",
            parts: [
              {
                type: "tool_call",
                callId: "c",
                name: "read_file",
                input: { p: "a" },
                rawInput: "",
              },
            ],
          },
          firstSeq: 1,
        },
        {
          message: {
            role: "user",
            parts: [{ type: "tool_result", callId: "c", content: "y".repeat(5000) }],
          },
          firstSeq: 2,
        },
      ],
      { fresh: false },
    );
    expect(b?.text).toContain('Assistant called read_file({"p":"a"})');
    expect(b?.text.length).toBeLessThan(1000);
  });
});

describe("engineLost", () => {
  it("knows both engines' words", () => {
    expect(engineLost(new Error("Codex: no rollout found for thread id 405d"))).toBe(true);
    expect(engineLost(new Error("No conversation found with session ID: abc"))).toBe(true);
    expect(engineLost(new Error("rate limited"))).toBe(false);
  });
});

describe("«Intanto» on a subscription's engine (p3.17.2)", () => {
  /** A session whose turns run on the engine; the provider answers the engine's one-shot requests. */
  async function onEngine(
    script: ConstructorParameters<typeof FakeProvider>[0],
    extra: Partial<AgentSessionOptions> = {},
  ) {
    const seen: Seen[] = [];
    const fake = new FakeProvider(script);
    const providers = new ProviderRegistry().register(fake);
    const options = setup({ providers, engine: fakeEngine("claude-sub", seen), ...extra });
    const s = await AgentSession.start(options);
    await s.send("first question");
    await s.send("second question");
    return { s, seen, fake, providers };
  }

  it("answers with the conversation as text, without tools and without touching the engine", async () => {
    const { s, seen, fake } = await onEngine([{ text: "You asked two things." }]);
    const before = {
      events: await typesOf(),
      messages: JSON.stringify(s.messages),
      resumes: seen.map((x) => x.resume),
    };
    const a = await s.aside("what did I ask?");
    expect(a.error).toBeUndefined();
    expect(a.answer).toBe("You asked two things.");
    // One request, no tools, the transcript and the question in one message.
    expect(fake.requests).toHaveLength(1);
    const req = fake.requests[0];
    expect(req?.tools).toEqual([]);
    const text = JSON.stringify(req?.messages);
    expect(text).toContain("Person: first question");
    expect(text).toContain("Assistant: claude-sub answers 1");
    expect(text).toContain("Person: second question");
    expect(text).toContain("what did I ask?");
    // The engine was not asked, the conversation did not move, only an `aside` event was added.
    expect(seen).toHaveLength(2);
    expect(seen.map((x) => x.resume)).toEqual(before.resumes);
    expect(JSON.stringify(s.messages)).toBe(before.messages);
    const after = await typesOf();
    expect(after.slice(0, before.events.length)).toEqual(before.events);
    expect(after.slice(before.events.length)).toEqual(["aside"]);
    expect(after).not.toContain("engine.catch_up");
    const e = (await store.list({ sessionId: "s1" })).filter((x) => x.type === "aside");
    expect(e[0]?.payload).toMatchObject({ question: "what did I ask?", provider: "fake" });
    // The engine's next turn goes on in its own conversation, as if nothing was asked.
    await s.send("third question");
    expect(seen[2]?.resume).toBe("claude-sub-conv-1");
    expect(seen[2]?.text).toBe("third question");
  });

  it("caps the transcript", async () => {
    const { s, fake } = await onEngine([{ text: "ok" }], { catchUpChars: 60 });
    await s.aside("and now?");
    const text = JSON.stringify(fake.requests[0]?.messages);
    expect(text).toContain("left out");
    expect(text).not.toContain("first question");
  });

  it("falls back to the cheapest API model when the engine cannot answer", async () => {
    const api = new FakeProvider([{ text: "From the API." }], { id: "api" });
    const { s, providers } = await onEngine([{ text: "unused" }, { text: "unused" }]);
    // The engine's one-shot path fails; the API provider is there.
    providers.remove("fake");
    providers.register(
      new FakeProvider(() => {
        throw new Error("engine is not signed in");
      }),
    );
    providers.register(api);
    const fallback = { provider: "api", model: "cheap" };
    (s as unknown as { o: AgentSessionOptions }).o.asideFallback = () => fallback;
    const a = await s.aside("what now?");
    expect(a.error).toBeUndefined();
    expect(a.answer).toBe("From the API.");
    expect(a.provider).toBe("api");
    expect(api.requests[0]?.tools).toEqual([]);
  });

  it("says clearly that it cannot answer when there is no other model", async () => {
    const { s, providers } = await onEngine([{ text: "x" }, { text: "x" }]);
    providers.remove("fake");
    providers.register(
      new FakeProvider(() => {
        throw new Error("engine is not signed in");
      }),
    );
    const a = await s.aside("what now?");
    expect(a.answer).toBe("");
    expect(a.error).toContain("could not answer a side question");
    expect(a.error).toContain("engine is not signed in");
    expect((await typesOf()).filter((t) => t === "aside")).toHaveLength(1);
  });
});
