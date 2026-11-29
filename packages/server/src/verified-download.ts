// Checks for what comes down at run time (p3.14.0, MAINTENANCE.md §8): a file is used only after its sha256 matched
// a digest that came from somewhere other than the download itself. A mismatch deletes the file and fails; a lookup
// that fails is retried and then fails too: an unverified file is never used.

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { rm } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { JobFailure } from "./jobs.js";

export async function sha256File(path: string): Promise<string> {
  const h = createHash("sha256");
  await pipeline(createReadStream(path), h);
  return h.digest("hex");
}

/**
 * Compares a file with its expected sha256. A mismatch removes the file and throws `JobFailure("checksum")`.
 * `expected` must be 64 hex digits: anything else is a refusal too (an unpinned download is a bug, not a pass).
 */
export async function verifySha256(path: string, expected: string, label: string): Promise<void> {
  const want = expected.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(want)) {
    await rm(path, { force: true });
    throw new JobFailure("checksum", `${label}: no valid sha256 to check it against`);
  }
  const got = await sha256File(path);
  if (got !== want) {
    await rm(path, { force: true });
    throw new JobFailure("checksum", `${label}: sha256 ${got}, expected ${want}`);
  }
}

export interface HfLookupOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal | undefined;
  revision?: string;
  /** Tries before giving up (default 3). */
  tries?: number;
  /** Wait before try n (ms): n * this (default 1500). */
  delayMs?: number;
}

/**
 * The sha256 Hugging Face keeps for a file (its LFS oid, from the paths API). Retried; when it still cannot be
 * had, throws `JobFailure("unreachable")`: the caller must not download an unverified file.
 */
export async function hfLfsSha256(
  repo: string,
  file: string,
  o: HfLookupOptions = {},
): Promise<string> {
  const f = o.fetchImpl ?? globalThis.fetch;
  const tries = o.tries ?? 3;
  let why = "";
  for (let i = 1; i <= tries; i++) {
    if (o.signal?.aborted) throw new Error("aborted");
    try {
      const r = await f(
        `https://huggingface.co/api/models/${repo}/paths-info/${o.revision ?? "main"}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ paths: [file] }),
          ...(o.signal && { signal: o.signal }),
        },
      );
      if (r.ok) {
        const list = (await r.json()) as { path?: string; lfs?: { oid?: string } }[];
        const oid = Array.isArray(list) ? list.find((x) => x.path === file)?.lfs?.oid : undefined;
        if (oid && /^[0-9a-f]{64}$/.test(oid)) return oid;
        why = "it has no sha256 for this file";
        break; // an answer without the digest will not change by asking again
      }
      why = `answered ${r.status}`;
    } catch (err) {
      if (o.signal?.aborted) throw err;
      why = (err as Error).message;
    }
    if (i < tries) await new Promise((ok) => setTimeout(ok, (o.delayMs ?? 1500) * i));
  }
  throw new JobFailure(
    "unreachable",
    `Could not get the checksum of ${repo}/${file} from Hugging Face (${why}): the file was not downloaded, because it could not be checked`,
  );
}

/**
 * An npm tarball against the registry's `dist.integrity` ("sha512-<base64>", also "sha256-"/"sha384-"). A mismatch
 * removes the file and throws `JobFailure("checksum")`; anything but a well-formed value is a refusal too.
 */
export async function verifyIntegrity(
  path: string,
  integrity: string,
  label: string,
): Promise<void> {
  const m = /^(sha256|sha384|sha512)-([A-Za-z0-9+/]+={0,2})$/.exec(integrity.trim());
  if (!m) {
    await rm(path, { force: true });
    throw new JobFailure("checksum", `${label}: no valid integrity to check it against`);
  }
  const h = createHash(m[1] as string);
  await pipeline(createReadStream(path), h);
  const got = h.digest("base64");
  if (got !== m[2]) {
    await rm(path, { force: true });
    throw new JobFailure("checksum", `${label}: ${m[1]}-${got}, expected ${integrity}`);
  }
}
