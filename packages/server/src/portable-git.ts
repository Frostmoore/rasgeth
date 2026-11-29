// Git on Windows (RedGiant 3.0, 2026-11-05). RedGiant needs git for the agents' worktrees and
// their merges, and its bash is the agents' shell and the terminal's. When Windows has no git,
// the official portable Git for Windows (PortableGit: git and bash, no installation, no
// administrator rights) is downloaded once into the data folder, with its bar, and used from
// then on. A Git already installed is used as it is.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { chmod, mkdir, rm } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Jobs } from "./jobs.js";

/**
 * The Git for Windows we download, pinned (checked 2026-11-29; sha256 and size from the GitHub
 * API's `digest` of the release's assets). Never `releases/latest`: a new release is a code change.
 */
export const GIT_TAG = "v2.56.1.windows.1";
const GIT_FILES: Record<string, { name: string; sha256: string; size: number }> = {
  "64-bit": {
    name: "PortableGit-2.56.1-64-bit.7z.exe",
    sha256: "9dd04a608ceb5f6ab32a73709e0ecb159d211da71b697c45ff81f6dd0c6b49c7",
    size: 60125512,
  },
  arm64: {
    name: "PortableGit-2.56.1-arm64.7z.exe",
    sha256: "0dca0d9f760924a7e6752235d7dd6eb1a9b508ee714b6ed15d89252e5a58c5c9",
    size: 59677240,
  },
};

/** Where the pinned release's files are (a mirror, or a fake one in tests: REDGIANT_GIT_DOWNLOADS). */
const downloads = () =>
  (
    process.env.REDGIANT_GIT_DOWNLOADS ??
    `https://github.com/git-for-windows/git/releases/download/${GIT_TAG}`
  ).replace(/\/+$/, "");

/** The pinned PortableGit for a processor (`process.arch`), if there is one. */
export function portableGitAsset(
  arch: string = process.arch,
): { name: string; url: string; sha256: string; size: number } | undefined {
  const f = GIT_FILES[arch === "arm64" ? "arm64" : "64-bit"];
  return f && { ...f, url: `${downloads()}/${f.name}` };
}

/** Where the portable Git lives. */
export const portableGitDir = (dataDir: string) => join(dataDir, "tools", "git");

/** A git.exe on the PATH (the person's own Git for Windows). */
export function gitOnPath(path = process.env.PATH ?? process.env.Path ?? ""): boolean {
  return path.split(delimiter).some((d) => d && existsSync(join(d, "git.exe")));
}

/** The portable Git becomes this process's git and the agents' shell (they inherit PATH). */
export function usePortableGit(dir: string): void {
  const path = process.env.PATH ?? process.env.Path ?? "";
  const extra = [join(dir, "cmd"), join(dir, "usr", "bin")];
  if (!path.split(delimiter).includes(extra[0] as string))
    process.env.PATH = [...extra, path].join(delimiter);
  process.env.REDGIANT_SHELL ??= join(dir, "bin", "bash.exe");
}

/** Downloads PortableGit for this computer and unpacks it (a self-extracting 7-Zip archive). */
export async function downloadPortableGit(
  dir: string,
  progress: (done: number, total: number | null) => void,
  signal: AbortSignal,
  /** Tests: a fake build with its own checksum. */
  asset = portableGitAsset(),
): Promise<void> {
  if (!asset) throw new Error("Git for Windows has no portable build for this computer");
  const part = `${dir}.part`;
  await rm(part, { recursive: true, force: true });
  await mkdir(part, { recursive: true });
  const r = await fetch(asset.url, { signal });
  if (!r.ok || !r.body) throw new Error(`GitHub answered ${r.status} for ${asset.name}`);
  const total = Number(r.headers.get("content-length")) || null;
  let done = 0;
  const hash = createHash("sha256");
  const count = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      done += chunk.length;
      hash.update(chunk);
      progress(done, total);
      cb(null, chunk);
    },
  });
  const exe = join(part, asset.name);
  await pipeline(Readable.fromWeb(r.body as never), count, createWriteStream(exe));
  // The pinned bytes or nothing: a file that does not match is deleted and never run.
  const got = hash.digest("hex");
  if (got !== asset.sha256 || done !== asset.size) {
    await rm(part, { recursive: true, force: true });
    throw new Error(
      `${asset.name} does not match the sha256 pinned in Rasgeth (expected ${asset.sha256}, ${asset.size} bytes; got ${got}, ${done} bytes); the file was deleted and not used`,
    );
  }
  // Runnable (Windows does not mind; a fake one in tests is a script).
  await chmod(exe, 0o755);
  // The archive unpacks itself: -y answers yes, -o<folder> (no space) is where.
  await new Promise<void>((ok, ko) => {
    const p = spawn(exe, ["-y", `-o${dir}`], { stdio: "ignore", windowsHide: true });
    p.once("error", ko);
    p.once("exit", (code) =>
      code === 0 ? ok() : ko(new Error(`PortableGit exited with ${code}`)),
    );
  });
  await rm(part, { recursive: true, force: true });
  if (!existsSync(join(dir, "cmd", "git.exe")))
    throw new Error("PortableGit unpacked without git.exe");
}

/**
 * On Windows: Git for RedGiant and its agents. Already installed, or downloaded before, it is
 * used at once; otherwise it comes down in the background as a job (`download_git`).
 */
export async function ensureGit(jobs: Jobs, owner: string, dataDir: string): Promise<void> {
  if (process.platform !== "win32") return;
  const dir = portableGitDir(dataDir);
  if (existsSync(join(dir, "cmd", "git.exe"))) {
    usePortableGit(dir);
    return;
  }
  if (gitOnPath()) return;
  const job = jobs.start(owner, "download_git", ["tool_download"], async (h) => {
    h.step("tool_download");
    await downloadPortableGit(dir, (d, t) => h.progress(d, t), h.signal);
  });
  const end = await jobs.settled(job.id, 500);
  if (end?.state === "done") usePortableGit(dir);
}
