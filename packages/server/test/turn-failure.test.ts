// A turn whose model does not answer is never silent (2026-12-05): the conversation says why, and
// the person's backup (or default) model takes the turn when it works, saying so.
import type { ModelSpec } from "@redgiant/protocol";
import { ProviderError } from "@redgiant/providers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyModelFailure, pickBackup, swappable } from "../src/turn-failure.js";
import { startServer } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
afterEach(async () => {
  const server = s;
  s = undefined;
  await server?.close();
}, 60_000);

const refused = new ProviderError("invalid x-api-key", false, { status: 401 });
const m = (model: string, provider = "fake"): ModelSpec => ({ provider, model });

describe("classifyModelFailure", () => {
  const table: [string, unknown, { providerKnown: boolean; listsModels: boolean }, string][] = [
    [
      "a refused key, provider lists models",
      refused,
      { providerKnown: true, listsModels: true },
      "key_rejected",
    ],
    [
      "a refused key, provider lists none: still the key",
      refused,
      { providerKnown: true, listsModels: false },
      "key_rejected",
    ],
    [
      "a 404, provider lists models",
      new ProviderError("no model", false, { status: 404 }),
      { providerKnown: true, listsModels: true },
      "model_missing",
    ],
    [
      "a 404, provider lists none",
      new ProviderError("no model", false, { status: 404 }),
      { providerKnown: true, listsModels: false },
      "no_models",
    ],
    [
      "a provider not set up",
      new Error('Unknown provider "x"'),
      { providerKnown: false, listsModels: false },
      "provider_missing",
    ],
    [
      "a 500",
      new ProviderError("boom", true, { status: 500 }),
      { providerKnown: true, listsModels: true },
      "error",
    ],
    ["a plain error", new Error("disk"), { providerKnown: true, listsModels: true }, "error"],
    [
      "a wrapped refused key",
      new Error("turn", { cause: refused }),
      { providerKnown: true, listsModels: true },
      "key_rejected",
    ],
  ];
  it.each(table)("%s", (_n, err, o, why) => {
    expect(classifyModelFailure(err, o).why).toBe(why);
  });
  it("only the model's own failures can be swapped", () => {
    expect(
      ["provider_missing", "key_rejected", "no_models", "model_missing"].every((w) =>
        swappable(w as never),
      ),
    ).toBe(true);
    expect(swappable("error")).toBe(false);
  });
});

describe("pickBackup", () => {
  const all = () => true;
  const table: [string, Parameters<typeof pickBackup>[0], string | undefined][] = [
    [
      "the backup first",
      { failed: m("a"), backup: m("b"), fallbackDefault: m("c"), usable: all },
      "backup:b",
    ],
    [
      "the default when no backup",
      { failed: m("a"), fallbackDefault: m("c"), usable: all },
      "default:c",
    ],
    [
      "never the failed model",
      { failed: m("a"), backup: m("a"), fallbackDefault: m("c"), usable: all },
      "default:c",
    ],
    [
      "a backup that does not work is skipped",
      { failed: m("a"), backup: m("b"), fallbackDefault: m("c"), usable: (x) => x.model !== "b" },
      "default:c",
    ],
    [
      "none works",
      { failed: m("a"), backup: m("b"), fallbackDefault: m("c"), usable: () => false },
      undefined,
    ],
    ["none set", { failed: m("a"), usable: all }, undefined],
  ];
  it.each(table)("%s", (_n, o, want) => {
    const r = pickBackup(o);
    expect(r ? `${r.via}:${r.model.model}` : undefined).toBe(want);
  });
});

