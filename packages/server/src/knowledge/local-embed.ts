// Embeddings and reranking on this computer (G36.2): llama.cpp's own server in embedding or
// rerank mode, started by RedGiant next to itself (like whisper.cpp in local-voice.ts), on
// 127.0.0.1 and a free port. Its program (llama.cpp's CPU build, 12-25 MB, or the Vulkan one when
// the person wants the graphics card) and the model (a GGUF from Hugging Face) come down once,
// with their bar, and are checked: the program against the sha256 GitHub publishes for it (fixed
// here), the model against the sha256 Hugging Face keeps for the file. Few threads by default, so
// indexing never takes the whole processor; the server stops after a while without work.

import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import {
  LOCAL_EMBEDDING_MODELS,
  LOCAL_RERANK_MODELS,
  type LocalEmbeddingModel,
  type LocalRerankModel,
  OCR_MODEL,
  ocrModelUrl,
} from "@redgiant/protocol";
import { freePort } from "../embedded-db.js";
import { JobFailure, type JobHandle, type Jobs } from "../jobs.js";
import { hfLfsSha256, verifySha256 } from "../verified-download.js";

/** The llama.cpp release used here: its own pin, with the sha256 digests below (the same build as the chat engine). */
export const LLAMA_EMBED_BUILD = "b12679";

/** sha256 of each program archive of release b12679 (GitHub's `digest`, 2026-11-30). */
export const LLAMA_ASSETS: Readonly<Record<string, { file: string; sha256: string }>> = {
  "win32-x64": {
    file: "llama-b12679-bin-win-cpu-x64.zip",
    sha256: "643e9cbf9365710a0196404a04d3f3ffb5b2fb53f581a0c833c9cce7b920ba28",
  },
  "win32-arm64": {
    file: "llama-b12679-bin-win-cpu-arm64.zip",
    sha256: "5b755101f461da8f16aca59571bfe2bd1d8369df0083a2af8edb24656845936f",
  },
  "win32-x64-gpu": {
    file: "llama-b12679-bin-win-vulkan-x64.zip",
    sha256: "a44d7d2544ec96aa9ad9d73074c6bed6a804e8c8ee0b50d041734948d04ed29e",
  },
  "win32-arm64-gpu": {
    file: "llama-b12679-bin-win-vulkan-arm64.zip",
    sha256: "aacb88245d21987baa463c2ea370abcb8be86f815001dcae9a00964636e8d9e7",
  },
  "linux-x64": {
    file: "llama-b12679-bin-ubuntu-x64.tar.gz",
    sha256: "6a614893470238e246b1b26dd36f27b402b96415833594fba217dcd061e01cc1",
  },
  "linux-arm64": {
    file: "llama-b12679-bin-ubuntu-arm64.tar.gz",
    sha256: "256313d3ed37eaa90baa2b88de5a92ced6909609c79250800b8ab814e5e5cf46",
  },
  "linux-x64-gpu": {
    file: "llama-b12679-bin-ubuntu-vulkan-x64.tar.gz",
    sha256: "8f31ce4babf510e795c771ce572e3ebfbdada3dff5bf22a28cc1438632494f0e",
  },
  "linux-arm64-gpu": {
    file: "llama-b12679-bin-ubuntu-vulkan-arm64.tar.gz",
    sha256: "7c628095b49ecdb2474fc860cf8a8cc8f5408136b43a4056e5a8446b2212cbd8",
  },
  // Metal is in the macOS builds: the same archive with or without the card.
  "darwin-arm64": {
    file: "llama-b12679-bin-macos-arm64.tar.gz",
    sha256: "4641893fccfdb786647e2c6264d516d3f28449dcb4adb4ef3e3cde70fc2b172f",
  },
  "darwin-x64": {
    file: "llama-b12679-bin-macos-x64.tar.gz",
    sha256: "af84bb30e32e5e793e7ba228d087338038273e51908296ac8c1fe3f110091d99",
  },
};

export function llamaAsset(
  gpu: boolean,
  platform: string = process.platform,
  arch: string = process.arch,
): { file: string; sha256: string; key: string } | undefined {
  const key = `${platform}-${arch}${gpu && platform !== "darwin" ? "-gpu" : ""}`;
  const a = LLAMA_ASSETS[key];
  return a && { ...a, key };
}

/** Threads for the local models: half the processor, at most 4 (0 = decide). */
export function embedThreads(wanted = 0, cores = availableParallelism()): number {
  if (wanted > 0) return Math.max(1, Math.min(wanted, cores));
  return Math.max(1, Math.min(4, Math.floor(cores / 2)));
}

