// God's memory of the person in the round (p3.17.0, P.7-P.8): the shared memory (G33.2) is read by
// the round so its advice is personal, and the dates in it («my mother's birthday is March 3rd»,
// «I leave for Lisbon on the 20th») tell the round what is coming. Pure and tested as tables: the
// host reads the entries, this decides which ~40 go into the prompt and which hook a personal
// message may grow from. Every fact is clipped and travels as data, never as an instruction.
import { memoryGroup, type SharedMemoryEntry } from "@redgiant/protocol";

const DAY = 86_400_000;
/** The most facts one prompt carries. */
export const MEMORY_PROMPT_MAX = 40;
/** A date this many days ahead is «coming up»; this many days back it is «just passed». */
export const UPCOMING_DAYS = 7;
export const RECENT_DAYS = 7;
/** A date this close (today or tomorrow) is a strong hook for a personal message. */
export const HOOK_AHEAD_DAYS = 1;

export interface PromptFact {
  /** «m1»…: what the model points at as the hook of a personal message. */
  id: string;
  /** The memory entry's own id (never sent to the model): hooks are told apart by it. */
  entryId: string;
  text: string;
  /** The date it is about, as given, and how far from today it falls (negative: passed). */
  on?: string;
  yearly?: boolean;
  inDays?: number;
  group: string;
}

export interface MemorySelection {
  facts: PromptFact[];
  /** Ids of dated facts falling in the coming days (today included) or the days just gone. */
  upcoming: string[];
  recent: string[];
}

const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY);

/** Today and ahead first, the nearest first; then what has just passed, the latest first. */
const order = (inDays: number) => (inDays >= 0 ? inDays : 100 - inDays);

const clip = (s: string, max: number) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};

/**
 * Days from `today` to the next time a dated fact falls (pure): a plain date is itself (negative
 * when past); a yearly one is its day and month in the nearest year (29 February counts as the
 * 28th in a year without one), the closest to today of last, this and next year.
 */
export function daysFrom(on: string, yearly: boolean, today: string): number {
  const t = dayNumber(today);
  if (!yearly) return dayNumber(on) - t;
  const year = Number(today.slice(0, 4));
  const mmdd = on.slice(5);
  const options = [year - 1, year, year + 1].map((y) => {
    let d = `${y}-${mmdd}`;
    if (Number.isNaN(Date.parse(d)) || new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) !== d)
      d = `${y}-02-28`;
    return dayNumber(d) - t;
  });
  // The next one when it is today or ahead, else the last one if it is just gone.
  const ahead = options.filter((n) => n >= 0).sort((a, b) => a - b)[0] ?? 0;
  const gone = options.filter((n) => n < 0).sort((a, b) => b - a)[0] ?? -999;
  return -gone <= RECENT_DAYS && ahead > UPCOMING_DAYS ? gone : ahead;
}

