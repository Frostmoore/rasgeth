import { z } from "zod";
import { inQuietHours, localMinuteOfDay, type NoticeSettings } from "./notices.js";
import { localDay } from "./nudges.js";
import { localToInstant, NUMBERS, norm, parseWhen, WEEKDAYS } from "./when.js";

/**
 * God's goals (p3.17.1, P.10): «I want to finish X by the end of the month», «every Friday let's
 * see where Y stands». A goal has a title, maybe a due day, maybe a rhythm of check-ins, and
 * links to the topics, projects and tasks that carry it. Progress is read from the real work
 * (never typed in). Everything here is pure and tested as tables; the server keeps the goals as
 * events in the log (`goal.set`, `goal.updated`, `goal.closed`, `goal.checkin`) and rebuilds
 * them with `rebuildGoals`.
 */

const DAY = 86_400_000;
const MIN = 60_000;

/** The hour (local) a check-in comes at, the quiet hours allowing. */
export const CHECKIN_HOUR = 10;
/** Work with no sign of life for this many days stands still. */
export const STILL_DAYS = 3;
/** After this many check-ins that got no answer, the words get more direct (never the rhythm). */
export const DIRECT_AFTER_MISSED = 2;
export const GOALS_OPEN_MAX = 30;

export const GoalRhythm = z.discriminatedUnion("kind", [
  /** Every week on a day (0 Sunday … 6 Saturday). */
  z.object({ kind: z.literal("weekly"), day: z.number().int().min(0).max(6) }),
  /** Every N days. */
  z.object({ kind: z.literal("days"), n: z.number().int().min(1).max(90) }),
]);
export type GoalRhythm = z.infer<typeof GoalRhythm>;

/** What carries a goal: God's topics, projects and tasks (ids). */
export const GoalLinks = z.object({
  topics: z.array(z.string().max(80)).max(20),
  projects: z.array(z.string().max(80)).max(20),
  tasks: z.array(z.string().max(80)).max(20),
});
export type GoalLinks = z.infer<typeof GoalLinks>;
export const NO_LINKS: GoalLinks = { topics: [], projects: [], tasks: [] };

export const GoalVia = z.enum(["tool", "page", "god"]);

// ---- the events (owner-level log, never in a topic) -----------------------------------------------

export const GoalSetPayload = z.object({
  goalId: z.string(),
  title: z.string().min(1).max(200),
  dueAt: z.string().optional(),
  rhythm: GoalRhythm.optional(),
  links: GoalLinks,
  nextCheckinAt: z.string().optional(),
  via: GoalVia,
});
export type GoalSetPayload = z.infer<typeof GoalSetPayload>;

export const GoalUpdatedPayload = z.object({
  goalId: z.string(),
  title: z.string().min(1).max(200).optional(),
  /** Null removes it. */
  dueAt: z.string().nullable().optional(),
  rhythm: GoalRhythm.nullable().optional(),
  links: GoalLinks.optional(),
  nextCheckinAt: z.string().nullable().optional(),
  /** Check-ins in a row that got no answer. */
  missed: z.number().int().min(0).optional(),
  /** The God topic the person opened with «Vediamo». */
  topicId: z.string().optional(),
  via: GoalVia,
});
export type GoalUpdatedPayload = z.infer<typeof GoalUpdatedPayload>;

export const GoalClosedPayload = z.object({
  goalId: z.string(),
  how: z.enum(["done", "dropped"]),
});
export type GoalClosedPayload = z.infer<typeof GoalClosedPayload>;

export const GoalCheckinPayload = z.object({
  goalId: z.string(),
  adviceId: z.string(),
  /** Check-ins in a row without an answer, this one not counted. */
  missed: z.number().int().min(0),
  level: z.enum(["normal", "direct"]),
  percent: z.number().int().min(0).max(100).nullable(),
  nextCheckinAt: z.string().optional(),
});
export type GoalCheckinPayload = z.infer<typeof GoalCheckinPayload>;

