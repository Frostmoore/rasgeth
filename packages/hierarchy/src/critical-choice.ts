// What the person decided about the dangerous calls (2026-12-03): three switches (payments, keys
// going out, the protections), exceptions per agent with caps on payments, and «one confirmation
// per job». All pure and tested as tables (test/critical-choice.test.ts): change the table first.
import type {
  AgentException,
  ChoiceLevel,
  CriticalChoices,
  CriticalDetail,
} from "@redgiant/protocol";
import type { CriticalHit } from "./critical.js";

const isWinPath = (p: string) => /^[A-Za-z]:|^\\\\/.test(p);

export interface ChoiceContext {
  choices?: CriticalChoices | undefined;
  /** The exceptions of the agent that makes the call. */
  exception?: AgentException | undefined;
  /** What the call pays, when it says so (an `amount` field), in the person's currency. */
  amount?: number | undefined;
  /** What the agent already paid today. */
  spentToday?: number | undefined;
}

/** The amount a payment call names, when it does: `amount`, `total`, `price`, `value`. */
export function paymentAmount(input: unknown): number | undefined {
  if (!input || typeof input !== "object") return undefined;
  const o = input as Record<string, unknown>;
  for (const k of ["amount", "total", "price", "value"]) {
    const v = o[k];
    const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(",", ".")) : NaN;
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return undefined;
}

/**
 * Whether one of the person's choices still asks for a call of this kind: the agent's exception
 * first (with the caps of a payment: over them, or with an amount not known while a cap is set,
 * it asks), then the person's switch. Never for a kind that is not a choice.
 */
export function choiceAsks(level: ChoiceLevel, c: ChoiceContext): boolean {
  const ex = c.exception;
  if (level === "payments" && ex?.payments) {
    const p = ex.payments;
    if (!p.allow) return c.choices?.payments !== false;
    const capped = p.perOperation !== undefined || p.perDay !== undefined;
    if (capped && c.amount === undefined) return true;
    if (p.perOperation !== undefined && (c.amount ?? 0) > p.perOperation) return true;
    if (p.perDay !== undefined && (c.spentToday ?? 0) + (c.amount ?? 0) > p.perDay) return true;
    return false;
  }
  if (level !== "payments" && ex?.[level] === true) return false;
  return c.choices?.[level] !== false;
}

/**
 * Whether the agent's own exception lets this kind through (the person said «this agent may»,
 * caps respected): then no other question about the call is asked either, unlike a switch that
 * is off, which only makes it an ordinary request.
 */
export function exceptionAllows(level: ChoiceLevel, c: ChoiceContext): boolean {
  const ex = c.exception;
  const on = level === "payments" ? ex?.payments?.allow === true : ex?.[level] === true;
  return on && !choiceAsks(level, { exception: ex, amount: c.amount, spentToday: c.spentToday });
}

/** The hits that still reach the person: a choice that is off or excepted makes its hits ordinary. */
export function applyChoices(hits: readonly CriticalHit[], c: ChoiceContext): CriticalHit[] {
  return hits.filter(
    (h) => h.level === "never" || h.level === "ask" || choiceAsks(h.level as ChoiceLevel, c),
  );
}

// -------------------------------------------------------------------------------------------
// One confirmation per job

const lower = (p: string) =>
  isWinPath(p) ? p.toLowerCase().replace(/\\+$/, "") : p.replace(/\/+$/, "") || "/";

/** The disk a device names: `/dev/sdb1` and `/dev/sdb` are one; `nvme0n1p2` is `nvme0n1`. */
const diskOf = (t: string) =>
  t
    .trim()
    .toLowerCase()
    .replace(/(nvme\d+n\d+|mmcblk\d+)p\d+$/, "$1")
    .replace(/^(\/dev\/(?:sd|hd|vd|xvd)[a-z]+)\d+$/, "$1")
    .replace(/^(\/dev\/disk\d+)s\d+$/, "$1");

/** The family and the target a confirmation is about, or undefined when it names none. */
export function grantKey(d: CriticalDetail): { family: string; target: string } | undefined {
  // A redaction's own check needs the person's yes every time: never carried over.
  if (!d.target || d.action === "redact") return undefined;
  if (d.action.startsWith("disk-")) return { family: "disk", target: diskOf(d.target) };
  if (d.action === "db-drop") return { family: "db", target: d.target.toLowerCase() };
  if (d.action.startsWith("delete-") || d.action === "protect-delete")
    return { family: "delete", target: lower(d.target) };
  return { family: d.action, target: d.target };
}

const within = (path: string, base: string) =>
  path === base ||
  path.startsWith(
    base.endsWith("/") || base.endsWith("\\") ? base : `${base}${isWinPath(base) ? "\\" : "/"}`,
  );

/**
 * What the person confirmed, by conversation (a job): after one yes, every action on the same
 * target (a deletion under a folder that was confirmed counts as the same) passes until the
 * job ends (`end`); another target asks again. A request without a target is never granted.
 */
export class CriticalGrants {
  private readonly granted = new Map<string, { family: string; target: string }[]>();

  grant(sessionId: string, details: readonly CriticalDetail[]): void {
    for (const d of details) {
      const k = grantKey(d);
      if (!k) continue;
      const list = this.granted.get(sessionId) ?? [];
      list.push(k);
      this.granted.set(sessionId, list);
    }
  }

  has(sessionId: string, d: CriticalDetail): boolean {
    const k = grantKey(d);
    if (!k) return false;
    return (this.granted.get(sessionId) ?? []).some(
      (g) =>
        g.family === k.family &&
        (k.family === "delete" ? within(k.target, g.target) : g.target === k.target),
    );
  }

