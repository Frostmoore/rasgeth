import { describe, expect, it } from "vitest";
import {
  estimatedSpeed,
  LOCAL_MODELS,
  pinnedFile,
  type QuantHardware,
  qwen4QuantAdvice,
  revisionOf,
} from "../src/index.js";

describe("local models compared (2026-11-03)", () => {
  it("scores every model from 1 to 5", () => {
    for (const m of LOCAL_MODELS)
      for (const v of Object.values(m.scores)) expect(v >= 1 && v <= 5).toBe(true);
  });

  it("is faster inside the graphics card than on the processor, and faster with few active parameters", () => {
    const dense = { totalB: 27, activeB: 27 };
    const moe = { totalB: 30, activeB: 3 };
    const gpu = { kind: "gpu", vramGb: 24 } as const;
    const cpu = { kind: "cpu", vramGb: 0 } as const;
    expect(estimatedSpeed(dense, 16, gpu).tokensPerSec).toBeGreaterThan(
      estimatedSpeed(dense, 16, cpu).tokensPerSec * 4,
    );
    expect(estimatedSpeed(moe, 17, cpu).stars).toBeGreaterThan(
      estimatedSpeed(dense, 16, cpu).stars,
    );
    // Too big for the card: about as slow as the processor.
    expect(estimatedSpeed(dense, 30, gpu).stars).toBeLessThanOrEqual(2);
  });
});

describe("speed by where the model sits (2026-11-04)", () => {
  const hw = { kind: "gpu" as const, vramGb: 16, ramGb: 30 };
  it("matches what was measured: Qwen3 Next 80B A3B on a 16 GB card", () => {
    const next = estimatedSpeed({ totalB: 80, activeB: 3 }, 39.7, hw).tokensPerSec;
    expect(next).toBeGreaterThanOrEqual(18);
    expect(next).toBeLessThanOrEqual(30);
  });

  it("says a range for a mixture of experts beyond memory, with what was measured inside it (2026-11-05)", () => {
    // Rig, RTX 4080 Super 16 GB. gpt-oss 120B (58 GB, about 27 GB of RAM free): 13-15 tokens/s.
    const gptOss = estimatedSpeed({ totalB: 117, activeB: 5.1 }, 58, { ...hw, ramGb: 27 });
    // GLM-4.5 Air Q4_K_S (62.4 GB, 46 GB free): 1.3-3.2 tokens/s; one number said 4.
    const glm = estimatedSpeed({ totalB: 106, activeB: 12 }, 62.4, { ...hw, ramGb: 46.3 });
    const [gLow, gHigh] = gptOss.range ?? [0, 0];
    const [lLow, lHigh] = glm.range ?? [0, 0];
    expect(gLow).toBeLessThan(gHigh);
    expect(gHigh).toBeGreaterThanOrEqual(13);
    expect(lLow).toBeLessThanOrEqual(3);
    expect(lHigh).toBeGreaterThanOrEqual(3);
    // All of it in memory: one number, no range.
    expect(
      estimatedSpeed({ totalB: 30, activeB: 3 }, 17, { ...hw, ramGb: 64 }).range,
    ).toBeUndefined();
  });

  it("is slower when part of the model must come from the SSD at each token", () => {
    const moe = { totalB: 117, activeB: 5.1 };
    const inRam = estimatedSpeed(moe, 58, { ...hw, ramGb: 64 });
    const onSsd = estimatedSpeed(moe, 58, hw);
    expect(inRam.tokensPerSec).toBeGreaterThan(onSsd.tokensPerSec);
    expect(onSsd.tokensPerSec).toBeGreaterThan(0);
  });
});

