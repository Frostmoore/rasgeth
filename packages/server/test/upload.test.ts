// Attachments of any size (p3.18.4): the body flows to the disk in pieces, a size that would leave the disk too full is
// refused before a byte is written, a body that grows past the room is stopped and leaves nothing behind.
import { Readable } from "node:stream";
import { afterEach, describe, expect, it } from "vitest";
import { diskReserve, FileService } from "../src/files.js";
import { startServer, TOKEN } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
afterEach(async () => {
  await s?.close();
  s = undefined;
});

const MB = 1024 * 1024;
const GB = 1024 * MB;

/** A body of `n` bytes in pieces of 1 MB, never whole in memory. */
function pieces(n: number, piece = MB): Readable {
  let sent = 0;
  return new Readable({
    read() {
      if (sent >= n) return this.push(null);
      const len = Math.min(piece, n - sent);
      sent += len;
      this.push(Buffer.alloc(len, 0x61));
    },
  });
}

describe("attachments of any size", () => {
  it("keeps 5 GB, or 5% of a big disk, free", () => {
    expect(diskReserve(50 * GB)).toBe(5 * GB);
    expect(diskReserve(2000 * GB)).toBe(100 * GB);
  });

  it("goes to the disk in pieces through PUT /api/files/upload, and the file is whole", async () => {
    s = await startServer({ text: "x" });
    const body = Readable.toWeb(pieces(40 * MB)) as unknown as ReadableStream;
    const r = await fetch(
      `${s.url}/api/files/upload?scope=platform&path=${encodeURIComponent(".attachments/2026-12-19/big.bin")}&size=${40 * MB}`,
      {
        method: "PUT",
        headers: { authorization: `Bearer ${TOKEN}` },
        body,
        duplex: "half",
      } as RequestInit,
    );
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ path: ".attachments/2026-12-19/big.bin", size: 40 * MB });
    const files = new FileService(s.core);
    const { stream, size } = await files.download(
      "me",
      "platform",
      ".attachments/2026-12-19/big.bin",
    );
    stream.destroy();
    expect(size).toBe(40 * MB);
  });

  it("refuses a size that would leave the disk too full, before writing anything", async () => {
    s = await startServer({ text: "x" });
    const files = new FileService(s.core);
    const disk = async () => ({ free: 6 * GB, total: 50 * GB });
    await expect(
      files.upload("me", "platform", ".attachments/x/huge.bin", pieces(10), 2 * GB, disk),
    ).rejects.toThrow(/Not enough room on the disk/);
  });

  it("stops a body that grows past the room and leaves no piece behind", async () => {
    s = await startServer({ text: "x" });
    const files = new FileService(s.core);
    // 5 GB reserved, 3 MB of room: a 10 MB body without a declared size is stopped at the 4th MB.
    const disk = async () => ({ free: 5 * GB + 3 * MB, total: 50 * GB });
    await expect(
      files.upload("me", "platform", ".attachments/y/grows.bin", pieces(10 * MB), undefined, disk),
    ).rejects.toThrow(/almost full/);
    // Nothing kept, not even the piece.
    await expect(files.download("me", "platform", ".attachments/y/grows.bin")).rejects.toThrow();
    await expect(
      files.download("me", "platform", ".attachments/y/grows.bin.part"),
    ).rejects.toThrow();
  });
});
