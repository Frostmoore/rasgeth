// The local 3D engine, TripoSR (G41.14, 3.15.8), without a GPU and without a real download: the pins,
// where it is offered (a VRAM and system table), the quality table, the install plan with a fake
// downloader and fake programs (a wrong checksum refused), the runner's invocation (arguments, environment,
// timeout, cancel by PID) against a fake engine (a node script that writes a minimal GLB and prints the JSON
// lines), the rotation, and the tool end to end. The real engine is the person's first generation on Rig.

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Pinned, Runner } from "../src/convert-programs.js";
import { BadRequestError } from "../src/core.js";
import type { Gpu } from "../src/hardware.js";
import { JobFailure, type JobHandle } from "../src/jobs.js";
import type { makeMedia } from "../src/media.js";
import {
  DINO_REV,
  installCommands,
  installTriposr,
  parseLines,
  runArgs,
  runTriposr,
  TORCH_INDEX,
  TRIPOSR_COMMIT,
  TRIPOSR_FILES,
  TRIPOSR_PACKAGES,
  TRIPOSR_STEPS,
  TriposrError,
  triposrDir,
  triposrOffer,
  triposrQuality,
  triposrReady,
  triposrSystem,
  UV_FILES,
  uvExe,
  venvPython,
} from "../src/triposr.js";
import { triposrRoutes } from "../src/triposr-routes.js";
import { RUNNER_PY, TORCHMCUBES_PY, Z_UP_TO_Y_UP, zUpToYUp } from "../src/triposr-scripts.js";
import { miniGlb } from "./glb.js";
import { startServer } from "./helpers.js";

const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const gpu = (vramGb: number, o: Partial<Gpu> = {}): Gpu => ({
  name: "RTX",
  vramGb,
  vendor: "nvidia",
  integrated: false,
  ...o,
});

let root = "";
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "triposr-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("the pins", () => {
  it("every file has a sha256, a size and a place; the source is one commit's archive", () => {
    for (const f of [...Object.values(TRIPOSR_FILES), ...Object.values(UV_FILES)]) {
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(f.size).toBeGreaterThan(0);
    }
    expect(TRIPOSR_FILES.source.url).toContain(`/archive/${TRIPOSR_COMMIT}.tar.gz`);
    expect(TRIPOSR_COMMIT).toMatch(/^[0-9a-f]{40}$/);
    expect(TRIPOSR_FILES.dino.to).toContain(DINO_REV);
    expect(TRIPOSR_FILES.model.url).toMatch(/\/resolve\/[0-9a-f]{40}\/model\.ckpt$/);
    expect(UV_FILES.win.file).toBe("uv-x86_64-pc-windows-msvc.zip");
    expect(UV_FILES.linux.file).toBe("uv-x86_64-unknown-linux-gnu.tar.gz");
  });

  it("the libraries are all pinned to a version, and PyTorch comes from the CUDA 12.4 index", () => {
    for (const p of TRIPOSR_PACKAGES) expect(p).toMatch(/==\d/);
    expect(TORCH_INDEX).toBe("https://download.pytorch.org/whl/cu124");
    const c = installCommands("/e", "linux");
    expect(c.torch).toEqual([
      "pip",
      "install",
      "--python",
      "/e/venv/bin/python",
      "torch==2.5.1",
      "--index-url",
      TORCH_INDEX,
    ]);
    expect(c.packages.slice(0, 4)).toEqual(["pip", "install", "--python", "/e/venv/bin/python"]);
    expect(c.packages).toContain("numpy==1.26.4");
    expect(c.pythonInstall).toEqual(["python", "install", "3.11"]);
  });
});

