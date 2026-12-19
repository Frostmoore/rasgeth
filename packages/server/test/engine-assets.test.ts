import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  cudaAssets,
  cudaFlavourFor,
  parseNvidiaSmiCuda,
  UPSTREAM_ENGINE_BUILD,
  UPSTREAM_ENGINE_IMAGES,
  upstreamBuildFor,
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
    // b12679: Vulkan, CUDA 12.4 and 13.5 with their two runtimes; b13504 (upstream): Vulkan, CPU, CUDA 12.4 and 13.5.
    expect(rows.length).toBe(9);
  });

  it("agree with the server's table, file by file", () => {
    for (const [file, sha] of rows) expect(WIN_ENGINE_ASSETS[file]).toBe(sha);
  });

  it("cover every Windows asset the server pins (and the Mac's are not in the launcher)", () => {
    const windows = Object.keys(WIN_ENGINE_ASSETS).filter((f) => f.includes("-win-"));
    expect(rows.map(([f]) => f).sort()).toEqual(windows.sort());
  });

  it("are for the builds the server asks for: the patched one's and the upstream one's", () => {
    for (const [file] of rows)
      if (!file.startsWith("cudart-"))
        expect([WIN_ENGINE_BUILD, UPSTREAM_ENGINE_BUILD].some((b) => file.includes(b))).toBe(true);
    // Both builds are there, each with every package the launcher can ask for.
    for (const build of [WIN_ENGINE_BUILD, UPSTREAM_ENGINE_BUILD])
      for (const f of ["vulkan", "cuda-12.4", "cuda-13.5"])
        expect(WIN_ENGINE_ASSETS[`llama-${build}-bin-win-${f}-x64.zip`]).toMatch(/^[0-9a-f]{64}$/);
    expect(WIN_ENGINE_ASSETS[`llama-${UPSTREAM_ENGINE_BUILD}-bin-win-cpu-x64.zip`]).toMatch(
      /^[0-9a-f]{64}$/,
    );
  });

  it("pins the Mac's archives of both builds, and the upstream build is the newer one", () => {
    for (const a of ["arm64", "x64"] as const)
      for (const build of [WIN_ENGINE_BUILD, upstreamBuildFor("darwin", a)])
        expect(WIN_ENGINE_ASSETS[`llama-${build}-bin-macos-${a}.tar.gz`]).toMatch(/^[0-9a-f]{64}$/);
    // b13504 has no Intel Mac package (2026-12-19): an Intel Mac keeps b13070, every other system the new one.
    expect(upstreamBuildFor("darwin", "x64")).toBe("b13070");
    expect(upstreamBuildFor("darwin", "arm64")).toBe(UPSTREAM_ENGINE_BUILD);
    expect(upstreamBuildFor("win32", "x64")).toBe(UPSTREAM_ENGINE_BUILD);
    // The experts' cache (--moe-cache-mib, measured on Rig 2026-12-19) needs b13504.
    expect(UPSTREAM_ENGINE_BUILD).toBe("b13504");
    expect(Number(UPSTREAM_ENGINE_BUILD.slice(1))).toBeGreaterThan(
      Number(WIN_ENGINE_BUILD.slice(1)),
    );
    // Qwen4 needs b13043 or newer (support #33626, MTP #33778).
    expect(Number(UPSTREAM_ENGINE_BUILD.slice(1))).toBeGreaterThanOrEqual(13043);
  });

  it("pins the upstream images by digest (Docker), one per kind", () => {
    for (const image of Object.values(UPSTREAM_ENGINE_IMAGES))
      expect(image).toMatch(/^ghcr\.io\/ggml-org\/llama\.cpp@sha256:[0-9a-f]{64}$/);
    expect(new Set(Object.values(UPSTREAM_ENGINE_IMAGES)).size).toBe(3);
  });

  it("knows the processor-only package and the upstream folder, as the server's request asks", () => {
    expect(cs).toMatch(/"-bin-win-cpu-x64\.zip"/);
    expect(cs).toMatch(/Field\(json, "upstream"\) == "1"/);
    expect(cs).toMatch(/upstream \? name \+ "-up" : name/);
    // The processor package never trips «no usable GPU found».
    expect(cs).toMatch(/wanted != "cpu" && tail\.Contains\("no usable GPU found"\)/);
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