describe("Qwen4-35B-A3B in the catalogue (p3.15.11)", () => {
  const q4 = LOCAL_MODELS.find((m) => m.id === "qwen4-35b-a3b");

  it("is there, Apache 2.0, a mixture of experts with MTP heads, two quantisations offered", () => {
    expect(q4?.repo).toBe("unsloth/Qwen4-35B-A3B-GGUF");
    expect(q4?.license).toBe("Apache-2.0");
    expect(q4?.mtp).toBe(true);
    expect(q4?.activeB).toBeLessThan((q4?.totalB ?? 0) / 4);
    expect(q4?.onlyQuants).toEqual(["UD-Q4_K_XL", "UD-IQ3_XXS"]);
    expect(q4?.lazyGb).toBe(11.5);
  });

  it("pins the repository's revision and both parts of both quantisations, as 40 and 64 hex digits", () => {
    expect(q4?.pinned?.revision).toMatch(/^[0-9a-f]{40}$/);
    const files = Object.entries(q4?.pinned?.files ?? {});
    expect(files.length).toBe(4);
    for (const [path, f] of files) {
      expect(path).toMatch(/^UD-[A-Z0-9_]+\/Qwen4-35B-A3B-UD-[A-Z0-9_]+-0000[12]-of-00002\.gguf$/);
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(f.bytes).toBeGreaterThan(1e10);
    }
  });

  it("shares the second part between the quantisations: same digest, same size, once", () => {
    const second = Object.entries(q4?.pinned?.files ?? {}).filter(([p]) =>
      p.endsWith("-00002-of-00002.gguf"),
    );
    expect(second.length).toBe(2);
    expect(second[0]?.[1]).toEqual(second[1]?.[1]);
    expect(second[0]?.[1].sha256).toBe(
      "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4",
    );
    expect(second[0]?.[1].bytes).toBe(11520258240);
  });

  it("looks a pin up by repository and path, and the revision by repository", () => {
    const path = "UD-IQ3_XXS/Qwen4-35B-A3B-UD-IQ3_XXS-00001-of-00002.gguf";
    expect(pinnedFile("unsloth/Qwen4-35B-A3B-GGUF", path)?.sha256).toBe(
      "baf836c679dd4613b4a91948a70e9aa7ca7ce4f5195083f9e46b60b6c0cd9f30",
    );
    expect(pinnedFile("unsloth/Qwen4-35B-A3B-GGUF", "BF16/x.gguf")).toBeUndefined();
    expect(pinnedFile("unsloth/Qwen3.6-35B-A3B-GGUF", path)).toBeUndefined();
    expect(revisionOf("unsloth/Qwen4-35B-A3B-GGUF")).toBe(q4?.pinned?.revision);
    expect(revisionOf("unsloth/Qwen3.6-35B-A3B-GGUF")).toBe("main");
  });

  const advice: [string, QuantHardware, string | null, string][] = [
    ["Rig: 16 GB card", { kind: "gpu", vramGb: 16, ramGb: 64 }, "UD-Q4_K_XL", "gpu_16"],
    ["a 24 GB card", { kind: "gpu", vramGb: 24, ramGb: 32 }, "UD-Q4_K_XL", "gpu_16"],
    ["a 12 GB card, 32 GB RAM", { kind: "gpu", vramGb: 12, ramGb: 32 }, "UD-IQ3_XXS", "gpu_small"],
    ["an 8 GB card, 16 GB RAM", { kind: "gpu", vramGb: 8, ramGb: 16 }, null, "too_small"],
    ["Coder: processor, 23 GB", { kind: "cpu", vramGb: 0, ramGb: 23 }, "UD-IQ3_XXS", "cpu_ram"],
    [
      "a graphics unit in the processor, 24 GB",
      { kind: "igpu", vramGb: 0, ramGb: 24 },
      "UD-IQ3_XXS",
      "cpu_ram",
    ],
    ["processor, 16 GB", { kind: "cpu", vramGb: 0, ramGb: 16 }, null, "too_small"],
    [
      "a card of unknown memory, 32 GB",
      { kind: "gpu-unknown", vramGb: 0, ramGb: 32 },
      "UD-IQ3_XXS",
      "cpu_ram",
    ],
  ];
  for (const [name, hw, quant, reason] of advice)
    it(`advises for ${name}: ${quant ?? "none"}`, () => {
      expect(qwen4QuantAdvice(hw)).toEqual({ quant, reason });
    });
});
