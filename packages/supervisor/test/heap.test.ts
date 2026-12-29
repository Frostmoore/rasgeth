// p3.20.9: the server's heap ceiling is half of the memory it can use (a table; change it first).
import { describe, expect, it } from "vitest";
import {
  cleanEnvNodeArgs,
  HEAP_CAP_MB,
  hasHeapOption,
  heapLimitMb,
  parseCgroupLimit,
  serverNodeArgs,
} from "../src/heap.js";

const GB = 1024 ** 3;

describe("heapLimitMb", () => {
  it.each([
    ["the person's container: 22 GB limit on a bigger host", 64 * GB, 22 * GB, 11264],
    ["no container: half of the RAM", 16 * GB, null, 8192],
    ["a container limit above the RAM does not count", 8 * GB, 64 * GB, 4096],
    ["a small machine: half, above the floor", 4 * GB, undefined, 2048],
    ["a 3 GB machine: the floor would be too much, three quarters", 3 * GB, undefined, 2048],
    ["a 2 GB machine: three quarters of it", 2 * GB, undefined, 1536],
    ["a 1 GB machine", 1 * GB, undefined, 768],
    ["a huge machine: the cap", 512 * GB, null, HEAP_CAP_MB],
  ])("%s", (_name, total, limit, mb) => {
    expect(heapLimitMb({ totalBytes: total, limitBytes: limit })).toBe(mb);
  });
});

describe("parseCgroupLimit", () => {
  it.each([
    ["v2 without a limit", "max\n", null],
    ["v2 with one", "23622320128\n", 23622320128],
    ["v1 without a limit", "9223372036854771712\n", null],
    ["nonsense", "", null],
    ["zero", "0", null],
  ])("%s", (_name, text, n) => {
    expect(parseCgroupLimit(text)).toBe(n);
  });
});

describe("serverNodeArgs", () => {
  const machine = { totalBytes: 64 * GB, limitBytes: 22 * GB };
  it("gives the ceiling", () => {
    expect(serverNodeArgs({}, machine)).toEqual(["--max-old-space-size=11264"]);
  });
  it.each(["--max-old-space-size=11264", "--trace-warnings --max_old_space_size=2000"])(
    "the administrator's NODE_OPTIONS (%s) wins",
    (nodeOptions) => {
      expect(hasHeapOption(nodeOptions)).toBe(true);
      expect(serverNodeArgs({ NODE_OPTIONS: nodeOptions }, machine)).toEqual([]);
    },
  );
  it("other NODE_OPTIONS do not", () => {
    expect(serverNodeArgs({ NODE_OPTIONS: "--trace-warnings" }, machine)).toHaveLength(1);
  });
});

describe("cleanEnvNodeArgs", () => {
  const machine = { totalBytes: 64 * GB, limitBytes: 22 * GB };
  it("takes the administrator's ceiling out of NODE_OPTIONS", () => {
    expect(
      cleanEnvNodeArgs({ NODE_OPTIONS: "--trace-warnings --max-old-space-size=5000" }, machine),
    ).toEqual(["--max-old-space-size=5000"]);
  });
  it("else the machine's", () => {
    expect(cleanEnvNodeArgs({}, machine)).toEqual(["--max-old-space-size=11264"]);
  });
});
