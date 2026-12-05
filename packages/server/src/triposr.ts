// TripoSR on the server's own computer (G41.14, 3.15.8): a 3D model from one picture, free and private.
// The engine is a folder `<data>/tools/3d/triposr/` made by one install job (every download pinned):
// uv (portable) -> Python 3.11 and a venv -> PyTorch + the libraries -> TripoSR's source -> the weights.
// It runs through `spawn` without a shell, from our own runner script (`triposr-scripts.ts`).
// A raw test on the person's Windows PC (RTX 4080 Super, 16 GB) proved the recipe on 2026-12-05.
//
// What is pinned by sha256 (and size): uv, TripoSR's source (a GitHub archive of one commit), the weights
// (Hugging Face, one revision each) and rembg's u2net.onnx. What cannot be: the pip packages (their versions
// are pinned, but their files are the index's, not hashed by Rasgeth) and PyTorch's wheels.
// Moving a pin means downloading the file again and filling in its sha256 here first.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, posix, win32 } from "node:path";
import { agentEnv } from "@redgiant/tools";
import {
  downloadFile,
  execRunner,
  type Pinned,
  type Runner,
  type RunResult,
} from "./convert-programs.js";
import type { Gpu } from "./hardware.js";
import { JobFailure, type JobHandle } from "./jobs.js";
import { RUNNER_PY, TORCHMCUBES_PY } from "./triposr-scripts.js";

// ---------------------------------------------------------------- Pins

/** uv 0.13.13 (the latest on 2026-12-05); sha256 from the release's own `<file>.sha256`, size from the file. */
export const UV_VERSION = "0.13.13";
const UV_BASE = `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}`;
export const UV_FILES: Record<"win" | "linux", { file: string; sha256: string; size: number }> = {
  win: {
    file: "uv-x86_64-pc-windows-msvc.zip",
    sha256: "b656d0fee47bfac6d2656743c74131b248aaadcfa7359fa0b0c05b07d8ed576a",
    size: 15732878,
  },
  linux: {
    file: "uv-x86_64-unknown-linux-gnu.tar.gz",
    sha256: "f5721ccf97321af0b405ca7d615a830a332848e3dfb293bcd93e95c829ab37a9",
    size: 17316400,
  },
};

export const TRIPOSR_COMMIT = "107cefdc244c39106fa830359024f6a2f1c78871";
export const TRIPOSR_MODEL_REV = "5b521936b01fbe1890f6f9baed0254ab6351c04a";
export const DINO_REV = "f205d5d8e640a89a2b8ef0369670dfc37cc07fc2";

export type TriposrFile = "source" | "model" | "config" | "dinoConfig" | "dino" | "u2net";

/** Every file of the engine that is not pip's: where from, what it must be, where it goes (under the engine folder). */
export const TRIPOSR_FILES: Record<
  TriposrFile,
  { url: string; sha256: string; size: number; to: string }
> = {
  source: {
    url: `https://github.com/VAST-AI-Research/TripoSR/archive/${TRIPOSR_COMMIT}.tar.gz`,
    sha256: "bcb414550dcfcb9f5ea6a7b9c12f2bbff889f5b4a564a493178393360d9034ec",
    size: 31241354,
    to: "TripoSR-source.tar.gz",
  },
  model: {
    url: `https://huggingface.co/stabilityai/TripoSR/resolve/${TRIPOSR_MODEL_REV}/model.ckpt`,
    sha256: "429e2c6b22a0923967459de24d67f05962b235f79cde6b032aa7ed2ffcd970ee",
    size: 1677246742,
    to: join("weights", "TripoSR", "model.ckpt"),
  },
  config: {
    url: `https://huggingface.co/stabilityai/TripoSR/resolve/${TRIPOSR_MODEL_REV}/config.yaml`,
    sha256: "74ca708ce086bf68e97709ea6b3d91f14717921c04691e84043f0eb8fcc68e62",
    size: 987,
    to: join("weights", "TripoSR", "config.yaml"),
  },
  // transformers loads facebook/dino-vitb16 by name: put in the Hugging Face cache layout, it never goes to the net.
  dinoConfig: {
    url: `https://huggingface.co/facebook/dino-vitb16/resolve/${DINO_REV}/config.json`,
    sha256: "b87c0270b97db085fd82cf114a761fd0f62ae7914fbd407c752a2260646b689c",
    size: 454,
    to: join("hf", "hub", "models--facebook--dino-vitb16", "snapshots", DINO_REV, "config.json"),
  },
  dino: {
    url: `https://huggingface.co/facebook/dino-vitb16/resolve/${DINO_REV}/pytorch_model.bin`,
    sha256: "a064e36c67289caaa5c949c0b3f7f31a0fcbcba5721f5fa12419933ec1f4fe6e",
    size: 343268597,
    to: join(
      "hf",
      "hub",
      "models--facebook--dino-vitb16",
      "snapshots",
      DINO_REV,
      "pytorch_model.bin",
    ),
  },
  // rembg looks for $U2NET_HOME/u2net.onnx before it downloads.
  u2net: {
    url: "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net.onnx",
    sha256: "8d10d2f3bb75ae3b6d527c77944fc5e7dcd94b29809d47a739a7a728a912b491",
    size: 175997641,
    to: join("u2net", "u2net.onnx"),
  },
};