describe("where it is offered", () => {
  const table: [string, string, string, Gpu[], boolean, string?][] = [
    ["Windows x64, 16 GB", "win32", "x64", [gpu(16)], true],
    ["Linux x64, 6 GB (the least)", "linux", "x64", [gpu(6)], true],
    ["Linux x64, 5.9 GB", "linux", "x64", [gpu(5.9)], false, "vram"],
    ["Linux, two cards: the best counts", "linux", "x64", [gpu(4), gpu(12)], true],
    ["AMD card", "win32", "x64", [gpu(24, { vendor: "amd" })], false, "no-nvidia"],
    [
      "NVIDIA built into the processor",
      "win32",
      "x64",
      [gpu(16, { integrated: true })],
      false,
      "no-nvidia",
    ],
    ["no card", "linux", "x64", [], false, "no-nvidia"],
    ["a Mac", "darwin", "arm64", [gpu(32, { vendor: "apple" })], false, "os"],
    ["Windows on ARM", "win32", "arm64", [gpu(16)], false, "arch"],
  ];
  for (const [name, platform, arch, gpus, offered, why] of table)
    it(name, () => {
      const r = triposrOffer({ platform, arch, gpus });
      expect(r.offered).toBe(offered);
      if (!r.offered) expect(r.why).toBe(why);
    });

  it("the uv build is for Windows and Linux on x64 only", () => {
    expect(triposrSystem("win32", "x64")).toBe("win");
    expect(triposrSystem("linux", "x64")).toBe("linux");
    expect(triposrSystem("linux", "arm64")).toBeUndefined();
    expect(triposrSystem("darwin", "x64")).toBeUndefined();
  });
});

describe("the quality", () => {
  it("draft: 256 and vertex colours; normal: 320 with a 1024 texture; high: 512 with 2048", () => {
    expect(triposrQuality("draft")).toEqual({ mc: 256, texture: 0 });
    expect(triposrQuality("standard")).toEqual({ mc: 320, texture: 1024 });
    expect(triposrQuality(undefined)).toEqual({ mc: 320, texture: 1024 });
    expect(triposrQuality("high")).toEqual({ mc: 512, texture: 2048 });
  });

  it("the arguments of a run carry it", () => {
    expect(runArgs({ image: "i.png", out: "o.glb", quality: "high" })).toEqual([
      "run_triposr.py",
      "--image",
      "i.png",
      "--out",
      "o.glb",
      "--mc",
      "512",
      "--texture",
      "2048",
    ]);
  });
});

describe("the runner's files", () => {
  it("-90 degrees about X turns Z-up into Y-up (up stays up, front becomes -Z)", () => {
    expect(zUpToYUp([0, 0, 1])).toEqual([0, 1, 0]);
    expect(zUpToYUp([0, 1, 0])).toEqual([0, 0, -1]);
    expect(zUpToYUp([1, 0, 0])).toEqual([1, 0, 0]);
    // A rotation: lengths are kept and the determinant is +1.
    const [a, b, c] = Z_UP_TO_Y_UP;
    const det =
      (a?.[0] ?? 0) * ((b?.[1] ?? 0) * (c?.[2] ?? 0) - (b?.[2] ?? 0) * (c?.[1] ?? 0)) -
      (a?.[1] ?? 0) * ((b?.[0] ?? 0) * (c?.[2] ?? 0) - (b?.[2] ?? 0) * (c?.[0] ?? 0)) +
      (a?.[2] ?? 0) * ((b?.[0] ?? 0) * (c?.[1] ?? 0) - (b?.[1] ?? 0) * (c?.[0] ?? 0));
    expect(det).toBe(1);
  });

  it("the Python runner applies that same matrix, exports a GLB and says how the texture went", () => {
    const m = `Z_UP_TO_Y_UP = ${JSON.stringify(Z_UP_TO_Y_UP).replaceAll(",", ", ")}`;
    expect(RUNNER_PY).toContain(m);
    expect(RUNNER_PY).toContain("apply_transform");
    expect(RUNNER_PY).toContain('file_type="glb"');
    expect(RUNNER_PY).toContain("vertex colours instead");
    expect(RUNNER_PY).toContain("rembg");
    expect(RUNNER_PY).toContain("getextrema()[0] < 255"); // already cut out: no rembg
    // Progress and results are JSON lines on stdout.
    expect(RUNNER_PY).toContain("json.dumps");
  });

  it("torchmcubes.py is the verified stand-in over PyMCubes", () => {
    expect(TORCHMCUBES_PY).toContain("import mcubes");
    expect(TORCHMCUBES_PY).toContain(
      "mcubes.marching_cubes(vol.detach().float().cpu().numpy(), float(thresh))",
    );
    expect(TORCHMCUBES_PY).toContain("v[:, ::-1]");
    expect(TORCHMCUBES_PY).toContain("def marching_cubes(vol, thresh):");
  });

  it("parseLines keeps the JSON lines and drops the rest", () => {
    expect(
      parseLines('hello\n{"type":"progress","percent":5}\n{bad\r\n{"x":1}\n{"type":"result"}'),
    ).toEqual([{ type: "progress", percent: 5 }, { type: "result" }]);
  });
});