/** `ocr` is the document reader with a model (3.14.0, LightOnOCR-2: a model and its projector). */
export type LocalRole = "embed" | "rerank" | "ocr";
type AnyModel = LocalEmbeddingModel | LocalRerankModel | typeof OCR_MODEL;

/** The arguments of llama.cpp's server for a model in one role (pure, tested). */
export function llamaArgs(o: {
  model: string;
  role: LocalRole;
  pooling?: LocalEmbeddingModel["pooling"];
  /** The vision projector (role `ocr`). */
  projector?: string;
  port: number;
  threads: number;
  gpu: boolean;
}): string[] {
  if (o.role === "ocr") {
    // One page at a time: a page's picture and the text it becomes (up to 2048 tokens) fit in 8192.
    return [
      "-m",
      o.model,
      ...(o.projector ? ["--mmproj", o.projector] : []),
      "-c",
      "8192",
      "--jinja",
      "--parallel",
      "1",
      "-t",
      String(o.threads),
      "-tb",
      String(o.threads),
      "--n-gpu-layers",
      o.gpu ? "999" : "0",
      "--host",
      "127.0.0.1",
      "--port",
      String(o.port),
      "--no-webui",
    ];
  }
  // Two slots of 2048 tokens: a piece (≤ 1800 characters) always fits, and embedding models need
  // the whole input in one micro-batch (they are not causal).
  return [
    "-m",
    o.model,
    o.role === "embed" ? "--embedding" : "--reranking",
    ...(o.role === "embed" && o.pooling ? ["--pooling", o.pooling] : []),
    "-c",
    "4096",
    "--parallel",
    "2",
    "-b",
    "2048",
    "-ub",
    "2048",
    "-t",
    String(o.threads),
    "-tb",
    String(o.threads),
    "--n-gpu-layers",
    o.gpu ? "999" : "0",
    "--host",
    "127.0.0.1",
    "--port",
    String(o.port),
    "--no-webui",
  ];
}

const run = promisify(execFile);

/**
 * Downloads `url` to `dest` (resuming a `.part`), with the bar and an sha256 check that is never skipped: a
 * wrong file is deleted and refused (p3.14.0).
 */
export async function download(
  url: string,
  dest: string,
  sha256: string,
  h: JobHandle,
): Promise<void> {
  const part = `${dest}.part`;
  await mkdir(dirname(dest), { recursive: true });
  const have = await stat(part).then(
    (s) => s.size,
    () => 0,
  );
  const r = await fetch(url, {
    signal: h.signal,
    ...(have > 0 && { headers: { range: `bytes=${have}-` } }),
  });
  if (!r.ok || !r.body) throw new Error(`${url} answered ${r.status}`);
  const resumed = r.status === 206;
  const start = resumed ? have : 0;
  const length = Number(r.headers.get("content-length")) || 0;
  const total = length ? start + length : null;
  let done = start;
  h.progress(done, total);
  const body = Readable.fromWeb(r.body as never);
  body.on("data", (b: Buffer) => {
    done += b.length;
    h.progress(done, total);
  });
  await pipeline(body, createWriteStream(part, { flags: resumed ? "a" : "w" }));
  await verifySha256(part, sha256, url);
  await rename(part, dest);
}

async function findProgram(dir: string, name: string): Promise<string | undefined> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) if (e.isFile() && e.name === name) return join(dir, e.name);
  for (const e of entries)
    if (e.isDirectory()) {
      const found = await findProgram(join(dir, e.name), name);
      if (found) return found;
    }
  return undefined;
}

interface Running {
  key: string;
  proc: ChildProcess;
  url: string;
  log: string[];
  lastUse: number;
}

export interface LocalEmbedOptions {
  dataDir: string;
  jobs: Jobs;
  /** Stop a server after this long without requests (default 10 minutes). */
  idleMs?: number;
  platform?: string;
  arch?: string;
  /** The document reader's files and addresses (tests give their own small ones). */
  ocrModel?: typeof OCR_MODEL;
  ocrUrl?: (file: string) => string;
}

/**
 * llama.cpp's servers for the knowledge: at most one embedding and one rerank server, started on
 * the first request and stopped when idle. `url(role, id)` gives the OpenAI-style base address.
 */
export class LocalEmbedServers {
  private readonly running = new Map<LocalRole, Running>();
  private readonly starting = new Map<LocalRole, Promise<string>>();
  private readonly downloads = new Map<string, Promise<void>>();
  private timer: NodeJS.Timeout | undefined;
  /** Threads (0 = decide) and the graphics card, from the knowledge settings. */
  threads = 0;

