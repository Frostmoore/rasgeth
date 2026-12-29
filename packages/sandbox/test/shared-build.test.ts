import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createWorktree,
  ensureRepo,
  HostSandboxProvider,
  SHARED_BUILD_DIR,
  setsTargetDir,
  sharedBuildEnv,
} from "../src/index.js";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "rg-sb-"));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const printTarget = (
  ws: ReturnType<HostSandboxProvider["create"]> extends Promise<infer S> ? S : never,
) =>
  ws
    .workspace()
    .execFile("node", ["-e", "process.stdout.write(process.env.CARGO_TARGET_DIR ?? '-')"], {
      timeoutMs: 20_000,
    });

describe("one build folder per project (p3.20.9)", () => {
  it("every agent's worktree sees the project's one CARGO_TARGET_DIR", async () => {
    const sb = await new HostSandboxProvider().create({
      id: "p",
      localPath: dir,
      mount: { type: "bind", source: dir },
      sharedBuild: true,
    });
    const want = join(dir, SHARED_BUILD_DIR);
    expect((await printTarget(sb)).stdout).toBe(want);
    // A worktree's workspace is another root of the same sandbox: the same folder.
    await ensureRepo(sb.workspace());
    const wt = await createWorktree(sb.workspace(), "agent_a");
    const r = await sb
      .workspace(wt)
      .execFile("node", ["-e", "process.stdout.write(process.env.CARGO_TARGET_DIR ?? '-')"], {
        timeoutMs: 20_000,
      });
    expect(r.stdout).toBe(want);
  });

  it("a command's own value wins, and so do the server's and the project's", async () => {
    const sb = await new HostSandboxProvider().create({
      id: "p",
      localPath: dir,
      mount: { type: "bind", source: dir },
      sharedBuild: true,
    });
    const own = await sb
      .workspace()
      .execFile("node", ["-e", "process.stdout.write(process.env.CARGO_TARGET_DIR ?? '-')"], {
        timeoutMs: 20_000,
        env: { CARGO_TARGET_DIR: "/mine" },
      });
    expect(own.stdout).toBe("/mine");
    expect(await sharedBuildEnv(dir, dir, { CARGO_TARGET_DIR: "/set" })).toEqual({});
    expect(await sharedBuildEnv(dir, dir, {}, { CARGO_TARGET_DIR: "/admin" })).toEqual({});
    await mkdir(join(dir, ".cargo"));
    await writeFile(join(dir, ".cargo", "config.toml"), '[build]\ntarget-dir = "out"\n');
    expect(await sharedBuildEnv(dir, dir, {}, {})).toEqual({});
    expect(setsTargetDir("[build]\njobs = 2\n")).toBe(false);
  });

  it("not for a read-only sandbox or one that is not a project's; a container sees /workspace", async () => {
    const ro = await new HostSandboxProvider().create({
      id: "r",
      localPath: dir,
      mount: { type: "bind", source: dir },
      sharedBuild: true,
      readOnly: true,
    });
    expect((await printTarget(ro)).stdout).toBe("-");
    const plain = await new HostSandboxProvider().create({
      id: "g",
      localPath: dir,
      mount: { type: "bind", source: dir },
    });
    expect((await printTarget(plain)).stdout).toBe("-");
    expect(await sharedBuildEnv(dir, "/workspace", {}, {})).toEqual({
      CARGO_TARGET_DIR: "/workspace/.redgiant/build/cargo-target",
    });
  });

  it("git never sees the folder (it is under .redgiant/, excluded)", async () => {
    const { LocalWorkspace } = await import("@redgiant/tools");
    const ws = new LocalWorkspace(dir);
    await ensureRepo(ws);
    await mkdir(join(dir, SHARED_BUILD_DIR, "debug"), { recursive: true });
    await writeFile(join(dir, SHARED_BUILD_DIR, "debug", "app"), "binary");
    const st = await ws.execFile("git", ["status", "--porcelain"], { timeoutMs: 20_000 });
    expect(st.stdout.trim()).toBe("");
  });
});