export const TORCH_REQUIREMENT = "torch==2.5.1";
export const TORCH_INDEX = "https://download.pytorch.org/whl/cu124";
/** The libraries, versions pinned (checked to resolve together for Python 3.11 on Windows and Linux x64, 2026-12-05). */
export const TRIPOSR_PACKAGES = [
  "omegaconf==2.3.0",
  "Pillow==10.1.0",
  "einops==0.7.0",
  "transformers==4.35.0",
  "trimesh==4.0.5",
  "rembg==2.0.57",
  "onnxruntime==1.20.1",
  "huggingface-hub==0.17.3",
  "PyMCubes==0.1.6",
  "numpy==1.26.4",
  "xatlas==0.0.9",
  "moderngl==5.10.0",
] as const;
export const PYTHON_VERSION = "3.11";

/** The steps of the install job (the pages have words for each: `job_step_<id>`). */
export const TRIPOSR_STEPS = [
  "triposr_uv",
  "triposr_python",
  "triposr_packages",
  "triposr_source",
  "triposr_weights",
  "triposr_check",
] as const;

// ---------------------------------------------------------------- Where it is offered

export const TRIPOSR_MIN_VRAM_GB = 6;

export type TriposrWhy = "os" | "arch" | "no-nvidia" | "vram";
export type TriposrOffer =
  | { offered: true; gpu: string; vramGb: number }
  | { offered: false; why: TriposrWhy; vramGb?: number };

/** The uv build for a system (Windows and Linux on x64 only), or undefined. */
export function triposrSystem(platform: string, arch: string): "win" | "linux" | undefined {
  if (arch !== "x64") return undefined;
  return platform === "win32" ? "win" : platform === "linux" ? "linux" : undefined;
}

/** Whether this computer can run it: an NVIDIA card with at least 6 GB, on Windows or Linux x64. */
export function triposrOffer(o: {
  platform: string;
  arch: string;
  gpus: readonly Gpu[];
}): TriposrOffer {
  if (!["win32", "linux"].includes(o.platform)) return { offered: false, why: "os" };
  if (o.arch !== "x64") return { offered: false, why: "arch" };
  const cards = o.gpus.filter((g) => g.vendor === "nvidia" && !g.integrated);
  const best = cards.reduce<Gpu | undefined>(
    (a, g) => (!a || g.vramGb > a.vramGb ? g : a),
    undefined,
  );
  if (!best) return { offered: false, why: "no-nvidia" };
  if (best.vramGb < TRIPOSR_MIN_VRAM_GB)
    return { offered: false, why: "vram", vramGb: best.vramGb };
  return { offered: true, gpu: best.name, vramGb: best.vramGb };
}

/** The marching-cubes resolution and the baked texture (0: vertex colours) of each quality. */
export function triposrQuality(q: "draft" | "standard" | "high" | undefined): {
  mc: number;
  texture: number;
} {
  if (q === "draft") return { mc: 256, texture: 0 };
  if (q === "high") return { mc: 512, texture: 2048 };
  return { mc: 320, texture: 1024 };
}

// ---------------------------------------------------------------- Folder

