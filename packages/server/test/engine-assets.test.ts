import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  cudaAssets,
  cudaFlavourFor,
  parseNvidiaSmiCuda,
  WIN_ENGINE_ASSETS,
} from "../src/engine-assets.js";
import { WIN_ENGINE_BUILD } from "../src/win-engine.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const cs = readFileSync(join(root, "packaging", "windows", "launcher", "Rasgeth.cs"), "utf8");

describe("the Windows launcher's engine checksums", () => {
  const block = /engine-sha256:begin([\s\S]*?)engine-sha256:end/.exec(cs)?.[1] ?? "";
  const rows = [...block.matchAll(/\{\s*"([^"]+)",\s*"([0-9a-f]{64})"\s*\}/g)].map(
    (m) => [m[1] as string, m[2] as string] as const,
  );

  it("has the rows", () => {
    expect(rows.length).toBe(5);
  });

  it("agree with the server's table, file by file", () => {
    for (const [file, sha] of rows) expect(WIN_ENGINE_ASSETS[file]).toBe(sha);
  });

  it("cover every Windows asset the server pins (and the Mac's are not in the launcher)", () => {
    const windows = Object.keys(WIN_ENGINE_ASSETS).filter((f) => f.includes("-win-"));
    expect(rows.map(([f]) => f).sort()).toEqual(windows.sort());
  });

  it("are for the build the server asks for", () => {
    for (const [file] of rows)
      if (!file.startsWith("cudart-")) expect(file).toContain(WIN_ENGINE_BUILD);
  });

  it("refuses a download whose sha256 differs, and one that has none", () => {
    expect(cs).toMatch(/PinnedSha256\(file\)/);
    expect(cs).toMatch(/VerifySha256\(zip, want, url\)/);
    expect(cs).toMatch(/VerifySha256\(rt, wantRt/);
    // The patched zip is checked against the .sha256 the release publishes next to it.
    expect(cs).toMatch(/PublishedSha256\(url\)/);
    const yml = readFileSync(join(root, ".github", "workflows", "release.yml"), "utf8");
    expect(yml.match(/\$\{\{ env\.ZIP \}\}\.sha256/g)?.length).toBeGreaterThanOrEqual(2);
  });
});

describe("the official CUDA package of a machine (p3.14.5)", () => {
  const table: [string, string | null, string | null, "13.5" | "12.4"][] = [
    ["new driver, Ada", "581.42", "8.9", "13.5"],
    ["driver 580 exactly, Turing", "580.00", "7.5", "13.5"],
    ["driver 579", "579.99", "8.9", "12.4"],
    ["new driver, Pascal (GTX 10xx)", "581.42", "6.1", "12.4"],
    ["new driver, Blackwell (RTX 50)", "590.10", "12.0", "13.5"],
    ["old driver, Pascal", "551.61", "6.1", "12.4"],
    ["no driver", null, "8.9", "12.4"],
    ["no compute capability", "581.42", null, "12.4"],
    ["nothing readable", null, null, "12.4"],
    ["garbage", "N/A", "[N/A]", "12.4"],
  ];
  for (const [name, driver, computeCap, want] of table)
    it(`${name}: ${want}`, () => {
      expect(cudaFlavourFor({ driver, computeCap })).toBe(want);
    });

  it("reads nvidia-smi's lines, the lowest card deciding", () => {
    expect(parseNvidiaSmiCuda("581.42, 8.9\n")).toEqual({ driver: "581.42", computeCap: "8.9" });
    expect(parseNvidiaSmiCuda("581.42, 8.9\r\n581.42, 6.1\r\n")).toEqual({
      driver: "581.42",
      computeCap: "6.1",
    });
    expect(parseNvidiaSmiCuda("551.61\n")).toEqual({ driver: "551.61", computeCap: null });
    expect(parseNvidiaSmiCuda("")).toEqual({ driver: null, computeCap: null });
    expect(cudaFlavourFor(parseNvidiaSmiCuda("581.42, 8.9\n581.42, 6.1"))).toBe("12.4");
  });

  it("pins both flavours, engine and runtime", () => {
    for (const flavour of ["13.5", "12.4"] as const) {
      const a = cudaAssets(WIN_ENGINE_BUILD, flavour);
      expect(WIN_ENGINE_ASSETS[a.engine]).toMatch(/^[0-9a-f]{64}$/);
      expect(WIN_ENGINE_ASSETS[a.cudart]).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("is mirrored in the launcher: same thresholds, 12.4 as the safe default, no hard-coded package", () => {
    expect(cs).toMatch(/static string CudaFlavourFor\(string driver, string computeCap\)/);
    expect(cs).toMatch(/>= 580 && cc >= 7\.5 \? "13\.5" : "12\.4"/);
    expect(cs).toMatch(/if \(!d\.Success \|\| !c\.Success\) return "12\.4"/);
    expect(cs).toMatch(/--query-gpu=driver_version,compute_cap --format=csv,noheader/);
    expect(cs).toMatch(/"-bin-win-cuda-" \+ cuda \+ "-x64\.zip"/);
    expect(cs).not.toMatch(/PinnedSha256\("cudart-llama-bin-win-cuda-12\.4/);
    // The installed engine is not reinstalled for the flavour: the marker is still the build alone.
    expect(cs).toMatch(/File\.ReadAllText\(marker\)\.Trim\(\) == want/);
  });
});
