import { createWriteStream } from "node:fs";
import { link, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { isProjectorFile, pinnedFile, projectorFile, revisionOf } from "@redgiant/protocol";
import { JobFailure, type JobHandle } from "./jobs.js";
import { hfLfsSha256, verifySha256 } from "./verified-download.js";

/** Hugging Face: GGUF models for the local engine (G17.2). */
const HF = "https://huggingface.co";

export interface HfModel {
  id: string;
  downloads: number;
  likes: number;
}

export interface GgufFile {
  /** The file, or the first part of a model split in parts (llama.cpp finds the others). */
  file: string;
  /** All of it, every part together. */
  sizeGb: number;
  quant: string | null;
  /** A model split in parts (big ones, 2026-11-04): every part, the first one first. */
  parts?: string[];
}

/** "model-Q4_K_M-00002-of-00003.gguf": its base and which part of how many. */
const SPLIT = /^(.*)-(\d{5})-of-(\d{5})\.gguf$/;
export function splitPart(path: string): { base: string; n: number; of: number } | undefined {
  const m = SPLIT.exec(path);
  return m ? { base: m[1] as string, n: Number(m[2]), of: Number(m[3]) } : undefined;
}

/** Best first. A model file should use at most `budget` GB; the best quantisation that fits wins. */
const QUALITY = [
  "Q8_0",
  "UD-Q8_K_XL",
  "UD-Q6_K_XL",
  "Q6_K",
  "UD-Q6_K",
  "UD-Q5_K_XL",
  "Q5_K_M",
  "UD-Q5_K_M",
  "Q5_K_S",
  "UD-Q4_K_XL",
  "Q4_K_M",
  "UD-Q4_K_M",
  "MXFP4_MOE",
  "Q4_K_S",
  "UD-Q4_K_S",
  "IQ4_XS",
  "UD-IQ4_XS",
  "IQ4_NL",
  "UD-IQ4_NL",
  "Q4_0",
  "UD-Q3_K_XL",
  "Q3_K_M",
  "UD-Q3_K_M",
  "IQ3_M",
  "UD-IQ3_S",
  "Q3_K_S",
  "UD-IQ3_XXS",
  "UD-Q2_K_XL",
  "Q2_K",
  "UD-IQ2_M",
];

export function quantOf(file: string): string | null {
  const m = file
    .toUpperCase()
    .match(/(UD-)?(IQ\d_[A-Z]+|Q\d_K_(?:XL|[SML])|Q\d_K|Q\d_\d|MXFP4(?:_MOE)?|BF16|F16|F32)/);
  return m ? `${m[1] ?? ""}${m[2]}` : null;
}

/** How much a quantisation keeps of the model, in three words for people. */
export function qualityOf(quant: string | null): "high" | "good" | "reduced" {
  const q = (quant ?? "").replace(/^UD-/, "");
  if (/^Q[68]_/.test(q)) return "high";
  if (/^(Q[45]_|IQ4_|MXFP4)/.test(q)) return "good";
  return "reduced";
}

/** A file worth offering: a known good quantisation, or one named some other way (not 1-bit). */
export function offered(f: GgufFile): boolean {
  return f.quant === null || QUALITY.includes(f.quant);
}

/**
 * A better file for about the same room (2026-11-05): among those at most 5 % bigger than `f`,
 * the best quantisation. gpt-oss 120B's are all 58-61 GB (its experts stay at 4 bits in every
 * one), so its Q2_K was suggested where Q8_0 costs 0.7 GB more.
 */
export function betterNearby(files: GgufFile[], f: GgufFile, margin = 0.05): GgufFile {
  const rank = (x: GgufFile) => {
    const i = x.quant ? QUALITY.indexOf(x.quant) : -1;
    return i < 0 ? QUALITY.length : i;
  };
  return files
    .filter((x) => offered(x) && x.sizeGb <= f.sizeGb * (1 + margin))
    .reduce((best, x) => (rank(x) < rank(best) ? x : best), f);
}

export function suggest(files: GgufFile[], budgetGb: number): GgufFile | undefined {
  const fitting = files.filter((f) => f.sizeGb <= budgetGb);
  for (const q of QUALITY) {
    const f = fitting.find((x) => x.quant === q);
    if (f) return f;
  }
  // A file named some other way may still be good; the 1-bit ones (IQ1, TQ1) are not offered.
  return fitting.filter((f) => f.quant === null).sort((a, b) => b.sizeGb - a.sizeGb)[0];
}

/**
 * The sha256 of a downloaded file, written beside it once it was checked (p3.15.11). A file with the same digest in
 * another model's folder is the same bytes (Qwen4's second part is identical in every quantisation, 11.5 GB): it is
 * linked, not downloaded again.
 */
export const SHA_SIDECAR = ".sha256";

const safeName = (s: string) => s.replace(/[^\w.-]+/g, "_");

/**
 * Files in a GGUF repository that are not a model to run: multi-token-prediction heads, image
 * projectors, importance matrices, unquantised weights and pieces of split files.
 */
export function isModelFile(path: string): boolean {
  const p = path.toLowerCase();
  const name = p.split("/").pop() ?? p;
  return (
    p.endsWith(".gguf") &&
    // dflash-…: NVIDIA's small drafting model next to the big one (2026-11-05), not the model;
    // lilicorr-…: a correction for NVIDIA's own 4-bit format, not a model either.
    !/(^|\/)mtp[-/]|^mtp-|(^|\/)dflash-|(^|\/)lilicorr|mmproj|imatrix/.test(p) &&
    !/-\d{5}-of-\d{5}\.gguf$/.test(name) &&
    !/\b(bf16|f16|f32)\b/.test(name.replace(/[-_.]/g, " "))
  );
}

/** A file of the models folder: done, or partly downloaded (a pause). */
export interface LocalFile {
  file: string;
  bytes: number;
  partial: boolean;
}

export class HuggingFace {
  private readonly cache = new Map<
    string,
    { at: number; files: GgufFile[]; projector: { file: string; bytes: number } | undefined }
  >();

  constructor(
    private readonly modelsDir: string,
    private readonly fetchImpl: typeof fetch = globalThis.fetch,
    /** Wait between tries of the checksum lookup, ms (tests give 0). */
    private readonly lookupDelayMs = 1500,
  ) {}

  /** The folder the models are downloaded to. */
  get dir(): string {
    return this.modelsDir;
  }

  async search(query: string): Promise<HfModel[]> {
    const r = await this.fetchImpl(
      `${HF}/api/models?search=${encodeURIComponent(query)}&filter=gguf&sort=downloads&direction=-1&limit=20`,
    );
    if (!r.ok) throw new Error(`Hugging Face answered ${r.status}`);
    const list = (await r.json()) as { id: string; downloads?: number; likes?: number }[];
    return list.map((m) => ({ id: m.id, downloads: m.downloads ?? 0, likes: m.likes ?? 0 }));
  }

  /** The model files of a repository (`isModelFile`), smallest first; cached for an hour. */
  async files(repo: string): Promise<GgufFile[]> {
    return (await this.read(repo)).files;
  }

  /**
   * The image projector of a repository (3.12.10), when it has one: F16 first (the size of BF16,
   * read by every engine), then BF16, then F32. Downloaded with any of its models.
   */
  async projector(repo: string): Promise<{ file: string; bytes: number } | undefined> {
    return (await this.read(repo)).projector;
  }

  private async read(repo: string): Promise<{
    files: GgufFile[];
    projector: { file: string; bytes: number } | undefined;
  }> {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("A repository is owner/name");
    const hit = this.cache.get(repo);
    if (hit && Date.now() - hit.at < 3_600_000) return hit;
    const r = await this.fetchImpl(
      `${HF}/api/models/${repo}/tree/${revisionOf(repo)}?recursive=true`,
    );
    if (!r.ok) throw new Error(`Hugging Face answered ${r.status}`);
    const tree = (await r.json()) as { path: string; size?: number; lfs?: { size?: number } }[];
    const gb = (bytes: number) => Math.round((bytes / 1024 ** 3) * 100) / 100;
    const files: GgufFile[] = tree
      .filter((f) => isModelFile(f.path))
      .map((f) => ({
        file: f.path,
        sizeGb: gb(f.lfs?.size ?? f.size ?? 0),
        quant: quantOf(f.path),
      }));
    // Models split in parts: one entry each, offered only when every part is there.
    const groups = new Map<
      string,
      { of: number; parts: { n: number; path: string; bytes: number }[] }
    >();
    for (const f of tree) {
      const sp = splitPart(f.path);
      if (!sp || !isModelFile(`${sp.base}.gguf`)) continue;
      const g = groups.get(sp.base) ?? { of: sp.of, parts: [] };
      g.parts.push({ n: sp.n, path: f.path, bytes: f.lfs?.size ?? f.size ?? 0 });
      groups.set(sp.base, g);
    }
    for (const g of groups.values()) {
      if (g.parts.length !== g.of) continue;
      g.parts.sort((a, b) => a.n - b.n);
      const first = g.parts[0]?.path as string;
      files.push({
        file: first,
        sizeGb: gb(g.parts.reduce((x, p) => x + p.bytes, 0)),
        quant: quantOf(first),
        parts: g.parts.map((p) => p.path),
      });
    }
    files.sort((a, b) => a.sizeGb - b.sizeGb);
    // A file with no quantisation in its name and a fraction of the biggest one is an add-on
    // (2026-11-05: NVIDIA's 1.2 GB correction was chosen for a 120B model, «200 tokens/s»).
    const largest = Math.max(0, ...files.map((f) => f.sizeGb));
    const kept = files.filter((f) => f.quant !== null || f.sizeGb >= largest * 0.25);
    const rank = (p: string) => {
      const n = p.toLowerCase();
      return n.includes("f16") && !n.includes("bf16")
        ? 0
        : n.includes("bf16")
          ? 1
          : n.includes("f32")
            ? 2
            : 3;
    };
    const found = tree
      .filter((f) => /(^|\/)mmproj[^/]*\.gguf$/i.test(f.path))
      .sort((a, b) => rank(a.path) - rank(b.path) || a.path.length - b.path.length)[0];
    const projector = found && { file: found.path, bytes: found.lfs?.size ?? found.size ?? 0 };
    const entry = { at: Date.now(), files: kept, projector };
    this.cache.set(repo, entry);
    return entry;
  }

  /** The name a repository's file gets in the models folder. */
  static target(file: string): string {
    return safeName(file.split("/").pop() as string);
  }

  /** What the models folder holds: models ready to start, and downloads paused halfway. */
  async local(): Promise<LocalFile[]> {
    const names = await readdir(this.modelsDir).catch(() => [] as string[]);
    const out: LocalFile[] = [];
    const split = new Map<string, LocalFile & { have: number; of: number }>();
    for (const n of names) {
      const partial = n.endsWith(".gguf.part");
      if (!partial && !n.endsWith(".gguf")) continue;
      // A model's image projector goes with it, it is not a model to start (3.12.10).
      if (isProjectorFile(n)) continue;
      const st = await stat(join(this.modelsDir, n)).catch(() => null);
      if (!st?.isFile()) continue;
      const name = partial ? n.slice(0, -5) : n;
      const sp = splitPart(name);
      if (!sp) {
        out.push({ file: name, bytes: st.size, partial });
        continue;
      }
      // A model in parts is one entry, named after its first part; ready when all are.
      const first = `${sp.base}-00001-of-${String(sp.of).padStart(5, "0")}.gguf`;
      const g = split.get(first) ?? { file: first, bytes: 0, partial: false, have: 0, of: sp.of };
      g.bytes += st.size;
      if (partial) g.partial = true;
      else g.have++;
      split.set(first, g);
    }
    for (const g of split.values())
      out.push({ file: g.file, bytes: g.bytes, partial: g.partial || g.have < g.of });
    return out.sort((a, b) => a.file.localeCompare(b.file));
  }

  /** Throws away a paused download, or a model no longer wanted. */
  async remove(target: string): Promise<void> {
    if (target !== safeName(target) || !target.endsWith(".gguf"))
      throw new Error("Not a model of the models folder");
    const sp = splitPart(target);
    const names = sp
      ? Array.from(
          { length: sp.of },
          (_, i) =>
            `${sp.base}-${String(i + 1).padStart(5, "0")}-of-${String(sp.of).padStart(5, "0")}.gguf`,
        )
      : [target];
    // The image projector goes with its model (3.12.10).
    for (const n of [...names, projectorFile(target)]) {
      await rm(join(this.modelsDir, `${n}.part`), { force: true });
      await rm(join(this.modelsDir, n), { force: true });
      await rm(join(this.modelsDir, `${n}${SHA_SIDECAR}`), { force: true });
    }
  }

  /**
   * Downloads a file into the models folder, reporting progress. A download stopped halfway
   * (cancelled, or cut) goes on from where it was the next time.
   */
  async download(repo: string, file: string, h: JobHandle): Promise<{ target: string }> {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || file.includes("..") || !file.endsWith(".gguf"))
      throw new JobFailure("bad_file", "Not a GGUF file of a Hugging Face repository");
    // Everything the model needs comes down with it (3.12.10): its image projector too, one bar for both.
    const projector = await this.projector(repo).catch(() => undefined);
    const projTarget = projectorFile(HuggingFace.target(file));
    const extra =
      projector && !(await stat(join(this.modelsDir, projTarget)).catch(() => null))
        ? projector.bytes
        : 0;
    if (!projector || extra === 0) return this.downloadModel(repo, file, h);
    const done = await this.downloadModel(repo, file, {
      ...h,
      signal: h.signal,
      step: (id) => h.step(id),
      progress: (d, t) => h.progress(d, t === null ? null : t + extra),
    });
    const listed = (await this.files(repo)).find((f) => f.file === file);
    let modelBytes = 0;
    for (const p of listed?.parts ?? [file])
      modelBytes +=
        (await stat(join(this.modelsDir, HuggingFace.target(p))).catch(() => null))?.size ?? 0;
    await this.downloadOne(
      repo,
      projector.file,
      {
        ...h,
        signal: h.signal,
        step: () => {},
        progress: (d) => h.progress(modelBytes + d, modelBytes + extra),
      },
      projTarget,
    );
    return done;
  }

  /** The model's own file or parts (`download` adds the projector). */
  private async downloadModel(
    repo: string,
    file: string,
    h: JobHandle,
  ): Promise<{ target: string }> {
    // A model in parts: every part, one after the other, with one bar for all of them.
    const listed = splitPart(file)
      ? (await this.files(repo)).find((f) => f.file === file)
      : undefined;
    if (listed?.parts && listed.parts.length > 1) {
      h.step("download");
      const total = Math.round(listed.sizeGb * 1024 ** 3);
      let before = 0;
      for (const part of listed.parts) {
        const sub: JobHandle = {
          ...h,
          signal: h.signal,
          step: () => {},
          progress: (done) => h.progress(before + done, total),
        };
        await this.downloadOne(repo, part, sub);
        before += (await stat(join(this.modelsDir, HuggingFace.target(part)))).size;
      }
      return { target: HuggingFace.target(file) };
    }
    return this.downloadOne(repo, file, h);
  }

  /** One file into the models folder, going on from where a paused download stopped. */
  private async downloadOne(
    repo: string,
    file: string,
    h: JobHandle,
    as?: string,
  ): Promise<{ target: string }> {
    const target = as ?? HuggingFace.target(file);
    const final = join(this.modelsDir, target);
    const part = `${final}.part`;
    await mkdir(this.modelsDir, { recursive: true });
    h.step("download");
    if (await stat(final).catch(() => null)) return { target };
    // The catalogue's pin when it has one (p3.15.11), else Hugging Face's own sha256 of the file, asked first: without
    // one of them nothing is downloaded (p3.14.0).
    const pin = pinnedFile(repo, file);
    const expected =
      pin?.sha256 ??
      (await hfLfsSha256(repo, file, {
        fetchImpl: this.fetchImpl,
        signal: h.signal,
        delayMs: this.lookupDelayMs,
      }));
    // The same bytes already in the folder under another name: a hard link, nothing to download.
    if (await this.linkSame(expected, final)) {
      await writeFile(`${final}${SHA_SIDECAR}`, expected).catch(() => {});
      return { target };
    }
    const have = (await stat(part).catch(() => null))?.size ?? 0;
    let r: Response;
    try {
      r = await this.fetchImpl(`${HF}/${repo}/resolve/${pin?.revision ?? "main"}/${file}`, {
        redirect: "follow",
        signal: h.signal,
        ...(have > 0 && { headers: { range: `bytes=${have}-` } }),
      });
    } catch (err) {
      if (h.signal.aborted) throw err;
      throw new JobFailure("unreachable", `Hugging Face did not answer: ${(err as Error).message}`);
    }
    if (!r.ok || !r.body) throw new JobFailure("unreachable", `Hugging Face answered ${r.status}`);
    // 206: the rest of the file; 200: the whole file again (the server ignored the range).
    const resumed = r.status === 206;
    let done = resumed ? have : 0;
    const length = Number(r.headers.get("content-length")) || 0;
    const total = length ? done + length : null;
    h.progress(done, total);
    const body = Readable.fromWeb(r.body as never);
    body.on("data", (chunk: Buffer) => {
      done += chunk.length;
      h.progress(done, total);
    });
    await pipeline(body, createWriteStream(part, { flags: resumed ? "a" : "w" }), {
      signal: h.signal,
    });
    if (total !== null && (await stat(part)).size !== total)
      throw new JobFailure(
        "incomplete",
        "The download stopped before the end: start it again to go on",
      );
    // The whole file, including what an earlier pause left: a wrong one is deleted, never used.
    await verifySha256(part, expected, `${repo}/${file}`);
    await rename(part, final);
    await writeFile(`${final}${SHA_SIDECAR}`, expected).catch(() => {});
    return { target };
  }

  /**
   * Hard-links `final` to a file of the folder whose checked sha256 (its sidecar) is `sha256`. False when there is none,
   * or the file system cannot link: the caller downloads.
   */
  private async linkSame(sha256: string, final: string): Promise<boolean> {
    const names = await readdir(this.modelsDir).catch(() => [] as string[]);
    for (const n of names) {
      if (!n.endsWith(`.gguf${SHA_SIDECAR}`)) continue;
      const text = (await readFile(join(this.modelsDir, n), "utf8").catch(() => "")).trim();
      if (text !== sha256) continue;
      const source = join(this.modelsDir, n.slice(0, -SHA_SIDECAR.length));
      if (!(await stat(source).catch(() => null))) continue;
      try {
        await link(source, final);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}
