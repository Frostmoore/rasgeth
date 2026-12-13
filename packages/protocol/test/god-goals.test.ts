// God's goals (p3.17.1, P.10): progress from the real work, the person's words for a day and a
// rhythm, when a check-in comes, how direct its words are, and the goals rebuilt from the log.
import { describe, expect, it } from "vitest";
import {
  checkinVerdict,
  checkinWords,
  doItAllowed,
  type GoalEventRow,
  type GoalWork,
  goalProgress,
  insistLevel,
  nextCheckinAt,
  parseGoalDue,
  parseRhythm,
  rebuildGoals,
  rhythmLabel,
} from "../src/index.js";
import { DEFAULT_NOTICE_SETTINGS } from "../src/notices.js";

const H = 3_600_000;
const DAY = 24 * H;
// Wednesday 16 December 2026, noon UTC; the person's clock is UTC+1 (winter).
const NOW = Date.UTC(2026, 11, 16, 12);
const rome = () => 60;
const quiet = DEFAULT_NOTICE_SETTINGS.quiet;

describe("a goal's progress, read from the work (table)", () => {
  const work = (w: Partial<GoalWork>): GoalWork => ({
    linked: 1,
    closed: 0,
    open: 0,
    lastActivityAt: null,
    ...w,
  });
  const table: [string, GoalWork, number | undefined, Record<string, unknown>][] = [
    ["nothing linked", work({ linked: 0 }), undefined, { state: "unlinked", percent: null }],
    ["linked but no work seen", work({}), undefined, { state: "no_tasks", percent: null }],
    [
      "two of four closed, moving",
      work({ closed: 2, open: 2, lastActivityAt: NOW - DAY }),
      undefined,
      { state: "moving", percent: 50, quietDays: 1 },
    ],
    [
      "standing still for five days",
      work({ closed: 1, open: 3, lastActivityAt: NOW - 5 * DAY }),
      undefined,
      { state: "still", percent: 25, quietDays: 5 },
    ],
    [
      "all closed",
      work({ closed: 4, open: 0, lastActivityAt: NOW - 9 * DAY }),
      undefined,
      { state: "complete", percent: 100 },
    ],
    [
      "activity but no tasks yet, recent",
      work({ lastActivityAt: NOW - H }),
      undefined,
      { state: "moving", percent: null },
    ],
    [
      "due in 15 days",
      work({ closed: 1, open: 1, lastActivityAt: NOW }),
      NOW + 15 * DAY,
      { daysLeft: 15, overdue: false },
    ],
    [
      "due day passed and unfinished",
      work({ closed: 1, open: 1, lastActivityAt: NOW }),
      NOW - 2 * DAY,
      { daysLeft: -2, overdue: true },
    ],
    [
      "due day passed but complete",
      work({ closed: 2, open: 0, lastActivityAt: NOW }),
      NOW - 2 * DAY,
      { overdue: false },
    ],
  ];
  for (const [name, w, dueAt, want] of table)
    it(name, () => expect(goalProgress(w, { dueAt }, NOW)).toMatchObject(want));
  it("the due day counts on the person's clock", () => {
    // 23:30 UTC on the 16th is already the 17th in a +60 zone.
    const late = Date.UTC(2026, 11, 16, 23, 30);
    expect(goalProgress(work({}), { dueAt: Date.UTC(2026, 11, 17, 12) }, late, 60).daysLeft).toBe(
      0,
    );
    expect(goalProgress(work({}), { dueAt: Date.UTC(2026, 11, 17, 12) }, late, 0).daysLeft).toBe(1);
  });
});

describe("the person's words for a rhythm", () => {
  const table: [string, unknown][] = [
    ["ogni venerdì", { kind: "weekly", day: 5 }],
    ["every Friday", { kind: "weekly", day: 5 }],
    ["tutti i lunedì", { kind: "weekly", day: 1 }],
    ["ogni giorno", { kind: "days", n: 1 }],
    ["every 3 days", { kind: "days", n: 3 }],
    ["ogni tre giorni", { kind: "days", n: 3 }],
    ["every two weeks", { kind: "days", n: 14 }],
    ["ogni settimana", "ambiguous"],
    ["weekly", "ambiguous"],
    ["whenever", "unparsed"],
    ["every 200 days", "unparsed"],
  ];
  for (const [text, want] of table)
    it(text, () => {
      const r = parseRhythm(text);
      if (typeof want === "string") expect(r).toMatchObject({ ok: false, reason: want });
      else expect(r).toEqual({ ok: true, rhythm: want });
    });
  it("says it back", () => {
    expect(rhythmLabel({ kind: "weekly", day: 5 }, "it")).toBe("ogni venerdì");
    expect(rhythmLabel({ kind: "days", n: 3 }, "en")).toBe("every 3 days");
    expect(rhythmLabel({ kind: "days", n: 1 }, "it")).toBe("ogni giorno");
  });
});

