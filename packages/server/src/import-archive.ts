// An archive of Claude Code's files (a zip or a tar.gz of `~/.claude`, `~/.claude.json` or `~/.claude/projects`)
// uploaded by the person, opened into a temporary folder of the data folder (p3.14.2, I.6). The archive is
// not trusted: only `.jsonl`, `.md` and `.claude.json` are kept, no path may leave the folder (absolute
// paths and `..` refuse the whole archive), links and encrypted entries are never extracted. There is no cap on
// sizes (2026-12-21: «la dimensione deve poter essere infinita»): the only limit is the disk, which always keeps
// `diskReserve` free, so an archive that expands without end (a zip bomb) stops when the room is gone and what
// was written is removed. The upload is streamed to disk (never held in memory); a zip is read by its central
// directory and each entry streamed out, a tar.gz as a stream.

import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, readdir, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip, createInflateRaw } from "node:zlib";
import { BadRequestError } from "./core.js";
import { DiskFullError, diskOf, diskReserve } from "./files.js";
import { isSecretFile } from "./import-projects.js";

export interface ArchiveLimits {
  /**
   * How many files one archive may hold. Not a size cap: only a defence against inode exhaustion (millions of
   * tiny entries use no room by the byte count but can still fill the file system's table).
   */
  files: number;
  /** Free and total bytes of the disk a folder is on (the real one by default; tests pass a fake). */
  disk?: (dir: string) => Promise<{ free: number; total: number }>;
}
export const ARCHIVE_LIMITS: ArchiveLimits = {
  files: 1_000_000,
};

const gb = (n: number) => `${(n / 1024 ** 3).toFixed(1)} GB`;

/** How many bytes may still be written in `dir` (free room minus the reserve), and the reserve. */
async function roomIn(
  dir: string,
  limits: ArchiveLimits,
): Promise<{ room: number; reserve: number }> {
  const d = await (limits.disk ?? diskOf)(dir);
  const reserve = diskReserve(d.total);
  return { room: d.free - reserve, reserve };
}

export interface Extracted {
  files: number;
  bytes: number;
  /** Entries left out for being links, or other kinds (names, at most 20). */
  refused: string[];
}

const DAY_MS = 24 * 60 * 60_000;
const UPLOAD_ID = /^ar_[0-9a-f]{12}$/;

/** The folder of one upload: `<tmp>/import-<id>`. */
export function uploadFolder(tmpRoot: string, id: string): string {
  if (!UPLOAD_ID.test(id)) throw new BadRequestError("No such upload");
  return join(tmpRoot, `import-${id}`);
}

/** Leftovers of imports (uploads, opened archives) older than a day go. Returns how many. */
export async function sweepImportTmp(tmpRoot: string, maxAgeMs = DAY_MS): Promise<number> {
  let n = 0;
  for (const e of await readdir(tmpRoot, { withFileTypes: true }).catch(() => [])) {
    if (!e.isDirectory() || !e.name.startsWith("import-")) continue;
    const dir = join(tmpRoot, e.name);
    const s = await stat(dir).catch(() => undefined);
    if (s && Date.now() - s.mtimeMs > maxAgeMs) {
      await rm(dir, { recursive: true, force: true });
      n++;
    }
  }
  return n;
}

/**
 * A body streamed to `to` (never held in memory). Refused up front when its declared size does not fit the
 * disk room, stopped midway when the room runs out; a partial file is removed. Returns the bytes written.
 */
export async function streamBodyToFile(
  to: string,
  body: ReadableStream<Uint8Array> | Readable,
  declared: number | undefined,
  limits: ArchiveLimits = ARCHIVE_LIMITS,
  what = "the archive",
): Promise<number> {
  await mkdir(dirname(to), { recursive: true });
  const { room, reserve } = await roomIn(dirname(to), limits);
  if (declared !== undefined && declared > room)
    throw new DiskFullError(
      `Not enough room on the disk for ${what}: it needs ${gb(declared)}, ${gb(Math.max(0, room))} can be used (${gb(reserve)} always stay free)`,
    );
  let bytes = 0;
  const count = new Transform({
    transform(chunk: Buffer, _e, cb) {
      bytes += chunk.length;
      cb(
        bytes > room
          ? new DiskFullError(`The disk is almost full: ${what} was stopped at ${gb(bytes)}`)
          : null,
        chunk,
      );
    },
  });
  const source =
    body instanceof Readable
      ? body
      : Readable.fromWeb(body as import("node:stream/web").ReadableStream);
  try {
    await pipeline(source, count, createWriteStream(to));
  } catch (err) {
    await rm(to, { force: true });
    throw err;
  }
  return bytes;
}

