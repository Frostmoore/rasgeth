// The processor's physical cores (not threads): llama.cpp's thread count for a model on the processor is this, 12 at most
// (model-settings.ts). The parsers are pure; the reader asks the system (no shell).

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { cpus } from "node:os";

/** Linux's /proc/cpuinfo: distinct (physical id, core id) pairs; undefined when the file does not say. */
export function coresFromCpuinfo(text: string): number | undefined {
  const cores = new Set<string>();
  for (const block of text.split(/\r?\n\r?\n/)) {
    const phys = /^physical id\s*:\s*(\d+)/m.exec(block)?.[1];
    const core = /^core id\s*:\s*(\d+)/m.exec(block)?.[1];
    if (core !== undefined) cores.add(`${phys ?? "0"}:${core}`);
  }
  return cores.size > 0 ? cores.size : undefined;
}

/** `sysctl -n hw.physicalcpu` (Mac) or Windows' `NumberOfCores` summed over the processors, as digits. */
export function coresFromNumber(out: string): number | undefined {
  const n = Number(out.trim().split(/\r?\n/)[0]);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

export interface CoresDeps {
  platform?: NodeJS.Platform;
  logical?: number;
  read?: (path: string) => Promise<string | undefined>;
  run?: (file: string, args: string[]) => Promise<string | undefined>;
}

const defaultRun = (file: string, args: string[]) =>
  new Promise<string | undefined>((ok) =>
    execFile(file, args, { timeout: 10_000, windowsHide: true }, (err, out) =>
      ok(err ? undefined : String(out)),
    ),
  );

/**
 * Physical cores of this computer. Where the system does not say, half the logical processors (rounded up): most
 * computers have two threads a core, and a count too low only costs a little speed.
 */
export async function physicalCores(deps: CoresDeps = {}): Promise<number> {
  const platform = deps.platform ?? process.platform;
  const logical = deps.logical ?? cpus().length;
  const run = deps.run ?? defaultRun;
  let found: number | undefined;
  if (platform === "linux") {
    const read = deps.read ?? ((p: string) => readFile(p, "utf8").catch(() => undefined));
    found = coresFromCpuinfo((await read("/proc/cpuinfo")) ?? "");
  } else if (platform === "darwin") {
    found = coresFromNumber((await run("sysctl", ["-n", "hw.physicalcpu"])) ?? "");
  } else if (platform === "win32") {
    found = coresFromNumber(
      (await run("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "(Get-CimInstance Win32_Processor | Measure-Object -Property NumberOfCores -Sum).Sum",
      ])) ?? "",
    );
  }
  return found ?? Math.max(1, Math.ceil(logical / 2));
}
