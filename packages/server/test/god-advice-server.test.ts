// God's advice on a real server (PGlite, FakeProvider): the round's settings and counters, the
// advice reaching the open pages and the devices through today's `god.nudge` path (and the new
// `god.advice`), the buttons, no topic before the person writes, and the margin rule that keeps
// the round quiet. The model is the fake provider; time is the round's own clock.
import type {
  AdviceAnswerResult,
  GodAdvice,
  GodNudge,
  GodStats,
  GodToday,
} from "@redgiant/protocol";
import { DEFAULT_GOD_SETTINGS, type PersonRule, type ServerMessage } from "@redgiant/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startServer } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
// The real clock stands on the tests' fake morning (3.17.6): the round takes the tests' time, but a few
// paths read the real one (a reminder's age, the stats' day), and once the real date passed the fake
// one (15/12) a reminder «from yesterday» was closed as old. Only Date is faked: timers stay real.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 14, 8) });
});
afterEach(() => {
  vi.useRealTimers();
});
afterEach(async () => {
  await s?.close();
  s = undefined;
});

const H = 3_600_000;
/** A morning by the person's clock, whatever the server's zone. */
const morning = () =>
  Date.UTC(2026, 11, 14, 10) + new Date(Date.UTC(2026, 11, 14)).getTimezoneOffset() * 60_000;

const reply = JSON.stringify({
  contact: {
    title: "Anna",
    text: "Hai un promemoria: chiama Anna.",
    actions: [{ kind: "open_topic", label: "Parliamone", target: "" }],
  },
});

async function setup(text = reply) {
  const server = await startServer(() => ({ text }), { models: ["m"] });
  await server.api("POST", "/api/agents", { kind: "god", parentId: null, name: "God" });
  return server;
}