describe("the install", () => {
  /** A handle that records the steps and the progress. */
  const handle = (signal = new AbortController().signal) => {
    const steps: string[] = [];
    const progress: [string, number, number | null][] = [];
    let cur = "";
    const h: JobHandle = {
      signal,
      step: (id) => {
        steps.push(id);
        cur = id;
      },
      skip: () => {},
      progress: (d, t) => progress.push([cur, d, t]),
      info: () => {},
    };
    return { h, steps, progress };
  };
  /** Each URL answers with its own bytes; the pins are those bytes' hashes. */
  const bytesOf = (url: string) => Buffer.from(`file:${url}`);
  const fetchFake = (async (url: string | URL) =>
    new Response(bytesOf(String(url)))) as typeof fetch;
  const pinOf = (url: string): Pinned => ({ sha256: sha256(bytesOf(url)) });
  const run =
    (
      calls: { file: string; args: string[]; env?: Record<string, string> | undefined }[],
      cuda = true,
    ): Runner =>
    async (file, args, o) => {
      calls.push({ file, args, env: o.env });
      const out = args.includes("--check")
        ? JSON.stringify({ type: "check", cuda, torch: "2.5.1+cu124", gpu: "RTX" })
        : "";
      return { stdout: out, stderr: "", exitCode: 0 };
    };

  it("runs the steps in order, with every command, every file under its pin, and marks it ready", async () => {
    const calls: { file: string; args: string[]; env?: Record<string, string> | undefined }[] = [];
    const { h, steps, progress } = handle();
    await installTriposr({
      dataDir: root,
      handle: h,
      fetch: fetchFake,
      run: run(calls),
      platform: "linux",
      arch: "x64",
      pinned: pinOf,
    });
    const dir = triposrDir(root);
    expect(steps).toEqual([...TRIPOSR_STEPS]);
    const uv = uvExe(dir, "linux");
    expect(calls.map((c) => [c.file, c.args[0]])).toEqual([
      ["tar", "-xzf"],
      [uv, "python"],
      [uv, "venv"],
      [uv, "pip"],
      [uv, "pip"],
      ["tar", "-xzf"],
      [venvPython(dir, "linux"), "run_triposr.py"],
    ]);
    // Everything of uv stays inside the engine folder, nothing secret goes in.
    for (const c of calls.slice(1, 5)) {
      expect(c.env?.UV_CACHE_DIR).toBe(join(dir, "uv-cache"));
      expect(c.env?.UV_PYTHON_INSTALL_DIR).toBe(join(dir, "python"));
      expect(Object.keys(c.env ?? {}).some((k) => /KEY|TOKEN|SECRET/i.test(k))).toBe(false);
    }
    expect(calls[0]?.args).toContain("--strip-components=1");
    // The weights are where the engine looks for them.
    for (const k of ["model", "config", "dinoConfig", "dino", "u2net"] as const)
      expect(existsSync(join(dir, TRIPOSR_FILES[k].to)), k).toBe(true);
    expect(
      await readFile(join(dir, "hf/hub/models--facebook--dino-vitb16/refs/main"), "utf8"),
    ).toBe(DINO_REV);
    expect(await readFile(join(dir, "torchmcubes.py"), "utf8")).toBe(TORCHMCUBES_PY);
    expect(await readFile(join(dir, "run_triposr.py"), "utf8")).toBe(RUNNER_PY);
    // One bar over the five weights files.
    const w = progress.filter((p) => p[0] === "triposr_weights");
    expect(w.length).toBeGreaterThan(0);
    const total = w[0]?.[2] ?? 0;
    expect(total).toBe(
      (["config", "dinoConfig", "model", "dino", "u2net"] as const).reduce(
        (n, k) => n + TRIPOSR_FILES[k].size,
        0,
      ),
    );
    expect(w.every((p) => p[2] === total)).toBe(true);
    expect(existsSync(join(dir, "ready.json"))).toBe(true);
  });

  it("Windows: the zip is unpacked with tar -xf, python lives in venv/Scripts", async () => {
    const calls: { file: string; args: string[] }[] = [];
    const { h } = handle();
    await installTriposr({
      dataDir: root,
      handle: h,
      fetch: fetchFake,
      run: run(calls),
      platform: "win32",
      arch: "x64",
      pinned: pinOf,
    });
    expect(calls[0]?.args[0]).toBe("-xf");
    expect(calls[0]?.args).not.toContain("--strip-components=1");
    expect(calls[1]?.file).toMatch(/uv\.exe$/);
    expect(calls.at(-1)?.file).toMatch(/Scripts[\\/]python\.exe$/);
  });

  it("a file whose sha256 is not the pinned one is refused and nothing goes on; with the real pins any fake bytes are refused", async () => {
    const calls: { file: string; args: string[] }[] = [];
    const { h, steps } = handle();
    const err = await installTriposr({
      dataDir: root,
      handle: h,
      fetch: fetchFake,
      run: run(calls),
      platform: "linux",
      arch: "x64",
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(JobFailure);
    expect((err as JobFailure).code).toBe("triposr_download");
    expect((err as Error).message).toMatch(/does not match/);
    expect(steps).toEqual(["triposr_uv"]);
    expect(calls).toEqual([]);
    expect(existsSync(join(triposrDir(root), "ready.json"))).toBe(false);
    expect(existsSync(join(triposrDir(root), UV_FILES.linux.file))).toBe(false);
  });

  it("no CUDA seen by PyTorch: it fails in plain words and is not marked ready", async () => {
    const { h } = handle();
    const err = await installTriposr({
      dataDir: root,
      handle: h,
      fetch: fetchFake,
      run: run([], false),
      platform: "linux",
      arch: "x64",
      pinned: pinOf,
    }).catch((e: unknown) => e);
    expect((err as JobFailure).code).toBe("triposr_no_cuda");
    expect(triposrReady(root, "linux")).toBe(false);
  });

  it("a failing uv command is a JobFailure with its last words; other systems are refused", async () => {
    const { h } = handle();
    const bad: Runner = async (file) => ({
      stdout: "",
      stderr: file.includes("uv") && !file.includes("tar") ? "no space left" : "",
      exitCode: file === "tar" ? 0 : 1,
    });
    const err = await installTriposr({
      dataDir: root,
      handle: h,
      fetch: fetchFake,
      run: bad,
      platform: "linux",
      arch: "x64",
      pinned: pinOf,
    }).catch((e: unknown) => e);
    expect((err as Error).message).toMatch(/Installing Python failed \(1\): no space left/);
    const mac = await installTriposr({
      dataDir: root,
      handle: handle().h,
      platform: "darwin",
      arch: "arm64",
    }).catch((e: unknown) => e);
    expect((mac as Error).message).toMatch(/Windows and Linux/);
  });
});

describe("the run", () => {
  /** A fake engine: a node script in the engine folder, run by node in place of the venv's python. */
  const FAKE = `
const fs = require("node:fs");
const a = process.argv.slice(2);
const get = (k) => a[a.indexOf(k) + 1];
fs.writeFileSync(__dirname + "/log.json", JSON.stringify({ argv: a, cwd: process.cwd(), env: process.env, pid: process.pid }));
const mode = fs.existsSync("mode.txt") ? fs.readFileSync("mode.txt", "utf8") : "ok";
const say = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
if (mode === "hang") { say({ type: "progress", percent: 10, stage: "model" }); setInterval(() => {}, 1000); }
else if (mode === "error") { say({ type: "error", message: "No CUDA GPU is available to PyTorch" }); process.exit(3); }
else {
  console.log("a library talking on stdout");
  say({ type: "progress", percent: 15, stage: "image" });
  say({ type: "progress", percent: 50, stage: "mesh" });
  fs.writeFileSync(get("--out"), fs.readFileSync("mini.glb"));
  say({ type: "progress", percent: 100, stage: "done" });
  say({ type: "result", path: get("--out"), texture: mode === "novisual" ? "vertex-colours" : "baked", note: mode === "novisual" ? "texture baking failed: vertex colours instead" : "" });
}
`;
  let dir = "";
  beforeEach(async () => {
    dir = triposrDir(root);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "fake_engine.js"), FAKE);
    await writeFile(join(dir, "mini.glb"), miniGlb());
  });
  const go = (o: Partial<Parameters<typeof runTriposr>[0]> = {}) =>
    runTriposr({
      dataDir: root,
      image: Buffer.from("png"),
      mime: "image/png",
      python: process.execPath,
      script: "fake_engine.js",
      env: {
        PATH: process.env.PATH ?? "",
        Path: process.env.Path ?? "",
        SystemRoot: process.env.SystemRoot ?? "",
        REDGIANT_SECRET_TOKEN: "s3cret",
        ANTHROPIC_API_KEY: "sk-x",
      },
      ...o,
    });
  const log = async () =>
    JSON.parse(await readFile(join(dir, "log.json"), "utf8")) as {
      argv: string[];
      cwd: string;
      env: Record<string, string>;
      pid: number;
    };

  it("starts the script with the quality's arguments in the engine folder, with the engine's own environment and no secret", async () => {
    const seen: [number, string][] = [];
    const r = await go({ quality: "high", progress: (p, s) => seen.push([p, s]) });
    expect(r.data.subarray(0, 4).toString()).toBe("glTF");
    expect(r.texture).toBe("baked");
    expect(seen).toEqual([
      [15, "image"],
      [50, "mesh"],
      [100, "done"],
    ]);
    const l = await log();
    expect(l.argv[0]).toBe("--image");
    expect(l.argv[l.argv.indexOf("--mc") + 1]).toBe("512");
    expect(l.argv[l.argv.indexOf("--texture") + 1]).toBe("2048");
    expect(l.argv[l.argv.indexOf("--image") + 1]).toMatch(/in\.png$/);
    expect(await import("node:fs/promises").then((f) => f.realpath(l.cwd))).toBe(
      await import("node:fs/promises").then((f) => f.realpath(dir)),
    );
    expect(l.env.HF_HOME).toBe(join(dir, "hf"));
    expect(l.env.U2NET_HOME).toBe(join(dir, "u2net"));
    expect(l.env.HF_HUB_OFFLINE).toBe("1");
    expect(l.env.REDGIANT_SECRET_TOKEN).toBeUndefined();
    expect(l.env.ANTHROPIC_API_KEY).toBeUndefined();
    // The working folder is gone afterwards.
    expect(
      existsSync(join(dir, "work"))
        ? (await import("node:fs/promises").then((f) => f.readdir(join(dir, "work")))).length
        : 0,
    ).toBe(0);
  });

  it("says when the texture fell back to vertex colours", async () => {
    await writeFile(join(dir, "mode.txt"), "novisual");
    const r = await go({ quality: "standard" });
    expect(r.texture).toBe("vertex-colours");
    expect(r.note).toMatch(/vertex colours instead/);
  });

  it("the runner's own error line becomes the error, with its words", async () => {
    await writeFile(join(dir, "mode.txt"), "error");
    await expect(go()).rejects.toThrow(/No CUDA GPU is available to PyTorch/);
  });

  it("the timeout kills the process", async () => {
    await writeFile(join(dir, "mode.txt"), "hang");
    const t0 = Date.now();
    await expect(go({ timeoutMs: 600 })).rejects.toThrow(/took too long/);
    expect(Date.now() - t0).toBeLessThan(10_000);
    await expect(isAlive((await log()).pid)).resolves.toBe(false);
  });

  it("cancelling kills the process by its PID", async () => {
    await writeFile(join(dir, "mode.txt"), "hang");
    const ac = new AbortController();
    const seen: number[] = [];
    const p = go({
      signal: ac.signal,
      progress: (x) => {
        seen.push(x);
        ac.abort();
      },
    });
    await expect(p).rejects.toBeInstanceOf(TriposrError);
    await expect(p).rejects.toThrow(/Cancelled/);
    expect(seen).toEqual([10]);
    await expect(isAlive((await log()).pid)).resolves.toBe(false);
  });

  it("an engine that cannot start is a plain error", async () => {
    await expect(go({ python: join(root, "no-such-python") })).rejects.toThrow(/could not start/);
  });
});

