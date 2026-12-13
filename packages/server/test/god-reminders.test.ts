// The person's reminders and God's reply hours (p3.17.0, P.6): when a reminder comes (outside the
// day's cap, never in the quiet hours unless the person named that hour), «Done» and the snoozes,
// the list with edit and delete, and the morning round moved toward the hour the person answers. A fake host and a fake clock: no model, no chat, no mail.
import type { EventBody, GodAdvice, GodNudge, NoticeSettings } from "@redgiant/protocol";
import { DEFAULT_NOTICE_SETTINGS } from "@redgiant/protocol";
import { beforeEach, describe, expect, it } from "vitest";
import type { GodInputs } from "../src/god-facts.js";
import {
  answerMinutes,
  GodAdviceError,
  GodRound,
  type RoundHost,
  reminderVerdict,
  snoozeAt,
} from "../src/god-round.js";
import { migratePlatform } from "../src/platform.js";
import { memoryDb } from "./pglite.js";

const H = 3_600_000;
const DAY = 24 * H;
const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 14);
const at = (day: number, hour: number, min = 0) => T0 + day * DAY + hour * H + min * MIN;
const quietDefault = DEFAULT_NOTICE_SETTINGS.quiet; // 21:00 - 09:00

const empty: GodInputs = {
  topics: [],
  agents: [],
  failedTurns: [],
  requests: [],
  failedRuns: [],
  doneTasks: [],
  calendar: null,
  mail: null,
  margin: null,
  update: null,
  reminders: [],
};

describe("when a reminder comes (pure)", () => {
  const due = (dueAt: number, explicitTime?: boolean) => ({
    dueAt,
    ...(explicitTime && { explicitTime }),
  });
  it("not before its time; in the quiet hours only when the person named that hour", () => {
    const table: [number, boolean | undefined, number, "fire" | "wait"][] = [
      [at(0, 10), false, at(0, 9, 59), "wait"],
      [at(0, 10), false, at(0, 10), "fire"],
      [at(0, 10), false, at(0, 15), "fire"],
      // Quiet hours 21:00-09:00: a plain reminder waits for the morning...
      [at(0, 22), false, at(0, 22), "wait"],
      [at(0, 22), false, at(1, 8, 59), "wait"],
      [at(0, 22), false, at(1, 9), "fire"],
      // ...an hour the person named is theirs: it comes at that hour.
      [at(0, 22), true, at(0, 22), "fire"],
      [at(1, 6), true, at(1, 6), "fire"],
    ];
    for (const [dueAt, explicit, now, want] of table)
      expect(
        reminderVerdict(due(dueAt, explicit), now, 0, quietDefault),
        `${new Date(dueAt).toISOString()} at ${new Date(now).toISOString()}`,
      ).toBe(want);
  });
  it("never twice, never closed ones; the person's clock decides the quiet", () => {
    expect(
      reminderVerdict({ dueAt: at(0, 10), firedAt: at(0, 10) }, at(0, 11), 0, quietDefault),
    ).toBe("wait");
    expect(
      reminderVerdict({ dueAt: at(0, 10), closedAt: at(0, 10) }, at(0, 11), 0, quietDefault),
    ).toBe("wait");
    // 20:30 UTC is 21:30 in Rome (winter): quiet there, not in London.
    expect(reminderVerdict(due(at(0, 20)), at(0, 20, 30), 60, quietDefault)).toBe("wait");
    expect(reminderVerdict(due(at(0, 20)), at(0, 20, 30), 0, quietDefault)).toBe("fire");
    expect(reminderVerdict(due(at(0, 20)), at(0, 20, 30), 60, { ...quietDefault, on: false })).toBe(
      "fire",
    );
  });
  it("snoozes: ten minutes, an hour, tomorrow morning on the person's clock", () => {
    expect(snoozeAt("10m", at(0, 12), 0)).toBe(at(0, 12, 10));
    expect(snoozeAt("1h", at(0, 12), 0)).toBe(at(0, 13));
    expect(snoozeAt("tomorrow", at(0, 12), 0)).toBe(at(1, 9));
    // 23:30 UTC is already the next day in Rome: tomorrow is the day after, at 09:00 there (08:00 UTC).
    expect(snoozeAt("tomorrow", at(0, 23, 30), 60)).toBe(at(2, 8));
  });
  it("the answers' hours: only answered ones of the last 30 days, on the person's clock", () => {
    const adv = (status: GodAdvice["status"], answeredAt?: number): GodAdvice => ({
      id: "a",
      at: new Date(T0).toISOString(),
      kind: "change",
      title: "t",
      text: "x",
      actions: [],
      subject: "s",
      status,
      ...(answeredAt && { answeredAt: new Date(answeredAt).toISOString() }),
      delivered: [],
    });
    const now = at(40, 12);
    expect(
      answerMinutes(
        [
          adv("accepted", at(39, 9, 40)),
          adv("dismissed", at(38, 10)),
          adv("snoozed", at(37, 8, 30)),
          adv("ignored", at(36, 12)),
          adv("open"),
          adv("accepted", at(5, 9)), // older than 30 days
        ],
        now,
        60,
      ),
    ).toEqual([10 * 60 + 40, 11 * 60, 9 * 60 + 30]);
  });
});

