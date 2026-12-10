// «Stop» on a command on another machine (p3.15.14): the pid learned on a Windows machine too
// (a PowerShell child asks its parent), `taskkill /T` for its tree, the process recorded in the
// log, and, after a server restart, a Stop that still reaches the process: only if it still carries
// the command's token. Never a real machine: a fake SSH client; nothing depends on the host.
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Event } from "@redgiant/protocol";
import {
  BackgroundCommands,
  type BackgroundEvents,
  type RemoteProc,
  type Workspace,
} from "@redgiant/tools";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  execRemote,
  type MachineError,
  remoteStillOurs,
  type SshClient,
  windowsProbe,
} from "../src/machines.js";
import { startServer } from "./helpers.js";

type Chan = EventEmitter & { stderr: EventEmitter; signal: () => void; close: () => void };

/** A client whose `exec` is scripted: the handler sees the line and drives the channel. */
function fakeClient(handler: (line: string, ch: Chan, lines: string[]) => void) {
  const lines: string[] = [];
  const client = Object.assign(new EventEmitter(), {
    exec(line: string, _o: unknown, cb: (err: Error | undefined, ch: Chan) => void) {
      lines.push(line);
      const ch = Object.assign(new EventEmitter(), {
        stderr: new EventEmitter(),
        signal: () => {},
        close: () => ch.emit("close"),
      }) as Chan;
      cb(undefined, ch);
      queueMicrotask(() => handler(line, ch, lines));
    },
    end: () => {},
  });
  return { client: client as unknown as SshClient, lines };
}

const finish = (ch: Chan, out: string, code = 0) => {
  ch.emit("data", Buffer.from(out));
  ch.emit("exit", code);
  ch.emit("close");
};

const decode = (line: string) =>
  Buffer.from(/-EncodedCommand (\S+)/.exec(line)?.[1] ?? "", "base64").toString("utf16le");

describe("the pid of a command on a Windows machine", () => {
  it("asks PowerShell for the shell's pid, keeps the output clean and kills the tree on stop", async () => {
    const stop = new AbortController();
    const got: number[] = [];
    const out: string[] = [];
    const { client, lines } = fakeClient((line, ch) => {
      if (line.startsWith("powershell ")) {
        // The pid line arrives in pieces, with Windows line ends.
        ch.emit("data", Buffer.from("@@rg-p"));
        ch.emit("data", Buffer.from("id:4321\r\nhello\r\n"));
        setTimeout(() => stop.abort(), 5);
      } else if (line.startsWith("taskkill")) finish(ch, "SUCCESS\r\n");
    });
    const r = await execRemote(client, "npm run dev", {
      cwd: "E:\\coding\\app",
      timeoutMs: 60_000,
      signal: stop.signal,
      windows: true,
      token: "rgtoken1",
      onOutput: (t) => out.push(t),
      onRemotePid: (p) => got.push(p),
    });
    expect(got).toEqual([4321]);
    expect(out.join("")).toBe("hello\r\n");
    expect(r.stopped).toBe(true);
    // The line: the probe, then the folder, then the command (both shells take `&&`).
    expect(lines[0]).toMatch(
      /^powershell -NoProfile -NonInteractive -EncodedCommand \S+ && pushd "E:\\coding\\app" && npm run dev$/,
    );
    const script = decode(lines[0] as string);
    expect(script).toContain("$PID");
    expect(script).toContain("ParentProcessId");
    expect(script).toContain("rgtoken1");
    // Nothing of ours travels: no environment, no secret in the line.
    expect(lines[0]).not.toMatch(/\b[A-Z][A-Z0-9_]{2,}=|PASSWORD/);
    await expect.poll(() => lines.includes("taskkill /PID 4321 /T /F")).toBe(true);
  });

  it("goes on with the command when the probe learns nothing", async () => {
    const out: string[] = [];
    const { client } = fakeClient((_l, ch) => finish(ch, "@@rg-pid:\r\nplain\r\n"));
    await execRemote(client, "dir", {
      timeoutMs: 5000,
      windows: true,
      token: "rgtoken2",
      onOutput: (t) => out.push(t),
    });
    expect(out.join("")).toBe("plain\r\n");
  });

  it("a POSIX machine: the token rides in the line as a no-op, the pid line is taken off", async () => {
    const out: string[] = [];
    const got: number[] = [];
    const { client, lines } = fakeClient((_l, ch) => finish(ch, "@@rg-pid:812\nhi\n"));
    await execRemote(client, "echo hi", {
      cwd: "/srv",
      timeoutMs: 5000,
      group: true,
      token: "rgtoken3",
      onOutput: (t) => out.push(t),
      onRemotePid: (p) => got.push(p),
    });
    expect(lines[0]).toBe("`: rgtoken3; echo @@rg-pid:$$; cd '/srv' && echo hi`".slice(1, -1));
    expect(got).toEqual([812]);
    expect(out.join("")).toBe("hi\n");
  });
});

