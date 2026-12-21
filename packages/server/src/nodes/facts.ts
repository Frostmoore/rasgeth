// What every Rasgeth knows about the machines (3.19.1, decision 2026-12-21): its own host and each
// machine it can reach (nodes, apps on computers and phones, SSH machines), in one shape. Pure
// functions: the node list, the page and the system prompt's "Machines" section read the same facts.
// The prompt's version leaves out everything that changes by the minute (online, last seen, free
// memory and disk, battery): it is fixed for a conversation and `node_list` gives the live state.
import { statfs } from "node:fs/promises";
import {
  arch,
  cpus,
  freemem,
  homedir,
  hostname,
  networkInterfaces,
  release,
  totalmem,
  type,
  userInfo,
  version,
} from "node:os";
import type { AppMachine, MachineView, NodeView } from "@redgiant/protocol";

// ------------------------------------------------------------------ names that never repeat

/** `wanted`, or `wanted 2`, `wanted 3`… when another machine already has it (case does not matter). */
export function uniqueName(wanted: string, taken: Iterable<string>, max = 40): string {
  const used = new Set([...taken].map((n) => n.trim().toLowerCase()));
  const base = wanted.trim().slice(0, max);
  if (!used.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const tail = ` ${i}`;
    const name = `${base.slice(0, max - tail.length).trimEnd()}${tail}`;
    if (!used.has(name.toLowerCase())) return name;
  }
}

interface Nameable {
  fingerprint: string;
  name: string;
  label?: string | undefined;
  machine?: { hostname: string } | undefined;
}

/** A short piece of a fingerprint for telling machines apart: `SHA256:abcd…` gives `abcd`. */
export const fingerprintTail = (fp: string) => fp.replace(/^SHA256:/, "").slice(0, 4);

/**
 * Machines that show the same name get told apart: each one of a duplicate group is named with
 * its host name when it is known (and differs from the others), else with a piece of its
 * fingerprint, kept as its label (so it stays). Returns the same list when nothing repeats.
 */
export function disambiguate<T extends Nameable>(peers: T[], reserved: string[] = []): T[] {
  const shown = (p: T) => p.label ?? p.name;
  const groups = new Map<string, T[]>();
  for (const p of peers) {
    const k = shown(p).trim().toLowerCase();
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  const dup = new Set(
    [...groups.entries()]
      .filter(([k, g]) => g.length > 1 || reserved.some((r) => r.trim().toLowerCase() === k))
      .flatMap(([, g]) => g),
  );
  if (!dup.size) return peers;
  const taken = new Set([...reserved, ...peers.filter((p) => !dup.has(p)).map(shown)]);
  const hosts = new Map<string, number>();
  for (const p of dup) {
    const h = p.machine?.hostname.toLowerCase();
    if (h) hosts.set(h, (hosts.get(h) ?? 0) + 1);
  }
  return peers.map((p) => {
    if (!dup.has(p)) return p;
    const host = p.machine?.hostname;
    const useHost = host !== undefined && hosts.get(host.toLowerCase()) === 1;
    const suffix = useHost ? host : fingerprintTail(p.fingerprint);
    const tail = ` (${suffix})`;
    const base = shown(p)
      .slice(0, 40 - tail.length)
      .trimEnd();
    const name = uniqueName(`${base}${tail}`, taken);
    taken.add(name);
    return { ...p, label: name };
  });
}

// ------------------------------------------------------------------ this machine

let hostCache: { at: number; value: AppMachine } | undefined;

/** The server's own machine, as the facts shape says it (measured now, kept a minute). */
export async function hostMachine(dataDir?: string): Promise<AppMachine> {
  if (hostCache && Date.now() - hostCache.at < 60_000) return hostCache.value;
  const gb = (n: number) => Math.round((n / 1024 ** 3) * 10) / 10;
  const disks: NonNullable<AppMachine["disks"]> = [];
  const roots = [
    ...new Set([process.platform === "win32" ? "C:\\" : "/", dataDir].filter(Boolean)),
  ];
  for (const mount of roots as string[]) {
    try {
      const f = await statfs(mount);
      disks.push({ mount, totalGb: gb(f.blocks * f.bsize), freeGb: gb(f.bavail * f.bsize) });
    } catch {}
  }
  const addresses: NonNullable<AppMachine["addresses"]> = [];
  for (const [name, list] of Object.entries(networkInterfaces()))
    for (const a of list ?? []) {
      if (a.internal || a.family !== "IPv4") continue;
      const kind =
        /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a.address) || /tailscale/i.test(name)
          ? "tailscale"
          : /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)
            ? "lan"
            : "other";
      addresses.push({ kind, address: a.address, name });
    }
  let user: string | undefined;
  try {
    user = userInfo().username;
  } catch {}
  const c = cpus();
  const value: AppMachine = {
    hostname: hostname() || "unknown",
    os: `${type()} ${release()}`,
    osVersion: version?.() ?? release(),
    arch: arch(),
    ...(c[0]?.model && { cpu: c[0].model.trim() }),
    ...(c.length && { cores: c.length }),
    ramMb: Math.round(totalmem() / 2 ** 20),
    ramFreeMb: Math.round(freemem() / 2 ** 20),
    ...(disks.length && { disks }),
    ...(user && { user }),
    home: homedir(),
    ...(addresses.length && { addresses }),
  };
  hostCache = { at: Date.now(), value };
  return value;
}