// ---- what the page and the app list ---------------------------------------------------------------

export const GoalState = z.enum(["unlinked", "no_tasks", "moving", "still", "complete"]);
export type GoalState = z.infer<typeof GoalState>;

export const GoalProgress = z.object({
  /** Closed tasks out of all the linked ones; null when there is nothing to count. */
  percent: z.number().int().min(0).max(100).nullable(),
  closed: z.number().int(),
  open: z.number().int(),
  state: GoalState,
  /** Days since the linked work last moved, when known. */
  quietDays: z.number().int().nullable(),
  /** Days to the due day (negative: past it), when there is one. */
  daysLeft: z.number().int().nullable(),
  overdue: z.boolean(),
});
export type GoalProgress = z.infer<typeof GoalProgress>;

export const GoalLinkView = z.object({ id: z.string(), label: z.string() });
export type GoalLinkView = z.infer<typeof GoalLinkView>;

export const GodGoalView = z.object({
  id: z.string(),
  title: z.string(),
  dueAt: z.string().nullable(),
  rhythm: GoalRhythm.nullable(),
  /** «ogni venerdì», «every 3 days». */
  rhythmLabel: z.string().nullable(),
  nextCheckinAt: z.string().nullable(),
  missed: z.number().int(),
  links: z.object({
    topics: z.array(GoalLinkView),
    projects: z.array(GoalLinkView),
    tasks: z.array(GoalLinkView),
  }),
  progress: GoalProgress,
});
export type GodGoalView = z.infer<typeof GodGoalView>;

/** `POST /api/god/goals`: the title, and the due day and the rhythm in the person's words. */
export const GodGoalNew = z.object({
  title: z.string().trim().min(1).max(200),
  due: z.string().trim().min(1).max(120).optional(),
  checkin: z.string().trim().min(1).max(120).optional(),
  links: GoalLinks.partial().optional(),
});
export type GodGoalNew = z.infer<typeof GodGoalNew>;

/** `PATCH /api/god/goals/:id`: null takes the due day or the rhythm away. */
export const GodGoalEdit = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  due: z.string().trim().min(1).max(120).nullable().optional(),
  checkin: z.string().trim().min(1).max(120).nullable().optional(),
  links: GoalLinks.partial().optional(),
});
export type GodGoalEdit = z.infer<typeof GodGoalEdit>;

// ---- progress, read from the real work ------------------------------------------------------------

/** What the real work says about a goal's links (counted by the server). */
export interface GoalWork {
  /** How many links the goal has. */
  linked: number;
  closed: number;
  open: number;
  lastActivityAt: number | null;
}

/** A goal's progress from the work (pure). */
export function goalProgress(
  work: GoalWork,
  goal: { dueAt?: number | undefined },
  now: number,
  offsetMin = 0,
): GoalProgress {
  const total = work.closed + work.open;
  const quietDays =
    work.lastActivityAt === null
      ? null
      : Math.max(0, Math.floor((now - work.lastActivityAt) / DAY));
  const moving = quietDays !== null && quietDays < STILL_DAYS;
  let state: GoalState;
  if (work.linked === 0) state = "unlinked";
  else if (work.open === 0 && work.closed > 0) state = "complete";
  else if (total === 0 && work.lastActivityAt === null) state = "no_tasks";
  else state = moving ? "moving" : "still";
  const percent =
    state === "complete" ? 100 : total > 0 ? Math.round((100 * work.closed) / total) : null;
  const daysLeft =
    goal.dueAt === undefined
      ? null
      : Math.round(
          (Date.parse(localDay(goal.dueAt, offsetMin)) - Date.parse(localDay(now, offsetMin))) /
            DAY,
        );
  return {
    percent,
    closed: work.closed,
    open: work.open,
    state,
    quietDays,
    daysLeft,
    overdue: daysLeft !== null && daysLeft < 0 && state !== "complete",
  };
}

// ---- check-ins -----------------------------------------------------------------------------------

