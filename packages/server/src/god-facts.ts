// God's facts (p3.16.0, P.2): what is true about the person's day, gathered into one plain object.
// Pure and tested as a table: the host (the core) reads the raw lists; this decides what counts.
// Every string that came from outside (titles, mail subjects, event summaries) is clipped and
// stripped of line breaks, and travels as data in the prompt, never as an instruction.
import {
  type GodFollow,
  localDay,
  type MorningSummary,
  type NudgeFacts,
  type TopicView,
} from "@redgiant/protocol";
import { classifyMail, type MailGroup, mailSummaryLine, snippetOf } from "./god-mail.js";
import { nudgeFacts } from "./nudges.js";

const DAY = 86_400_000;
/** An agent with open tasks and no activity for this long is «standing still». */
export const IDLE_HOURS = 24;
export const MAIL_MAX = 15;
export const CALENDAR_MAX = 8;

export interface RawAgent {
  id: string;
  name: string;
  kind: string;
  status: "active" | "stopped";
  projectId: string | null;
  projectName?: string | undefined;
  openTasks: number;
  /** Last activity (ms); null when nothing is known. */
  lastActivityAt: number | null;
}

export interface GodInputs {
  topics: readonly TopicView[];
  agents: readonly RawAgent[];
  /** Turns that died with an error since yesterday. */
  failedTurns: readonly { agentName: string; at: number; why: string }[];
  requests: readonly {
    id: string;
    kind: "approval" | "question";
    what: string;
    agentName: string;
    /** A truly dangerous request (`criticalOf`): nothing personal may come before it. */
    critical?: boolean;
  }[];
  /** Automation runs that failed or timed out since yesterday. */
  failedRuns: readonly { runId: string; automationId: string; name: string; at: number }[];
  /** Tasks agents finished since yesterday. */
  doneTasks: readonly { title: string; agentName: string; at: number }[];
  /** Today's events; null: no calendar connected. */
  calendar: readonly { uid: string; summary: string; start: string; allDay: boolean }[] | null;
  /** Unread mail since the last round: sender, subject and the first lines (data); null: no mailbox connected. */
  mail: readonly { id: string; from: string; subject: string; snippet?: string }[] | null;
  /** The weekly margin in points (negative: ahead of the pace), null unknown. */
  margin: number | null;
  /** The newer version, when one is available. */
  update: string | null;
  reminders: readonly { id: string; text: string; dueAt: number }[];
}

export interface GodFacts {
  waiting: NudgeFacts["waiting"];
  stalled: NudgeFacts["stalled"];
  left: NudgeFacts["left"];
  /** Orchestrators stopped, or active with open tasks standing still. */
  orchestrators: {
    id: string;
    name: string;
    project: string | null;
    state: "stopped" | "idle";
    openTasks: number;
  }[];
  failedTurns: { agent: string; why: string }[];
  requests: {
    id: string;
    kind: "approval" | "question";
    what: string;
    agent: string;
    critical?: boolean;
  }[];
  failedRuns: { id: string; name: string }[];
  doneTasks: { title: string; agent: string }[];
  calendar: { id: string; summary: string; at: string }[] | null;
  /** Triaged: what needs a reply first, then for information, then newsletters and promotions. */
  mail: { id: string; from: string; subject: string; snippet: string; group: MailGroup }[] | null;
  margin: number | null;
  update: string | null;
  /** Reminders due now (not closed yet). */
  reminders: { id: string; text: string }[];
}

const GROUP_ORDER: Record<MailGroup, number> = { reply: 0, fyi: 1, promo: 2 };