  constructor(private readonly o: LocalEmbedOptions) {}

  private get platform() {
    return this.o.platform ?? process.platform;
  }

  programDir(gpu: boolean): string {
    return join(this.o.dataDir, "tools", "llama", `${LLAMA_EMBED_BUILD}${gpu ? "-gpu" : ""}`);
  }

  modelPath(m: AnyModel): string {
    return join(
      this.o.dataDir,
      "models",
      "knowledge",
      "file" in m ? m.file : this.ocrModel.model.file,
    );
  }

  static model(role: LocalRole, id: string): AnyModel | undefined {
    if (role === "ocr") return id === OCR_MODEL.id ? OCR_MODEL : undefined;
    return role === "embed"
      ? LOCAL_EMBEDDING_MODELS.find((m) => m.id === id)
      : LOCAL_RERANK_MODELS.find((m) => m.id === id);
  }

  private get ocrModel() {
    return this.o.ocrModel ?? OCR_MODEL;
  }

  /** The projector's path (role `ocr`). */
  projectorPath(): string {
    return join(this.o.dataDir, "models", "knowledge", this.ocrModel.projector.file);
  }

  /** Whether the program and the model are here already (no download needed). */
  async ready(role: LocalRole, id: string, gpu: boolean): Promise<boolean> {
    const m = LocalEmbedServers.model(role, id);
    if (!m || !existsSync(this.modelPath(m))) return false;
    if (role === "ocr" && !existsSync(this.projectorPath())) return false;
    return (await this.program(gpu)) !== undefined;
  }

  private async program(gpu: boolean): Promise<string | undefined> {
    const name = this.platform === "win32" ? "llama-server.exe" : "llama-server";
    return findProgram(this.programDir(gpu), name);
  }

  /**
   * Downloads what is missing as one job with its bar (`download_knowledge_model`): the program,
   * then the model. Calls at the same time share it.
   */
  ensure(owner: string, role: LocalRole, id: string, gpu: boolean): Promise<void> {
    const m = LocalEmbedServers.model(role, id);
    if (!m) return Promise.reject(new JobFailure("unknown_model", `Unknown local model ${id}`));
    const key = `${role}:${id}:${gpu}`;
    const going = this.downloads.get(key);
    if (going) return going;
    const p = (async () => {
      if (await this.ready(role, id, gpu)) return;
      const job = this.o.jobs.start(
        owner,
        role === "ocr" ? "download_ocr_model" : "download_knowledge_model",
        ["tool_download", "model_download"],
        async (h) => {
          h.step("tool_download");
          if (!(await this.program(gpu))) await this.downloadProgram(gpu, h);
          h.step("model_download");
          if (role === "ocr") {
            // Both files are pinned to one revision with the sha256 fixed in the protocol.
            const files = this.ocrModel;
            for (const f of [files.model, files.projector]) {
              const dest = join(this.o.dataDir, "models", "knowledge", f.file);
              if (!existsSync(dest))
                await download((this.o.ocrUrl ?? ocrModelUrl)(f.file), dest, f.sha256, h);
            }
            return;
          }
          const dest = this.modelPath(m);
          if (!existsSync(dest) && "file" in m) {
            // Asked first, retried; if Hugging Face cannot say, nothing is downloaded (p3.14.0).
            const sha = await hfLfsSha256(m.repo, m.file, { signal: h.signal });
            await download(`https://huggingface.co/${m.repo}/resolve/main/${m.file}`, dest, sha, h);
          }
        },
        { model: m.name, size: `${m.sizeMb} MB` },
      );
      const end = await this.o.jobs.settled(job.id, 500);
      if (end?.state !== "done")
        throw new JobFailure(
          end?.error?.code ?? "download_failed",
          end?.error?.message ?? `${m.name} did not download`,
        );
    })().finally(() => this.downloads.delete(key));
    this.downloads.set(key, p);
    return p;
  }

  private async downloadProgram(gpu: boolean, h: JobHandle): Promise<void> {
    const asset = llamaAsset(gpu, this.platform, this.o.arch ?? process.arch);
    if (!asset)
      throw new JobFailure(
        "unsupported_system",
        `llama.cpp publishes no ${gpu ? "Vulkan" : "CPU"} build for ${this.platform} ${this.o.arch ?? process.arch}`,
      );
    const dir = this.programDir(gpu);
    const archive = `${dir}.download`;
    await download(
      `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_EMBED_BUILD}/${asset.file}`,
      archive,
      asset.sha256,
      h,
    );
    const fresh = `${dir}.part`;
    await rm(fresh, { recursive: true, force: true });
    await mkdir(fresh, { recursive: true });
    // bsdtar on Windows 10+ and macOS reads zip too; GNU tar on Linux reads the .tar.gz.
    await run("tar", ["-xf", archive, "-C", fresh], { windowsHide: true });
    await rm(archive, { force: true });
    await rm(dir, { recursive: true, force: true });
    await rename(fresh, dir);
  }