export const triposrDir = (dataDir: string) => join(dataDir, "tools", "3d", "triposr");
const isWin = (platform: string) => platform === "win32";
export const uvExe = (dir: string, platform: string) =>
  join(dir, "uv", isWin(platform) ? "uv.exe" : "uv");
// The target system's path rules, not the host's (a Linux plan built on Windows keeps its slashes).
export const venvPython = (dir: string, platform: string) =>
  isWin(platform)
    ? win32.join(dir, "venv", "Scripts", "python.exe")
    : posix.join(dir, "venv", "bin", "python");
const READY = "ready.json";

/** The install finished (its last step writes this mark) and the python is still there. */
export function triposrReady(dataDir: string, platform: string = process.platform): boolean {
  const dir = triposrDir(dataDir);
  return existsSync(join(dir, READY)) && existsSync(venvPython(dir, platform));
}

/** The environment of every program of the engine, on top of the agents' safe one: its own folders only. */
export function triposrEnv(dir: string): Record<string, string> {
  return {
    UV_CACHE_DIR: join(dir, "uv-cache"),
    UV_PYTHON_INSTALL_DIR: join(dir, "python"),
    UV_PYTHON_PREFERENCE: "only-managed",
    UV_NO_PROGRESS: "1",
    HF_HOME: join(dir, "hf"),
    U2NET_HOME: join(dir, "u2net"),
    HF_HUB_OFFLINE: "1",
    TRANSFORMERS_OFFLINE: "1",
    PYTHONUNBUFFERED: "1",
    PYTHONUTF8: "1",
    PYTHONNOUSERSITE: "1",
  };
}

// ---------------------------------------------------------------- Install

export interface InstallDeps {
  fetch?: typeof fetch;
  run?: Runner;
  platform?: string;
  arch?: string;
  /** Tests: another pin for a URL (a fake file). */
  pinned?: (url: string) => Pinned | undefined;
}

const must = (r: RunResult, what: string) => {
  if (r.exitCode !== 0)
    throw new JobFailure(
      "triposr_install",
      `${what} failed (${r.exitCode}): ${(r.stderr || r.stdout).slice(-400)}`,
    );
};

/** The uv commands of the install, as arguments (a pure table: tests check them). */
export function installCommands(dir: string, platform: string) {
  const py = venvPython(dir, platform);
  return {
    pythonInstall: ["python", "install", PYTHON_VERSION],
    venv: ["venv", "--python", PYTHON_VERSION, join(dir, "venv")],
    torch: ["pip", "install", "--python", py, TORCH_REQUIREMENT, "--index-url", TORCH_INDEX],
    packages: ["pip", "install", "--python", py, ...TRIPOSR_PACKAGES],
  };
}