// ------------------------------------------------------------------ one shape for every machine

export type MachineKind = "this" | "server" | "app" | "ssh";

export interface MachineFacts {
  /** The name to pass as `node` / `machine` to the tools. */
  name: string;
  kind: MachineKind;
  /** «Rasgeth server», «app on Windows», «app on Android», «SSH machine», «this machine». */
  what: string;
  /** Unknown (undefined) for SSH machines: it is only found out when one connects. */
  online?: boolean;
  lastSeen?: string;
  firstSeen?: string;
  fingerprint?: string;
  machine?: AppMachine;
  /** «commands, files, the screen»: what it can be used for. */
  abilities?: string;
  /** More facts, one short phrase each (models, graphics cards, working folder…). */
  notes: string[];
  /** How an agent uses it, one phrase. */
  use?: string;
}

const PLATFORM_WORDS: Record<string, string> = {
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
  android: "Android",
  ios: "iOS",
};

const gbOf = (mb: number) =>
  mb >= 1024 ? `${Math.round((mb / 1024) * 10) / 10} GB` : `${Math.round(mb)} MB`;
const num = (n: number) => String(Math.round(n * 10) / 10);

/** The facts of a node, as `Nodes.known` lists it. */
export function factsOfNode(n: {
  name: string;
  fingerprint: string;
  online: boolean;
  view?: NodeView | undefined;
}): MachineFacts {
  const v = n.view;
  const c = v?.capabilities;
  const notes: string[] = [];
  let machine = v?.machine;
  if (c?.gpus?.length)
    notes.push(
      `graphics: ${c.gpus.map((g) => `${g.name}${g.vramGb ? ` ${g.vramGb} GB` : ""}`).join(", ")}`,
    );
  if (c?.models.length)
    notes.push(`models: ${c.models.map((m) => `${m.provider} (${m.models.length})`).join(", ")}`);
  if (c && !v?.app) {
    if (c.sandbox.ok && c.sandbox.container === false)
      notes.push("no container: commands only for a machine that manages it");
    else if (c.sandbox.ok) notes.push("commands run in a container sandbox");
  }
  // A server that does not report a machine yet (older): what its capabilities say.
  if (!machine && c?.system) {
    machine = {
      hostname: n.name,
      os: c.system,
      ...(c.sandbox.cpus && { cores: c.sandbox.cpus }),
      ...(c.sandbox.memoryMb && { ramMb: c.sandbox.memoryMb }),
      ...(c.storage.totalBytes !== undefined && {
        disks: [
          {
            mount: "data",
            totalGb: Math.round(c.storage.totalBytes / 1024 ** 3),
            freeGb: Math.round((c.storage.freeBytes ?? 0) / 1024 ** 3),
          },
        ],
      }),
    };
  }
  const app = v?.app;
  const abilities = app
    ? (["exec", "fs", "screen"] as const)
        .filter((a) => app.abilities.includes(a))
        .map((a) => ({ exec: "commands", fs: "files", screen: "the screen" })[a])
        .join(", ") || "nothing"
    : undefined;
  const use = app
    ? [
        app.abilities.includes("exec") && `node_run node="${n.name}"`,
        app.abilities.includes("screen") && `screen_look node="${n.name}"`,
      ]
        .filter(Boolean)
        .join(", ")
    : `node_run node="${n.name}"`;
  return {
    name: n.name,
    kind: app ? "app" : "server",
    what: app ? `app on ${PLATFORM_WORDS[app.platform] ?? app.platform}` : "Rasgeth server",
    online: n.online,
    ...(v?.lastSeen && { lastSeen: v.lastSeen }),
    ...(v?.firstSeen && { firstSeen: v.firstSeen }),
    fingerprint: n.fingerprint,
    ...(machine && { machine }),
    ...(abilities && { abilities }),
    notes,
    ...(use && { use }),
  };
}

