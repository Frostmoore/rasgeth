// God's memory of the person and its personal words on a real server (p3.17.0, P.7-P.8): the
// page's routes (dated facts, groups, «forget everything about…»), the personal contact reaching
// the devices under its own switch, and the person's answer carrying what God said into a topic
// that is born only then. PGlite + FakeProvider: no real model.
import type {
  AdviceAnswerResult,
  GodAdvice,
  GodNudge,
  GodToday,
  PushNotice,
  SharedMemoryEntry,
  SharedMemoryView,
} from "@redgiant/protocol";
import { DEFAULT_NOTICE_SETTINGS, noticeVerdict, pushFor } from "@redgiant/protocol";
import type { CompletionRequest } from "@redgiant/providers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startServer } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
// The real clock stands on the tests' fake morning (3.17.7: the memory's dates became past days).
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

/** A morning by the person's clock, whatever the server's zone. */
const morning = () =>
  Date.UTC(2026, 11, 14, 10) + new Date(Date.UTC(2026, 11, 14)).getTimezoneOffset() * 60_000;

// Satellite's slot opens by 19:30 at the latest, in the person's zone.
const afternoon = () => morning() + 9 * 3_600_000 + 40 * 60_000;

const personal = JSON.stringify({
  contact: {
    kind: "personal",
    hook: "m1",
    title: "Marco",
    text: "La demo per Marco è domani: come ti senti?",
    actions: [{ kind: "open_topic", label: "Raccontami", target: "" }],
  },
});

const workContact = JSON.stringify({
  contact: { title: "Anna", text: "Chiama Anna.", actions: [] },
});

const isRound = (req: CompletionRequest) =>
  req.system.startsWith("You are God, the assistant who follows");

const lastUserText = (req: CompletionRequest) => {
  const m = [...req.messages].reverse().find((x) => x.role === "user");
  return (m?.parts ?? []).flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");
};

describe("«Cosa so di te»: the page's routes", () => {
  it("adds a dated fact, groups it, edits and clears the date, and forgets a whole subject", async () => {
    s = await startServer(() => ({ text: "ok" }), { models: ["m"] });
    const add = (text: string, extra: object = {}) =>
      (s as Server).api("POST", "/api/memory", { text, ...extra });
    expect(
      (await add("Il compleanno di mia madre è il 3 marzo", { on: "2027-03-03", yearly: true }))
        .status,
    ).toBe(200);
    expect((await add("Marco è il collega che segue Rossi")).status).toBe(200);
    expect((await add("La demo per Marco è giovedì", { on: "2026-12-17" })).status).toBe(200);
    expect((await add("Ha un MacBook")).status).toBe(200);
    // A date that is not a day is refused at the door.
    expect((await add("Parto il 31 febbraio", { on: "2027-02-31" })).status).toBe(400);
    const v = (await s.api<SharedMemoryView>("GET", "/api/memory")).body;
    const by = new Map(v.entries.map((e) => [e.text, e]));
    expect(by.get("Il compleanno di mia madre è il 3 marzo")).toMatchObject({
      on: "2027-03-03",
      yearly: true,
      group: "dates",
    });
    expect(by.get("Marco è il collega che segue Rossi")?.group).toBe("people");
    expect(by.get("Ha un MacBook")?.group).toBe("other");

    // The date moves, then goes; the history says so and undo brings it back.
    const demo = by.get("La demo per Marco è giovedì") as SharedMemoryEntry;
    const put = (body: object) => (s as Server).api("PUT", `/api/memory/${demo.id}`, body);
    expect((await put({ text: demo.text, on: "2026-12-18" })).status).toBe(200);
    expect((await put({ text: demo.text, on: null })).status).toBe(200);
    let view = (await s.api<SharedMemoryView>("GET", "/api/memory")).body;
    expect(view.entries.find((e) => e.id === demo.id)?.on).toBeUndefined();
    expect(view.entries.find((e) => e.id === demo.id)?.group).toBe("other");
    const last = view.changes[0];
    expect(last).toMatchObject({ action: "edited", beforeOn: "2026-12-18" });
    expect((await s.api("POST", "/api/memory/undo", { seq: last?.seq })).status).toBe(200);
    view = (await s.api<SharedMemoryView>("GET", "/api/memory")).body;
    expect(view.entries.find((e) => e.id === demo.id)?.on).toBe("2026-12-18");

    // «Dimentica tutto su Marco»: a preview first, then for good.
    const about = await s.api<{ entries: SharedMemoryEntry[] }>("POST", "/api/memory/about", {
      subject: "marco",
    });
    expect(about.body.entries.map((e) => e.text).sort()).toEqual([
      "La demo per Marco è giovedì",
      "Marco è il collega che segue Rossi",
    ]);
    expect((await s.api("POST", "/api/memory/about", { subject: "x" })).status).toBe(400);
    const gone = await s.api<{ forgotten: number }>("POST", "/api/memory/forget-about", {
      subject: "Marco",
    });
    expect(gone.body.forgotten).toBe(2);
    view = (await s.api<SharedMemoryView>("GET", "/api/memory")).body;
    expect(view.entries.map((e) => e.text).sort()).toEqual([
      "Ha un MacBook",
      "Il compleanno di mia madre è il 3 marzo",
    ]);
    expect(JSON.stringify(await s.core.store.list({ types: ["memory.changed"] }))).not.toContain(
      "Marco",
    );
  });
});