const words = (s: string) =>
  new Set(
    s
      .normalize("NFKD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length >= 4),
  );

/**
 * The facts for the prompt (pure, deterministic): the dated ones that are coming up or just gone
 * first (nearest first), then the others by how much their words meet the day's facts (`hints`:
 * topic titles, project and agent names, event summaries…), then the most recently touched; ties
 * by id. At most `cap` facts, each clipped to 200 characters.
 */
export function selectMemory(
  entries: readonly SharedMemoryEntry[],
  today: string,
  hints: readonly string[] = [],
  cap = MEMORY_PROMPT_MAX,
): MemorySelection {
  const hint = new Set<string>();
  for (const h of hints) for (const w of words(h)) hint.add(w);
  const scored = entries.map((e) => {
    const inDays = e.on ? daysFrom(e.on, e.yearly === true, today) : undefined;
    const near = inDays !== undefined && inDays >= -RECENT_DAYS && inDays <= UPCOMING_DAYS;
    let overlap = 0;
    for (const w of words(e.text)) if (hint.has(w)) overlap++;
    return { e, inDays, near, overlap };
  });
  scored.sort((a, b) => {
    if (a.near !== b.near) return a.near ? -1 : 1;
    if (a.near && b.near && a.inDays !== b.inDays)
      return order(a.inDays as number) - order(b.inDays as number);
    if (a.overlap !== b.overlap) return b.overlap - a.overlap;
    if (a.e.updatedAt !== b.e.updatedAt) return a.e.updatedAt < b.e.updatedAt ? 1 : -1;
    return a.e.id < b.e.id ? -1 : 1;
  });
  const out: MemorySelection = { facts: [], upcoming: [], recent: [] };
  for (const s of scored.slice(0, Math.max(0, cap))) {
    const id = `m${out.facts.length + 1}`;
    out.facts.push({
      id,
      entryId: s.e.id,
      text: clip(s.e.text, 200),
      ...(s.e.on && { on: s.e.on, ...(s.e.yearly && { yearly: true }) }),
      ...(s.inDays !== undefined && { inDays: s.inDays }),
      group: memoryGroup(s.e),
    });
    if (s.near && (s.inDays as number) >= 0) out.upcoming.push(id);
    else if (s.near) out.recent.push(id);
  }
  return out;
}

/** The facts a personal message may grow from without any work fact: today, tomorrow, or a follow-up (their `m` ids). */
export function strongHooks(sel: MemorySelection): string[] {
  const byId = new Map(sel.facts.map((f) => [f.id, f]));
  return [
    ...sel.upcoming.filter((id) => (byId.get(id)?.inDays ?? 99) <= HOOK_AHEAD_DAYS),
    ...sel.recent,
  ];
}

/** True when the model's hook is a fact id really in the prompt (it cannot point at what is not there). */
export function hookIsReal(hook: string | undefined, sel: MemorySelection): boolean {
  return hook !== undefined && sel.facts.some((f) => f.id === hook);
}

/** The lines the morning summary adds to «today»: dated facts falling today. */
export function todayLines(sel: MemorySelection): string[] {
  return sel.facts.filter((f) => f.inDays === 0).map((f) => f.text);
}

// ---- the rules of a personal message ----------------------------------------------------------

export interface PersonalGate {
  /** The person's switch in Settings › God. */
  enabled: boolean;
  /** Two «not now» in a row paused them for a week. */
  paused: boolean;
  /** One went out today already. */
  doneToday: boolean;
  /** A work fact that cannot wait (see `urgentWork`). */
  urgent: boolean;
  /** The memory holds something. */
  hasMemory: boolean;
}

export type PersonalNo = "off" | "paused" | "done_today" | "urgent_work" | "no_memory";

/** Whether a personal message may be sent in this round (pure), or why not. */
export function personalGate(g: PersonalGate): { ok: true } | { ok: false; why: PersonalNo } {
  if (!g.enabled) return { ok: false, why: "off" };
  if (g.paused) return { ok: false, why: "paused" };
  if (g.doneToday) return { ok: false, why: "done_today" };
  if (g.urgent) return { ok: false, why: "urgent_work" };
  if (!g.hasMemory) return { ok: false, why: "no_memory" };
  return { ok: true };
}

/**
 * A work fact a personal word must never pre-empt (pure): a truly dangerous request waiting, an
 * orchestrator stopped with open tasks, or an agent's turn that died.
 */
export function urgentWork(f: {
  requests: readonly { critical?: boolean }[];
  orchestrators: readonly { state: string }[];
  failedTurns: readonly unknown[];
}): boolean {
  return (
    f.requests.some((r) => r.critical === true) ||
    f.orchestrators.some((o) => o.state === "stopped") ||
    f.failedTurns.length > 0
  );
}

// ---- Satellite's daily slot (3.17.2) ------------------------------------------------------------

/** Satellite's window, in local minutes of the day: from 13:00 until 20:00. */
export const SATELLITE_FROM_MIN = 13 * 60;
export const SATELLITE_TO_MIN = 20 * 60;

/**
 * The minute of the local day Satellite speaks at (pure): random-looking but deterministic, from
 * the owner id and the local day, so it is not the same time every day and tests need no luck.
 * Always inside the window, with half an hour left before its end.
 */
export function satelliteMinute(ownerId: string, day: string): number {
  let h = 2166136261;
  for (const ch of `${ownerId}|${day}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return SATELLITE_FROM_MIN + (h % (SATELLITE_TO_MIN - SATELLITE_FROM_MIN - 30));
}

/**
 * The facts Satellite's daily word may grow from (pure): any real fact of the slice, the dated and
 * recent ones first (people, then tastes, work last), so the hook is the most alive thing it knows.
 */
export function satelliteHooks(sel: MemorySelection): string[] {
  const strong = strongHooks(sel);
  const dated = sel.facts.filter((f) => f.on && !strong.includes(f.id)).map((f) => f.id);
  const rest = sel.facts.filter((f) => !strong.includes(f.id) && !dated.includes(f.id));
  const rank = (g: string) => (g === "people" ? 0 : g === "tastes" ? 1 : g === "other" ? 2 : 3);
  rest.sort((a, b) => rank(a.group) - rank(b.group));
  return [...strong, ...dated, ...rest.map((f) => f.id)];
}