/** Puts the engine into its folder, every file downloaded under its pin. */
export async function installTriposr(
  o: { dataDir: string; handle: JobHandle } & InstallDeps,
): Promise<void> {
  const platform = o.platform ?? process.platform;
  const sys = triposrSystem(platform, o.arch ?? process.arch);
  if (!sys) throw new JobFailure("triposr_install", "TripoSR runs on Windows and Linux (x64) only");
  const f = o.fetch ?? fetch;
  const run = o.run ?? execRunner;
  const h = o.handle;
  const dir = triposrDir(o.dataDir);
  const env = triposrEnv(dir);
  const long = { timeoutMs: 60 * 60_000, signal: h.signal, cwd: dir, env };
  const fetchPinned = async (url: string, to: string, p: Pinned, each: (done: number) => void) => {
    await mkdir(join(to, ".."), { recursive: true });
    try {
      await downloadFile(url, to, (d) => each(d), h.signal, f, o.pinned?.(url) ?? p);
    } catch (err) {
      if (h.signal.aborted) throw err;
      throw new JobFailure(
        "triposr_download",
        `Could not download ${url.split("/").pop()}: ${(err as Error).message}`,
      );
    }
  };
  await mkdir(dir, { recursive: true });
  await rm(join(dir, READY), { force: true });

  // 1. uv
  h.step("triposr_uv");
  const uv = UV_FILES[sys];
  const pkg = join(dir, uv.file);
  await fetchPinned(`${UV_BASE}/${uv.file}`, pkg, uv, (d) => h.progress(d, uv.size));
  await rm(join(dir, "uv"), { recursive: true, force: true });
  await mkdir(join(dir, "uv"), { recursive: true });
  must(
    await run(
      "tar",
      sys === "win"
        ? ["-xf", pkg, "-C", join(dir, "uv")]
        : ["-xzf", pkg, "-C", join(dir, "uv"), "--strip-components=1"],
      long,
    ),
    "Unpacking uv",
  );
  await rm(pkg, { force: true });
  const uvBin = uvExe(dir, platform);
  const cmd = installCommands(dir, platform);

  // 2. Python 3.11 and the venv, both inside the folder
  h.step("triposr_python");
  h.progress(0, null);
  must(await run(uvBin, cmd.pythonInstall, long), "Installing Python");
  must(await run(uvBin, cmd.venv, long), "Making the Python environment");

  // 3. PyTorch (the CUDA 12.4 build) and the libraries
  h.step("triposr_packages");
  h.progress(0, null);
  must(await run(uvBin, cmd.torch, long), "Installing PyTorch");
  must(await run(uvBin, cmd.packages, long), "Installing the libraries");

  // 4. TripoSR's source, and our two Python files beside it
  h.step("triposr_source");
  const src = TRIPOSR_FILES.source;
  const tar = join(dir, src.to);
  await fetchPinned(src.url, tar, src, (d) => h.progress(d, src.size));
  await rm(join(dir, "TripoSR"), { recursive: true, force: true });
  await mkdir(join(dir, "TripoSR"), { recursive: true });
  must(
    await run("tar", ["-xzf", tar, "-C", join(dir, "TripoSR"), "--strip-components=1"], long),
    "Unpacking TripoSR",
  );
  await rm(tar, { force: true });
  await writeFile(join(dir, "torchmcubes.py"), TORCHMCUBES_PY);
  await writeFile(join(dir, "run_triposr.py"), RUNNER_PY);

  // 5. The weights: one bar over all of them
  h.step("triposr_weights");
  const weights = (["config", "dinoConfig", "model", "dino", "u2net"] as const).map(
    (k) => TRIPOSR_FILES[k],
  );
  const all = weights.reduce((n, w) => n + w.size, 0);
  let before = 0;
  for (const w of weights) {
    const base = before;
    await fetchPinned(w.url, join(dir, w.to), w, (d) => h.progress(base + d, all));
    before += w.size;
  }
  const refs = join(dir, "hf", "hub", "models--facebook--dino-vitb16", "refs");
  await mkdir(refs, { recursive: true });
  await writeFile(join(refs, "main"), DINO_REV);

  // 6. It starts: the libraries import and PyTorch sees a CUDA card
  h.step("triposr_check");
  h.progress(0, null);
  const check = await run(venvPython(dir, platform), ["run_triposr.py", "--check"], {
    ...long,
    timeoutMs: 10 * 60_000,
  });
  must(check, "The engine's check");
  const line = parseLines(check.stdout).find((l) => l.type === "check");
  if (!line) throw new JobFailure("triposr_install", "The engine's check said nothing");
  if (line.cuda !== true)
    throw new JobFailure(
      "triposr_no_cuda",
      "PyTorch cannot see an NVIDIA card: update the graphics driver, then try again",
    );
  await writeFile(
    join(dir, READY),
    JSON.stringify({ uv: UV_VERSION, commit: TRIPOSR_COMMIT, torch: line.torch, gpu: line.gpu }),
  );
}

// ---------------------------------------------------------------- Running it

export interface TriposrRunLine {
  type: string;
  [k: string]: unknown;
}

/** The JSON lines of the runner's stdout (anything else is ignored). */
export function parseLines(text: string): TriposrRunLine[] {
  const out: TriposrRunLine[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const s = raw.trim();
    if (!s.startsWith("{")) continue;
    try {
      const j = JSON.parse(s) as unknown;
      if (j && typeof j === "object" && typeof (j as { type?: unknown }).type === "string")
        out.push(j as TriposrRunLine);
    } catch {
      // not ours
    }
  }
  return out;
}

export interface TriposrRun {
  data: Buffer;
  /** "baked" (a texture) or "vertex-colours". */
  texture: string;
  note: string;
}

export class TriposrError extends Error {}