/** One line, clipped: outside text never carries a line break into the prompt. */
export function clean(s: string, max = 120): string {
  const one = s
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** The key of each fact's subject, for the memory of «not now» and the «something changed» test. */
export function subjectsOf(f: GodFacts): string[] {
  return [
    ...f.waiting.map((x) => `topic:${x.id}`),
    ...f.stalled.map((x) => `topic:${x.id}`),
    ...f.left.map((x) => `topic:${x.id}`),
    ...f.orchestrators.map((x) => `orch:${x.id}`),
    ...f.requests.map((x) => `request:${x.id}`),
    ...f.failedRuns.map((x) => `run:${x.id}`),
    ...(f.calendar ?? []).map((x) => `calendar:${x.id}`),
    ...(f.mail ?? []).map((x) => `mail:${x.id}`),
    ...(f.update ? [`update:${f.update}`] : []),
    ...f.reminders.map((x) => `reminder:${x.id}`),
  ];
}

/** The «important» keys: what a change round reacts to (new ones since the last round). */
export function importantKeys(f: GodFacts): string[] {
  return [
    ...f.waiting.map((x) => `topic:${x.id}`),
    ...f.orchestrators.map((x) => `orch:${x.id}`),
    ...f.requests.map((x) => `request:${x.id}`),
    ...f.failedRuns.map((x) => `run:${x.id}`),
    ...(f.update ? [`update:${f.update}`] : []),
    ...(f.mail ?? []).filter((x) => x.group === "reply").map((x) => `mail:${x.id}`),
    ...f.reminders.map((x) => `reminder:${x.id}`),
    ...f.failedTurns.map((x, i) => `turn:${x.agent}:${i}`),
  ];
}

/** Counts per kind of fact, for the log. */
export function countFacts(f: GodFacts): Record<string, number> {
  return {
    waiting: f.waiting.length,
    stalled: f.stalled.length,
    left: f.left.length,
    orchestrators: f.orchestrators.length,
    failedTurns: f.failedTurns.length,
    requests: f.requests.length,
    failedRuns: f.failedRuns.length,
    doneTasks: f.doneTasks.length,
    calendar: f.calendar?.length ?? 0,
    mail: f.mail?.length ?? 0,
    update: f.update ? 1 : 0,
    reminders: f.reminders.length,
  };
}

/** True when there is nothing true worth a contact (done tasks and a fine margin alone are not). */
export function nothingToSay(f: GodFacts): boolean {
  return (
    f.waiting.length +
      f.stalled.length +
      f.left.length +
      f.orchestrators.length +
      f.failedTurns.length +
      f.requests.length +
      f.failedRuns.length +
      (f.calendar?.length ?? 0) +
      (f.mail?.length ?? 0) +
      (f.update ? 1 : 0) +
      f.reminders.length ===
    0
  );
}

/**
 * The facts for one person (pure). `follow` switches whole kinds off; `skip` holds the subjects
 * the person turned away («not now» twice, a snooze not over): they are left out before the model
 * ever sees them. `offsetMin`: minutes east of UTC of the person's clock.
 */
export function gatherFacts(
  input: GodInputs,
  now: number,
  offsetMin: number,
  follow: GodFollow,
  skip: ReadonlySet<string> = new Set(),
): GodFacts {
  const keep = <T>(list: readonly T[], subject: (x: T) => string) =>
    list.filter((x) => !skip.has(subject(x)));
  const base = follow.topics
    ? nudgeFacts(input.topics, now)
    : { waiting: [], stalled: [], left: [] };
  const tidy = <T extends { title: string }>(x: T): T => ({ ...x, title: clean(x.title, 100) });
  const today = localDay(now, offsetMin);
  const orchestrators = !follow.agents
    ? []
    : input.agents
        .filter((a) => a.kind === "orchestrator" && a.openTasks > 0)
        .flatMap((a) => {
          const idle =
            a.status === "active" &&
            a.lastActivityAt !== null &&
            now - a.lastActivityAt >= IDLE_HOURS * 3_600_000;
          if (a.status !== "stopped" && !idle) return [];
          return [
            {
              id: a.id,
              name: clean(a.name, 60),
              project: a.projectName ? clean(a.projectName, 60) : null,
              state: a.status === "stopped" ? ("stopped" as const) : ("idle" as const),
              openTasks: a.openTasks,
            },
          ];
        });
  const calendar =
    input.calendar === null || !follow.calendar
      ? null
      : input.calendar
          .filter((e) => e.start.slice(0, 10) === today || e.allDay)
          .slice(0, CALENDAR_MAX)
          .map((e) => ({
            id: e.uid,
            summary: clean(e.summary, 100),
            at: e.allDay ? "all day" : e.start,
          }));
  return {
    waiting: keep(base.waiting, (x) => `topic:${x.id}`).map(tidy),
    stalled: keep(base.stalled, (x) => `topic:${x.id}`).map(tidy),
    left: keep(base.left, (x) => `topic:${x.id}`).map(tidy),
    orchestrators: keep(orchestrators, (x) => `orch:${x.id}`),
    failedTurns: follow.agents
      ? input.failedTurns
          .slice(0, 5)
          .map((x) => ({ agent: clean(x.agentName, 60), why: clean(x.why, 60) }))
      : [],
    requests: follow.requests
      ? keep(input.requests, (x) => `request:${x.id}`)
          .slice(0, 8)
          .map((x) => ({
            id: x.id,
            kind: x.kind,
            what: clean(x.what, 140),
            agent: clean(x.agentName, 60),
            ...(x.critical && { critical: true }),
          }))
      : [],
    failedRuns: follow.automations
      ? keep(input.failedRuns, (x) => `run:${x.runId}`)
          .slice(0, 5)
          .map((x) => ({ id: x.runId, name: clean(x.name, 80) }))
      : [],
    doneTasks: input.doneTasks
      .slice(0, 8)
      .map((x) => ({ title: clean(x.title, 100), agent: clean(x.agentName, 60) })),
    calendar: calendar === null ? null : keep(calendar, (x) => `calendar:${x.id}`),
    mail:
      input.mail === null || !follow.mail
        ? null
        : keep(input.mail, (x) => `mail:${x.id}`)
            .map((x) => {
              const from = clean(x.from, 80);
              const subject = clean(x.subject, 120);
              const snippet = clean(snippetOf(x.snippet ?? ""), 200);
              return {
                id: x.id,
                from,
                subject,
                snippet,
                group: classifyMail({ from, subject, snippet }),
              };
            })
            .sort((a, b) => GROUP_ORDER[a.group] - GROUP_ORDER[b.group])
            .slice(0, MAIL_MAX),
    margin: input.margin,
    update:
      follow.updates && input.update && !skip.has(`update:${input.update}`) ? input.update : null,
    reminders: keep(
      input.reminders.filter((r) => r.dueAt <= now),
      (x) => `reminder:${x.id}`,
    )
      .slice(0, 5)
      .map((x) => ({ id: x.id, text: clean(x.text, 140) })),
  };
}

/**
 * The morning summary (pure, never the model's): what finished and what broke since yesterday,
 * what waits today, and what God did by itself during the round.
 */
export function morningSummary(
  f: GodFacts,
  alone: readonly string[],
  lang = "en",
  /** Dated facts falling today (from the memory). */
  dated: readonly string[] = [],
): MorningSummary {
  const inbox = mailSummaryLine(f.mail, lang);
  return {
    done: f.doneTasks.map((x) => `${x.agent}: ${x.title}`),
    broken: [
      ...f.failedTurns.map((x) => `${x.agent}: ${x.why}`),
      ...f.failedRuns.map((x) => x.name),
      ...f.orchestrators.filter((o) => o.state === "stopped").map((o) => o.name),
    ],
    today: [
      ...f.waiting.map((x) => x.title),
      ...f.requests.map((x) => x.what),
      ...(f.calendar ?? []).map((x) =>
        `${x.at === "all day" ? "" : `${x.at.slice(11, 16)} `}${x.summary}`.trim(),
      ),
      ...f.reminders.map((x) => x.text),
      ...(inbox ? [inbox] : []),
      ...dated,
    ],
    alone: [...alone],
  };
}

export const dayNumber = (now: number, offsetMin: number) =>
  Math.round(Date.parse(localDay(now, offsetMin)) / DAY);
