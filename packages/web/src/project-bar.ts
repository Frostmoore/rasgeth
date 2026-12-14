// The left bar's project groups (p3.17.2): closed until the person opens one, remembered per
// project on this device, and a badge that says what hides inside a closed group (agents at work,
// requests waiting for the person) so nothing important disappears.

const KEY = "rg.openProjects";

/** The project groups the person left open (their ids). Closed by default. */
export function loadOpenProjects(storage: Pick<Storage, "getItem"> = localStorage): Set<string> {
  try {
    const v = JSON.parse(storage.getItem(KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

/** Keeps the open `p:<id>` keys of the bar's open set (nothing else is remembered). */
export function saveOpenProjects(
  open: Set<string>,
  storage: Pick<Storage, "setItem"> = localStorage,
): void {
  const ids = [...open].flatMap((k) => (k.startsWith("p:") ? [k.slice(2)] : [])).sort();
  storage.setItem(KEY, JSON.stringify(ids));
}

interface Req {
  agentId: string;
}
interface Ag {
  id: string;
  projectId: string | null;
}
interface Row {
  agentId: string;
  projectId?: string | null;
  running: boolean;
}

/** What a project's group hides: requests/questions waiting for the person and turns running. */
export function projectBadge(
  projectId: string,
  agents: readonly Ag[],
  waiting: readonly Req[],
  rows: readonly Row[],
): { waiting: number; running: number } {
  const ids = new Set(agents.filter((a) => a.projectId === projectId).map((a) => a.id));
  return {
    waiting: waiting.filter((r) => ids.has(r.agentId)).length,
    running: new Set(
      rows
        .filter((r) => r.running && (r.projectId === projectId || ids.has(r.agentId)))
        .map((r) => r.agentId),
    ).size,
  };
}
