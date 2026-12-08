import { describe, expect, it } from "vitest";
import {
  choosesLoadMode,
  engineBuildFor,
  loadArgs,
  UPSTREAM_ARCHITECTURES,
} from "../src/engine-build.js";

describe("which llama.cpp a model's architecture runs on", () => {
  const table: [string | undefined, "patched" | "upstream"][] = [
    ["qwen4exp", "upstream"],
    ["qwen35", "patched"],
    ["qwen3moe", "patched"],
    ["gemma4", "patched"],
    ["inkling2_loop", "patched"],
    ["llama", "patched"],
    ["", "patched"],
    [undefined, "patched"],
    ["QWEN4EXP", "patched"],
  ];
  for (const [arch, want] of table)
    it(`${arch ?? "(unreadable)"}: ${want}`, () => {
      expect(engineBuildFor(arch)).toBe(want);
    });

  it("starts with qwen4exp, and every entry is a lower-case header word", () => {
    expect(UPSTREAM_ARCHITECTURES).toContain("qwen4exp");
    for (const a of UPSTREAM_ARCHITECTURES) expect(a).toMatch(/^[a-z0-9_]+$/);
  });
});

describe("the flags each build spells differently", () => {
  it("loads whole into RAM: -lm none on the patched build, --load-mode none --lazy-mode off on upstream", () => {
    expect(loadArgs("patched", "ram")).toEqual(["-lm", "none"]);
    expect(loadArgs("upstream", "ram")).toEqual(["--load-mode", "none", "--lazy-mode", "off"]);
  });

  it("keeps the file mapped otherwise; the lazy table only upstream", () => {
    expect(loadArgs("patched", "mmap")).toEqual([]);
    expect(loadArgs("patched", "mmap", true)).toEqual([]);
    expect(loadArgs("upstream", "mmap")).toEqual([]);
    expect(loadArgs("upstream", "mmap", true)).toEqual(["--lazy-mode", "on"]);
  });

  it("never gives the patched build a flag it does not know", () => {
    for (const mode of ["ram", "mmap"] as const)
      expect(loadArgs("patched", mode, true).join(" ")).not.toMatch(/lazy/);
  });

  it("sees when a list already chooses the load mode", () => {
    expect(choosesLoadMode(["--cpu-moe", "-lm", "none"])).toBe(true);
    expect(choosesLoadMode(["--load-mode", "mmap"])).toBe(true);
    expect(choosesLoadMode(["--no-mmap"])).toBe(true);
    expect(choosesLoadMode(["-ctk", "q8_0"])).toBe(false);
  });
});