/** The facts of an SSH machine: what the person told Rasgeth about it. */
export function factsOfSsh(m: MachineView): MachineFacts {
  const windows = m.folder !== undefined && /^[A-Za-z]:[\\/]/.test(m.folder);
  return {
    name: m.name,
    kind: "ssh",
    what: "SSH machine",
    notes: [
      `${m.user}@${m.host}${m.port === 22 ? "" : `:${m.port}`}`,
      ...(m.folder ? [`working folder ${m.folder}`] : []),
      ...(windows ? ["Windows"] : []),
      ...(m.lastTest ? [`last test ${m.lastTest.ok ? "ok" : (m.lastTest.code ?? "failed")}`] : []),
    ],
    use: `ssh_run machine="${m.name}" (also ssh_list, ssh_read, ssh_copy)`,
  };
}

/** This server's own machine. */
export function factsOfHere(name: string, machine: AppMachine): MachineFacts {
  return {
    name,
    kind: "this",
    what: "this machine (where you run)",
    online: true,
    machine,
    notes: [],
  };
}

// ------------------------------------------------------------------ words

/** The hardware and the system of a machine, in short phrases. `live`: also what changes. */
function machineParts(m: AppMachine, live: boolean): string[] {
  const out: string[] = [`hostname ${m.hostname}`, `OS ${m.os}${m.arch ? ` (${m.arch})` : ""}`];
  if (m.model) out.push(`model ${m.model}`);
  if (m.cpu || m.cores)
    out.push(`CPU ${[m.cpu, m.cores ? `${m.cores} cores` : ""].filter(Boolean).join(", ")}`);
  if (m.ramMb !== undefined)
    out.push(
      `RAM ${gbOf(m.ramMb)}${live && m.ramFreeMb !== undefined ? ` (${gbOf(m.ramFreeMb)} free)` : ""}`,
    );
  if (m.disks?.length)
    out.push(
      `disks ${m.disks
        .map((d) => `${d.mount} ${num(d.totalGb)} GB${live ? ` (${num(d.freeGb)} free)` : ""}`)
        .join(", ")}`,
    );
  if (m.user) out.push(`user ${m.user}`);
  if (m.home) out.push(`home ${m.home}`);
  if (m.addresses?.length) {
    const word = { lan: "LAN", tailscale: "Tailscale", other: "address" } as const;
    out.push(`addresses ${m.addresses.map((a) => `${word[a.kind]} ${a.address}`).join(", ")}`);
  }
  if (m.screens?.length)
    out.push(
      `screens ${m.screens.map((s) => `${s.width}x${s.height}${s.scale && s.scale !== 1 ? ` @${s.scale}x` : ""}`).join(", ")}`,
    );
  if (live && m.battery)
    out.push(`battery ${Math.round(m.battery.percent)}%${m.battery.charging ? " charging" : ""}`);
  return out;
}

/** One block per machine for `node_list`: the first line as before, then its facts, indented. */
export function describeFacts(f: MachineFacts, head: string): string {
  const lines = [head];
  const parts: string[] = [];
  if (f.machine) parts.push(...machineParts(f.machine, true));
  if (f.abilities) parts.push(`can: ${f.abilities}`);
  parts.push(...f.notes);
  if (f.firstSeen) parts.push(`first seen ${f.firstSeen.slice(0, 10)}`);
  if (parts.length) lines.push(`    ${parts.join("; ")}`);
  if (f.use) lines.push(`    use: ${f.use}`);
  return lines.join("\n");
}

/**
 * The «Machines» section of the system prompt: this machine first, then each one it can reach.
 * Fixed for the conversation, so nothing that changes by the minute is in it.
 */
export function machinesSection(
  here: MachineFacts | undefined,
  others: readonly MachineFacts[],
): string {
  if (!here && !others.length) return "";
  const lines = [
    "## Machines",
    "What you know of the machines at the start of this conversation. It does not change while you work; node_list gives the live state (online, last seen, free memory) and the tools below name the machine to use. Never confuse two machines: use the exact name shown.",
  ];
  if (here)
    lines.push(
      `This machine (where you run, "${here.name}"): ${(here.machine ? machineParts(here.machine, false) : []).join("; ")}.`,
    );
  if (others.length) lines.push("Machines you can reach:");
  for (const f of [...others].sort((a, b) => a.name.localeCompare(b.name))) {
    const parts = [
      ...(f.machine ? machineParts(f.machine, false) : []),
      ...(f.abilities ? [`can: ${f.abilities}`] : []),
      ...f.notes,
    ];
    lines.push(`- "${f.name}" (${f.what}): ${parts.join("; ")}.${f.use ? ` Use: ${f.use}.` : ""}`);
  }
  return lines.join("\n");
}