describe("whether a recorded process is still the command's", () => {
  const posix: RemoteProc = { machine: "m1", pid: 777, os: "posix", token: "rgtokenP" };
  const win: RemoteProc = { machine: "m1", pid: 888, os: "windows", token: "rgtokenW" };
  const says = (out: string) => fakeClient((_l, ch) => finish(ch, out)).client;

  it("POSIX: the token in its arguments says yes, other arguments say no, silence says unknown", async () => {
    expect(await remoteStillOurs(says("sh -c : rgtokenP; echo x\nrg-end\n"), posix)).toBe(true);
    expect(await remoteStillOurs(says("/usr/sbin/cron -f\nrg-end\n"), posix)).toBe(false);
    expect(await remoteStillOurs(says("rg-end\n"), posix)).toBe(false);
    expect(await remoteStillOurs(says(""), posix)).toBeUndefined();
    expect(await remoteStillOurs(says("x"), { ...posix, pid: 1 })).toBe(false);
  });

  it("Windows: the command line has the probe of this command, or it is another process", async () => {
    const mine = `rg-line:pwsh -c ${windowsProbe("rgtokenW")} && npm run dev\r\n`;
    expect(await remoteStillOurs(says(mine), win)).toBe(true);
    expect(await remoteStillOurs(says("rg-line:notepad.exe\r\n"), win)).toBe(false);
    expect(await remoteStillOurs(says("rg-none\r\n"), win)).toBe(false);
    expect(await remoteStillOurs(says(""), win)).toBeUndefined();
  });
});

describe("a background command on a machine records its process", () => {
  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = "";
  });
  const proc: RemoteProc = { machine: "m1", pid: 4321, os: "windows", token: "rgtoken9" };
  const ctx = { ownerId: "me", projectId: null, agentId: "a1", sessionId: "s1" } as never;

  it("once, after the start event, also when it was learned before the move to the background", async () => {
    dir = await mkdtemp(join(tmpdir(), "rg-rs-"));
    const log: string[] = [];
    const events: BackgroundEvents = {
      started: (c) => void log.push(`started ${c.id}`),
      ended: () => void log.push("ended"),
      remote: (_c, p) => void log.push(`remote ${p.pid} ${p.os}`),
    };
    const bg = new BackgroundCommands({ events });
    let release: () => void = () => {};
    const ws = { root: dir } as unknown as Workspace;
    const c = await bg.runUntil(
      ws,
      "[m1] npm run dev",
      ctx,
      (o) =>
        new Promise((ok) => {
          o.onRemote?.(proc);
          release = () => ok({ exitCode: 0, stdout: "", stderr: "", timedOut: false });
        }),
      { timeoutMs: undefined, fallbackMs: 1000, afterMs: 10 },
    );
    expect(c.kind).toBe("moved");
    expect(log).toEqual([expect.stringMatching(/^started cmd_/), "remote 4321 windows"]);
    release();
    await bg.stopAll();
  });
});