  /** The server's base address (`http://127.0.0.1:<port>/v1`), started if needed. */
  url(role: LocalRole, id: string, gpu = false): Promise<string> {
    const key = `${id}:${gpu}`;
    const r = this.running.get(role);
    if (r && r.key === key && r.proc.exitCode === null && !r.proc.killed) {
      r.lastUse = Date.now();
      return Promise.resolve(r.url);
    }
    const going = this.starting.get(role);
    if (going) return going;
    const p = this.start(role, id, gpu).finally(() => this.starting.delete(role));
    this.starting.set(role, p);
    return p;
  }

  private async start(role: LocalRole, id: string, gpu: boolean): Promise<string> {
    this.stop(role);
    const m = LocalEmbedServers.model(role, id);
    if (!m) throw new JobFailure("unknown_model", `Unknown local model ${id}`);
    const program = await this.program(gpu);
    const model = this.modelPath(m);
    if (!program || !existsSync(model) || (role === "ocr" && !existsSync(this.projectorPath())))
      throw new JobFailure("not_downloaded", `${m.name} is not downloaded yet`);
    const port = await freePort();
    const args = llamaArgs({
      model,
      role,
      ...("pooling" in m && { pooling: m.pooling }),
      ...(role === "ocr" && { projector: this.projectorPath() }),
      port,
      threads: embedThreads(this.threads),
      gpu,
    });
    const bin = dirname(program);
    const proc = spawn(program, args, {
      cwd: bin,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: {
        ...process.env,
        // The archive's own libraries next to the program (Linux).
        LD_LIBRARY_PATH: [bin, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":"),
      },
    });
    const log: string[] = [];
    const keep = (b: Buffer) => {
      for (const line of b.toString("utf8").split(/\r?\n/)) if (line) log.push(line);
      if (log.length > 80) log.splice(0, log.length - 80);
    };
    proc.stdout?.on("data", keep);
    proc.stderr?.on("data", keep);
    // A program that cannot start is this job's failure, never the server's end (3.9.8).
    let failed: Error | undefined;
    proc.on("error", (err) => {
      failed = err;
    });
    const base = `http://127.0.0.1:${port}`;
    const running: Running = {
      key: `${id}:${gpu}`,
      proc,
      url: `${base}/v1`,
      log,
      lastUse: Date.now(),
    };
    this.running.set(role, running);
    // Loading a model of a few hundred MB takes seconds; four minutes covers slow disks.
    for (let i = 0; i < 480; i++) {
      if (failed)
        throw new JobFailure("engine_stopped", `llama.cpp could not start: ${failed.message}`);
      if (proc.exitCode !== null)
        throw new JobFailure("engine_stopped", `llama.cpp stopped: ${log.slice(-5).join(" | ")}`);
      const ok = await fetch(`${base}/health`, { signal: AbortSignal.timeout(1000) }).then(
        (r) => r.ok,
        () => false,
      );
      if (ok) {
        this.watchIdle();
        return running.url;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    this.stop(role);
    throw new JobFailure("engine_timeout", "llama.cpp did not answer in time");
  }

  private watchIdle() {
    if (this.timer) return;
    const idle = this.o.idleMs ?? 10 * 60_000;
    this.timer = setInterval(
      () => {
        for (const [role, r] of this.running) if (Date.now() - r.lastUse > idle) this.stop(role);
        if (this.running.size === 0 && this.timer) {
          clearInterval(this.timer);
          this.timer = undefined;
        }
      },
      Math.min(60_000, idle),
    );
    this.timer.unref?.();
  }

  /** Whether a download for this role is going on now. */
  downloading(role: LocalRole): boolean {
    for (const k of this.downloads.keys()) if (k.startsWith(`${role}:`)) return true;
    return false;
  }

  /** Marks a server as used (a long batch keeps it alive). */
  touch(role: LocalRole) {
    const r = this.running.get(role);
    if (r) r.lastUse = Date.now();
  }

  /** Last lines of a server's log (for an error on the page). */
  log(role: LocalRole): string[] {
    return [...(this.running.get(role)?.log ?? [])];
  }

  stop(role?: LocalRole) {
    for (const [k, r] of this.running) {
      if (role && k !== role) continue;
      r.proc.kill();
      this.running.delete(k);
    }
  }
}