describe("the person's words for a due day (pure)", () => {
  const end = (y: number, mo: number, d: number) => Date.UTC(y, mo - 1, d, 22, 59); // 23:59 at +60
  it("the end of the month, the year, a weekday, a date", () => {
    expect(parseGoalDue("entro fine mese", NOW, rome)).toEqual({ ok: true, at: end(2026, 12, 31) });
    expect(parseGoalDue("by the end of the month", NOW, rome)).toEqual({
      ok: true,
      at: end(2026, 12, 31),
    });
    expect(parseGoalDue("fine anno", NOW, rome)).toEqual({ ok: true, at: end(2026, 12, 31) });
    expect(parseGoalDue("entro venerdì", NOW, rome)).toEqual({ ok: true, at: end(2026, 12, 18) });
    expect(parseGoalDue("2026-12-24", NOW, rome)).toEqual({ ok: true, at: end(2026, 12, 24) });
  });
  it("never guesses; the past is refused", () => {
    expect(parseGoalDue("ieri", NOW, rome)).toMatchObject({ ok: false });
    expect(parseGoalDue("boh", NOW, rome)).toMatchObject({ ok: false, reason: "unparsed" });
  });
});

describe("when a check-in comes (pure)", () => {
  it("the next one: a weekday at 10:00 on the person's clock, or N days on", () => {
    // Wednesday: the next Friday is the 18th, 10:00 at +60 is 09:00 UTC.
    expect(nextCheckinAt({ kind: "weekly", day: 5 }, NOW, rome)).toBe(Date.UTC(2026, 11, 18, 9));
    // The same weekday: a week on, never today.
    expect(nextCheckinAt({ kind: "weekly", day: 3 }, NOW, rome)).toBe(Date.UTC(2026, 11, 23, 9));
    expect(nextCheckinAt({ kind: "days", n: 3 }, NOW, rome)).toBe(Date.UTC(2026, 11, 19, 9));
    // Daylight saving is the person's zone's: 10:00 at +120 is 08:00 UTC.
    expect(nextCheckinAt({ kind: "days", n: 1 }, NOW, () => 120)).toBe(Date.UTC(2026, 11, 17, 8));
  });
  it("fires at its time outside the quiet hours; never closed, never early", () => {
    const g = { nextCheckinAt: Date.UTC(2026, 11, 18, 9) };
    const at = (h: number, m = 0) => Date.UTC(2026, 11, 18, h, m);
    expect(checkinVerdict(g, at(8, 59), 60, quiet)).toBe("wait");
    expect(checkinVerdict(g, at(9), 60, quiet)).toBe("fire");
    // 20:30 UTC is 21:30 there: quiet.
    expect(checkinVerdict(g, at(20, 30), 60, quiet)).toBe("wait");
    expect(checkinVerdict(g, at(20, 30), 0, quiet)).toBe("fire");
    expect(checkinVerdict({ ...g, closedAt: 1 }, at(9), 60, quiet)).toBe("wait");
    expect(checkinVerdict({}, at(9), 60, quiet)).toBe("wait");
  });
});

describe("insistence grows in words, never in rhythm (pure)", () => {
  const prog = (state: "moving" | "still" | "unlinked" | "complete") => ({ state });
  it("direct only after two missed check-ins and only when it stands still", () => {
    expect(insistLevel(0, prog("still"))).toBe("normal");
    expect(insistLevel(1, prog("still"))).toBe("normal");
    expect(insistLevel(2, prog("still"))).toBe("direct");
    expect(insistLevel(5, prog("unlinked"))).toBe("direct");
    expect(insistLevel(5, prog("moving"))).toBe("normal");
    expect(insistLevel(5, prog("complete"))).toBe("normal");
  });
  it("the words: facts first, then the question; the direct one names the stillness and offers a way out", () => {
    const p = goalProgress(
      { linked: 1, closed: 1, open: 3, lastActivityAt: NOW - 6 * DAY },
      { dueAt: NOW + 4 * DAY },
      NOW,
    );
    const normal = checkinWords({ title: "Sito" }, p, "normal", "it");
    expect(normal.title).toBe("A che punto siamo: Sito");
    expect(normal.text).toContain("1 compiti chiusi su 4 (25%)");
    expect(normal.text).toContain("fermo da 6 giorni");
    expect(normal.text).toContain("Vuoi che ne parliamo?");
    const direct = checkinWords({ title: "Sito" }, p, "direct", "it");
    expect(direct.title).toBe("Obiettivo fermo: Sito");
    expect(direct.text).toContain("riprenderlo, spostarlo o chiuderlo");
    // Never guilt: no blame words in either.
    for (const w of [normal.text, direct.text]) expect(w).not.toMatch(/colpa|deluso|vergogna/i);
    expect(checkinWords({ title: "Site" }, p, "direct", "en").text).toContain(
      "pick it up, put it off or close it",
    );
  });
});

