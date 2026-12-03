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

/**
 * The person already named the target in their own words («cancella il progetto prova-vecchia»)
 * and exactly one thing has that name: no question is needed for it.
 */
export function namedByPerson(
  d: CriticalDetail,
  personText: string,
  candidates: readonly string[],
): boolean {
  if (!d.target) return false;
  const base = (p: string) => (p.split(/[\\/]/).filter(Boolean).at(-1) ?? "").toLowerCase();
  const name = base(d.target);
  if (name.length < 3) return false;
  const matches = candidates.filter((c) => base(c) === name || c.toLowerCase() === name);
  return matches.length === 1 && personText.toLowerCase().includes(name);
}
