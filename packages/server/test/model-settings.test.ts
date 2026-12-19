import { describe, expect, it } from "vitest";
import { coresFromCpuinfo, coresFromNumber, physicalCores } from "../src/cpu-cores.js";
import {
  MAX_THREADS,
  modelSettingsFor,
  qwen4Settings,
  withoutExpertsCache,
} from "../src/model-settings.js";

const BASE = ["-fa", "on", "-ctk", "q8_0", "-ctv", "q8_0", "-b", "2048", "-ub", "2048"];

describe("Qwen4-35B-A3B's settings by computer (measured 2026-12-08, the experts' cache 2026-12-19)", () => {
  it("a 16 GB card (Rig): --fit on, flash attention, 8-bit cache, passes of 2048, 128K, the experts' cache sized by llama.cpp, MTP 2, no -t", () => {
    const s = qwen4Settings({ kind: "gpu", vramGb: 16, ramGb: 64, physicalCores: 12 });
    expect(s).toEqual({
      device: "gpu",
      ctx: 131072,
      args: ["--fit", "on", ...BASE, "--no-mmproj-offload", "--moe-cache-fit"],
      mtp: { depth: 2 },
    });
    expect(s.threads).toBeUndefined();
  });

  it("another card lets llama.cpp size the experts' cache; a smaller card a shorter context", () => {
    const big = qwen4Settings({ kind: "gpu", vramGb: 24, ramGb: 64, physicalCores: 16 });
    expect(big.ctx).toBe(131072);
    expect(big.args).toContain("--moe-cache-fit");
    expect(big.args).not.toContain("--moe-cache-mib");
    // Never a fixed size (p3.18.3): 6 GB fixed ran out of the card's memory on Rig with the desktop's programs open.
    for (const vramGb of [8, 12, 16, 24, 48])
      expect(
        qwen4Settings({ kind: "gpu", vramGb, ramGb: 64, physicalCores: 12 }).args,
      ).not.toContain("--moe-cache-mib");
    expect(big.mtp).toEqual({ depth: 2 });
    const small = qwen4Settings({ kind: "gpu", vramGb: 8, ramGb: 32, physicalCores: 8 });
    expect(small.device).toBe("gpu");
    expect(small.ctx).toBe(65536);
    expect(small.args).toContain("--moe-cache-fit");
  });

  it("the processor alone (Coder, 12 cores, 23 GB): -t 12, same passes and cache, MTP depth 1, 32K", () => {
    const s = qwen4Settings({ kind: "cpu", vramGb: 0, ramGb: 23, physicalCores: 12 });
    expect(s).toEqual({ device: "cpu", ctx: 32768, args: BASE, threads: 12, mtp: { depth: 1 } });
  });

  it("threads are the physical cores, 12 at most, at least 1", () => {
    const t = (physicalCores: number) =>
      qwen4Settings({ kind: "cpu", vramGb: 0, ramGb: 32, physicalCores }).threads;
    expect(t(4)).toBe(4);
    expect(t(8)).toBe(8);
    expect(t(12)).toBe(12);
    expect(t(24)).toBe(MAX_THREADS);
    expect(t(64)).toBe(12);
    expect(t(0)).toBe(1);
  });

  it("more RAM allows 64K on the processor", () => {
    expect(qwen4Settings({ kind: "cpu", vramGb: 0, ramGb: 32, physicalCores: 8 }).ctx).toBe(65536);
    expect(qwen4Settings({ kind: "cpu", vramGb: 0, ramGb: 24, physicalCores: 8 }).ctx).toBe(32768);
  });

  it("never the integrated graphics unit: the processor path, with MTP and threads", () => {
    for (const kind of ["igpu", "cpu", "gpu-unknown"] as const) {
      const s = qwen4Settings({ kind, vramGb: 0, ramGb: 24, physicalCores: 12 });
      expect(s.device).toBe("cpu");
      expect(s.mtp).toEqual({ depth: 1 });
      expect(s.args).not.toContain("--fit");
      expect(s.args.some((a) => a.startsWith("--moe-cache"))).toBe(false);
    }
    // A card reported with no memory is not a card.
    expect(qwen4Settings({ kind: "gpu", vramGb: 0, ramGb: 24, physicalCores: 12 }).device).toBe(
      "cpu",
    );
  });

  it("in a Docker image (Linux) the experts' cache is left out: the official images do not know it", () => {
    const gpu16 = qwen4Settings({ kind: "gpu", vramGb: 16, ramGb: 64, physicalCores: 12 }).args;
    expect(withoutExpertsCache(gpu16)).toEqual(["--fit", "on", ...BASE, "--no-mmproj-offload"]);
    const gpu24 = qwen4Settings({ kind: "gpu", vramGb: 24, ramGb: 64, physicalCores: 12 }).args;
    expect(withoutExpertsCache(gpu24)).toEqual(["--fit", "on", ...BASE, "--no-mmproj-offload"]);
    expect(withoutExpertsCache(BASE)).toEqual(BASE);
  });

  it("only qwen4exp has measured settings", () => {
    const hw = { kind: "cpu", vramGb: 0, ramGb: 24, physicalCores: 8 } as const;
    expect(modelSettingsFor("qwen4exp", hw)).toBeDefined();
    expect(modelSettingsFor("qwen35", hw)).toBeUndefined();
    expect(modelSettingsFor(undefined, hw)).toBeUndefined();
  });
});

describe("the processor's physical cores", () => {
  const block = (phys: number, core: number) =>
    `processor\t: 0\nphysical id\t: ${phys}\ncore id\t\t: ${core}\n`;

  it("counts distinct cores, not threads", () => {
    const text = [0, 1, 2, 3, 0, 1, 2, 3].map((c) => block(0, c)).join("\n");
    expect(coresFromCpuinfo(text)).toBe(4);
    expect(coresFromCpuinfo([block(0, 0), block(1, 0)].join("\n"))).toBe(2);
    expect(coresFromCpuinfo("processor\t: 0\nmodel name\t: x\n")).toBeUndefined();
    expect(coresFromCpuinfo("")).toBeUndefined();
  });

  it("reads a number from sysctl or PowerShell", () => {
    expect(coresFromNumber("10\n")).toBe(10);
    expect(coresFromNumber("12\r\n")).toBe(12);
    expect(coresFromNumber("")).toBeUndefined();
    expect(coresFromNumber("abc")).toBeUndefined();
  });

  it("asks each system its own way and falls back to half the threads", async () => {
    const runs: string[] = [];
    const run = async (f: string) => {
      runs.push(f);
      return f === "sysctl" ? "8\n" : "12\n";
    };
    expect(await physicalCores({ platform: "darwin", logical: 8, run })).toBe(8);
    expect(await physicalCores({ platform: "win32", logical: 24, run })).toBe(12);
    expect(
      await physicalCores({ platform: "linux", logical: 16, read: async () => block(0, 0) }),
    ).toBe(1);
    expect(
      await physicalCores({ platform: "linux", logical: 16, read: async () => undefined }),
    ).toBe(8);
    expect(await physicalCores({ platform: "win32", logical: 7, run: async () => undefined })).toBe(
      4,
    );
    expect(runs).toEqual(["sysctl", "powershell.exe"]);
  });
});
