import { z } from "zod";

/** A calendar day, «YYYY-MM-DD», and a real one (not 2026-02-31). */
export const MemoryDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "a real date");

/** How «Cosa so di te» groups the facts: people, work, tastes, dates, the rest. */
export const MemoryGroup = z.enum(["people", "work", "tastes", "dates", "other"]);
export type MemoryGroup = z.infer<typeof MemoryGroup>;
/** The groups the learner may name itself (a dated fact is always «dates»). */
export const MemoryCategory = z.enum(["people", "work", "tastes", "other"]);
export type MemoryCategory = z.infer<typeof MemoryCategory>;

/**
 * One thing RedGiant knows about the person (G33.2): shared by every agent, learned from the
 * conversations or written by the person. Rebuilt from the `memory.changed` events.
 */
export const SharedMemoryEntry = z.object({
  id: z.string(),
  text: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Who wrote it first: "human", "auto", "import" or an agent's id. */
  by: z.string(),
  /** The conversation it came from, if any. */
  sessionId: z.string().nullable(),
  agentId: z.string().nullable(),
  /** A date the fact is about (a birthday, a trip, a deadline); facts without one have none (p3.17.0). */
  on: MemoryDay.optional(),
  /** The date comes back every year (a birthday, an anniversary): only the day and month count. */
  yearly: z.boolean().optional(),
  /** What the fact is about, when the learner said so. */
  cat: MemoryCategory.optional(),
  /** Filled by the server for the page: where «Cosa so di te» puts it. */
  group: MemoryGroup.optional(),
  /** Filled by the server for the page: the conversation's title and the agent's name. */
  sessionTitle: z.string().nullable().optional(),
  agentName: z.string().nullable().optional(),
});
export type SharedMemoryEntry = z.infer<typeof SharedMemoryEntry>;

/** One change to the shared memory, newest first in the page; undoable once. */
export const SharedMemoryChange = z.object({
  seq: z.number().int(),
  ts: z.string(),
  memoryId: z.string(),
  /** `forgotten`: erased for good, its text gone from every earlier change too. */
  action: z.enum(["added", "edited", "removed", "forgotten"]),
  text: z.string(),
  before: z.string().optional(),
  /** The fact's date after the change (and before it, for an edit): see `SharedMemoryEntry.on`. */
  on: MemoryDay.nullable().optional(),
  yearly: z.boolean().optional(),
  beforeOn: MemoryDay.nullable().optional(),
  beforeYearly: z.boolean().optional(),
  cat: MemoryCategory.optional(),
  by: z.string(),
  sessionId: z.string().nullable(),
  /** This change was taken back (by the change with this seq). */
  undoneBy: z.number().int().optional(),
  /** This change takes back another one. */
  undoOf: z.number().int().optional(),
  /** Made by the housekeeping pass (p3.17.1). */
  tidy: z.boolean().optional(),
});
export type SharedMemoryChange = z.infer<typeof SharedMemoryChange>;

export const SharedMemoryView = z.object({
  /** It learns by itself from the conversations. */
  auto: z.boolean(),
  entries: z.array(SharedMemoryEntry),
  changes: z.array(SharedMemoryChange),
  /** Characters used and allowed: the whole memory goes into every new conversation. */
  used: z.number().int(),
  limit: z.number().int(),
  /** How many facts are kept, and how many of them go into each new conversation at most (p3.17.1). */
  count: z.number().int().optional(),
  promptBudget: z.number().int().optional(),
  /** When the last housekeeping pass ended, and the facts of the person's that look alike. */
  tidiedAt: z.string().optional(),
  similar: z.array(z.array(z.string())).optional(),
});
export type SharedMemoryView = z.infer<typeof SharedMemoryView>;

const KEYWORDS: [MemoryCategory, RegExp][] = [
  [
    "people",
    /\b(madre|padre|mamma|pap[aà]|moglie|marito|figli[oa]?|figli|sorella|fratello|nonn[oa]|zi[oa]|cugin[oa]|amic[oa]|amici|fidanzat[oa]|compagn[oa]|collega|capo|mother|father|wife|husband|daughter|son|sister|brother|friend|partner|colleague|boss|girlfriend|boyfriend|kids?|children|parents?)\b/i,
  ],
  [
    "work",
    /\b(lavor[oa]|lavorare|progett[oi]|client[ei]|azienda|societ[aà]|ufficio|riunione|codice|sviluppat\w+|programm\w+|work|works|job|project|projects|client|company|office|meeting|code|developer|startup|business|repo|server)\b/i,
  ],
  [
    "tastes",
    /\b(piace|piacciono|ama|amo|adora|preferisce|odia|gusti|tifos[oa]|vegetarian\w*|vegan\w*|likes?|loves?|prefers?|hates?|favou?rite|favorit[oa]|enjoys?|hobby|musica|music|film|libri|books?)\b/i,
  ],
];

/**
 * Where «Cosa so di te» puts a fact (pure): a dated one is «dates»; else the learner's own word;
 * else a guess by keywords in Italian and English; else «other».
 */
export function memoryGroup(e: Pick<SharedMemoryEntry, "text" | "on" | "cat">): MemoryGroup {
  if (e.on) return "dates";
  if (e.cat) return e.cat;
  for (const [g, re] of KEYWORDS) if (re.test(e.text)) return g;
  return "other";
}
