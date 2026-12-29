// One build folder per project (p3.20.9). Each agent works in its own git worktree, and Cargo builds into a
// `target/` per checkout: the same build existed four times (64 + 73 + 47 + 21 GB on the person's server). Commands of
// a project's agents get `CARGO_TARGET_DIR` pointing to one folder under the project's `.redgiant/` (git never sees it:
// `ensureRepo` excludes `.redgiant/`). Cargo locks the folder while it builds, so parallel builds wait for each other.
// Only Cargo's: other caches (Go's `GOCACHE` is already one for the user, node's `node_modules` belongs to a checkout)
// are not safe to share by guesswork.
import { readFile } from "node:fs/promises";
import { join, posix } from "node:path";

/** Where the shared folder is, relative to the project. */
export const SHARED_BUILD_DIR = ".redgiant/build/cargo-target";

/** Whether a Cargo configuration file names a target directory of its own (`[build] target-dir`). */
export function setsTargetDir(config: string): boolean {
  return /^\s*target-dir\s*=/m.test(config);
}

/**
 * The environment a project's commands get for the shared build folder. `root` is the project's folder as the commands
 * see it (the host path, or `/workspace` in a container); the path is written the way that system writes paths.
 * Nothing when the person already chose (`CARGO_TARGET_DIR` in the spec's environment or in the server's own, or a
 * `target-dir` in the project's `.cargo/config.toml`, read at `localPath`).
 */
export async function sharedBuildEnv(
  localPath: string,
  root: string,
  existing: Record<string, string> = {},
  serverEnv: NodeJS.ProcessEnv = process.env,
): Promise<Record<string, string>> {
  if (existing.CARGO_TARGET_DIR || serverEnv.CARGO_TARGET_DIR) return {};
  for (const name of ["config.toml", "config"]) {
    const text = await readFile(join(localPath, ".cargo", name), "utf8").catch(() => "");
    if (setsTargetDir(text)) return {};
  }
  const dir = root.startsWith("/")
    ? posix.join(root, SHARED_BUILD_DIR)
    : join(root, SHARED_BUILD_DIR);
  return { CARGO_TARGET_DIR: dir };
}
