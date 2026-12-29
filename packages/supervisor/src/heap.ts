// The server's heap ceiling (p3.20.9). Node's default is a fixed few GB whatever the machine has:
// on a 22 GB container the server sat at 4.3 GB doing garbage collection for half an hour. Every
// way of starting the server gives it `--max-old-space-size` as half of the memory it can use.
// Windows' launcher (Rasgeth.cs) and the Mac app (Rasgeth.swift) keep the same rule: change all
// together.
import { readFileSync } from "node:fs";
import { totalmem } from "node:os";

const MB = 1024 * 1024;
/** Least ceiling (smaller machines get three quarters of what they have instead). */
export const HEAP_FLOOR_MB = 2048;
/** Greatest ceiling: a bigger heap only makes each collection longer. */
export const HEAP_CAP_MB = 32768;

export interface HeapInput {
  /** The machine's memory, in bytes. */
  totalBytes: number;
  /** The container's memory limit, when it has one (cgroup), in bytes. */
  limitBytes?: number | null | undefined;
}

/** The ceiling (MB) for a machine: half of the memory it can use, between the floor and the cap. */
export function heapLimitMb({ totalBytes, limitBytes }: HeapInput): number {
  const usable = limitBytes && limitBytes > 0 && limitBytes < totalBytes ? limitBytes : totalBytes;
  const availMb = Math.floor(usable / MB);
  const floor = Math.min(HEAP_FLOOR_MB, Math.floor(availMb * 0.75));
  return Math.min(HEAP_CAP_MB, Math.max(floor, Math.floor(availMb / 2)));
}

/** True when the administrator already set a ceiling in `NODE_OPTIONS`: it always wins. */
export function hasHeapOption(nodeOptions: string | undefined): boolean {
  return /--max[-_]old[-_]space[-_]size/.test(nodeOptions ?? "");
}

/** A cgroup's limit file (v2 `memory.max`, v1 `memory.limit_in_bytes`): bytes, or null when none. */
export function parseCgroupLimit(text: string): number | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null; // "max" (v2: no limit) or anything else
  const n = Number(t);
  // v1 says "no limit" with a number close to 2^63.
  return Number.isFinite(n) && n > 0 && n < 2 ** 52 ? n : null;
}

/** The container's memory limit, when it has one. */
export function readCgroupLimit(): number | null {
  for (const file of ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"]) {
    try {
      const n = parseCgroupLimit(readFileSync(file, "utf8"));
      if (n) return n;
    } catch {
      // not this cgroup version
    }
  }
  return null;
}

/**
 * The arguments that give a server started with `env` its ceiling: none when the administrator
 * set one (`NODE_OPTIONS`), else `--max-old-space-size=<MB>` for this machine.
 */
export function serverNodeArgs(
  env: NodeJS.ProcessEnv = process.env,
  machine: HeapInput = { totalBytes: totalmem(), limitBytes: readCgroupLimit() },
): string[] {
  if (hasHeapOption(env.NODE_OPTIONS)) return [];
  return [`--max-old-space-size=${heapLimitMb(machine)}`];
}

/**
 * The same ceiling for a process started with a clean environment (a trial copy): the
 * administrator's own, taken out of `NODE_OPTIONS`, else the machine's.
 */
export function cleanEnvNodeArgs(
  env: NodeJS.ProcessEnv = process.env,
  machine?: HeapInput,
): string[] {
  const own = /--max[-_]old[-_]space[-_]size[= ]\d+/.exec(env.NODE_OPTIONS ?? "")?.[0];
  if (own) return [own.replace(" ", "=")];
  return serverNodeArgs({ ...env, NODE_OPTIONS: "" }, machine);
}