describe("a personal word from God, on a server", () => {
  const setup = async (script: (req: CompletionRequest) => string) => {
    const asked: CompletionRequest[] = [];
    s = await startServer(
      (req) => {
        asked.push(req);
        return { text: script(req) };
      },
      { models: ["m"] },
    );
    await s.api("POST", "/api/agents", { kind: "god", parentId: null, name: "Luna" });
    return asked;
  };

  it("grows from a date in the memory, reaches the devices under its own switch, and asks nothing of a topic", async () => {
    await setup(() => personal);
    // The memory knows a date for the morning after.
    await s?.core.sharedMemory.add(
      "me",
      "La demo per Marco è giovedì",
      { by: "human" },
      { on: "2026-12-15" },
    );
    // The morning speaks first (God's good morning, here the fixed greeting: the script answers a personal word).
    await s?.core.godRound.tick("me", morning());
    const nudges: GodNudge[] = [];
    s?.core.onNudge((_o, n) => nudges.push(n));
    const topicsBefore = (await s?.core.topics.list("me"))?.topics.length;
    // Satellite's own slot in the afternoon.
    const out = await s?.core.godRound.tick("me", afternoon());
    expect(out?.kind).toBe("advice");
    expect(nudges).toHaveLength(1);
    expect(nudges[0]).toMatchObject({ contact: "personal" });
    // The notice carries it, and its own switch decides whether it goes.
    const notice = pushFor(
      { type: "nudge", nudge: nudges[0] as GodNudge, godName: "Luna" },
      "it",
      "x",
    ) as PushNotice;
    expect(notice).toMatchObject({ kind: "nudge", title: "Luna", contact: "personal" });
    expect(noticeVerdict(notice, DEFAULT_NOTICE_SETTINGS, 12 * 60)).toBe("send");
    expect(noticeVerdict(notice, { ...DEFAULT_NOTICE_SETTINGS, personal: false }, 12 * 60)).toBe(
      "drop",
    );
    expect(noticeVerdict(notice, { ...DEFAULT_NOTICE_SETTINGS, advice: false }, 12 * 60)).toBe(
      "send",
    );
    // Nothing was written into a topic.
    expect((await s?.core.topics.list("me"))?.topics).toHaveLength(topicsBefore ?? 0);
    const today = (await s?.api<GodToday>("GET", "/api/god/today"))?.body;
    expect(today?.advices.find((a) => a.kind === "personal")).toMatchObject({
      kind: "personal",
      subject: "personal",
    });
  });

  it("the reply goes to a Chat conversation with Satellite's words first, never to a God topic", async () => {
    const asked = await setup((req) => (isRound(req) ? personal : "Che bello, in bocca al lupo!"));
    await s?.core.sharedMemory.add(
      "me",
      "La demo per Marco è giovedì",
      { by: "human" },
      { on: "2026-12-15" },
    );
    await s?.core.godRound.tick("me", morning());
    const pushed: { godName: string; contact?: string; from?: string }[] = [];
    const nudge = s?.core.push.nudge.bind(s.core.push);
    if (s)
      s.core.push.nudge = (o, n, godName) => {
        pushed.push({
          godName,
          ...(n.contact && { contact: n.contact }),
          ...(n.from && { from: n.from }),
        });
        return nudge?.(o, n, godName);
      };
    const heard: GodNudge[] = [];
    s?.core.onNudge((_o, n) => heard.push(n));
    await s?.core.godRound.tick("me", afternoon());
    // The notification, the live message and the card are Satellite's.
    expect(pushed).toEqual([{ godName: "Satellite", contact: "personal", from: "satellite" }]);
    expect(heard[0]).toMatchObject({ contact: "personal", from: "satellite" });
    const advice = (await s?.api<GodToday>("GET", "/api/god/today"))?.body.advices.find(
      (a) => a.kind === "personal",
    ) as GodAdvice;
    expect(advice).toMatchObject({ kind: "personal", from: "satellite" });
    const before = (await s?.core.topics.list("me"))?.topics.length;
    // Pressing «Raccontami» only invites: nothing is created.
    const r = await s?.api<AdviceAnswerResult>("POST", `/api/god/advice/${advice.id}/answer`, {
      index: 0,
    });
    expect(r?.body.open).toMatchObject({ kind: "invite", from: "satellite" });
    expect((await s?.core.topics.list("me"))?.topics).toHaveLength(before ?? 0);
    expect(await s?.core.chatAgentIdOf("me")).toBeNull();
    // The person writes: a Chat conversation is born, never a topic.
    const sent = await s?.api<{ sessionId: string }>("POST", `/api/god/advice/${advice.id}/reply`, {
      text: "Un po' di ansia, ma ce la faccio",
    });
    expect(sent?.status).toBe(200);
    const sessionId = sent?.body.sessionId as string;
    await new Promise((r) => setTimeout(r, 100));
    expect((await s?.core.topics.list("me"))?.topics).toHaveLength(before ?? 0);
    const chatId = await s?.core.chatAgentIdOf("me");
    expect(chatId).toBeTruthy();
    const events = (await s?.core.store.list({ sessionId })) ?? [];
    const said = events.filter((e) => e.type === "message.user" || e.type === "message.assistant");
    expect(said.map((e) => e.type)).toEqual([
      "message.assistant",
      "message.user",
      "message.assistant",
    ]);
    const first = said[0];
    expect(first?.type === "message.assistant" && first.payload.provider).toBe("satellite");
    expect(JSON.stringify(first?.payload)).toContain("La demo per Marco è domani");
    expect(said[0]?.agentId).toBe(chatId);
    // The Chat's agent saw Satellite's words in its history, then the person's.
    const turn = asked.filter((q) => !isRound(q)).at(-1);
    expect(JSON.stringify(turn?.messages)).toContain("La demo per Marco è domani");
    expect(turn ? lastUserText(turn) : "").toContain("Un po' di ansia");
    // The contact remembers it, the reply is idempotent, and a notification tap finds the chat.
    const again = await s?.api<{ sessionId: string }>(
      "POST",
      `/api/god/advice/${advice.id}/reply`,
      { text: "ancora" },
    );
    expect(again?.body.sessionId).toBe(sessionId);
    const one = await s?.api<GodAdvice>("GET", `/api/god/advice/${advice.id}`);
    expect(one?.body).toMatchObject({ chatId: sessionId, status: "accepted" });
    const reopened = await s?.api<AdviceAnswerResult>(
      "POST",
      `/api/god/advice/${advice.id}/answer`,
      { index: 0 },
    );
    expect(reopened?.status).toBe(409);
    // Unknown advice: nothing made.
    expect((await s?.api("POST", "/api/god/advice/adv_nope/reply", { text: "ciao" }))?.status).toBe(
      404,
    );
  });

  it("«Prova adesso»: POST /api/god/try sends a word of Satellite now, whatever the schedule", async () => {
    await setup((req) => (isRound(req) ? personal : "ok"));
    await s?.core.sharedMemory.add("me", "Ama il tè", { by: "human" });
    const heard: GodNudge[] = [];
    s?.core.onNudge((_o, n) => heard.push(n));
    expect((await s?.api("POST", "/api/god/try", { kind: "nope" }))?.status).toBe(400);
    const r = await s?.api<{ sent: boolean; reason: string; from?: string }>(
      "POST",
      "/api/god/try",
      { kind: "personal" },
    );
    expect(r?.status).toBe(200);
    expect(r?.body).toMatchObject({ sent: true, reason: "try", from: "satellite" });
    expect(heard[0]).toMatchObject({ contact: "personal", from: "satellite", explicit: true });
    const rounds = await s?.core.store.list({ types: ["god.round"] });
    expect(rounds?.at(-1)?.payload).toMatchObject({ why: "try", reason: "try" });
    // Work with nothing of work to say: silent, and it says why.
    const w = await s?.api<{ sent: boolean; reason: string }>("POST", "/api/god/try", {
      kind: "work",
    });
    expect(w?.body).toEqual({ sent: false, reason: "nothing_to_say" });
  });

  it("work stays God's: its own name on the notification, and no reply door to a chat", async () => {
    await setup((req) => (isRound(req) ? workContact : "ok"));
    const pushed: string[] = [];
    const nudge = s?.core.push.nudge.bind(s.core.push);
    if (s)
      s.core.push.nudge = (o, n, godName) => {
        pushed.push(`${godName}:${n.from ?? "-"}:${n.contact ?? "-"}`);
        return nudge?.(o, n, godName);
      };
    await s?.core.godRound.addReminder("me", "Chiama Anna", morning() - 3_600_000);
    const out = await s?.core.godRound.tick("me", morning());
    expect(out?.kind).toBe("advice");
    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toMatch(/^[^:]+:-:-$/);
    expect(pushed[0]).not.toContain("Satellite");
    if (out?.kind !== "advice") return;
    expect(out.advice.from).toBeUndefined();
    const r = await s?.api("POST", `/api/god/advice/${out.advice.id}/reply`, { text: "x" });
    expect(r?.status).toBe(400);
  });
});
