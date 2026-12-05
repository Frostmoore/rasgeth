// @vitest-environment jsdom
// A turn that could not start says why in the conversation, and a backup model's turn says so.
import type { Event } from "@redgiant/protocol";
import { describe, expect, it } from "vitest";
import { setLang } from "../src/i18n.js";
import { buildItems } from "../src/state.js";

const ev = (seq: number, type: string, payload: unknown) =>
  ({
    seq,
    ts: 0,
    ownerId: "me",
    agentId: "a",
    sessionId: "s",
    projectId: null,
    type,
    payload,
  }) as unknown as Event;
const text = (e: Event) => (buildItems([e])[0] as { text: string }).text;

describe("turn.failed", () => {
  const failed = (why: string) =>
    ev(3, "turn.failed", { provider: "anthropic", model: "claude-opus-5-5", why, detail: "boom" });
  it("is an error notice naming the model and the reason, in both languages", () => {
    setLang("en");
    expect(buildItems([failed("no_models")])[0]).toMatchObject({ kind: "notice", tone: "error" });
    expect(text(failed("no_models"))).toContain("anthropic/claude-opus-5-5");
    expect(text(failed("no_models"))).toContain("the anthropic key gives no models");
    setLang("it");
    expect(text(failed("no_models"))).toContain("la chiave di anthropic non dà modelli");
    setLang("en");
  });
  it.each([
    ["provider_missing", "is not set up"],
    ["key_rejected", "was refused"],
    ["model_missing", "has no model"],
    ["error", "boom"],
  ])("%s", (why, words) => {
    setLang("en");
    expect(text(failed(why))).toContain(words);
  });
});

describe("turn.fallback", () => {
  const fb = (via: string) =>
    ev(4, "turn.fallback", {
      from: { provider: "anthropic", model: "claude-opus-5-5" },
      to: { provider: "deepseek", model: "deepseek-chat" },
      why: "key_rejected",
      via,
    });
  it("says one line which model took the turn and why", () => {
    setLang("en");
    const b = text(fb("backup"));
    expect(b).toContain("backup model");
    expect(b).toContain("deepseek/deepseek-chat");
    expect(b).toContain("anthropic key was refused");
    expect(text(fb("default"))).toContain("default model");
    setLang("it");
    expect(text(fb("backup"))).toContain("modello di riserva");
    setLang("en");
  });
});

describe("permission.resolved with a reason", () => {
  it("shows what the person named", () => {
    const e = ev(5, "permission.resolved", {
      requestId: "r",
      decision: "allow",
      by: "person-named",
      reason: "nominato dalla persona: «cancella old» (old)",
    });
    expect(text(e)).toContain("person-named");
    expect(text(e)).toContain("nominato dalla persona");
  });
});
