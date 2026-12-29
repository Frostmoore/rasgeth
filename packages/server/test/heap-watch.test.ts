// p3.20.9: the heap is said before the server chokes: once per crossing, with the numbers.
import { describe, expect, it, vi } from "vitest";
import { debugLog } from "../src/debug-log.js";
import { HeapAlarm, heapStatus, startHeapWatch } from "../src/heap-watch.js";

const MB = 1024 * 1024;
const at = (usedMb: number, limitMb = 1000) => ({
  usedBytes: usedMb * MB,
  limitBytes: limitMb * MB,
});

describe("HeapAlarm", () => {
  it("says nothing below 80%", () => {
    const a = new HeapAlarm();
    expect(a.check(at(100))).toBeUndefined();
    expect(a.check(at(799))).toBeUndefined();
  });

  it("warns once at 80%, errors once at 95%, with the numbers", () => {
    const a = new HeapAlarm();
    const w = a.check(at(820));
    expect(w?.level).toBe("warn");
    expect(w?.line).toContain("820 MB of 1000 MB (82%)");
    expect(a.check(at(850))).toBeUndefined();
    const e = a.check(at(960));
    expect(e?.level).toBe("error");
    expect(e?.line).toContain("960 MB of 1000 MB (96%)");
    expect(a.check(at(990))).toBeUndefined();
  });

  it("jumping straight to 95% is one error; coming down a little does not repeat", () => {
    const a = new HeapAlarm();
    expect(a.check(at(970))?.level).toBe("error");
    expect(a.check(at(930))).toBeUndefined(); // within the margin: still "error" said
    expect(a.check(at(960))).toBeUndefined();
  });

  it("re-arms once the heap falls well below the line", () => {
    const a = new HeapAlarm();
    expect(a.check(at(850))?.level).toBe("warn");
    expect(a.check(at(500))).toBeUndefined();
    expect(a.check(at(850))?.level).toBe("warn");
    // Fell from error to between the lines: no repeated error, then a warning is not said twice.
    expect(a.check(at(960))?.level).toBe("error");
    expect(a.check(at(850))).toBeUndefined();
    expect(a.check(at(960))?.level).toBe("error");
  });
});

describe("heapStatus", () => {
  it("is in the debug status", async () => {
    expect(heapStatus(at(900))).toMatchObject({
      usedMb: 900,
      limitMb: 1000,
      ratio: 0.9,
      level: "warn",
    });
    const st = await debugLog.state();
    expect(st.heap.limitMb).toBeGreaterThan(0);
    expect(st.heap.usedMb).toBeGreaterThan(0);
  });
});

describe("startHeapWatch", () => {
  it("looks every so often and says through the callback", () => {
    vi.useFakeTimers();
    let used = 100;
    const said: string[] = [];
    const w = startHeapWatch((l, line) => said.push(`${l}: ${line}`), {
      everyMs: 1000,
      read: () => at(used),
    });
    vi.advanceTimersByTime(3000);
    expect(said).toEqual([]);
    used = 900;
    vi.advanceTimersByTime(3000);
    expect(said).toHaveLength(1);
    w.stop();
    vi.useRealTimers();
  });
});
