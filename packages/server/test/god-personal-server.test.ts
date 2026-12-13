// God's memory of the person and its personal words on a real server (p3.17.0, P.7-P.8): the
// page's routes (dated facts, groups, «forget everything about…»), the personal contact reaching
// the devices under its own switch, and the person's answer carrying what God said into a topic
// that is born only then. PGlite + FakeProvider: no real model.
import type {
  GodAdvice,
  GodNudge,
  GodToday,
  PushNotice,
  SharedMemoryEntry,
  SharedMemoryView,
} from "@redgiant/protocol";
import { DEFAULT_NOTICE_SETTINGS, noticeVerdict, pushFor } from "@redgiant/protocol";
import type { CompletionRequest } from "@redgiant/providers";
import { afterEach, describe, expect, it } from "vitest";
import { startServer } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
afterEach(async () => {
  await s?.close();
  s = undefined;
});

/** A morning by the person's clock, whatever the server's zone. */
const morning = () =>
  Date.UTC(2026, 11, 14, 10) + new Date(Date.UTC(2026, 11, 14)).getTimezoneOffset() * 60_000;

const personal = JSON.stringify({
  contact: {
    kind: "personal",
    hook: "m1",
    title: "Marco",
    text: "La demo per Marco è domani: come ti senti?",
    actions: [{ kind: "open_topic", label: "Raccontami", target: "" }],
  },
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
    const nudges: GodNudge[] = [];
    s?.core.onNudge((_o, n) => nudges.push(n));
    const topicsBefore = (await s?.core.topics.list("me"))?.topics.length;
    // The round's local day is the machine's: use the date of the morning in that zone.
    const out = await s?.core.godRound.tick("me", morning());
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
    expect(today?.advices[0]).toMatchObject({ kind: "personal", subject: "personal" });
  });

  it("the answer opens a topic only when written, and God knows what it said", async () => {
    const asked = await setup((req) => (isRound(req) ? personal : "Che bello, in bocca al lupo!"));
    await s?.core.sharedMemory.add(
      "me",
      "La demo per Marco è giovedì",
      { by: "human" },
      { on: "2026-12-15" },
    );
    await s?.core.godRound.tick("me", morning());
    const advice = (await s?.api<GodToday>("GET", "/api/god/today"))?.body.advices[0] as GodAdvice;
    const before = (await s?.core.topics.list("me"))?.topics.length;
    // Pressing «Raccontami» only invites.
    const r = await s?.api("POST", `/api/god/advice/${advice.id}/answer`, { index: 0 });
    expect(r?.status).toBe(200);
    expect((await s?.core.topics.list("me"))?.topics).toHaveLength(before ?? 0);
    // The person writes: the topic is born, and God sees its own words with the answer.
    const sent = await s?.api<{ sessionId: string }>("POST", "/api/god/messages", {
      text: "Un po' di ansia, ma ce la faccio",
      adviceId: advice.id,
    });
    expect(sent?.status).toBe(202);
    await new Promise((r) => setTimeout(r, 50));
    await s?.core.topics.list("me");
    const turn = asked.filter((q) => !isRound(q)).at(-1);
    const seen = turn ? lastUserText(turn) : "";
    expect(seen).toContain("Un po' di ansia");
    expect(seen).toContain('<god_said kind="personal">');
    expect(seen).toContain("La demo per Marco è domani");
    // An unknown advice id adds nothing and breaks nothing.
    const other = await s?.api("POST", "/api/god/messages", { text: "ciao", adviceId: "adv_nope" });
    expect(other?.status).toBe(202);
  });
});
