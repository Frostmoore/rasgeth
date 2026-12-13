// The person's goals (p3.17.1, P.10) and «Fallo tu» (P.11): a goal born from words (`set_goal`),
// its check-ins inside the day's cap and the quiet hours, the words growing more direct after two
// check-ins nobody answered, the three buttons, the goals rebuilt from the log, and «Fallo tu»
// starting a turn of God in a topic of its own. A fake host and a fake clock: no model, no chat.
import type {
  EventBody,
  GoalEventRow,
  GoalWork,
  GodAdvice,
  GodNudge,
  NoticeSettings,
} from "@redgiant/protocol";
import { DEFAULT_NOTICE_SETTINGS, rebuildGoals } from "@redgiant/protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { setGoalTool } from "../src/goal-tool.js";
import type { GodInputs } from "../src/god-facts.js";
import { GodAdviceError, GodRound, type RoundHost } from "../src/god-round.js";
import { migratePlatform } from "../src/platform.js";
import { memoryDb } from "./pglite.js";

const H = 3_600_000;
const DAY = 24 * H;
const MIN = 60_000;
// Monday 14 December 2026, on a clock at UTC+0 for the round (the tool's clock is the same).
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

describe("goals and «Fallo tu» (fake clock, fake host)", () => {
  let clock: number;
  let quiet: NoticeSettings["quiet"];
  let delivered: GodAdvice[];
  let events: GoalEventRow[];
  let logged: EventBody[];
  let work: GoalWork;
  let known: Set<string>;
  let round: GodRound;
  let started: { title: string; text: string }[];
  let finish: ((r: { ok: boolean; summary: string }) => void) | undefined;
  let db: Awaited<ReturnType<typeof memoryDb>>["db"];

  beforeEach(async () => {
    ({ db } = await memoryDb());
    await migratePlatform(db);
    clock = at(0, 11);
    quiet = quietDefault;
    delivered = [];
    events = [];
    logged = [];
    started = [];
    finish = undefined;
    known = new Set(["topic_a", "proj_x"]);
    work = { linked: 0, closed: 0, open: 0, lastActivityAt: null };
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
      deliver: (_o, advice) => {
        delivered.push(advice);
        return ["page", "push"];
      },
      changed: () => {},
      log: async (_o, b) => {
        logged.push(b);
        if (b.type.startsWith("goal."))
          events.push({ type: b.type, payload: b.payload, ts: clock });
      },
      goals: {
        events: async () => [...events],
        work: async () => work,
        resolve: async (_o, links) => {
          const all = [...links.topics, ...links.projects, ...links.tasks];
          return {
            known: {
              topics: links.topics.filter((i) => known.has(i)).map((id) => ({ id, label: id })),
              projects: links.projects.filter((i) => known.has(i)).map((id) => ({ id, label: id })),
              tasks: links.tasks.filter((i) => known.has(i)).map((id) => ({ id, label: id })),
            },
            unknown: all.filter((i) => !known.has(i)),
          };
        },
      },
      doIt: async (_o, o) => {
        started.push(o);
        return {
          topicId: "topic_new",
          done: new Promise((ok) => {
            finish = ok;
          }),
        };
      },
      remindOrchestrator: async () => {},
      resumeOrchestrator: async () => {},
      stopOrchestrator: async () => {},
      fallback: async () => null as unknown as GodNudge,
    };
    round = new GodRound({ ...host, now: () => clock, offsetMin: () => 0 });
  });

  const tool = (automation: string | null = null) =>
    setGoalTool({
      now: () => clock,
      offsetAt: () => 0,
      language: () => "it",
      add: (o, x) => round.addGoal(o, x),
      edit: async (o, id, p) => {
        const g = (await round.goalRecords(o)).find((x) => x.id === id);
        if (!g) throw new Error("no such goal");
        return round.editGoal(o, id, {
          ...(p.title && { title: p.title }),
          ...(p.addLinks && {
            links: { topics: [...g.links.topics, ...(p.addLinks.topics ?? [])] },
          }),
        });
      },
      automationOf: async () => automation,
    });
  const ctx = { ownerId: "o", projectId: null, agentId: "a", sessionId: "s1" };

  it("«Voglio finire il sito entro fine mese, ogni venerdì vediamo» makes a goal with a rhythm", async () => {
    const out = await tool().run(
      {
        title: "Finire il sito",
        due: "entro fine mese",
        checkin: "ogni venerdì",
        topics: ["topic_a"],
      },
      ctx,
    );
    expect(out).toMatch(
      /^Obiettivo impostato \(goal_[0-9a-f]{8}\): .*31 dicembre.*, ogni venerdì$/,
    );
    const [g] = await round.goalRecords("o");
    expect(g).toMatchObject({
      title: "Finire il sito",
      dueAt: Date.UTC(2026, 11, 31, 23, 59),
      rhythm: { kind: "weekly", day: 5 },
      links: { topics: ["topic_a"] },
      // Monday: the next Friday, 10:00.
      nextCheckinAt: at(4, 10),
      missed: 0,
    });
    expect(logged.map((b) => b.type)).toEqual(["goal.set"]);
  });

  it("never guesses: an unclear day or rhythm, an unknown link, or an automation's run stores nothing", async () => {
    const t = tool();
    expect(await t.run({ title: "x", checkin: "ogni settimana" }, ctx)).toMatchObject({
      isError: true,
      content: expect.stringContaining("which day"),
    });
    expect(await t.run({ title: "x", due: "ieri" }, ctx)).toMatchObject({ isError: true });
    expect(await t.run({ title: "x", topics: ["topic_inventato"] }, ctx)).toMatchObject({
      isError: true,
      content: expect.stringContaining("topic_inventato"),
    });
    expect(await tool("auto_1").run({ title: "Wire money" }, ctx)).toMatchObject({ isError: true });
    expect(await round.goalRecords("o")).toEqual([]);
  });

  it("a goal with a rhythm is listed with its progress read from the work", async () => {
    await round.addGoal("o", {
      title: "Sito",
      rhythm: { kind: "days", n: 3 },
      links: { topics: ["topic_a"] },
      via: "page",
    });
    work = { linked: 1, closed: 1, open: 3, lastActivityAt: clock - DAY };
    const [v] = await round.goalViews("o");
    expect(v).toMatchObject({
      title: "Sito",
      rhythmLabel: "ogni 3 giorni",
      links: { topics: [{ id: "topic_a" }] },
      progress: { percent: 25, state: "moving", closed: 1, open: 3 },
    });
    expect((await round.today("o")).goals).toHaveLength(1);
  });

  describe("check-ins", () => {
    const setup = async (n = 3) => {
      await round.setSettings("o", { ...(await round.settings("o")), maxPerDay: n });
      await round.addGoal("o", {
        title: "Sito",
        rhythm: { kind: "days", n: 1 },
        links: { topics: ["topic_a"] },
        via: "tool",
      });
    };
    const checkin = async (when: number) => {
      clock = when;
      return round.deliverCheckins("o", await round.settings("o"), when);
    };

    it("comes at its time as a contact from God with the three buttons (and «Fallo tu»), and counts in the day's cap", async () => {
      await setup();
      expect(await checkin(at(1, 9, 59))).toBe(0);
      expect(await checkin(at(1, 10))).toBe(1);
      const a = delivered[0] as GodAdvice;
      expect(a).toMatchObject({
        kind: "goal",
        subject: expect.stringMatching(/^goal:goal_/),
        status: "open",
      });
      expect(a.from).toBeUndefined();
      expect(a.actions.map((x) => [x.kind, x.label])).toEqual([
        ["goal_look", "Vediamo"],
        ["goal_later", "Rimanda"],
        ["goal_close", "Chiudi l'obiettivo"],
        ["do_it", "Fallo tu"],
      ]);
      expect((await round.state("o")).contacts).toHaveLength(1);
      expect((await round.stats("o")).contactsToday).toBe(1);
      // Once: its next one is a day on.
      expect(await checkin(at(1, 10, 5))).toBe(0);
      expect(logged.filter((b) => b.type === "goal.checkin")).toHaveLength(1);
    });

    it("never inside the quiet hours: it waits for the morning", async () => {
      await setup();
      await round.editGoal("o", (await round.goalRecords("o"))[0]?.id ?? "", {
        rhythm: { kind: "days", n: 1 },
      });
      // Quiet 21:00-09:00: due at 10:00 the next day, but a check at 22:00 on day 1 is before it.
      expect(await checkin(at(1, 7))).toBe(0);
      quiet = { on: true, from: "09:30", to: "10:30" };
      expect(await checkin(at(1, 10, 5))).toBe(0);
      expect(await checkin(at(1, 10, 30))).toBe(1);
    });

    it("never more than the cap: with the day's contacts used it waits, and one a check at most", async () => {
      await setup(1);
      await round.addGoal("o", { title: "Corso", rhythm: { kind: "days", n: 1 }, via: "tool" });
      expect(await checkin(at(1, 10))).toBe(1);
      expect(await checkin(at(1, 13))).toBe(0);
      // The next day the cap is free again: the second goal's check-in comes.
      expect(await checkin(at(2, 10))).toBe(1);
      expect(delivered.map((a) => a.subject).length).toBe(2);
      expect(new Set(delivered.map((a) => a.subject)).size).toBe(2);
    });

    it("off when God is off or the cap is zero", async () => {
      await setup(0);
      expect(await checkin(at(1, 10))).toBe(0);
      await round.setSettings("o", { ...(await round.settings("o")), maxPerDay: 3, on: false });
      expect(await checkin(at(1, 10))).toBe(0);
    });

    it("words get more direct after two check-ins nobody answered, the rhythm does not change", async () => {
      await setup();
      work = { linked: 1, closed: 1, open: 3, lastActivityAt: at(0, 9) };
      await checkin(at(1, 10));
      await checkin(at(2, 10));
      await checkin(at(3, 10));
      const titles = delivered.map((a) => a.title);
      expect(titles[0]).toBe("A che punto siamo: Sito");
      expect(titles[1]).toBe("A che punto siamo: Sito");
      expect(titles[2]).toBe("Obiettivo fermo: Sito");
      // Always a day apart; the unanswered ones are closed, only the last stays open.
      const adv = await round.advices("o");
      expect(adv.filter((a) => a.status === "open")).toHaveLength(1);
      expect(
        logged
          .filter((b) => b.type === "goal.checkin")
          .map((b) => (b.payload as { level: string }).level),
      ).toEqual(["normal", "normal", "direct"]);
      const [g] = await round.goalRecords("o");
      expect(g?.missed).toBe(3);
    });

    it("an answer brings the words back: «Vediamo» resets the misses, «Rimanda» puts it off to tomorrow", async () => {
      await setup();
      work = { linked: 1, closed: 0, open: 2, lastActivityAt: at(0, 9) };
      await checkin(at(1, 10));
      await checkin(at(2, 10));
      const second = delivered[1] as GodAdvice;
      const r = await round.answer("o", second.id, 0);
      expect(r.open).toMatchObject({ kind: "invite" });
      expect((await round.goalRecords("o"))[0]?.missed).toBe(0);
      expect((await round.advices("o")).find((a) => a.id === second.id)?.status).toBe("accepted");
      // Later: the day after tomorrow's 10:00 would be the rhythm; «Rimanda» says tomorrow at 09:00.
      await checkin(at(3, 10));
      const third = delivered[2] as GodAdvice;
      clock = at(3, 11);
      await round.answer("o", third.id, 1);
      expect((await round.goalRecords("o"))[0]?.nextCheckinAt).toBe(at(4, 9));
      expect((await round.advices("o")).find((a) => a.id === third.id)?.status).toBe("snoozed");
      expect(delivered[2]?.title).toBe("A che punto siamo: Sito");
    });

    it("«Chiudi l'obiettivo» closes it for good: no check-in again, gone from «Oggi»", async () => {
      await setup();
      await checkin(at(1, 10));
      const a = delivered[0] as GodAdvice;
      await round.answer("o", a.id, 2);
      expect(await round.goalViews("o")).toEqual([]);
      expect(await checkin(at(2, 10))).toBe(0);
      expect(logged.some((b) => b.type === "goal.closed")).toBe(true);
    });

    it("what the service holds is what the log rebuilds", async () => {
      await setup();
      await round.addGoal("o", { title: "Corso", via: "page" });
      await checkin(at(1, 10));
      await round.editGoal("o", (await round.goalRecords("o"))[0]?.id ?? "", {
        title: "Sito 2",
        dueAt: at(20, 0),
      });
      const ids = (await round.goalRecords("o")).map((g) => g.id);
      await round.closeGoal("o", ids[1] ?? "", "dropped");
      expect(rebuildGoals(events)).toEqual(await round.goalRecords("o"));
      // The log keeps the title (the person's own goal), never the work's content.
      expect(
        events.some((e) => e.type === "goal.checkin" && JSON.stringify(e.payload).includes("Sito")),
      ).toBe(false);
    });
  });

  describe("«Fallo tu»", () => {
    const advice = async (over: Partial<GodAdvice> = {}) => {
      const a: GodAdvice = {
        id: "adv_x",
        at: new Date(clock).toISOString(),
        kind: "change",
        title: "Tre argomenti aspettano",
        text: "Il preventivo Rossi è fermo da due giorni.",
        actions: [
          { kind: "open_topic", label: "Apri", target: "" },
          { kind: "do_it", label: "Fallo tu", target: "" },
        ],
        subject: "topic:t1",
        status: "open",
        delivered: [],
        ...over,
      };
      await db.query(
        "INSERT INTO rg_settings (owner_id, key, value) VALUES ('o', 'god_advices', $1) ON CONFLICT (owner_id, key) DO UPDATE SET value = EXCLUDED.value",
        [JSON.stringify([a])],
      );
      return a;
    };

    it("starts a turn of God in a topic made for it, with the advice as the task; «Oggi» shows it running and then done", async () => {
      await advice();
      const r = await round.answer("o", "adv_x", 1);
      expect(r).toEqual({ open: null, actedId: null });
      expect(started).toHaveLength(1);
      expect(started[0]?.text).toContain(
        "L'utente ha toccato «Fallo tu» su: «Tre argomenti aspettano»",
      );
      expect(started[0]?.text).toContain("Il preventivo Rossi è fermo da due giorni.");
      let today = await round.today("o");
      expect(today.advices).toEqual([]);
      expect(today.doing).toMatchObject([
        { adviceId: "adv_x", topicId: "topic_new", state: "running" },
      ]);
      // Twice at once is refused.
      await expect(round.answer("o", "adv_x", 1)).rejects.toThrow(GodAdviceError);
      finish?.({ ok: true, summary: "Ho scritto al cliente." });
      await new Promise((r) => setTimeout(r, 20));
      today = await round.today("o");
      expect(today.doing).toMatchObject([{ state: "done", outcome: "Ho scritto al cliente." }]);
      expect(
        logged.some(
          (b) => b.type === "god.acted" && (b.payload as { what: string }).what === "do_it",
        ),
      ).toBe(true);
    });

    it("a turn that fails says so; one lost to a restart shows as interrupted after three hours", async () => {
      await advice();
      await round.answer("o", "adv_x", 1);
      finish?.({ ok: false, summary: "Mi serve un permesso." });
      await new Promise((r) => setTimeout(r, 20));
      expect((await round.today("o")).doing[0]).toMatchObject({ state: "failed" });
      await advice({ id: "adv_y", subject: "topic:t2" });
      await round.answer("o", "adv_y", 1);
      clock += 4 * H;
      expect((await round.today("o")).doing.find((d) => d.adviceId === "adv_y")).toMatchObject({
        state: "interrupted",
      });
    });

    it("not on Satellite's personal words, reminders, the fixed sentence or mail, even if the button were forged", async () => {
      for (const [id, over] of [
        ["adv_p", { kind: "personal", from: "satellite" }],
        ["adv_r", { kind: "reminder" }],
        ["adv_f", { kind: "fallback" }],
        [
          "adv_m",
          {
            actions: [
              { kind: "mail_reply", label: "Rispondi tu", target: "b:1" },
              { kind: "do_it", label: "Fallo tu", target: "" },
            ],
          },
        ],
      ] as const) {
        await advice({ id, ...(over as object) } as Partial<GodAdvice>);
        await expect(round.answer("o", id, 1)).rejects.toThrow(/not offered/);
      }
      expect(started).toEqual([]);
    });

    it("a goal's check-in has it too, and the tap counts as an answer (the misses go to zero)", async () => {
      await round.setSettings("o", await round.settings("o"));
      await round.addGoal("o", { title: "Sito", rhythm: { kind: "days", n: 1 }, via: "tool" });
      clock = at(1, 10);
      await round.deliverCheckins("o", await round.settings("o"), clock);
      const a = delivered[0] as GodAdvice;
      await round.answer("o", a.id, 3);
      expect(started[0]?.text).toContain("Sito");
      expect((await round.goalRecords("o"))[0]?.missed).toBe(0);
    });
  });
});