/** The arguments of one run of the runner script (a pure table: tests check them). */
export function runArgs(o: {
  script?: string | undefined;
  image: string;
  out: string;
  quality?: "draft" | "standard" | "high" | undefined;
}): string[] {
  const q = triposrQuality(o.quality);
  return [
    o.script ?? "run_triposr.py",
    "--image",
    o.image,
    "--out",
    o.out,
    "--mc",
    String(q.mc),
    "--texture",
    String(q.texture),
  ];
}

/**
 * One generation: the picture goes in a temporary folder inside the engine's, the runner is started
 * with the venv's python (no shell, the engine folder as cwd, its own HF_HOME and U2NET_HOME, never the
 * server's secrets), its JSON lines drive `progress`, and the .glb it wrote is read back. Cancelling kills
 * the process by its PID; so does the timeout.
 */
export async function runTriposr(o: {
  dataDir: string;
  image: Buffer;
  mime: string;
  quality?: "draft" | "standard" | "high" | undefined;
  signal?: AbortSignal | undefined;
  progress?: ((percent: number, stage: string) => void) | undefined;
  timeoutMs?: number;
  /** Tests: the program that runs the script (default: the venv's python) and the script's name. */
  python?: string;
  script?: string;
  platform?: string;
  /** Tests: what the agents' environment is made from (default: the server's). */
  env?: NodeJS.ProcessEnv;
}): Promise<TriposrRun> {
  const platform = o.platform ?? process.platform;
  const dir = triposrDir(o.dataDir);
  const python = o.python ?? venvPython(dir, platform);
  const work = join(
    dir,
    "work",
    `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
  );
  await mkdir(work, { recursive: true });
  const ext = o.mime.includes("jpeg") ? "jpg" : o.mime.includes("webp") ? "webp" : "png";
  const image = join(work, `in.${ext}`);
  const out = join(work, "out.glb");
  await writeFile(image, o.image);
  const args = runArgs({ script: o.script, image, out, quality: o.quality });
  const env: NodeJS.ProcessEnv = { ...agentEnv(o.env ?? process.env), ...triposrEnv(dir) };
  try {
    const lines = await new Promise<TriposrRunLine[]>((resolve, reject) => {
      const child = spawn(python, args, { cwd: dir, env, shell: false, windowsHide: true });
      const seen: TriposrRunLine[] = [];
      let buf = "";
      let err = "";
      let stopped: Error | undefined;
      const stop = (e: Error) => {
        stopped ??= e;
        child.kill();
      };
      const timer = setTimeout(
        () => stop(new TriposrError("TripoSR took too long and was stopped")),
        o.timeoutMs ?? 20 * 60_000,
      );
      const onAbort = () => stop(new TriposrError("Cancelled"));
      if (o.signal?.aborted) onAbort();
      o.signal?.addEventListener("abort", onAbort, { once: true });
      const take = (text: string) => {
        for (const l of parseLines(text)) {
          seen.push(l);
          if (l.type === "progress" && typeof l.percent === "number")
            o.progress?.(Math.max(0, Math.min(100, l.percent)), String(l.stage ?? ""));
        }
      };
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (c: string) => {
        buf += c;
        const cut = buf.lastIndexOf("\n");
        if (cut >= 0) {
          take(buf.slice(0, cut));
          buf = buf.slice(cut + 1);
        }
      });
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (c: string) => {
        err = (err + c).slice(-2000);
      });
      child.on("error", (e) => {
        clearTimeout(timer);
        o.signal?.removeEventListener("abort", onAbort);
        reject(new TriposrError(`TripoSR could not start: ${e.message}`));
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        o.signal?.removeEventListener("abort", onAbort);
        take(buf);
        if (stopped) return reject(stopped);
        const bad = seen.find((l) => l.type === "error");
        if (bad) return reject(new TriposrError(`TripoSR: ${String(bad.message)}`));
        if (code !== 0)
          return reject(new TriposrError(`TripoSR stopped (${code}): ${err.slice(-400).trim()}`));
        resolve(seen);
      });
    });
    const res = lines.find((l) => l.type === "result");
    if (!res) throw new TriposrError("TripoSR finished without a result");
    const data = await readFile(out).catch(() => {
      throw new TriposrError("TripoSR wrote no file");
    });
    return {
      data,
      texture: String(res.texture ?? "vertex-colours"),
      note: String(res.note ?? ""),
    };
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}