/** Waits a moment, then says whether a process still exists. */
async function isAlive(pid: number): Promise<boolean> {
  for (let i = 0; i < 40; i++) {
    try {
      process.kill(pid, 0);
    } catch {
      return false;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  return true;
}

describe("the routes", () => {
  function app(o: { gpus: Gpu[]; platform?: string; arch?: string; installed?: boolean }) {
    const started: string[][] = [];
    const core = {
      dataDir: root,
      jobs: {
        start: (_owner: string, kind: string, steps: string[]) => {
          started.push([kind, ...steps]);
          return { id: "j1", kind, steps: steps.map((id) => ({ id, state: "waiting" })) };
        },
      },
    };
    const a = new Hono();
    a.onError((err, c) =>
      err instanceof BadRequestError
        ? c.json({ error: err.message }, 400)
        : c.json({ error: String(err) }, 500),
    );
    triposrRoutes(a, core as never, () => "me", {
      gpus: async () => o.gpus,
      platform: o.platform ?? "linux",
      arch: o.arch ?? "x64",
    });
    return { a, started };
  }

  it("status: offered with its card, or not with the reason", async () => {
    const yes = await app({ gpus: [gpu(16)] }).a.request("/api/triposr/status");
    expect(await yes.json()).toMatchObject({
      offered: true,
      gpu: "RTX",
      vramGb: 16,
      minVramGb: 6,
      installed: false,
      size: { download: 5, disk: 10 },
    });
    const small = await (await app({ gpus: [gpu(4)] }).a.request("/api/triposr/status")).json();
    expect(small).toMatchObject({ offered: false, why: "vram", vramGb: 4 });
    const none = await (await app({ gpus: [] }).a.request("/api/triposr/status")).json();
    expect(none).toMatchObject({ offered: false, why: "no-nvidia" });
    const mac = await (
      await app({ gpus: [gpu(16)], platform: "darwin", arch: "arm64" }).a.request(
        "/api/triposr/status",
      )
    ).json();
    expect(mac).toMatchObject({ offered: false, why: "os" });
  });

  it("install: a job with the six steps where it is offered, a refusal where it is not", async () => {
    const ok = app({ gpus: [gpu(16)] });
    const r = await ok.a.request("/api/triposr/install", { method: "POST" });
    expect(r.status).toBe(202);
    expect(ok.started).toEqual([["triposr_install", ...TRIPOSR_STEPS]]);
    const no = app({ gpus: [gpu(2)] });
    expect((await no.a.request("/api/triposr/install", { method: "POST" })).status).toBe(400);
    expect(no.started).toEqual([]);
  });
});

describe("model_generation with TripoSR", () => {
  let cleanup: (() => Promise<unknown>)[] = [];
  afterEach(async () => {
    for (const c of cleanup) await c();
    cleanup = [];
  });
  const maker: typeof makeMedia = async () => ({
    data: Buffer.from("png"),
    mime: "image/png",
    ext: "png",
    costUsd: null,
  });

  async function ask(ready: boolean) {
    const calls: { quality: string | undefined }[] = [];
    const s = await startServer(
      (r) => {
        if (r.messages.at(-1)?.parts.some((p) => p.type === "tool_result")) return { text: "done" };
        return {
          toolCalls: [{ name: "model_generation", input: { prompt: "a chair", quality: "draft" } }],
        };
      },
      {},
      {
        mediaMaker: maker,
        triposrRunner: async (o: { quality?: string | undefined }) => {
          calls.push({ quality: o.quality });
          return { data: miniGlb(), texture: "vertex-colours", note: "" };
        },
      } as never,
    );
    cleanup.push(s.close);
    if (ready) {
      const dir = triposrDir(s.core.dataDir);
      await mkdir(join(dir, process.platform === "win32" ? "venv/Scripts" : "venv/bin"), {
        recursive: true,
      });
      await writeFile(venvPython(dir, process.platform), "");
      await writeFile(join(dir, "ready.json"), "{}");
    }
    s.core.setMedia({
      choices: {
        model: { provider: "triposr", model: "triposr" },
        image: { provider: "bfl", model: "flux-2-pro" },
      },
      keys: { bfl: "bfl-key-ZZZ-999999" },
      native: false,
    });
    const god = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    const sid = (
      await s.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: god.body.id })
    ).body.sessionId;
    await (await s.core.send("me", sid, "a chair")).done;
    const log = await s.core.history("me", sid);
    const res = log.find((e) => e.type === "tool.result");
    return { calls, log, res: res?.type === "tool.result" ? res.payload : undefined };
  }

  it("not downloaded: says where to download it, runs nothing", async () => {
    const { calls, res } = await ask(false);
    expect(calls).toEqual([]);
    expect(res).toMatchObject({
      ok: false,
      output: expect.stringMatching(/not downloaded on this computer/),
    });
  });

  it("downloaded: a picture first, then the local engine, a .glb saved and sent, free", async () => {
    const { calls, log, res } = await ask(true);
    expect(calls).toEqual([{ quality: "draft" }]);
    expect(res?.ok).toBe(true);
    expect(res?.output).toMatch(
      /Saved models\/\S+\.glb \(triposr triposr, free, made on this computer, with vertex colours/,
    );
    expect(log.filter((e) => e.type === "file.sent")).toHaveLength(2);
  });
});
