// What of a big memory goes into a conversation's prompt, and how to find the rest (p3.17.1).
// The shared memory may hold far more than a prompt can carry, so each conversation gets a slice
// chosen when it starts: dated facts close to the start day, facts that name what the conversation
// is about, the most recently confirmed ones, then the newest, all within a budget of characters.
// Pure and deterministic: the same facts, day and hints give the same text, so the cached prefix
// stays the same for the whole session. The rest stays reachable with `memory` action "search".
import type { SharedMemoryEntry } from "@redgiant/protocol";
import { daysFrom, RECENT_DAYS, UPCOMING_DAYS } from "./god-memory.js";

/** The characters of facts one conversation's prompt carries at most. */
export const MEMORY_SLICE_BUDGET = 8_000;
/** The facts one search returns at most. */
export const MEMORY_SEARCH_MAX = 10;

/** Case, accents and punctuation out. */
export const norm = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

export const wordSet = (s: string) => new Set(norm(s).split(" ").filter(Boolean));

// Little words that would make every fact «about» every message.
const STOP = new Set(
  (
    "the and for with that this from have has had not are was were you your but can will would about into " +
    "come come sono sei che chi con per una uno dei del della delle degli dello gli nel nella non piu " +
    "come anche cosa tutto fare fatto questo questa quello quella mio mia miei suo sua loro hai ho ha " +
    "mi ti ci vi si lo la le il un in di da su tra fra"
  ).split(" "),
);

/** The words that can name a person, a place or a subject: four letters or more, not little words. */
export function subjectWords(s: string): Set<string> {
  const out = new Set<string>();
  for (const w of wordSet(s)) if (w.length >= 4 && !STOP.has(w)) out.add(w);
  return out;
}

export interface SliceInput {
  entries: readonly SharedMemoryEntry[];
  /** The conversation's start day, «YYYY-MM-DD». */
  today: string;
  /** What is known at the start: the agent's and project's names, the topic, the first message. */
  hints?: readonly string[];
  budget?: number;
}

export interface MemorySlice {
  /** The facts that go in, oldest first (their order in the memory). */
  facts: SharedMemoryEntry[];
  /** How many facts are kept in all. */
  total: number;
  /** Why each went in: tests read it. */
  why: Map<string, "dated" | "named" | "confirmed" | "newest">;
}

const line = (e: SharedMemoryEntry) => `- ${e.text}`;
/** Characters a fact takes in the prompt (its line and the newline). */
const cost = (e: SharedMemoryEntry) => line(e).length + 1;

const byAge = (a: SharedMemoryEntry, b: SharedMemoryEntry) =>
  a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1;
const newestFirst = (a: SharedMemoryEntry, b: SharedMemoryEntry) =>
  a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? -1 : 1;
const touchedFirst = (a: SharedMemoryEntry, b: SharedMemoryEntry) =>
  a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : a.id < b.id ? -1 : 1;

/**
 * The slice for one conversation (pure). Tiers, each filled in its own order until the budget is
 * gone (a fact that does not fit is skipped, a shorter one after it may):
 *  a. dated facts within a week of the start day (a yearly one by its month and day), nearest first;
 *  b. facts that share a subject word with the hints, the most shared first, then the latest touched;
 *  c. facts confirmed since they were written (edited, so touched again), the latest first;
 *  d. the newest.
 * Everything fits? Then it is all there.
 */
export function sliceMemory(input: SliceInput): MemorySlice {
  const budget = input.budget ?? MEMORY_SLICE_BUDGET;
  const all = [...input.entries].sort(byAge);
  const why = new Map<string, "dated" | "named" | "confirmed" | "newest">();
  let left = budget;
  const take = (list: SharedMemoryEntry[], reason: "dated" | "named" | "confirmed" | "newest") => {
    for (const e of list) {
      if (why.has(e.id) || cost(e) > left) continue;
      why.set(e.id, reason);
      left -= cost(e);
    }
  };

  // a. dated, near the start day
  const near = all
    .flatMap((e) => {
      if (!e.on) return [];
      const d = daysFrom(e.on, e.yearly === true, input.today);
      return d >= -RECENT_DAYS && d <= UPCOMING_DAYS ? [{ e, d }] : [];
    })
    .sort((x, y) => {
      const ox = x.d >= 0 ? x.d : 100 - x.d;
      const oy = y.d >= 0 ? y.d : 100 - y.d;
      return ox !== oy ? ox - oy : x.e.id < y.e.id ? -1 : 1;
    });
  take(
    near.map((x) => x.e),
    "dated",
  );

  // b. named by the conversation
  const hint = new Set<string>();
  for (const h of input.hints ?? []) for (const w of subjectWords(h)) hint.add(w);
  if (hint.size > 0) {
    const named = all
      .map((e) => {
        let n = 0;
        for (const w of subjectWords(e.text)) if (hint.has(w)) n++;
        return { e, n };
      })
      .filter((x) => x.n > 0)
      .sort((x, y) => (x.n !== y.n ? y.n - x.n : touchedFirst(x.e, y.e)));
    take(
      named.map((x) => x.e),
      "named",
    );
  }

  // c. confirmed: touched again after they were written
  take(all.filter((e) => e.updatedAt > e.createdAt).sort(touchedFirst), "confirmed");
  // d. the newest
  take([...all].sort(newestFirst), "newest");

  return { facts: all.filter((e) => why.has(e.id)), total: all.length, why };
}

/** The slice as Markdown bullets for the prompt; `more` says how many facts stay out. */
export function renderSlice(s: MemorySlice): { text: string; more: number } {
  return { text: s.facts.map(line).join("\n"), more: s.total - s.facts.length };
}

/**
 * Facts matching a query (pure), best first: every query word counts 2 when it is a word of the
 * fact, 1 when it shares its first four letters with one (a crude stem: «viaggi» finds «viaggio»);
 * the whole phrase inside the fact adds 3; ties go to the latest touched. Nothing matching, nothing
 * returned.
 */
export function searchFacts(
  entries: readonly SharedMemoryEntry[],
  query: string,
  max = MEMORY_SEARCH_MAX,
): SharedMemoryEntry[] {
  const q = norm(query);
  if (q.length < 2) return [];
  const terms = [...wordSet(query)].filter((w) => w.length >= 2 && !STOP.has(w));
  const scored = entries
    .map((e) => {
      const n = norm(e.text);
      const have = wordSet(e.text);
      let score = ` ${n} `.includes(` ${q} `) ? 3 : 0;
      for (const t of terms) {
        if (have.has(t)) score += 2;
        else if (t.length >= 4) {
          const stem = t.slice(0, 4);
          for (const w of have)
            if (w.length >= 4 && w.startsWith(stem)) {
              score += 1;
              break;
            }
        }
      }
      return { e, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => (a.score !== b.score ? b.score - a.score : touchedFirst(a.e, b.e)));
  return scored.slice(0, Math.max(0, max)).map((x) => x.e);
}