/** The next check-in after an instant (pure): the rhythm at the check-in hour on the person's clock. */
export function nextCheckinAt(
  rhythm: GoalRhythm,
  after: number,
  offsetAt: (ms: number) => number,
): number {
  const offset = offsetAt(after);
  const day = new Date(after + offset * MIN);
  const at = (y: number, mo: number, d: number) =>
    localToInstant(y, mo, d, CHECKIN_HOUR, 0, offsetAt);
  const y = day.getUTCFullYear();
  const mo = day.getUTCMonth() + 1;
  const d = day.getUTCDate();
  if (rhythm.kind === "days") return at(y, mo, d + rhythm.n);
  // Weekly: the next such day strictly after today.
  const ahead = ((rhythm.day - day.getUTCDay() + 6) % 7) + 1;
  return at(y, mo, d + ahead);
}

/**
 * What a check-in does now (pure): `fire` at or after its time outside the quiet hours of the
 * person, `wait` otherwise. The day's cap and the gap between contacts are the server's (they
 * share `contactBlocked` with the rest of God's contacts); a check-in is never an explicit hour,
 * so it never breaks the quiet hours.
 */
export function checkinVerdict(
  g: { nextCheckinAt?: number | undefined; closedAt?: number | undefined },
  now: number,
  offsetMin: number,
  quiet: NoticeSettings["quiet"],
): "fire" | "wait" {
  if (g.closedAt !== undefined || g.nextCheckinAt === undefined || g.nextCheckinAt > now)
    return "wait";
  return inQuietHours(quiet, localMinuteOfDay(now, offsetMin)) ? "wait" : "fire";
}

/** How direct the words are (pure): more direct after two missed check-ins, only when it stands still. */
export function insistLevel(missed: number, p: Pick<GoalProgress, "state">): "normal" | "direct" {
  return missed >= DIRECT_AFTER_MISSED && p.state !== "moving" && p.state !== "complete"
    ? "direct"
    : "normal";
}

/** The words of a check-in (pure): never guilt, never a number the work does not give. */
export function checkinWords(
  g: { title: string },
  p: GoalProgress,
  level: "normal" | "direct",
  lang: string,
): { title: string; text: string } {
  const it = lang.toLowerCase().startsWith("it");
  const bits: string[] = [];
  if (p.percent !== null)
    bits.push(
      it
        ? `${p.closed} compiti chiusi su ${p.closed + p.open} (${p.percent}%)`
        : `${p.closed} of ${p.closed + p.open} tasks closed (${p.percent}%)`,
    );
  if (p.state === "still" && p.quietDays !== null)
    bits.push(
      it
        ? `il lavoro è fermo da ${p.quietDays} giorni`
        : `the work has stood still for ${p.quietDays} days`,
    );
  if (p.state === "unlinked")
    bits.push(it ? "non c'è ancora lavoro collegato" : "no work is linked to it yet");
  if (p.daysLeft !== null && p.state !== "complete")
    bits.push(
      p.daysLeft < 0
        ? it
          ? `la data era ${-p.daysLeft} giorni fa`
          : `the day was ${-p.daysLeft} days ago`
        : p.daysLeft === 0
          ? it
            ? "la data è oggi"
            : "the day is today"
          : it
            ? `mancano ${p.daysLeft} giorni`
            : `${p.daysLeft} days to go`,
    );
  const facts = bits.length > 0 ? `${bits.join("; ")}.` : "";
  const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  if (level === "direct")
    return {
      title: it ? `Obiettivo fermo: ${g.title}` : `Goal standing still: ${g.title}`,
      text: [
        facts ? sentence(facts) : "",
        it
          ? "Non ci siamo sentiti sugli ultimi controlli. Vuoi riprenderlo, spostarlo o chiuderlo?"
          : "We have not talked at the last check-ins. Shall we pick it up, put it off or close it?",
      ]
        .filter(Boolean)
        .join(" "),
    };
  return {
    title: it ? `A che punto siamo: ${g.title}` : `Where we stand: ${g.title}`,
    text: [facts ? sentence(facts) : "", it ? "Vuoi che ne parliamo?" : "Shall we talk about it?"]
      .filter(Boolean)
      .join(" "),
  };
}

