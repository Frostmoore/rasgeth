import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LOCAL_MODELS } from "@redgiant/protocol";
import { describe, expect, it } from "vitest";
import { HuggingFace } from "../src/hf.js";
import { localModelChoices } from "../src/local-models.js";

const q4 = LOCAL_MODELS.find((m) => m.id === "qwen4-35b-a3b");

/** Hugging Face's tree of the repository: every quantisation in the repository, the pinned two among them. */
function tree() {
  const out: { path: string; size: number; lfs: { size: number } }[] = [];
  const add = (path: string, bytes: number) => out.push({ path, size: 134, lfs: { size: bytes } });
  for (const [p, f] of Object.entries(q4?.pinned?.files ?? {})) add(p, f.bytes);
  // Others the repository has and the catalogue does not offer.
  add("UD-Q8_K_XL/Qwen4-35B-A3B-UD-Q8_K_XL-00001-of-00002.gguf", 40e9);
  add("UD-Q8_K_XL/Qwen4-35B-A3B-UD-Q8_K_XL-00002-of-00002.gguf", 11520258240);
  add("UD-Q2_K_XL/Qwen4-35B-A3B-UD-Q2_K_XL-00001-of-00002.gguf", 12e9);
  add("UD-Q2_K_XL/Qwen4-35B-A3B-UD-Q2_K_XL-00002-of-00002.gguf", 11520258240);
  return out;
}

const hf = async () => {
  const urls: string[] = [];
  const fake = (async (url: string) => {
    urls.push(url);
    return url.includes("/tree/") ? Response.json(tree()) : new Response("no", { status: 404 });
  }) as typeof fetch;
  return { urls, hf: new HuggingFace(await mkdtemp(join(tmpdir(), "rg-lm-")), fake, 0) };
};

describe("the models list offers Qwen4-35B-A3B (p3.15.11)", () => {
  it("lists only the two pinned quantisations, read at the pinned revision", async () => {
    const { hf: h, urls } = await hf();
    const all = await localModelChoices(h, 12.8, { diskFreeGb: 500 });
    const m = all.find((x) => x.id === "qwen4-35b-a3b");
    expect(m?.versions?.map((v) => v.quant)).toEqual(["UD-IQ3_XXS", "UD-Q4_K_XL"]);
    expect(m?.versions?.every((v) => v.parts?.length === 2)).toBe(true);
    expect(urls.some((u) => u.includes(`/tree/${q4?.pinned?.revision}?recursive=true`))).toBe(true);
    expect(m?.license).toBe("Apache-2.0");
  });

  const hwCases: [
    string,
    { kind: "gpu" | "cpu" | "igpu"; vramGb: number; ramGb: number },
    string | null,
  ][] = [
    ["Rig (16 GB card)", { kind: "gpu", vramGb: 16, ramGb: 64 }, "UD-Q4_K_XL"],
    ["a smaller card", { kind: "gpu", vramGb: 8, ramGb: 32 }, "UD-IQ3_XXS"],
    ["Coder (processor, 23 GB)", { kind: "cpu", vramGb: 0, ramGb: 23 }, "UD-IQ3_XXS"],
    [
      "a graphics unit in the processor, 24 GB",
      { kind: "igpu", vramGb: 0, ramGb: 24 },
      "UD-IQ3_XXS",
    ],
  ];
  for (const [name, advice, quant] of hwCases)
    it(`shows the advised file for ${name}: ${quant}`, async () => {
      const { hf: h } = await hf();
      const all = await localModelChoices(
        h,
        12.8,
        { diskFreeGb: 500 },
        new Set(),
        undefined,
        advice,
      );
      const m = all.find((x) => x.id === "qwen4-35b-a3b");
      expect(m?.quantAdvice?.quant).toBe(quant);
      expect(m?.file?.quant).toBe(quant);
    });

  it("says no quantisation fits on a small machine, and gives no advice to other models", async () => {
    const { hf: h } = await hf();
    const all = await localModelChoices(h, 4, undefined, new Set(), undefined, {
      kind: "cpu",
      vramGb: 0,
      ramGb: 8,
    });
    expect(all.find((x) => x.id === "qwen4-35b-a3b")?.quantAdvice).toEqual({
      quant: null,
      reason: "too_small",
    });
    expect(all.find((x) => x.id === "qwen3.6-35b-a3b")?.quantAdvice).toBeUndefined();
  });

  it("does not count the table read on demand against the memory the file needs", async () => {
    const { hf: h } = await hf();
    // IQ3_XXS is 28.7 GB with its 11.5 GB table: 17.2 GB of weights.
    const fits = await localModelChoices(h, 18, undefined, new Set(), undefined, {
      kind: "cpu",
      vramGb: 0,
      ramGb: 23,
    });
    expect(fits.find((x) => x.id === "qwen4-35b-a3b")?.beyondMemory).toBeUndefined();
    const tight = await localModelChoices(h, 12, undefined, new Set(), undefined, {
      kind: "cpu",
      vramGb: 0,
      ramGb: 23,
    });
    expect(tight.find((x) => x.id === "qwen4-35b-a3b")?.beyondMemory).toBe(true);
  });
});