describe("after a server restart", () => {
  let s: Awaited<ReturnType<typeof startServer>> | undefined;
  afterEach(async () => {
    await s?.close();
    s = undefined;
    vi.restoreAllMocks();
  }, 30_000);

  async function leftBehind(os: "posix" | "windows", pid: number, token: string) {
    s = await startServer(() => ({ text: "ok" }));
    const g = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    const { body } = await s.api<{ sessionId: string }>("POST", "/api/sessions", {
      agentId: g.body.id,
    });
    const base = { ownerId: "me", agentId: g.body.id, sessionId: body.sessionId };
    await s.core.store.append({
      ...base,
      body: {
        type: "command.started",
        payload: {
          id: "cmd_r",
          command: "[win] npm run dev",
          file: "/nope",
          path: "x",
          cwd: "/",
          by: "God",
        },
      },
    });
    await s.core.store.append({
      ...base,
      body: { type: "command.remote", payload: { id: "cmd_r", machine: "m1", pid, os, token } },
    });
    return body.sessionId;
  }

  const kinds = async (sessionId: string, t: string) =>
    (await s?.core.store.list({ sessionId, types: [t] })) as Event[];

  /** The machine the recorded id points to, and what its connection answers. */
  function machineAnswers(handler: (line: string, ch: Chan) => void) {
    const { client, lines } = fakeClient(handler);
    const core = s?.core as unknown as {
      machines: { get: unknown; connect: unknown };
    };
    vi.spyOn(core.machines as never, "get" as never).mockResolvedValue({
      id: "m1",
      name: "win",
    } as never);
    vi.spyOn(core.machines as never, "connect" as never).mockResolvedValue(client as never);
    return lines;
  }

  it("keeps a recorded remote command interrupted, not ended, once; Stop kills the Windows tree and ends it once", async () => {
    const sessionId = await leftBehind("windows", 4321, "rgtokenW");
    await s?.core.reapCommands();
    await s?.core.reapCommands();
    expect(await kinds(sessionId, "command.interrupted")).toHaveLength(1);
    expect(await kinds(sessionId, "command.ended")).toHaveLength(0);
    const lines = machineAnswers((line, ch) => {
      if (line.startsWith("powershell"))
        finish(ch, `rg-line:pwsh -c ${windowsProbe("rgtokenW")} && npm run dev\r\n`);
      else finish(ch, "SUCCESS\r\n");
    });
    await Promise.all([
      s?.core.stopCommand("me", sessionId, "cmd_r"),
      s?.core.stopCommand("me", sessionId, "cmd_r"),
    ]);
    await s?.core.stopCommand("me", sessionId, "cmd_r");
    expect(lines.filter((l) => l === "taskkill /PID 4321 /T /F")).toHaveLength(1);
    const ended = await kinds(sessionId, "command.ended");
    expect(ended).toHaveLength(1);
    expect(ended[0]?.payload).toMatchObject({
      id: "cmd_r",
      status: "stopped",
      reason: expect.stringContaining("stopped by the person"),
    });
  });

  it("a POSIX process is killed by group when it still carries the token", async () => {
    const sessionId = await leftBehind("posix", 777, "rgtokenP");
    await s?.core.reapCommands();
    const lines = machineAnswers((line, ch) =>
      finish(ch, line.startsWith("ps ") ? "sh -c : rgtokenP; echo x\nrg-end\n" : ""),
    );
    await s?.core.stopCommand("me", sessionId, "cmd_r");
    expect(lines.some((l) => l.includes("kill -TERM -- -777"))).toBe(true);
    expect(await kinds(sessionId, "command.ended")).toHaveLength(1);
  });

  it("never kills a reused pid: the command is only marked ended", async () => {
    const sessionId = await leftBehind("posix", 777, "rgtokenP");
    await s?.core.reapCommands();
    const lines = machineAnswers((line, ch) =>
      finish(ch, line.startsWith("ps ") ? "/usr/sbin/nginx -g daemon off\nrg-end\n" : ""),
    );
    await s?.core.stopCommand("me", sessionId, "cmd_r");
    expect(lines.some((l) => l.includes("kill"))).toBe(false);
    const ended = await kinds(sessionId, "command.ended");
    expect(ended).toHaveLength(1);
    expect(ended[0]?.payload).toMatchObject({
      reason: expect.stringContaining("nothing was stopped"),
    });
  });

  it("a machine that cannot be reached leaves the command waiting for another Stop", async () => {
    const sessionId = await leftBehind("posix", 777, "rgtokenP");
    await s?.core.reapCommands();
    const core = s?.core as unknown as { machines: object };
    vi.spyOn(core.machines as never, "get" as never).mockResolvedValue({
      id: "m1",
      name: "win",
    } as never);
    vi.spyOn(core.machines as never, "connect" as never).mockRejectedValue(
      new Error("unreachable") as MachineError,
    );
    await expect(s?.core.stopCommand("me", sessionId, "cmd_r")).rejects.toThrow(/Cannot reach/);
    expect(await kinds(sessionId, "command.ended")).toHaveLength(0);
  });
});
