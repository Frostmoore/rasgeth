// The Team page's order (p3.20.2): «Last use» (the default) or «My order». Pure functions, tested as
// a table; the same rules are in the app (`apps/companion/lib/api/team_order.dart`).
import type { Agent, TeamOrderPref } from "./api.js";

/**
 * When each agent was last in a conversation, from the conversation rows the page holds (they follow
 * the live connection, so a turn just ended counts at once).
 */
export function sessionUse(
  rows: { agentId: string; createdAt: string; lastAt?: string | null; repliedAt?: string | null }[],
): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows)
    for (const t of [r.createdAt, r.lastAt, r.repliedAt]) {
      const at = Date.parse(t ?? "");
      if (at && at > (out.get(r.agentId) ?? 0)) out.set(r.agentId, at);
    }
  return out;
}

const usedAt = (a: Pick<Agent, "id" | "lastUsedAt">, seen: Map<string, number>): number =>
  Math.max(Date.parse(a.lastUsedAt ?? "") || 0, seen.get(a.id) ?? 0);

/**
 * The agents in the person's order. «mine»: those they placed, in their order, then the others
 * (never placed) by last use. «recent»: most recently used first, never used last, ties by name.
 */
export function orderAgents(
  list: Agent[],
  pref: TeamOrderPref,
  seen: Map<string, number> = new Map(),
): Agent[] {
  const recent = [...list].sort(
    (a, b) => usedAt(b, seen) - usedAt(a, seen) || a.name.localeCompare(b.name),
  );
  if (pref.teamOrder !== "mine") return recent;
  const place = new Map(pref.teamManual.map((id, i) => [id, i]));
  const placed = recent
    .filter((a) => place.has(a.id))
    .sort((a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0));
  return [...placed, ...recent.filter((a) => !place.has(a.id))];
}

/** `order` without `id`, with it put back before or after `target`; unchanged if one is unknown. */
export function dropNear(order: string[], id: string, target: string, after: boolean): string[] {
  if (id === target || !order.includes(id) || !order.includes(target)) return order;
  const rest = order.filter((x) => x !== id);
  const at = rest.indexOf(target) + (after ? 1 : 0);
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}

/**
 * `id` one step up or down among the agents of its `group` (the ones shown together), inside the
 * whole `order`: it takes the neighbour's place. At the end of the group nothing moves.
 */
export function stepIn(order: string[], group: string[], id: string, delta: -1 | 1): string[] {
  const i = group.indexOf(id);
  const next = group[i + delta];
  if (i < 0 || next === undefined) return order;
  return dropNear(order, id, next, delta > 0);
}