describe("the service (fake clock, fake host)", () => {
  let clock: number;
  let quiet: NoticeSettings["quiet"];
  let delivered: { advice: GodAdvice; explicit: boolean | undefined }[];
  let logged: EventBody[];
  let changed: GodAdvice[];
  let round: GodRound;
  let db: Awaited<ReturnType<typeof memoryDb>>["db"];

  beforeEach(async () => {
    ({ db } = await memoryDb());
    await migratePlatform(db);
    clock = at(0, 8);
    quiet = quietDefault;
    delivered = [];
    logged = [];
    changed = [];
    const host: RoundHost = {
      db,
      godName: () => "God",
      language: () => "it",
      quiet: async () => quiet,
      inputs: async () => ({ ...empty }),
      models: async () => [],
      ask: async () => {
        throw new Error("no model in this test");
      },
      marginRuleHolds: async () => false,
      deliver: (_o, advice, _god, o) => {
        delivered.push({ advice, explicit: o?.explicit });
        return ["page", "push"];
      },
      changed: (_o, a) => {
        changed.push(a);
      },
      log: async (_o, b) => {
        logged.push(b);
      },
      remindOrchestrator: async () => {},
      resumeOrchestrator: async () => {},
      stopOrchestrator: async () => {},
      fallback: async () => null as unknown as GodNudge,
    };
    round = new GodRound({ ...host, now: () => clock, offsetMin: () => 0 });
  });

  const view = () => round.reminderViews("o");

  it("a reminder comes at its time as a contact of its own, with Done and the three snoozes", async () => {
    await round.addReminder("o", "Chiama Anna", at(0, 10), { explicitTime: true, via: "tool" });
    expect(await view()).toMatchObject([
      { text: "Chiama Anna", state: "waiting", explicitTime: true },
    ]);
    await round.deliverReminders("o", at(0, 9, 59));
    expect(delivered).toHaveLength(0);
    clock = at(0, 10, 1);
    expect(await round.deliverReminders("o")).toBe(1);
    const a = delivered[0]?.advice;
    expect(a).toMatchObject({
      kind: "reminder",
      title: "Promemoria",
      text: "Chiama Anna",
      status: "open",
    });
    expect(a?.actions.map((x) => x.label)).toEqual([
      "Fatto",
      "Tra 10 minuti",
      "Tra un'ora",
      "Domani",
    ]);
    expect(await view()).toMatchObject([{ state: "fired" }]);
    // Once only.
    await round.deliverReminders("o", at(0, 10, 5));
    expect(delivered).toHaveLength(1);
    // The log knows it happened, never the words.
    const events = logged.filter((b) => b.type === "god.reminder");
    expect(events.map((e) => (e.payload as { what: string }).what)).toEqual(["set", "fired"]);
    expect(JSON.stringify(logged.filter((b) => b.type === "god.reminder"))).not.toContain("Anna");
  });

  it("is outside the day's cap: the cap does not count it, and it does not use a contact", async () => {
    await round.setSettings("o", { ...(await round.settings("o")), maxPerDay: 1 });
    await round.addReminder("o", "Uno", at(0, 10), { via: "tool" });
    await round.addReminder("o", "Due", at(0, 11), { via: "tool" });
    clock = at(0, 12);
    expect(await round.deliverReminders("o")).toBe(2);
    expect((await round.stats("o")).contactsToday).toBe(0);
    expect((await round.state("o")).contacts).toEqual([]);
  });

  it("waits out the quiet hours, unless the person named that hour (then explicit goes with it)", async () => {
    await round.addReminder("o", "Plain", at(0, 22), { via: "tool" });
    await round.addReminder("o", "Named", at(0, 22, 30), { explicitTime: true, via: "tool" });
    clock = at(0, 23);
    expect(await round.deliverReminders("o")).toBe(1);
    expect(delivered.map((d) => [d.advice.text, d.explicit])).toEqual([["Named", true]]);
    clock = at(1, 8, 59);
    expect(await round.deliverReminders("o")).toBe(0);
    clock = at(1, 9);
    expect(await round.deliverReminders("o")).toBe(1);
    expect(delivered.at(-1)?.advice.text).toBe("Plain");
    expect(delivered.at(-1)?.explicit).toBe(false);
  });

  it("comes with the clock's tick even when the round is off (the person asked for it)", async () => {
    await round.setSettings("o", { ...(await round.settings("o")), on: false, maxPerDay: 0 });
    await round.addReminder("o", "Comunque", at(0, 10), { via: "tool" });
    clock = at(0, 10);
    await round.tick("o");
    expect(delivered.map((d) => d.advice.text)).toEqual(["Comunque"]);
  });

  it("«Fatto» closes it and the contact; it is not a fact for the round any more", async () => {
    const r = await round.addReminder("o", "Fai X", at(0, 10), { via: "tool" });
    clock = at(0, 10);
    await round.deliverReminders("o");
    const a = delivered[0]?.advice as GodAdvice;
    await round.answer("o", a.id, 0);
    expect(await view()).toEqual([]);
    expect((await round.advices("o")).find((x) => x.id === a.id)?.status).toBe("accepted");
    expect((await round.reminders("o")).find((x) => x.id === r.id)?.closedAt).toBeTypeOf("number");
    expect((await round.today("o")).advices).toEqual([]);
  });

  it("snoozes come back: 10 minutes, an hour, tomorrow morning (quiet does not hold the first two)", async () => {
    await round.addReminder("o", "Snooze", at(0, 10), { via: "tool" });
    clock = at(0, 10);
    await round.deliverReminders("o");
    await round.answer("o", (delivered[0] as { advice: GodAdvice }).advice.id, 1); // 10 minutes
    expect(await view()).toMatchObject([
      { state: "waiting", dueAt: new Date(at(0, 10, 10)).toISOString(), explicitTime: true },
    ]);
    clock = at(0, 10, 9);
    await round.deliverReminders("o");
    expect(delivered).toHaveLength(1);
    clock = at(0, 10, 10);
    await round.deliverReminders("o");
    expect(delivered).toHaveLength(2);
    // An hour, from the second contact.
    await round.answer("o", (delivered[1] as { advice: GodAdvice }).advice.id, 2);
    expect((await view())[0]?.dueAt).toBe(new Date(at(0, 11, 10)).toISOString());
    clock = at(0, 11, 10);
    await round.deliverReminders("o");
    // Tomorrow: the morning of the next day, not an hour the person named.
    await round.answer("o", (delivered[2] as { advice: GodAdvice }).advice.id, 3);
    expect(await view()).toMatchObject([
      { dueAt: new Date(at(1, 9)).toISOString(), explicitTime: false },
    ]);
    // Each answer told the open pages.
    expect(changed.length).toBeGreaterThanOrEqual(3);
  });

  it("the list: edit the words and the time, delete; a missing one is a 404", async () => {
    const r = await round.addReminder("o", "Vecchio", at(0, 10), { via: "page" });
    await round.editReminder("o", r.id, { text: "Nuovo", dueAt: at(0, 15), explicitTime: true });
    expect(await view()).toMatchObject([
      { text: "Nuovo", dueAt: new Date(at(0, 15)).toISOString() },
    ]);
    expect((await round.today("o")).reminders).toHaveLength(1);
    await round.deleteReminder("o", r.id);
    expect(await view()).toEqual([]);
    await expect(round.deleteReminder("o", r.id)).rejects.toBeInstanceOf(GodAdviceError);
    await expect(round.editReminder("o", "nope", { text: "x" })).rejects.toMatchObject({
      status: 404,
    });
    await expect(round.addReminder("o", "  ", at(0, 10))).rejects.toMatchObject({ status: 400 });
  });

  it("moving a fired reminder to a later time makes it wait again and closes its contact", async () => {
    const r = await round.addReminder("o", "X", at(0, 10), { via: "page" });
    clock = at(0, 10);
    await round.deliverReminders("o");
    await round.editReminder("o", r.id, { dueAt: at(0, 12), explicitTime: true });
    expect(await view()).toMatchObject([{ state: "waiting" }]);
    expect((await round.today("o")).advices).toEqual([]);
    clock = at(0, 12);
    await round.deliverReminders("o");
    expect(delivered).toHaveLength(2);
  });

  it("the morning round moves toward the hour the person answers, within an hour", async () => {
    const saved = Array.from({ length: 6 }, (_, i) => ({
      id: `a${i}`,
      at: new Date(at(i - 7, 9)).toISOString(),
      kind: "change",
      title: "t",
      text: "x",
      actions: [],
      subject: `s${i}`,
      status: "accepted",
      answeredAt: new Date(at(i - 7, 9, 40)).toISOString(),
      delivered: [],
    }));
    await db.query(
      "INSERT INTO rg_settings (owner_id, key, value) VALUES ($1, 'god_advices', $2)",
      ["o", JSON.stringify(saved)],
    );
    expect(await round.hoursView("o")).toMatchObject({
      chosen: "09:00",
      effective: "09:40",
      median: "09:40",
      answers: 6,
    });
    // The morning round does not start at 09:00 now.
    clock = at(0, 9, 10);
    expect(await round.tick("o")).toBeNull();
    expect((await round.state("o")).morningDay).toBeNull();
    clock = at(0, 9, 40);
    await round.tick("o");
    expect((await round.state("o")).morningDay).toBe("2026-12-14");
    // The person keeps the exact time: back to 09:00.
    await round.setHoursSettings("o", { follow: false });
    expect(await round.hoursView("o")).toMatchObject({
      effective: "09:00",
      median: "09:40",
      follow: false,
    });
  });
});