describe("the turn that never started", () => {
  it("says why in the conversation when no other model works", async () => {
    s = await startServer((req) => (req.model === "m" ? { error: refused } : { text: "never" }));
    const god = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    const sid = (
      await s.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: god.body.id })
    ).body.sessionId;
    const { done } = await s.core.send("me", sid, "hello", { watch: true });
    await expect(done).rejects.toBe(refused);
    const events = await s.core.store.list({ sessionId: sid });
    const failed = events.filter((e) => e.type === "turn.failed");
    expect(failed).toHaveLength(1);
    expect(failed[0]?.payload).toMatchObject({ provider: "fake", model: "m", why: "key_rejected" });
    expect(events.some((e) => e.type === "turn.fallback")).toBe(false);
  }, 60_000);

  it("runs on the backup model and says so, once", async () => {
    s = await startServer((req) =>
      req.model === "m" ? { error: refused } : { text: `ok from ${req.model}` },
    );
    s.core.setBackupModel(m("m2"));
    const god = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    const sid = (
      await s.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: god.body.id })
    ).body.sessionId;
    const r = await (await s.core.send("me", sid, "hello", { watch: true })).done;
    expect(r.stopReason).toBe("end_turn");
    const events = await s.core.store.list({ sessionId: sid });
    const fb = events.filter((e) => e.type === "turn.fallback");
    expect(fb).toHaveLength(1);
    expect(fb[0]?.payload).toMatchObject({
      from: m("m"),
      to: m("m2"),
      why: "key_rejected",
      via: "backup",
    });
    expect(events.some((e) => e.type === "turn.failed")).toBe(false);
    expect(JSON.stringify(events.filter((e) => e.type === "message.assistant"))).toContain(
      "ok from m2",
    );
    // The line comes before the answer, and the user's message is there once.
    const order = events.map((e) => e.type);
    expect(order.indexOf("turn.fallback")).toBeLessThan(order.indexOf("message.assistant"));
    expect(order.filter((t) => t === "message.user")).toHaveLength(1);
    // The conversation stays on the model that works: the next turn does not fail again.
    await (await s.core.send("me", sid, "again", { watch: true })).done;
    const after = await s.core.store.list({ sessionId: sid, types: ["turn.fallback"] });
    expect(after).toHaveLength(1);
  }, 60_000);

  it("runs on the default model when there is no backup", async () => {
    s = await startServer((req) => (req.model === "m" ? { error: refused } : { text: "ok" }));
    const god = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    const sid = (
      await s.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: god.body.id })
    ).body.sessionId;
    s.core.setDefaultModel(m("m2"));
    // The conversation was opened on "m" by the agent's model; the default is now another one.
    await s.core.setSessionModel("me", sid, m("m"));
    const r = await (await s.core.send("me", sid, "hello", { watch: true })).done;
    expect(r.stopReason).toBe("end_turn");
    const fb = await s.core.store.list({ sessionId: sid, types: ["turn.fallback"] });
    expect(fb[0]?.payload).toMatchObject({ via: "default", to: m("m2") });
  }, 60_000);
});

describe("a refused key says so without showing the key", () => {
  const leaky = new ProviderError(
    "Anthropic API error 401: invalid x-api-key sk-ant-SECRETKEY123",
    false,
    { status: 401 },
  );
  it("keeps only the status in the notice and in what is marked for the provider", () => {
    const f = classifyModelFailure(leaky, { providerKnown: true, listsModels: true });
    expect(f).toEqual({ why: "key_rejected", detail: "HTTP 401" });
  });
  it("the failed turn's event, the log and the provider mark never carry the key", async () => {
    const logged: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...a) => {
      logged.push(a.map(String).join(" "));
    });
    try {
      s = await startServer(() => ({ error: leaky }));
      const god = await s.api<{ id: string }>("POST", "/api/agents", {
        kind: "god",
        parentId: null,
        name: "God",
      });
      const sid = (
        await s.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: god.body.id })
      ).body.sessionId;
      const { done } = await s.core.send("me", sid, "hello", { watch: true });
      await expect(done).rejects.toBe(leaky);
      const events = await s.core.store.list({ sessionId: sid });
      expect(events.find((e) => e.type === "turn.failed")?.payload).toMatchObject({
        why: "key_rejected",
        detail: "HTTP 401",
      });
      expect(JSON.stringify(events)).not.toContain("SECRETKEY123");
      expect(logged.join("\n")).not.toContain("SECRETKEY123");
      const refusedNow = s.core.keysRefused();
      expect(refusedNow).toHaveLength(1);
      expect(refusedNow[0]?.provider).toBe("fake");
      expect(JSON.stringify(await s.core.platformInfo())).not.toContain("SECRETKEY123");
      // The mark goes when the key is changed.
      s.core.clearKeyProblem("fake");
      expect(s.core.keysRefused()).toHaveLength(0);
    } finally {
      spy.mockRestore();
    }
  }, 60_000);
});
