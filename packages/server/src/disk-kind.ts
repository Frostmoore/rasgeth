// Mechanical disks (p3.15.11). A model read on demand (mmap, `--lazy-mode on`) from a spinning disk is read in small
// pieces at every token: Qwen4's 11 GB per-layer table on Rig's HDD gave 6-8 t/s against 60 with everything in RAM
// (2026-12-08). So where the model's file sits on a rotational disk and the RAM free can hold it, it is loaded whole.
// The probe asks the operating system (never a shell, `execFile`); the decision is a pure function.

import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { posix, win32 } from "node:path";

export interface DiskProbe {
  /** true: a spinning disk; false: solid state; undefined: not known (treated as solid state: today's behaviour). */
  rotational(path: string): Promise<boolean | undefined>;
}

export type LoadChoice =
  | { mode: "ram"; reason: "mechanical_disk" | "room_in_ram" }
  | { mode: "mmap"; reason: "solid_state" | "unknown_disk" | "no_room_in_ram" };

/** RAM left for the system and the engine beyond the model's own weights, GB. */
export const RAM_MARGIN_GB = 2;

/**
 * Whether the model is read whole into RAM (p3.15.11): only on a spinning disk and when the free RAM holds it with a
 * margin. A disk that is not known (or a Mac, always solid state) keeps the file mapped. Never "ram" when the model
 * would not fit: the system would swap, which is worse than reading the disk.
 */
export function decideLoad(i: {
  rotational: boolean | undefined;
  modelGb: number;
  freeRamGb: number;
  /**
   * The model carries a table read on demand (Qwen4's per-layer embeddings): even from an SSD, one read per token and
   * layer costs (Rig, 2026-12-08: reading 1.2k -> 1.6-2.0k t/s, writing +7% with it in RAM), so it goes whole into RAM
   * when the RAM has room for all of it; else it stays read on demand (Coder: 23 GB for a 29 GB model).
   */
  lazyTable?: boolean;
}): LoadChoice {
  const roomInRam = i.modelGb + RAM_MARGIN_GB <= i.freeRamGb;
  if (i.rotational !== true && i.lazyTable && roomInRam)
    return { mode: "ram", reason: "room_in_ram" };
  if (i.rotational === undefined) return { mode: "mmap", reason: "unknown_disk" };
  if (!i.rotational) return { mode: "mmap", reason: "solid_state" };
  return roomInRam
    ? { mode: "ram", reason: "mechanical_disk" }
    : { mode: "mmap", reason: "no_room_in_ram" };
}

/** The line the engine's log and status carry when the rule applied (the person reads it). */
export const MECHANICAL_DISK_LINE = "disco meccanico: modello caricato in RAM";

/** The block device number of a stat's `dev` on Linux (glibc's major/minor split). */
export function majorMinor(dev: number | bigint): { major: number; minor: number } {
  const d = BigInt(dev);
  const major = Number(((d >> 8n) & 0xfffn) | ((d >> 32n) & ~0xfffn));
  const minor = Number((d & 0xffn) | ((d >> 12n) & ~0xffn));
  return { major, minor };
}

/** The drive letter of a Windows path ("E:\\models\\x.gguf"), or of WSL's view of it ("/mnt/e/models/x.gguf"). */
export function driveLetter(path: string): string | undefined {
  const m = /^([a-zA-Z]):[\\/]/.exec(path) ?? /^\/mnt\/([a-zA-Z])(?:\/|$)/.exec(path);
  return m?.[1]?.toUpperCase();
}

/** What `Get-PhysicalDisk` says of a volume's disk ("HDD", "SSD", "Unspecified"/"SCM"/empty). */
export function parseMediaType(out: string): boolean | undefined {
  const t = out.trim().split(/\r?\n/)[0]?.trim().toUpperCase() ?? "";
  if (t === "HDD") return true;
  if (t === "SSD") return false;
  return undefined;
}

export interface DiskProbeDeps {
  platform?: NodeJS.Platform;
  /** Runs a program with its arguments (no shell); the output, or undefined on failure. */
  run?: (file: string, args: string[]) => Promise<string | undefined>;
  /** stat's device number of a path, undefined when it cannot be read. */
  devOf?: (path: string) => Promise<number | bigint | undefined>;
  /** A file's text, undefined when it is not there. */
  read?: (path: string) => Promise<string | undefined>;
}

const defaultRun = (file: string, args: string[]) =>
  new Promise<string | undefined>((ok) =>
    execFile(file, args, { timeout: 15_000, windowsHide: true }, (err, out) =>
      ok(err ? undefined : String(out)),
    ),
  );

/**
 * The powershell program and arguments that name a volume's media type. The drive letter is one letter checked by
 * `driveLetter`; it goes into the script as a quoted literal, never from free text.
 */
export function mediaTypeCommand(letter: string): [string, string[]] {
  return [
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `(Get-Partition -DriveLetter '${letter}' | Get-Disk | Get-PhysicalDisk | Select-Object -First 1).MediaType`,
    ],
  ];
}

/**
 * The real probe, cached per volume (a letter on Windows or through WSL, the block device on Linux; a Mac is solid
 * state). Windows: `Get-PhysicalDisk`'s `MediaType`; Linux: `/sys/dev/block/<major>:<minor>/queue/rotational` (a
 * partition has none of its own: the disk above it, `../queue/rotational`).
 */
export function createDiskProbe(deps: DiskProbeDeps = {}): DiskProbe {
  const platform = deps.platform ?? process.platform;
  const run = deps.run ?? defaultRun;
  const devOf =
    deps.devOf ??
    ((p: string) =>
      stat(p, { bigint: true }).then(
        (s) => s.dev,
        () => undefined,
      ));
  const read = deps.read ?? ((p: string) => readFile(p, "utf8").catch(() => undefined));
  const cache = new Map<string, boolean | undefined>();

  const windowsVolume = async (letter: string) => {
    const [file, args] = mediaTypeCommand(letter);
    return parseMediaType((await run(file, args)) ?? "");
  };

  return {
    async rotational(path) {
      if (platform === "darwin") return false;
      const letter = platform === "win32" ? driveLetter(win32.normalize(path)) : driveLetter(path);
      if (platform === "win32" || (platform === "linux" && letter && path.startsWith("/mnt/"))) {
        // Windows itself, or WSL looking at a Windows drive (powershell.exe is reachable from there).
        if (!letter) return undefined;
        const key = `win:${letter}`;
        if (!cache.has(key)) cache.set(key, await windowsVolume(letter));
        return cache.get(key);
      }
      if (platform !== "linux") return undefined;
      const dev = await devOf(posix.normalize(path));
      if (dev === undefined) return undefined;
      const { major, minor } = majorMinor(dev);
      // Overlay and network file systems have no block device of their own.
      if (major === 0) return undefined;
      const key = `dev:${major}:${minor}`;
      if (!cache.has(key)) {
        const base = `/sys/dev/block/${major}:${minor}`;
        const own = await read(`${base}/queue/rotational`);
        const above = own === undefined ? await read(`${base}/../queue/rotational`) : undefined;
        const text = (own ?? above)?.trim();
        cache.set(key, text === "1" ? true : text === "0" ? false : undefined);
      }
      return cache.get(key);
    },
  };
}