/** Saves an upload as it arrives (see `streamBodyToFile`; its folder goes on failure). Returns the id and the size. */
export async function saveUpload(
  tmpRoot: string,
  body: ReadableStream<Uint8Array> | null,
  declared: number | undefined,
  limits: ArchiveLimits = ARCHIVE_LIMITS,
): Promise<{ id: string; bytes: number }> {
  if (!body) throw new BadRequestError("No file");
  const id = `ar_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const dir = uploadFolder(tmpRoot, id);
  try {
    const bytes = await streamBodyToFile(join(dir, "upload.bin"), body, declared, limits);
    return { id, bytes };
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
}

// ---- what is kept, and where ------------------------------------------------------------------

/** Only what the import reads: transcripts, Claude's memory notes and `.claude.json`. */
export function keepName(path: string): boolean {
  const name = basename(path);
  if (isSecretFile(name) || /credentials/i.test(name)) return false;
  return /\.(jsonl|md)$/i.test(name) || name === ".claude.json";
}

/** The folder inside `dest` an entry goes to; an absolute path or a `..` refuses the archive. */
export function safeTarget(dest: string, name: string): string | undefined {
  const clean = name.replace(/\\/g, "/");
  if (clean.startsWith("/") || /^[A-Za-z]:/.test(clean) || clean.includes("\0"))
    throw new BadRequestError(`The archive has an unsafe path: ${name.slice(0, 80)}`);
  const parts = clean.split("/").filter((p) => p !== "" && p !== ".");
  if (parts.some((p) => p === ".."))
    throw new BadRequestError(`The archive has an unsafe path: ${name.slice(0, 80)}`);
  if (parts.length === 0) return undefined;
  return join(dest, ...parts);
}

/** What an extraction is doing: the disk room left and what has been written. */
class Budget {
  files = 0;
  bytes = 0;
  /** Bytes that may be written in all (re-measured on the disk every `REMEASURE` bytes). */
  private room = 0;
  private reserve = 0;
  readonly refused: string[] = [];
  constructor(
    readonly limits: ArchiveLimits,
    private readonly dest: string,
  ) {}
  async start(): Promise<void> {
    const r = await roomIn(this.dest, this.limits);
    this.room = r.room;
    this.reserve = r.reserve;
  }
  refuse(name: string) {
    if (this.refused.length < 20) this.refused.push(name.slice(0, 120));
  }
  private full(): DiskFullError {
    return new DiskFullError(
      `The disk is almost full: the archive was stopped after ${gb(this.bytes)} (${gb(this.reserve)} always stay free)`,
    );
  }
  /** One file out of the archive: streamed to disk, stopped when the next bytes would eat the reserve. */
  async write(to: string, source: NodeJS.ReadableStream, ...through: Transform[]): Promise<void> {
    if (++this.files > this.limits.files)
      throw new BadRequestError("The archive has too many files");
    await mkdir(dirname(to), { recursive: true });
    const before = this.bytes;
    let measured = before;
    const counter = new Transform({
      transform: (chunk: Buffer, _enc, cb) => {
        this.bytes += chunk.length;
        if (this.bytes - measured >= REMEASURE) {
          // The disk has other users too: look again at what is really left.
          measured = this.bytes;
          roomIn(this.dest, this.limits).then(
            (r) => {
              this.room = this.bytes + r.room;
              cb(this.bytes > this.room ? this.full() : null, chunk);
            },
            () => cb(null, chunk),
          );
          return;
        }
        cb(this.bytes > this.room ? this.full() : null, chunk);
      },
    });
    await pipeline(source, ...through, counter, createWriteStream(to, { flags: "wx" }));
  }
}
const REMEASURE = 256 * 1024 ** 2;

// ---- zip ---------------------------------------------------------------------------------------

interface ZipEntry {
  name: string;
  method: number;
  flags: number;
  comp: number;
  size: number;
  offset: number;
  symlink: boolean;
}

const big = (v: bigint) => {
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new BadRequestError("Not a zip that opens");
  return Number(v);
};

async function readAt(
  fh: Awaited<ReturnType<typeof open>>,
  pos: number,
  len: number,
): Promise<Buffer> {
  const b = Buffer.alloc(len);
  const { bytesRead } = await fh.read(b, 0, len, pos);
  return b.subarray(0, bytesRead);
}

/** The entries of a zip from its central directory (zip64 too). */
async function zipEntries(fh: Awaited<ReturnType<typeof open>>, size: number): Promise<ZipEntry[]> {
  const bad = () => new BadRequestError("Not a zip that opens");
  const tailLen = Math.min(size, 65_557);
  const tail = await readAt(fh, size - tailLen, tailLen);
  let e = tail.length - 22;
  while (e >= 0 && tail.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw bad();
  let total = tail.readUInt16LE(e + 10);
  let cdSize = tail.readUInt32LE(e + 12);
  let cdOffset = tail.readUInt32LE(e + 16);
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const loc = e - 20;
    if (loc < 0 || tail.readUInt32LE(loc) !== 0x07064b50) throw bad();
    const z64 = big(tail.readBigUInt64LE(loc + 8));
    const h = await readAt(fh, z64, 56);
    if (h.length < 56 || h.readUInt32LE(0) !== 0x06064b50) throw bad();
    total = big(h.readBigUInt64LE(32));
    cdSize = big(h.readBigUInt64LE(40));
    cdOffset = big(h.readBigUInt64LE(48));
  }
  if (cdSize > 128 * 1024 ** 2 || cdOffset + cdSize > size) throw bad();
  const cd = await readAt(fh, cdOffset, cdSize);
  const out: ZipEntry[] = [];
  let p = 0;
  for (let i = 0; i < total; i++) {
    if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) throw bad();
    const madeBy = cd.readUInt16LE(p + 4);
    const flags = cd.readUInt16LE(p + 8);
    const method = cd.readUInt16LE(p + 10);
    let comp = cd.readUInt32LE(p + 20);
    let usize = cd.readUInt32LE(p + 24);
    const nameLen = cd.readUInt16LE(p + 28);
    const extraLen = cd.readUInt16LE(p + 30);
    const commentLen = cd.readUInt16LE(p + 32);
    const ext = cd.readUInt32LE(p + 38);
    let offset = cd.readUInt32LE(p + 42);
    const name = cd.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const extra = cd.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen);
    for (let x = 0; x + 4 <= extra.length; ) {
      const id = extra.readUInt16LE(x);
      const len = extra.readUInt16LE(x + 2);
      if (id === 1) {
        let q = x + 4;
        if (usize === 0xffffffff) {
          usize = big(extra.readBigUInt64LE(q));
          q += 8;
        }
        if (comp === 0xffffffff) {
          comp = big(extra.readBigUInt64LE(q));
          q += 8;
        }
        if (offset === 0xffffffff) offset = big(extra.readBigUInt64LE(q));
      }
      x += 4 + len;
    }
    out.push({
      name,
      method,
      flags,
      comp,
      size: usize,
      offset,
      symlink: madeBy >> 8 === 3 && ((ext >>> 16) & 0xf000) === 0xa000,
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function extractZip(
  file: string,
  dest: string,
  b: Budget,
  keep: (name: string) => boolean,
): Promise<void> {
  const size = (await stat(file)).size;
  const fh = await open(file, "r");
  try {
    const entries = await zipEntries(fh, size);
    // Every path is checked before anything is written: one unsafe name refuses the whole archive.
    const targets = entries.map((e) =>
      e.name.endsWith("/") ? undefined : safeTarget(dest, e.name),
    );
    for (const [i, e] of entries.entries()) {
      const to = targets[i];
      if (!to) continue;
      if (e.symlink) {
        b.refuse(e.name);
        continue;
      }
      if (!keep(e.name)) continue;
      if (e.flags & 1 || (e.method !== 0 && e.method !== 8)) {
        b.refuse(e.name);
        continue;
      }
      const head = await readAt(fh, e.offset, 30);
      if (head.length < 30 || head.readUInt32LE(0) !== 0x04034b50)
        throw new BadRequestError("Not a zip that opens");
      const start = e.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
      const raw =
        e.comp === 0
          ? Readable.from([])
          : fh.createReadStream({ start, end: start + e.comp - 1, autoClose: false });
      await b.write(to, raw, ...(e.method === 8 ? [createInflateRaw()] : []));
    }
  } finally {
    await fh.close();
  }
}

// ---- tar.gz ------------------------------------------------------------------------------------

/** A tar read as a stream of chunks: exact reads, skips and bodies as streams. */
class TarReader {
  private buf: Buffer = Buffer.alloc(0);
  private readonly it: AsyncIterator<Buffer>;
  private ended = false;
  scanned = 0;
  constructor(src: AsyncIterable<Buffer>) {
    this.it = src[Symbol.asyncIterator]();
  }
  private async more(): Promise<boolean> {
    if (this.ended) return false;
    const r = await this.it.next();
    if (r.done) {
      this.ended = true;
      return false;
    }
    this.scanned += r.value.length;
    this.buf = this.buf.length ? Buffer.concat([this.buf, r.value]) : r.value;
    return true;
  }
  /** Exactly `n` bytes; undefined at a clean end. */
  async take(n: number): Promise<Buffer | undefined> {
    while (this.buf.length < n) {
      if (!(await this.more())) {
        if (this.buf.length === 0) return undefined;
        throw new BadRequestError("Not a tar that opens");
      }
    }
    const out = this.buf.subarray(0, n);
    this.buf = this.buf.subarray(n);
    return out;
  }
  /** The next `n` bytes as a readable stream. */
  body(n: number): NodeJS.ReadableStream {
    const self = this;
    return Readable.from(
      (async function* () {
        let left = n;
        while (left > 0) {
          if (self.buf.length === 0 && !(await self.more()))
            throw new BadRequestError("Not a tar that opens");
          const part = self.buf.subarray(0, Math.min(left, self.buf.length));
          self.buf = self.buf.subarray(part.length);
          left -= part.length;
          yield part;
        }
      })(),
    );
  }
  async skip(n: number): Promise<void> {
    let left = n;
    while (left > 0) {
      if (this.buf.length === 0 && !(await this.more()))
        throw new BadRequestError("Not a tar that opens");
      const k = Math.min(left, this.buf.length);
      this.buf = this.buf.subarray(k);
      left -= k;
    }
  }
}

const cString = (b: Buffer) => {
  const z = b.indexOf(0);
  return b.subarray(0, z < 0 ? b.length : z).toString("utf8");
};
function tarSize(b: Buffer): number {
  if (b[0] !== undefined && b[0] & 0x80) {
    let n = 0;
    for (let i = 1; i < b.length; i++) n = n * 256 + (b[i] ?? 0);
    return n;
  }
  const t = cString(b).trim();
  return t ? Number.parseInt(t, 8) : 0;
}
function paxFields(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  let p = 0;
  const buf = Buffer.from(text, "utf8");
  while (p < buf.length) {
    const sp = buf.indexOf(0x20, p);
    if (sp < 0) break;
    const len = Number.parseInt(buf.subarray(p, sp).toString(), 10);
    if (!len || p + len > buf.length) break;
    const rec = buf.subarray(sp + 1, p + len - 1).toString("utf8");
    const eq = rec.indexOf("=");
    if (eq > 0) out[rec.slice(0, eq)] = rec.slice(eq + 1);
    p += len;
  }
  return out;
}

/** A tar, gzipped or plain (3.20.10: a plain `.tar` opens too), read as a stream. */
async function extractTarGz(
  file: string,
  dest: string,
  b: Budget,
  keep: (name: string) => boolean,
  gzipped = true,
): Promise<void> {
  const gunzip = createGunzip();
  const src = createReadStream(file);
  src.on("error", (err) => gunzip.destroy(err));
  if (gzipped) src.pipe(gunzip);
  const r = new TarReader((gzipped ? gunzip : src) as unknown as AsyncIterable<Buffer>);
  let longName: string | undefined;
  let pax: Record<string, string> = {};
  try {
    for (;;) {
      const h = await r.take(512);
      if (!h || h.every((x) => x === 0)) break;
      // The header's checksum: the sum of its bytes with the checksum field read as spaces.
      let sum = 0;
      for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : (h[i] ?? 0);
      if (sum !== Number.parseInt(cString(h.subarray(148, 156)).trim() || "x", 8))
        throw new BadRequestError("Not a tar that opens");
      const type = String.fromCharCode(h[156] ?? 0);
      let size = tarSize(h.subarray(124, 136));
      if (pax.size) size = Number.parseInt(pax.size, 10) || size;
      const padded = Math.ceil(size / 512) * 512;
      if (type === "x" || type === "g" || type === "L" || type === "K") {
        if (size > 1_000_000) throw new BadRequestError("Not a tar that opens");
        const data = (await r.take(padded))?.subarray(0, size) ?? Buffer.alloc(0);
        if (type === "x") pax = paxFields(data.toString("utf8"));
        else if (type === "L") longName = cString(data);
        continue;
      }
      const prefix = cString(h.subarray(345, 500));
      const own = cString(h.subarray(0, 100));
      const isUstar = cString(h.subarray(257, 262)) === "ustar";
      const name = pax.path ?? longName ?? (isUstar && prefix ? `${prefix}/${own}` : own);
      pax = {};
      longName = undefined;
      const to = safeTarget(dest, name);
      if (type === "5" || !to) {
        await r.skip(padded);
        continue;
      }
      if (type !== "0" && type !== "\0" && type !== "7") {
        // Links and devices: never extracted.
        b.refuse(name);
        await r.skip(padded);
        continue;
      }
      if (!keep(name)) {
        await r.skip(padded);
        continue;
      }
      await b.write(to, r.body(size));
      await r.skip(padded - size);
    }
  } finally {
    src.destroy();
    gunzip.destroy();
  }
}

/** Opens an archive (zip or tar.gz, told by its first bytes) into `dest`, which must be new. */
export async function extractArchive(
  file: string,
  dest: string,
  limits: ArchiveLimits = ARCHIVE_LIMITS,
  keep: (name: string) => boolean = keepName,
): Promise<Extracted> {
  const fh = await open(file, "r");
  const magic = await readAt(fh, 0, 4).finally(() => fh.close());
  const zip = magic.length === 4 && magic.readUInt32LE(0) === 0x04034b50;
  const empty = magic.length === 4 && magic.readUInt32LE(0) === 0x06054b50;
  const gz = magic[0] === 0x1f && magic[1] === 0x8b;
  // A plain tar has no magic at the start: «ustar» sits at byte 257 of its first header.
  const fh2 = await open(file, "r");
  const ustar = await readAt(fh2, 257, 5).finally(() => fh2.close());
  const tar = !gz && !zip && !empty && ustar.toString("latin1") === "ustar";
  if (!zip && !empty && !gz && !tar)
    throw new BadRequestError("The archive must be a .zip, a .tar.gz or a .tar");
  await mkdir(dest, { recursive: true });
  const budget = new Budget(limits, dest);
  try {
    await budget.start();
    if (gz || tar) await extractTarGz(file, dest, budget, keep, gz);
    else await extractZip(file, dest, budget, keep);
  } catch (err) {
    await rm(dest, { recursive: true, force: true });
    if (err instanceof BadRequestError || err instanceof DiskFullError) throw err;
    throw new BadRequestError(`The archive does not open: ${(err as Error).message.slice(0, 120)}`);
  }
  return { files: budget.files, bytes: budget.bytes, refused: budget.refused };
}
