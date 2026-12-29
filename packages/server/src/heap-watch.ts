import { getHeapStatistics } from "node:v8";

// Say it before choking (p3.20.9): on 2026-12-29 the server sat at Node's heap ceiling for half an
// hour, collecting garbage, and logged nothing. This watches the used heap against its ceiling:
// one warning when it passes 80% and one error line at 95% (once per crossing; it re-arms when
// the heap falls 5 points below the line). The numbers are also in the debug status.

export const HEAP_WARN = 0.8;
export const HEAP_ERROR = 0.95;
const HYSTERESIS = 0.05;
const MB = 1024 * 1024;

export interface HeapReading {
  usedBytes: number;
  limitBytes: number;
}

export type HeapLevel = "ok" | "warn" | "error";

export interface HeapStatus {
  usedMb: number;
  limitMb: number;
  /** Used share of the ceiling, 0..1. */
  ratio: number;
  level: HeapLevel;
}

const levelOf = (ratio: number): HeapLevel =>
  ratio >= HEAP_ERROR ? "error" : ratio >= HEAP_WARN ? "warn" : "ok";

export function readHeap(): HeapReading {
  const s = getHeapStatistics();
  return { usedBytes: s.used_heap_size, limitBytes: s.heap_size_limit };
}

export function heapStatus(r: HeapReading = readHeap()): HeapStatus {
  const ratio = r.limitBytes > 0 ? r.usedBytes / r.limitBytes : 0;
  return {
    usedMb: Math.round(r.usedBytes / MB),
    limitMb: Math.round(r.limitBytes / MB),
    ratio: Math.round(ratio * 1000) / 1000,
    level: levelOf(ratio),
  };
}

/**
 * Decides what to say. Pure apart from its own memory of the last line said: `check` returns the
 * line to log (or nothing) for the reading it is given.
 */
export class HeapAlarm {
  private said: HeapLevel = "ok";

  check(r: HeapReading): { level: "warn" | "error"; line: string } | undefined {
    const st = heapStatus(r);
    // Falls below a line (with a margin): it may be said again.
    if (this.said === "error" && st.ratio < HEAP_ERROR - HYSTERESIS) this.said = "warn";
    if (this.said === "warn" && st.ratio < HEAP_WARN - HYSTERESIS) this.said = "ok";
    if (st.level === "ok" || st.level === this.said) return undefined;
    if (st.level === "warn" && this.said === "error") return undefined;
    this.said = st.level;
    const pct = Math.round(st.ratio * 100);
    const numbers = `${st.usedMb} MB of ${st.limitMb} MB (${pct}%)`;
    return st.level === "error"
      ? {
          level: "error",
          line: `Memory: the heap is at ${numbers}, close to its ceiling: the server may stop answering. Close conversations or raise --max-old-space-size (NODE_OPTIONS).`,
        }
      : {
          level: "warn",
          line: `Memory: the heap is at ${numbers}, over ${Math.round(HEAP_WARN * 100)}% of its ceiling.`,
        };
  }
}

/** Looks at the heap every few seconds and says it when it gets close to the ceiling. */
export function startHeapWatch(
  say: (level: "warn" | "error", line: string) => void,
  o: { everyMs?: number; read?: () => HeapReading } = {},
): { stop(): void; check(): void } {
  const alarm = new HeapAlarm();
  const read = o.read ?? readHeap;
  const check = () => {
    const r = alarm.check(read());
    if (r) say(r.level, r.line);
  };
  const timer = setInterval(check, o.everyMs ?? 10_000);
  timer.unref();
  return { stop: () => clearInterval(timer), check };
}
