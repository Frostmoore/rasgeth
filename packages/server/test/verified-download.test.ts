import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HuggingFace } from "../src/hf.js";
import { Jobs } from "../src/jobs.js";
import { hfLfsSha256, verifyIntegrity, verifySha256 } from "../src/verified-download.js";

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});
const tmp = async () => {
  // Scratch space on the big disk, never the container's own.
  const base = process.env.REDGIANT_TEST_TMP ?? tmpdir();
  const d = await mkdtemp(join(base, "rg-verify-"));
  dirs.push(d);
  return d;
};

describe("verifySha256", () => {
  it("accepts the right digest and keeps the file", async () => {
    const f = join(await tmp(), "a.bin");
    await writeFile(f, "hello");
    await verifySha256(f, sha(Buffer.from("hello")), "a");
    expect(existsSync(f)).toBe(true);
  });
  it("refuses a wrong digest and removes the file", async () => {
    const f = join(await tmp(), "a.bin");
    await writeFile(f, "hello");
    await expect(verifySha256(f, "0".repeat(64), "a")).rejects.toMatchObject({ code: "checksum" });
    expect(existsSync(f)).toBe(false);
  });
  it("refuses a missing or malformed digest too", async () => {
    const f = join(await tmp(), "a.bin");
    await writeFile(f, "hello");
    await expect(verifySha256(f, "", "a")).rejects.toMatchObject({ code: "checksum" });
    expect(existsSync(f)).toBe(false);
  });
});

describe("hfLfsSha256", () => {
  const ok = (oid: string) =>
    (async () => Response.json([{ path: "m.gguf", lfs: { oid } }])) as never;
  it("reads the LFS oid", async () => {
    expect(await hfLfsSha256("a/b", "m.gguf", { fetchImpl: ok("c".repeat(64)) })).toBe(
      "c".repeat(64),
    );
  });
  it("retries a failure, then gives up with an error (never undefined)", async () => {
    let calls = 0;
    const down = (async () => {
      calls++;
      return new Response("no", { status: 503 });
    }) as never;
    await expect(
      hfLfsSha256("a/b", "m.gguf", { fetchImpl: down, delayMs: 0 }),
    ).rejects.toMatchObject({ code: "unreachable" });
    expect(calls).toBe(3);
  });
  it("recovers when a later try works", async () => {
    let calls = 0;
    const flaky = (async () => {
      calls++;
      if (calls < 3) throw new Error("reset");
      return Response.json([{ path: "m.gguf", lfs: { oid: "d".repeat(64) } }]);
    }) as never;
    expect(await hfLfsSha256("a/b", "m.gguf", { fetchImpl: flaky, delayMs: 0 })).toBe(
      "d".repeat(64),
    );
  });
  it("refuses an answer with no digest for the file", async () => {
    const none = (async () => Response.json([{ path: "m.gguf" }])) as never;
    await expect(
      hfLfsSha256("a/b", "m.gguf", { fetchImpl: none, delayMs: 0 }),
    ).rejects.toMatchObject({
      code: "unreachable",
    });
  });
});

describe("HuggingFace.download verifies the file", () => {
  const payload = new Uint8Array(300).map((_, i) => i % 200);
  const make = (oid: string | "down", dir: string) => {
    const fake = (async (url: string) => {
      if (url.includes("/paths-info/"))
        return oid === "down"
          ? new Response("x", { status: 500 })
          : Response.json([{ path: "m-Q4_K_M.gguf", lfs: { oid } }]);
      if (url.includes("/tree/main"))
        return Response.json([{ path: "m-Q4_K_M.gguf", lfs: { size: 300 } }]);
      if (url.endsWith("/resolve/main/m-Q4_K_M.gguf"))
        return new Response(payload, { headers: { "content-length": "300" } });
      return new Response("no", { status: 404 });
    }) as typeof fetch;
    return new HuggingFace(dir, fake, 0);
  };
  const run = async (hf: HuggingFace) => {
    const jobs = new Jobs();
    const job = jobs.start("me", "model_download", ["download"], (h) =>
      hf.download("a/m-GGUF", "m-Q4_K_M.gguf", h),
    );
    return jobs.settled(job.id);
  };
  it("keeps a file whose sha256 matches", async () => {
    const dir = await tmp();
    expect((await run(make(sha(payload), dir)))?.state).toBe("done");
    expect(new Uint8Array(await readFile(join(dir, "m-Q4_K_M.gguf")))).toEqual(payload);
  });
  it("deletes a file whose sha256 differs and fails", async () => {
    const dir = await tmp();
    const end = await run(make("e".repeat(64), dir));
    expect(end?.state).toBe("failed");
    expect(end?.error?.code).toBe("checksum");
    expect(existsSync(join(dir, "m-Q4_K_M.gguf"))).toBe(false);
    expect(existsSync(join(dir, "m-Q4_K_M.gguf.part"))).toBe(false);
  });
  it("downloads nothing when the lookup fails", async () => {
    const dir = await tmp();
    const end = await run(make("down", dir));
    expect(end?.state).toBe("failed");
    expect(end?.error?.code).toBe("unreachable");
    expect(existsSync(join(dir, "m-Q4_K_M.gguf.part"))).toBe(false);
    expect(existsSync(join(dir, "m-Q4_K_M.gguf"))).toBe(false);
  });
});

describe("verifyIntegrity (npm)", () => {
  const sri = (b: string) => `sha512-${createHash("sha512").update(b).digest("base64")}`;
  it("accepts the registry's integrity and refuses another, deleting the file", async () => {
    const f = join(await tmp(), "pkg.tgz");
    await writeFile(f, "tarball");
    await verifyIntegrity(f, sri("tarball"), "pkg");
    expect(existsSync(f)).toBe(true);
    await expect(verifyIntegrity(f, sri("other"), "pkg")).rejects.toMatchObject({
      code: "checksum",
    });
    expect(existsSync(f)).toBe(false);
  });
  it("refuses a missing integrity", async () => {
    const f = join(await tmp(), "pkg.tgz");
    await writeFile(f, "tarball");
    await expect(verifyIntegrity(f, "", "pkg")).rejects.toMatchObject({ code: "checksum" });
    expect(existsSync(f)).toBe(false);
  });
});