  /** The job ended (the turn or the task): nothing stays confirmed. */
  end(sessionId: string): void {
    this.granted.delete(sessionId);
  }
}

// -------------------------------------------------------------------------------------------
// What the person named themselves (2026-12-05)

/** A message the person wrote themself in this conversation (never an agent's, a webhook's…). */
export interface PersonWords {
  text: string;
  /** When it was written, in ms. */
  ts: number;
}

/** A project the server knows: its folder is the target of a «delete the whole project». */
export interface ProjectName {
  id: string;
  name: string;
  path: string;
}

/**
 * The deletions the person can name so no second question is asked: a whole project, a database,
 * a folder of their own. Never the home, a disk, `inside` deletions, `.git`, an unresolved
 * variable, what the system's own files are, payments, secrets or the protections: those are not
 * here, and the «never» level never reaches this far.
 */
export const NAMEABLE_ACTIONS = ["delete-project", "delete-important", "db-drop"] as const;

/** How far back the person's words count, and how many of their last messages. */
export const NAMED_WINDOW_MS = 30 * 60_000;
export const NAMED_LAST_MESSAGES = 2;
/** A longer message is probably something pasted or forwarded, not an order. */
export const NAMED_MAX_CHARS = 400;

const DELETE_WORDS =
  /\b(?:cancella\w*|elimina\w*|rimuovi\w*|rimuover\w*|butta\w*|distrugg\w*|togli\w*|droppa\w*|delete\w*|remove\w*|drop|erase\w*|destroy\w*|wipe\w*|rm)\b/i;
/** Any doubt in the words: the answer is to ask. */
const DOUBT_WORDS =
  /\b(?:non|mai|no|senza|evita\w*|aspetta\w*|ferma\w*|dont|don't|do not|never|without|avoid|wait|stop|should i|devo|vorrei sapere|cosa succede)\b/i;
/** Quoted, forwarded or pasted: a line starting with `>`, a code fence, «forwarded», «inoltrato». */
const PASTED = /^\s*>|```|\b(?:forwarded message|messaggio inoltrato|inoltrato)\b/im;

const norm = (p: string) =>
  (isWinPath(p) ? p.replace(/\//g, "\\").toLowerCase() : p).replace(/[\\/]+$/, "") || p;
const escapeRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The whole token `needle` in `text`: not inside a longer name (letters, digits, `-`, `_`, `.`, a path). */
function hasToken(text: string, needle: string): boolean {
  if (needle.length < 3) return false;
  const re = new RegExp(`(?<![\\w./\\\\-])${escapeRe(needle)}(?![\\w-]|[./\\\\]\\w)`, "i");
  return re.test(text);
}

/**
 * The person named exactly what the call deletes, in their own recent words: no second question.
 * Conservative on every side (change the table first, test/critical-choice.test.ts):
 *  - only `NAMEABLE_ACTIONS` with a target and not `inside`;
 *  - only the person's last `NAMED_LAST_MESSAGES` messages of this conversation, written within
 *    `NAMED_WINDOW_MS`, short, a deletion word in them and no doubt («non», «aspetta»…), not pasted;
 *  - the target is matched exactly, never fuzzily: a project by its name, its id or its folder (the
 *    call's folder must be that project's folder, and only one project has that name), a database
 *    by its name as the call gives it, a folder by its absolute path.
 * Returns what the person said (for the log) or undefined, which means: ask.
 */
export function namedByPerson(
  d: CriticalDetail,
  words: readonly PersonWords[],
  projects: readonly ProjectName[],
  now: number,
): { matched: string; quote: string } | undefined {
  if (!(NAMEABLE_ACTIONS as readonly string[]).includes(d.action)) return undefined;
  if (!d.target || d.inside || d.machine || d.node) return undefined;
  const recent = [...words]
    .sort((a, b) => b.ts - a.ts)
    .slice(0, NAMED_LAST_MESSAGES)
    .filter(
      (w) =>
        now - w.ts <= NAMED_WINDOW_MS &&
        w.ts <= now + 60_000 &&
        w.text.length <= NAMED_MAX_CHARS &&
        DELETE_WORDS.test(w.text) &&
        !DOUBT_WORDS.test(w.text) &&
        !PASTED.test(w.text),
    );
  if (recent.length === 0) return undefined;
  // What can be said to mean this target, exactly.
  let names: string[];
  if (d.action === "delete-project") {
    const mine = projects.filter((p) => norm(p.path) === norm(d.target as string));
    if (mine.length !== 1) return undefined;
    const p = mine[0] as ProjectName;
    // Another project with the same name or id: the words do not say which.
    const clash = (x: string) =>
      projects.filter((q) => q.name.toLowerCase() === x || q.id.toLowerCase() === x).length;
    names = [p.name, p.id, p.path].filter(
      (x, i, all) => all.indexOf(x) === i && (x === p.path || clash(x.toLowerCase()) === 1),
    );
  } else if (d.action === "db-drop") {
    names = [d.target];
  } else {
    // A folder: its whole absolute path, as the call gives it (a bare name could be anywhere).
    if (!/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(d.target)) return undefined;
    names = [d.target, norm(d.target), norm(d.target).replace(/\\/g, "/")];
  }
  for (const w of recent)
    for (const n of names)
      if (hasToken(w.text, n)) return { matched: n, quote: w.text.trim().slice(0, 200) };
  return undefined;
}