describe("God's advice, on a server", () => {
  it("keeps the round's settings and refuses the wrong ones", async () => {
    s = await setup();
    expect((await s.api("GET", "/api/god/round")).body).toEqual(DEFAULT_GOD_SETTINGS);
    for (const bad of [
      { ...DEFAULT_GOD_SETTINGS, maxPerDay: 6 },
      { ...DEFAULT_GOD_SETTINGS, morningAt: "25:00" },
      { ...DEFAULT_GOD_SETTINGS, dailyCapUsd: -1 },
    ])
      expect((await s.api("PUT", "/api/god/round", bad)).status).toBe(400);
    const mine = {
      ...DEFAULT_GOD_SETTINGS,
      maxPerDay: 2,
      morningAt: "08:30",
      model: { provider: "fake", model: "m" },
    };
    expect((await s.api("PUT", "/api/god/round", mine)).status).toBe(200);
    expect((await s.api("GET", "/api/god/round")).body).toEqual(mine);
  });

  it("leaves room for a reasoning model's answer and prices a model the catalog does not (3.16.1)", async () => {
    const asked: number[] = [];
    s = await startServer(
      (req) => {
        asked.push(req.maxTokens ?? 0);
        return { text: reply, usage: { inputTokens: 3000, outputTokens: 1500 } };
      },
      { models: ["m"] },
    );
    await s.api("POST", "/api/agents", { kind: "god", parentId: null, name: "God" });
    await s.core.godRound.addReminder("me", "Chiama Anna", morning() - H);
    expect((await s.core.godRound.tick("me", morning()))?.kind).toBe("advice");
    // DeepSeek Flash reasoned through the old 700 tokens and answered nothing.
    expect(asked).toEqual([4000]);
    // The fake model has no price: the safe one counts, so the daily cap can stop the round.
    const [round] = await s.core.store.list({ types: ["god.round"] });
    // 3000 in and 1500 out at the safe prices (2 and 8 $ per million).
    expect((round?.payload as { costUsd?: number } | undefined)?.costUsd).toBeCloseTo(0.018, 4);
  });

  it("sends the advice through the nudge path, writes no topic, and an answer opens or invites", async () => {
    s = await setup();
    await s.core.godRound.addReminder("me", "Chiama Anna", morning() - H);
    const nudges: GodNudge[] = [];
    s.core.onNudge((_o, n) => nudges.push(n));
    const wire: ServerMessage[] = [];
    const real = s.core.tellOwner.bind(s.core);
    s.core.tellOwner = (o, m) => {
      wire.push(m);
      real(o, m);
    };
    const topicsBefore = (await s.core.topics.list("me")).topics.length;
    const out = await s.core.godRound.tick("me", morning());
    expect(out?.kind).toBe("advice");
    expect(nudges).toHaveLength(1);
    expect(nudges[0]?.adviceId).toBeTruthy();
    expect(nudges[0]?.text).toContain("Anna");
    expect(wire.some((m) => m.type === "god.advice")).toBe(true);
    // The owner-level log, no session, and no topic.
    const events = await s.core.store.list({ types: ["god.round", "god.advice"] });
    expect(events.map((e) => [e.type, e.sessionId])).toEqual([
      ["god.round", null],
      ["god.advice", null],
    ]);
    expect((await s.core.topics.list("me")).topics).toHaveLength(topicsBefore);

    const today = (await s.api<GodToday>("GET", "/api/god/today")).body;
    expect(today.advices).toHaveLength(1);
    const id = (today.advices[0] as GodAdvice).id;
    const r = await s.api<AdviceAnswerResult>("POST", `/api/god/advice/${id}/answer`, { index: 0 });
    expect(r.body).toEqual({
      open: { kind: "invite", text: "Hai un promemoria: chiama Anna." },
      actedId: null,
    });
    // Opening it made nothing: a topic comes only when the person writes.
    expect((await s.core.topics.list("me")).topics).toHaveLength(topicsBefore);
    expect((await s.api("POST", `/api/god/advice/${id}/answer`, { index: 0 })).status).toBe(409);
    expect((await s.api("POST", "/api/god/advice/nope/answer", { index: 0 })).status).toBe(404);
    expect((await s.api("POST", `/api/god/advice/${id}/answer`, { index: -1 })).status).toBe(400);
    expect((await s.api<GodToday>("GET", "/api/god/today")).body.advices).toHaveLength(0);
    const stats = (await s.api<GodStats>("GET", "/api/god/stats")).body;
    expect(stats).toMatchObject({ accepted: 1, model: "fake/m" });
  });

  it("a margin rule that would stop the agents keeps the round quiet", async () => {
    s = await setup();
    await s.core.godRound.addReminder("me", "Chiama Anna", morning() - H);
    const now = morning();
    const week = 7 * 24 * H;
    s.core.limits = async () => [
      {
        provider: "claude-subscription",
        windows: [{ id: "7d", usedPct: 59, resetsAt: new Date(now + 0.4 * week).toISOString() }],
      },
    ];
    const made = await s.api<PersonRule[]>("POST", "/api/rules/template", {
      template: "weekly-margin",
      enable: true,
    });
    expect(made.status).toBeLessThan(300);
    expect(await s.core.rules.wouldStop("me", now)).toBe(true);
    const out = await s.core.godRound.tick("me", now);
    expect(out).toEqual({ kind: "silence", reason: "margin_rule" });
    const log = await s.core.store.list({ types: ["god.round"] });
    expect(log.at(-1)?.payload).toMatchObject({ reason: "margin_rule" });
    // Plenty of margin: the rule would not stop.
    s.core.limits = async () => [
      {
        provider: "claude-subscription",
        windows: [{ id: "7d", usedPct: 10, resetsAt: new Date(now + 0.4 * week).toISOString() }],
      },
    ];
    expect(await s.core.rules.wouldStop("me", now)).toBe(false);
  });

  it("the old nudge is the fallback when the person has no model for the round", async () => {
    s = await startServer(() => ({ text: "ok" }), { models: [] }, { defaultModel: undefined });
    await s.api("POST", "/api/agents", { kind: "god", parentId: null, name: "God" });
    const heard: GodNudge[] = [];
    s.core.onNudge((_o, n) => heard.push(n));
    await s.core.godRound.addReminder("me", "x", morning() - H);
    const out = await s.core.godRound.tick("me", morning());
    expect(out?.kind).toBe("fallback");
    expect(heard).toHaveLength(1);
    expect(heard[0]?.adviceId).toBeUndefined();
  });
});
