// The keychain as a tree (2026-12-22): service > group > sub-group > credentials. Pure: the page
// draws it, the tests read it.
import type { VaultEntry } from "@redgiant/protocol";

export interface GroupNode {
  /** The whole path under the service (`PC/Ufficio`). */
  path: string;
  /** The last part (`Ufficio`). */
  name: string;
  /** The credentials directly in this group. */
  entries: VaultEntry[];
  children: GroupNode[];
  /** Every credential in this group and below. */
  count: number;
}

export interface ServiceNode {
  service: string;
  entries: VaultEntry[];
  children: GroupNode[];
  count: number;
}

const byText = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });
const titleOf = (e: VaultEntry) => e.label || e.name;

export function buildTree(entries: readonly VaultEntry[]): ServiceNode[] {
  const services = new Map<string, ServiceNode>();
  for (const e of entries) {
    let s = services.get(e.service);
    if (!s) {
      s = { service: e.service, entries: [], children: [], count: 0 };
      services.set(e.service, s);
    }
    s.count++;
    const parts = (e.group ?? "").split("/").filter(Boolean);
    if (parts.length === 0) {
      s.entries.push(e);
      continue;
    }
    let level = s.children;
    let path = "";
    let node: GroupNode | undefined;
    for (const part of parts) {
      path = path ? `${path}/${part}` : part;
      node = level.find((g) => g.path === path);
      if (!node) {
        node = { path, name: part, entries: [], children: [], count: 0 };
        level.push(node);
      }
      node.count++;
      level = node.children;
    }
    node?.entries.push(e);
  }
  const sort = (nodes: GroupNode[]) => {
    nodes.sort((a, b) => byText(a.name, b.name));
    for (const n of nodes) {
      n.entries.sort((a, b) => byText(titleOf(a), titleOf(b)));
      sort(n.children);
    }
  };
  const out = [...services.values()].sort((a, b) => byText(a.service, b.service));
  for (const s of out) {
    s.entries.sort((a, b) => byText(titleOf(a), titleOf(b)));
    sort(s.children);
  }
  return out;
}

/** Every group path that exists under a service, parents included (for the suggestions). */
export function groupPaths(entries: readonly VaultEntry[], service: string): string[] {
  const paths = new Set<string>();
  for (const e of entries) {
    if (e.service.trim().toLowerCase() !== service.trim().toLowerCase()) continue;
    const parts = (e.group ?? "").split("/").filter(Boolean);
    for (let i = 1; i <= parts.length; i++) paths.add(parts.slice(0, i).join("/"));
  }
  return [...paths].sort(byText);
}