describe("«Fallo tu» is offered only where it makes sense (pure)", () => {
  const act = (...kinds: string[]) => kinds.map((kind) => ({ kind }) as { kind: never });
  it("work advice and goal check-ins; never a personal word, a reminder, the fixed sentence or a mail", () => {
    expect(doItAllowed({ kind: "change", actions: act("open_topic") })).toBe(true);
    expect(doItAllowed({ kind: "morning", actions: act("open_topic") })).toBe(true);
    expect(doItAllowed({ kind: "goal", actions: act("goal_look") })).toBe(true);
    expect(doItAllowed({ kind: "personal", from: "satellite", actions: act("open_topic") })).toBe(
      false,
    );
    expect(doItAllowed({ kind: "change", from: "satellite", actions: act("open_topic") })).toBe(
      false,
    );
    expect(doItAllowed({ kind: "reminder", actions: act("reminder_done") })).toBe(false);
    expect(doItAllowed({ kind: "fallback", actions: [] })).toBe(false);
    expect(doItAllowed({ kind: "change", actions: act("mail_reply", "mail_archive") })).toBe(false);
  });
});

describe("goals rebuilt from the log (pure)", () => {
  const at = (n: number) => NOW + n * H;
  const rows: GoalEventRow[] = [
    {
      type: "goal.set",
      ts: at(0),
      payload: {
        goalId: "g1",
        title: "Sito",
        dueAt: new Date(at(100)).toISOString(),
        rhythm: { kind: "weekly", day: 5 },
        links: { topics: ["t1"], projects: [], tasks: [] },
        nextCheckinAt: new Date(at(50)).toISOString(),
        via: "tool",
      },
    },
    {
      type: "goal.set",
      ts: at(1),
      payload: {
        goalId: "g2",
        title: "Corso",
        links: { topics: [], projects: [], tasks: [] },
        via: "page",
      },
    },
    {
      type: "goal.checkin",
      ts: at(50),
      payload: {
        goalId: "g1",
        adviceId: "adv_1",
        missed: 0,
        level: "normal",
        percent: 25,
        nextCheckinAt: new Date(at(218)).toISOString(),
      },
    },
    {
      type: "goal.checkin",
      ts: at(218),
      payload: { goalId: "g1", adviceId: "adv_2", missed: 1, level: "normal", percent: 25 },
    },
    {
      type: "goal.updated",
      ts: at(219),
      payload: {
        goalId: "g1",
        title: "Sito nuovo",
        dueAt: null,
        missed: 0,
        topicId: "t9",
        links: { topics: ["t1", "t9"], projects: [], tasks: [] },
        via: "page",
      },
    },
    { type: "goal.closed", ts: at(300), payload: { goalId: "g2", how: "done" } },
    { type: "goal.updated", ts: at(301), payload: { goalId: "nope", title: "x", via: "page" } },
    { type: "goal.set", ts: at(302), payload: { broken: true } },
  ];
  it("title, due day, rhythm, links, the misses, the last check-in, the topic, and what closed", () => {
    const [g1, g2, ...rest] = rebuildGoals(rows);
    expect(rest).toEqual([]);
    expect(g1).toMatchObject({
      id: "g1",
      title: "Sito nuovo",
      rhythm: { kind: "weekly", day: 5 },
      links: { topics: ["t1", "t9"] },
      missed: 0,
      adviceId: "adv_2",
      lastCheckinAt: at(218),
      topicId: "t9",
    });
    expect(g1?.dueAt).toBeUndefined();
    expect(g1?.nextCheckinAt).toBeUndefined();
    expect(g2).toMatchObject({ id: "g2", closedAt: at(300), how: "done", missed: 0 });
  });
  it("two unanswered check-ins make two misses", () => {
    const [g] = rebuildGoals(rows.slice(0, 4));
    expect(g?.missed).toBe(2);
    expect(g?.nextCheckinAt).toBeUndefined();
  });
});
