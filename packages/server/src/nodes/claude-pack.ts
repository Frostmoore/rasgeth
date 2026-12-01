// This machine's Claude Code files, packed for an import on another machine (I.6, the `claude` node
// operation). Only what the import reads leaves the disk: transcripts (`.jsonl`), Claude's memory notes
// (`.md`) from `~/.claude/projects` and nowhere else (the same filter as an uploaded archive, `keepName`), and
// of `~/.claude.json` only the list of project paths: the file also holds MCP servers with their keys and the
// account, which never leave this machine. Links and junctions are never followed and are said in
// `refused`. The pack is a tar.gz written to a file as it is read (nothing is held in memory), then sent in
// pieces like any file between nodes.
import { createReadStream, createWriteStream } from "node:fs";
import { lstat, mkdir, readdir, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { ARCHIVE_LIMITS, keepName } from "../import-archive.js";
import { fileHash } from "./pieces.js";
import { NodeError } from "./service.js";

/** What the node will pack at most (the same as an upload). */
export const CLAUDE_PACK_MAX = ARCHIVE_LIMITS.archiveBytes;
const MAX_DEPTH = 5;

export interface ClaudePacked {
  size: number;
  sha256: string;
  files: number;
  bytes: number;
  refused: string[];
}

interface Entry {
  /** Name inside the pack, with forward slashes. */
  name: string;
  path: string;
  size: number;
  /** Content made here instead of the file's own (the reduced `.claude.json`). */
  data?: Buffer;
}

/** Of `.claude.json`, only the project paths, as the explorer reads them; undefined when it is not JSON. */
export function claudeJsonProjects(text: string): Buffer | undefined {
  try {
    const projects = (JSON.parse(text) as { projects?: unknown }).projects;
    const keep: Record<string, object> = {};
    if (projects && typeof projects === "object")
      for (const path of Object.keys(projects)) keep[path] = {};
    return Buffer.from(JSON.stringify({ projects: keep }));
  } catch {
    return undefined;
  }
}

/** The files to pack and what was refused (links, too big files). */
export async function claudeFiles(
  home: string,
  max = CLAUDE_PACK_MAX,
): Promise<{ files: Entry[]; refused: string[] }> {
  const files: Entry[] = [];
  const refused: string[] = [];
  let total = 0;
  const refuse = (name: string) => {
    if (refused.length < 20) refused.push(name.slice(0, 120));
  };
  const take = async (path: string, name: string) => {
    const s = await lstat(path).catch(() => undefined);
    if (!s) return;
    if (s.isSymbolicLink()) return refuse(name);
    if (!s.isFile()) return;
    if (s.size > ARCHIVE_LIMITS.fileBytes) return refuse(name);
    total += s.size;
    if (total > max)
      throw new NodeError(
        "invalid",
        "The Claude Code files on that machine are over 2 GB: too big to bring",
      );
    files.push({ name, path, size: s.size });
  };
  const walk = async (dir: string, prefix: string, depth: number) => {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const rel = `${prefix}/${e.name}`;
      if (e.isSymbolicLink()) refuse(rel);
      else if (e.isDirectory()) {
        if (depth < MAX_DEPTH) await walk(join(dir, e.name), rel, depth + 1);
      } else if (e.isFile() && keepName(e.name)) await take(join(dir, e.name), rel);
    }
  };
  const json = join(home, ".claude.json");
  const js = await lstat(json).catch(() => undefined);
  if (js?.isSymbolicLink()) refuse(".claude.json");
  else if (js?.isFile() && js.size <= ARCHIVE_LIMITS.fileBytes) {
    const data = claudeJsonProjects(await readFile(json, "utf8").catch(() => ""));
    if (data) files.push({ name: ".claude.json", path: json, size: data.length, data });
  }
  const projects = join(home, ".claude", "projects");
  const s = await lstat(projects).catch(() => undefined);
  if (s?.isSymbolicLink()) refuse(".claude/projects");
  else if (s?.isDirectory()) await walk(projects, ".claude/projects", 0);
  return { files, refused };
}

const octal = (n: number, width: number) => `${n.toString(8).padStart(width - 1, "0")}\0`;

function header(name: string, size: number, type: "0" | "x"): Buffer {
  const h = Buffer.alloc(512);
  h.write(name.slice(0, 100), 0, "utf8");
  h.write(octal(0o644, 8), 100, "ascii");
  h.write(octal(0, 8), 108, "ascii");
  h.write(octal(0, 8), 116, "ascii");
  h.write(octal(size, 12), 124, "ascii");
  h.write(octal(0, 12), 136, "ascii");
  h.write("        ", 148, "ascii");
  h.write(type, 156, "ascii");
  h.write("ustar\u000000", 257, "ascii");
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, "ascii");
  return h;
}

/** A pax record `<len> path=<name>\n`, the length counting itself. */
function paxPath(name: string): Buffer {
  const rest = Buffer.byteLength(` path=${name}\n`);
  let len = rest + 1;
  while (String(len).length + rest !== len) len = String(len).length + rest;
  return Buffer.from(`${len} path=${name}\n`, "utf8");
}

const pad = (n: number) => Buffer.alloc((512 - (n % 512)) % 512);

/** The tar of these files as a stream. A file that changed while being read is cut or padded to its size. */
async function* tarOf(files: Entry[]): AsyncGenerator<Buffer> {
  for (const f of files) {
    if (Buffer.byteLength(f.name) > 100 || /[^\x20-\x7e]/.test(f.name)) {
      const rec = paxPath(f.name);
      yield header("PaxHeader", rec.length, "x");
      yield rec;
      yield pad(rec.length);
    }
    yield header(f.name, f.size, "0");
    let left = f.size;
    if (f.data) {
      yield f.data;
      left = 0;
    } else if (f.size > 0)
      for await (const part of createReadStream(f.path, {
        start: 0,
        end: f.size - 1,
      }) as AsyncIterable<Buffer>) {
        const cut = part.subarray(0, left);
        left -= cut.length;
        yield cut;
      }
    if (left > 0) yield Buffer.alloc(left);
    yield pad(f.size);
  }
  yield Buffer.alloc(1024);
}

/** Packs the Claude Code files under `home` into `out` (a tar.gz). */
export async function packClaude(home: string, out: string): Promise<ClaudePacked> {
  const { files, refused } = await claudeFiles(home);
  await mkdir(dirname(out), { recursive: true });
  await rm(out, { force: true });
  try {
    await pipeline(Readable.from(tarOf(files)), createGzip(), createWriteStream(out));
  } catch (err) {
    await rm(out, { force: true });
    throw err;
  }
  const h = await fileHash(out);
  return {
    size: h.size,
    sha256: h.sha256,
    files: files.length,
    bytes: files.reduce((n, f) => n + f.size, 0),
    refused,
  };
}
