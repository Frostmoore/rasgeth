// Disk watch (p3.20.9). One Rust project grew to 270 GB on the person's server (every agent's worktree built its own
// `target/`) and the disk was at 510 of 550 GB before anyone noticed. Rasgeth measures each project's folder (all its
// worktrees included) now and then, at the lowest priority and never inside a turn, and tells the person ONCE when a
// project passes their threshold, or the disk holding the data fills up, and again only after another big step.
// The decisions are pure functions (tested as a table); the measuring and the notifying are injected, so the tests
// run on a fake clock.
import { execFile } from "node:child_process";
import { lstat, readdir, statfs } from "node:fs/promises";
import { join, relative, sep } from "node:path";

const GB = 1024 ** 3;

export interface DiskWarnSettings {
  /** A project's folder this big (GB) is told to the person. */
  projectGb: number;
  /** The disk holding the data this full (percent) is told to the person. */
  diskPct: number;
}

export const DEFAULT_DISK_WARN: DiskWarnSettings = { projectGb: 50, diskPct: 85 };
export const PROJECT_GB_RANGE = { min: 5, max: 1000 } as const;
export const DISK_PCT_RANGE = { min: 50, max: 99 } as const;

/** A settings value from outside (the person's file or request) brought into range; anything else is the default. */
export function cleanWarnSettings(raw: unknown): DiskWarnSettings {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const num = (v: unknown, d: number, lo: number, hi: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d;
  return {
    projectGb: num(
      o.projectGb,
      DEFAULT_DISK_WARN.projectGb,
      PROJECT_GB_RANGE.min,
      PROJECT_GB_RANGE.max,
    ),
    diskPct: num(o.diskPct, DEFAULT_DISK_WARN.diskPct, DISK_PCT_RANGE.min, DISK_PCT_RANGE.max),
  };
}

/** The «big step» after a warning: the project must grow by this much (GB) to be told again. */
export const projectStepGb = (warnGb: number) => Math.max(5, Math.round(warnGb / 2));
/** The disk's: percentage points. */
export const DISK_STEP_PCT = 5;

/**
 * One value against its threshold. `last` is the value at the last warning (null: none since it was last below).
 * Warns on crossing the threshold, then again only each `step` higher; it counts as «below» (and forgets its last
 * warning, so the next crossing warns again) only under 90 % of the threshold, so a value hovering around the line
 * does not warn over and over.
 */
export function decideCrossing(i: {
  value: number;
  threshold: number;
  step: number;
  last: number | null;
}): {
  warn: boolean;
  last: number | null;
} {
  if (i.value < i.threshold)
    return { warn: false, last: i.value < i.threshold * 0.9 ? null : i.last };
  if (i.last === null || i.value >= i.last + i.step) return { warn: true, last: i.value };
  return { warn: false, last: i.last };
}

export interface FolderSize {
  /** Path inside the project, `/`-separated (`.worktrees/agent_x/target`). */
  rel: string;
  bytes: number;
}

export interface Measured {
  bytes: number;
  /** The biggest folders (top 3). */
  top: FolderSize[];
  /** When it was measured (ms). */
  at: number;
}

/**
 * The biggest folders of a project, as specific as the listing goes: a folder that has listed folders under it is
 * left to them (`.worktrees` gives way to `.worktrees/agent_x/target`).
 */
export function biggestFolders(entries: FolderSize[], n = 3): FolderSize[] {
  const folders = entries.filter((e) => e.rel !== "" && e.rel !== "." && e.bytes > 0);
  const hasChild = (e: FolderSize) => folders.some((o) => o !== e && o.rel.startsWith(`${e.rel}/`));
  return folders
    .filter((e) => !hasChild(e))
    .sort((a, b) => b.bytes - a.bytes || a.rel.localeCompare(b.rel))
    .slice(0, n);
}

/** `du -k -d 3` output into sizes relative to `root`; the root's own line is the total. */
export function parseDu(output: string, root: string): { total: number; entries: FolderSize[] } {
  const base = root.replace(/[\\/]+$/, "");
  let total = 0;
  const entries: FolderSize[] = [];
  for (const line of output.split(/\r?\n/)) {
    const m = /^(\d+)\s+(.+)$/.exec(line);
    if (!m) continue;
    const bytes = Number(m[1]) * 1024;
    const path = (m[2] ?? "").replace(/[\\/]+$/, "");
    if (path === base) total = bytes;
    else if (path.startsWith(`${base}/`) || path.startsWith(`${base}\\`))
      entries.push({ rel: path.slice(base.length + 1).replaceAll("\\", "/"), bytes });
  }
  return { total, entries };
}

/** «73 GB», «2.4 GB», «640 MB». */
export function fmtSize(bytes: number): string {
  if (bytes >= 10 * GB) return `${Math.round(bytes / GB)} GB`;
  if (bytes >= GB) return `${(bytes / GB).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

const TEXTS = {
  en: {
    project: "{name} takes {size} of disk",
    projectBody:
      "The project's folder, all its agents' worktrees included, passed your threshold ({limit} GB). The biggest folders: {top}. A build folder per worktree is the usual cause; you can change the threshold in Settings > Projects.",
    disk: "The disk is {pct}% full",
    diskBody:
      "The disk holding Rasgeth's data is {pct}% full ({free} free). The biggest projects: {top}.",
    none: "nothing measured yet",
  },
  it: {
    project: "{name} occupa {size} di disco",
    projectBody:
      "La cartella del progetto, con i worktree di tutti i suoi agenti, ha superato la tua soglia ({limit} GB). Le cartelle più grosse: {top}. Di solito la causa è una cartella di build per ogni worktree; la soglia si cambia in Impostazioni > Progetti.",
    disk: "Il disco è pieno al {pct}%",
    diskBody:
      "Il disco dove stanno i dati di Rasgeth è pieno al {pct}% ({free} liberi). I progetti più grossi: {top}.",
    none: "ancora niente di misurato",
  },
} as const;

const fill = (text: string, vars: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? "");

/** The notice for a project that passed its threshold. */
export function projectWarnText(
  lang: "it" | "en",
  p: { name: string; bytes: number; limitGb: number; top: FolderSize[] },
): { title: string; text: string } {
  const t = TEXTS[lang];
  const top = p.top.map((f) => `${f.rel} ${fmtSize(f.bytes)}`).join(", ") || t.none;
  return {
    title: fill(t.project, { name: p.name, size: fmtSize(p.bytes) }),
    text: fill(t.projectBody, { limit: String(p.limitGb), top }),
  };
}

/** The notice for the disk holding the data filling up. */
export function diskWarnText(
  lang: "it" | "en",
  d: { pct: number; freeBytes: number; projects: { name: string; bytes: number }[] },
): { title: string; text: string } {
  const t = TEXTS[lang];
  const top =
    [...d.projects]
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 3)
      .map((p) => `${p.name} ${fmtSize(p.bytes)}`)
      .join(", ") || t.none;
  return {
    title: fill(t.disk, { pct: String(Math.round(d.pct)) }),
    text: fill(t.diskBody, { pct: String(Math.round(d.pct)), free: fmtSize(d.freeBytes), top }),
  };
}

/** What the watch remembers between restarts, per person: each project's size at its last warning, the disk's too. */
export interface WarnState {
  projects: Record<string, number>;
  disk: number | null;
}

/** Measures a project's folder: the total and the folders in it three levels deep. */
export type Measure = (root: string) => Promise<{ total: number; entries: FolderSize[] }>;

function run(file: string, args: string[]): Promise<string> {
  return new Promise((ok, fail) => {
    execFile(
      file,
      args,
      { maxBuffer: 256 * 1024 * 1024, timeout: 20 * 60_000, windowsHide: true },
      (err, out) => (err && !out ? fail(err) : ok(String(out))),
    );
  });
}

/** Walks a folder (where `du` is not there): sizes at three levels. Slow on huge trees but low in memory. */
export async function walkMeasure(root: string): Promise<{ total: number; entries: FolderSize[] }> {
  const sizes = new Map<string, number>();
  let total = 0;
  const walk = async (dir: string, chain: string[]): Promise<void> => {
    const names = await readdir(dir).catch(() => [] as string[]);
    for (const name of names) {
      const path = join(dir, name);
      const st = await lstat(path).catch(() => undefined);
      if (!st) continue;
      if (st.isDirectory()) await walk(path, chain.length < 3 ? [...chain, path] : chain);
      else {
        const size = st.blocks ? st.blocks * 512 : st.size;
        total += size;
        for (const c of chain) sizes.set(c, (sizes.get(c) ?? 0) + size);
      }
    }
    // Let the turns breathe between folders.
    await new Promise((r) => setImmediate(r));
  };
  await walk(root, []);
  return {
    total,
    entries: [...sizes].map(([p, bytes]) => ({
      rel: relative(root, p).split(sep).join("/"),
      bytes,
    })),
  };
}

/** The real measure: `du` at the lowest CPU and disk priority, else a walk. */
export const duMeasure: Measure = async (root) => {
  if (process.platform !== "win32") {
    const du = ["-k", "-d", "3", root];
    for (const [file, args] of [
      ["nice", ["-n", "19", "ionice", "-c3", "du", ...du]],
      ["nice", ["-n", "19", "du", ...du]],
      ["du", du],
    ] as const) {
      try {
        const parsed = parseDu(await run(file, [...args]), root);
        if (parsed.total > 0) return parsed;
      } catch {}
    }
  }
  return walkMeasure(root);
};

/** The disk holding `dir`: percent used and bytes free (null when it cannot be read). */
export async function diskOf(dir: string): Promise<{ pct: number; freeBytes: number } | null> {
  const s = await statfs(dir).catch(() => undefined);
  if (!s || s.blocks === 0) return null;
  const total = s.blocks * s.bsize;
  const free = s.bavail * s.bsize;
  return { pct: ((total - free) / total) * 100, freeBytes: free };
}

export interface WatchedProject {
  ownerId: string;
  id: string;
  name: string;
  path: string;
}

export interface DiskWatchOptions {
  projects: () => Promise<WatchedProject[]>;
  settings: (ownerId: string) => Promise<DiskWarnSettings>;
  loadState: (ownerId: string) => Promise<WarnState>;
  saveState: (ownerId: string, state: WarnState) => Promise<void>;
  /** One notice on every channel (the page, the app, the linked chats). */
  notify: (ownerId: string, n: { title: string; text: string; key: string }) => Promise<void>;
  language: (ownerId: string) => "it" | "en";
  /** The folder whose disk is watched (the data). */
  dataDir: string;
  measure?: Measure;
  disk?: (dir: string) => Promise<{ pct: number; freeBytes: number } | null>;
  /** The clock (ms); tests move it. */
  now?: () => number;
  /** A project is measured again after this long (default 30 minutes). */
  everyMs?: number;
  /** How often the watch looks (default 10 minutes). */
  checkMs?: number;
  /** A first look this long after the start, so the start itself stays quiet (default 3 minutes). */
  startAfterMs?: number;
}

export class DiskWatch {
  private readonly sizes = new Map<string, Measured>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private stopped = false;

  constructor(private readonly o: DiskWatchOptions) {}

  private now(): number {
    return this.o.now ? this.o.now() : Date.now();
  }

  /** The last measure of a project; undefined until it is measured. */
  sizeOf(projectId: string): Measured | undefined {
    return this.sizes.get(projectId);
  }

  start(): void {
    this.stopped = false;
    const loop = (after: number) => {
      this.timer = setTimeout(() => {
        void this.tick()
          .catch((err) => console.warn(`disk watch: ${(err as Error).message}`))
          .finally(() => !this.stopped && loop(this.o.checkMs ?? 10 * 60_000));
      }, after);
      this.timer.unref?.();
    };
    loop(this.o.startAfterMs ?? 3 * 60_000);
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  /** One look: the projects whose measure is old, one after the other, then the disk. Never overlaps itself. */
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const list = await this.o.projects();
      const states = new Map<string, WarnState>();
      const stateOf = async (ownerId: string) => {
        let s = states.get(ownerId);
        if (!s) {
          s = await this.o.loadState(ownerId);
          states.set(ownerId, s);
        }
        return s;
      };
      const dirty = new Set<string>();
      for (const p of list) {
        const known = this.sizes.get(p.id);
        if (known && this.now() - known.at < (this.o.everyMs ?? 30 * 60_000)) continue;
        const m = await (this.o.measure ?? duMeasure)(p.path).catch(() => undefined);
        if (!m) continue;
        const measured: Measured = {
          bytes: m.total,
          top: biggestFolders(m.entries),
          at: this.now(),
        };
        this.sizes.set(p.id, measured);
        const cfg = await this.o.settings(p.ownerId);
        const state = await stateOf(p.ownerId);
        const d = decideCrossing({
          value: measured.bytes / GB,
          threshold: cfg.projectGb,
          step: projectStepGb(cfg.projectGb),
          last: state.projects[p.id] ?? null,
        });
        if (d.last !== (state.projects[p.id] ?? null)) {
          if (d.last === null) delete state.projects[p.id];
          else state.projects[p.id] = d.last;
          dirty.add(p.ownerId);
        }
        if (d.warn) {
          const text = projectWarnText(this.o.language(p.ownerId), {
            name: p.name,
            bytes: measured.bytes,
            limitGb: cfg.projectGb,
            top: measured.top,
          });
          await this.o.notify(p.ownerId, { ...text, key: `disk:${p.id}` }).catch(() => {});
        }
      }
      // The disk holding the data: one notice per person for it, the machine's being one.
      const disk = await (this.o.disk ?? diskOf)(this.o.dataDir);
      if (disk) {
        for (const ownerId of new Set(list.map((p) => p.ownerId))) {
          const cfg = await this.o.settings(ownerId);
          const state = await stateOf(ownerId);
          const d = decideCrossing({
            value: disk.pct,
            threshold: cfg.diskPct,
            step: DISK_STEP_PCT,
            last: state.disk,
          });
          if (d.last !== state.disk) {
            state.disk = d.last;
            dirty.add(ownerId);
          }
          if (d.warn) {
            const text = diskWarnText(this.o.language(ownerId), {
              pct: disk.pct,
              freeBytes: disk.freeBytes,
              projects: list
                .filter((p) => p.ownerId === ownerId)
                .map((p) => ({ name: p.name, bytes: this.sizes.get(p.id)?.bytes ?? 0 })),
            });
            await this.o.notify(ownerId, { ...text, key: "disk" }).catch(() => {});
          }
        }
      }
      for (const ownerId of dirty) {
        const s = states.get(ownerId);
        if (s) await this.o.saveState(ownerId, s).catch(() => {});
      }
    } finally {
      this.running = false;
    }
  }
}