// ---- the person's words --------------------------------------------------------------------------

export type RhythmResult =
  | { ok: true; rhythm: GoalRhythm }
  | { ok: false; reason: "ambiguous" | "unparsed"; hint: string };

/** «ogni venerdì», «every 3 days», «ogni due settimane» (pure). A week with no day is not guessed. */
export function parseRhythm(input: string): RhythmResult {
  const s = norm(input).replace(
    /\b(check ?in|controllo|controlli|vediamo|let's see|lets see)\b/g,
    " ",
  );
  const bad = (reason: "ambiguous" | "unparsed", hint: string): RhythmResult => ({
    ok: false,
    reason,
    hint,
  });
  const word = (w: string | undefined) =>
    w === undefined ? undefined : /^\d+$/.test(w) ? Number(w) : NUMBERS[w];
  const every = s.match(/\b(?:ogni|every|each|tutti i|tutte le|il|on)\s+(.+)$/);
  const tail = every?.[1]?.trim() ?? "";
  if (/\b(?:ogni giorno|every day|daily|quotidian\w*|tutti i giorni)\b/.test(s))
    return { ok: true, rhythm: { kind: "days", n: 1 } };
  for (const [name, day] of Object.entries(WEEKDAYS))
    if (new RegExp(`\\b(?:ogni|every|each|tutti i|tutte le|il|on)\\s+${name}\\w*\\b`).test(s))
      return { ok: true, rhythm: { kind: "weekly", day } };
  const n = tail.match(/^(\d+|[a-z]+)\s*(giorni|giorno|days?|settimane|settimana|weeks?)\b/);
  if (n) {
    const k = word(n[1]);
    if (k === undefined || k < 1) return bad("unparsed", "say how many days or weeks");
    const days = /^(sett|week)/.test(n[2] ?? "") ? k * 7 : k;
    return days > 90
      ? bad("unparsed", "at most every 90 days")
      : { ok: true, rhythm: { kind: "days", n: days } };
  }
  if (/\b(?:ogni settimana|every week|weekly|settimanal\w*|una volta a settimana)\b/.test(s))
    return bad("ambiguous", "which day of the week? («every Friday»)");
  return bad("unparsed", "say it like «every Friday» or «every 3 days»");
}

export type DueResult =
  | { ok: true; at: number }
  | { ok: false; reason: "ambiguous" | "unparsed" | "past"; hint: string };

/** «entro fine mese», «by Friday», «31 December» (pure): a day, at its end on the person's clock. */
export function parseGoalDue(
  input: string,
  now: number,
  offsetAt: (ms: number) => number,
): DueResult {
  const s = norm(input).replace(
    /^(?:entro(?: il| la| l')?|by|before|until|fino a(?:l)?|per il|per)\s+/,
    "",
  );
  const offset = offsetAt(now);
  const local = new Date(now + offset * MIN);
  const endOf = (y: number, mo: number, d: number): DueResult => {
    const at = localToInstant(y, mo, d, 23, 59, offsetAt);
    return at > now ? { ok: true, at } : { ok: false, reason: "past", hint: "that day has passed" };
  };
  if (/^(?:fine (?:del )?mese|(?:the )?end of (?:the |this )?month)$/.test(s))
    return endOf(local.getUTCFullYear(), local.getUTCMonth() + 2, 0);
  if (/^(?:fine (?:dell')?anno|(?:the )?end of (?:the |this )?year)$/.test(s))
    return endOf(local.getUTCFullYear(), 12, 31);
  const r = parseWhen(s, now, offsetAt);
  if (!r.ok) return r;
  const day = new Date(r.at + offsetAt(r.at) * MIN);
  return endOf(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate());
}

const WEEKDAY_NAMES = {
  it: ["domenica", "lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato"],
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
};

/** The rhythm in words («ogni venerdì», «every 3 days»). */
export function rhythmLabel(r: GoalRhythm, lang: string): string {
  const it = lang.toLowerCase().startsWith("it");
  if (r.kind === "weekly")
    return it ? `ogni ${WEEKDAY_NAMES.it[r.day]}` : `every ${WEEKDAY_NAMES.en[r.day]}`;
  if (r.n === 1) return it ? "ogni giorno" : "every day";
  return it ? `ogni ${r.n} giorni` : `every ${r.n} days`;
}

// ---- rebuilt from the log -------------------------------------------------------------------------

/** A goal as the log rebuilds it. */
export interface GoalRecord {
  id: string;
  title: string;
  createdAt: number;
  dueAt?: number;
  rhythm?: GoalRhythm;
  links: GoalLinks;
  nextCheckinAt?: number;
  /** Check-ins in a row that got no answer. */
  missed: number;
  lastCheckinAt?: number;
  /** The contact carrying the last check-in. */
  adviceId?: string;
  topicId?: string;
  closedAt?: number;
  how?: "done" | "dropped";
}

export interface GoalEventRow {
  type: string;
  payload: unknown;
  /** When it was written (ms). */
  ts: number;
}

const ms = (iso: string | undefined | null) => (iso ? Date.parse(iso) : Number.NaN);

/** The goals the log tells of, oldest first (pure). Rows that do not parse are skipped. */
export function rebuildGoals(rows: readonly GoalEventRow[]): GoalRecord[] {
  const goals = new Map<string, GoalRecord>();
  for (const row of rows) {
    if (row.type === "goal.set") {
      const p = GoalSetPayload.safeParse(row.payload);
      if (!p.success) continue;
      const d = p.data;
      goals.set(d.goalId, {
        id: d.goalId,
        title: d.title,
        createdAt: row.ts,
        ...(d.dueAt && !Number.isNaN(ms(d.dueAt)) && { dueAt: ms(d.dueAt) }),
        ...(d.rhythm && { rhythm: d.rhythm }),
        links: d.links,
        ...(d.nextCheckinAt && { nextCheckinAt: ms(d.nextCheckinAt) }),
        missed: 0,
      });
    } else if (row.type === "goal.updated") {
      const p = GoalUpdatedPayload.safeParse(row.payload);
      const g = p.success ? goals.get(p.data.goalId) : undefined;
      if (!p.success || !g) continue;
      const d = p.data;
      if (d.title !== undefined) g.title = d.title;
      if (d.dueAt === null) delete g.dueAt;
      else if (d.dueAt !== undefined) g.dueAt = ms(d.dueAt);
      if (d.rhythm === null) delete g.rhythm;
      else if (d.rhythm !== undefined) g.rhythm = d.rhythm;
      if (d.links) g.links = d.links;
      if (d.nextCheckinAt === null) delete g.nextCheckinAt;
      else if (d.nextCheckinAt !== undefined) g.nextCheckinAt = ms(d.nextCheckinAt);
      if (d.missed !== undefined) g.missed = d.missed;
      if (d.topicId !== undefined) g.topicId = d.topicId;
    } else if (row.type === "goal.closed") {
      const p = GoalClosedPayload.safeParse(row.payload);
      const g = p.success ? goals.get(p.data.goalId) : undefined;
      if (!p.success || !g) continue;
      g.closedAt = row.ts;
      g.how = p.data.how;
    } else if (row.type === "goal.checkin") {
      const p = GoalCheckinPayload.safeParse(row.payload);
      const g = p.success ? goals.get(p.data.goalId) : undefined;
      if (!p.success || !g) continue;
      g.lastCheckinAt = row.ts;
      g.adviceId = p.data.adviceId;
      g.missed = p.data.missed + 1;
      if (p.data.nextCheckinAt) g.nextCheckinAt = ms(p.data.nextCheckinAt);
      else delete g.nextCheckinAt;
    }
  }
  return [...goals.values()];
}
