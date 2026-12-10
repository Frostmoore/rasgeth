// Background commands (p3.3.1): started by bash with background, every line logged with its
// time and stream; read, filtered, waited on, stopped with their tree; a limit per conversation.
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BackgroundCommands,
  bashOutputTool,
  bashTool,
  killTree,
  LocalWorkspace,
  type ProcessEntry,
  parseLog,
  parseProcessList,
  queryLog,
  secondsOf,
  summarizeLog,
  windowsDescendants,
  windowsTree,
} from "../src/index.js";

const posix = process.platform !== "win32";
let dir: string;
let ws: LocalWorkspace;
let bg: BackgroundCommands;
const ctx = (sessionId = "s1") =>
  ({ ownerId: "me", projectId: null, agentId: "a1", sessionId, callId: "c1" }) as never;
const text = (r: unknown) => (typeof r === "string" ? r : (r as { content: string }).content);
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "rg-bg-"));
  ws = new LocalWorkspace(dir);
  bg = new BackgroundCommands({ who: () => "Coder (agent a1), conversation s1" });
});
afterEach(async () => {
  await bg.stopAll();
  await rm(dir, { recursive: true, force: true });
});

describe.runIf(posix)("background commands", () => {
  it("logs every line with its time and stream, with a header and an end", async () => {
    const events: string[] = [];
    bg = new BackgroundCommands({
      who: () => "Coder",
      events: {
        started: (c) => void events.push(`started ${c.id} ${c.pid ? "pid" : "nopid"}`),
        ended: (c) => void events.push(`ended ${c.status} ${c.exitCode}`),
      },
    });
    const c = await bg.start(
      ws,
      "echo one; echo two >&2; printf 'no newline'; sleep 0.2; echo; exit 3",
      ctx(),
    );
    await bg.settled(c.id);
    const raw = readFileSync(join(dir, c.path), "utf8");
    expect(raw).toMatch(
      /^# command {2}cmd_[0-9a-f]{10}\n# started {2}\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} [+-]\d\d:\d\d\n# folder {3}/,
    );
    expect(raw).toContain("# by       Coder\n");
    expect(raw).toMatch(/\n\[\d\d:\d\d:\d\d\.\d{3} \+\d+\.\d{3}s\] out {2}one\n/);
    expect(raw).toMatch(/\] err {2}two\n/);
    expect(raw).toMatch(/# ended {4}.* exit 3 {2}after [\d.]+ s {2}\(failed\)\n$/);
    const log = parseLog(raw);
    expect(log.command).toContain("echo one");
    expect(log.lines.map((l) => [l.stream, l.text])).toEqual([
      ["out", "one"],
      ["err", "two"],
      ["out", "no newline"],
    ]);
    expect(log.ended).toMatchObject({ exit: 3, status: "failed" });
    expect(events).toEqual([`started ${c.id} pid`, "ended failed 3"]);
  });

  it("reads the new lines, filters by text, stream and time, and sums up", async () => {
    const c = await bg.start(
      ws,
      "echo starting; echo 'warning: slow disk'; sleep 1.2; echo 'Error: port in use' >&2; echo ready",
      ctx(),
    );
    await bg.settled(c.id);
    const first = bg.read(c.id);
    expect(first.lines.map((l) => l.text)).toEqual([
      "starting",
      "warning: slow disk",
      "Error: port in use",
      "ready",
    ]);
    // Read again: nothing new.
    expect(bg.read(c.id).lines).toEqual([]);
    expect(bg.read(c.id, { grep: "/^err/i" }).lines.map((l) => l.n)).toEqual([3]);
    expect(bg.read(c.id, { stream: "err" }).lines.map((l) => l.text)).toEqual([
      "Error: port in use",
    ]);
    expect(bg.read(c.id, { since: "+1" }).lines.map((l) => l.text)).toEqual([
      "Error: port in use",
      "ready",
    ]);
    expect(bg.read(c.id, { until: "1" }).lines).toHaveLength(2);
    // A clock time works too.
    const log = bg.log(c.id);
    expect(secondsOf(log.lines[3]?.clock ?? "", log)).toBeCloseTo(log.lines[3]?.at ?? 0, 0);
    expect(bg.read(c.id, { tail: true, lines: 1 })).toMatchObject({ more: 3 });
    const sum = summarizeLog(log);
    expect(sum).toMatch(/^4 lines \(1 on stderr\); 1 look like errors, 1 like warnings\./);
    expect(sum).toContain("error? 3");
  });

  it("waits for a text, and stops the command with what it started", async () => {
    const tool = bashTool(ws, "full", 30_000, bg);
    const out = bashOutputTool(bg, "full");
    const started = text(
      await tool.run(
        {
          command: "sleep 30 & echo $! > child.pid; sleep 0.3; echo 'server ready'; wait",
          background: true,
        },
        ctx(),
      ),
    );
    const id = started.match(/as (cmd_[0-9a-f]+)/)?.[1] as string;
    expect(started).toMatch(/Keep it verbose/);
    const waited = text(await out.run({ id, wait_for: "server ready", timeout_s: 10 }, ctx()));
    expect(waited).toMatch(/«server ready» appeared/);
    expect(waited).toMatch(/\] out {2}server ready/);
    const child = Number(readFileSync(join(dir, "child.pid"), "utf8"));
    expect(alive(child)).toBe(true);
    const stopped = text(await out.run({ id, stop: true }, ctx()));
    expect(stopped).toMatch(/\(stopped\)/);
    await new Promise((r) => setTimeout(r, 200));
    expect(alive(child)).toBe(false);
    expect(text(await out.run({}, ctx()))).toContain(`${id} (stopped)`);
    // Another conversation sees nothing of it.
    expect(text(await out.run({ id }, ctx("s2")))).toMatch(/no background command/);
  });

  it("tells the host when the agent has read how a command ended, not before", async () => {
    const seen: string[] = [];
    bg = new BackgroundCommands({ onEndSeen: (c) => void seen.push(`${c.id}:${c.status}`) });
    const out = bashOutputTool(bg, "full");
    const run = await bg.start(ws, "sleep 30", ctx());
    const done = await bg.start(ws, "echo hi", ctx());
    await bg.settled(done.id);
    // Reading one that still runs sees no end.
    await out.run({ id: run.id }, ctx());
    expect(seen).toEqual([]);
    // The list shows how the ended one ended; the finished one read by id too.
    await out.run({}, ctx());
    await out.run({ id: done.id }, ctx());
    expect(seen).toEqual([`${done.id}:done`, `${done.id}:done`]);
  });

  it("keeps to the limit per conversation, and stops a conversation's commands", async () => {
    bg = new BackgroundCommands({ maxPerSession: 2 });
    const a = await bg.start(ws, "sleep 30", ctx());
    await bg.start(ws, "sleep 30", ctx());
    await expect(bg.start(ws, "sleep 30", ctx())).rejects.toThrow(/limit is 2/);
    // Another conversation has its own.
    const other = await bg.start(ws, "sleep 30", ctx("s2"));
    await bg.stopSession("s1");
    expect(bg.list("s1").map((c) => c.status)).toEqual(["stopped", "stopped"]);
    expect(bg.get(other.id)?.status).toBe("running");
    expect(a.pid && alive(a.pid)).toBe(false);
  });

  it("keeps the latest lines past its ceiling, saying how many went", async () => {
    bg = new BackgroundCommands({ maxBytes: 4000 });
    const c = await bg.start(ws, "for i in $(seq 1 300); do echo line $i; done", ctx());
    await bg.settled(c.id);
    const log = bg.log(c.id);
    expect(log.dropped).toBeGreaterThan(0);
    expect(log.lines.at(-1)).toMatchObject({ n: 300, text: "line 300" });
    expect(log.lines[0]?.n).toBe(log.dropped + 1);
    expect(log.command).toContain("seq 1 300");
    expect(readFileSync(join(dir, c.path)).length).toBeLessThan(4200);
  });

  it("is not available without the commands' manager", async () => {
    const r = await bashTool(ws, "full").run({ command: "true", background: true }, ctx());
    expect(text(r)).toMatch(/not available/);
  });
});

describe("stopping a tree", () => {
  it("stops the true descendants one by one on Windows, the process group elsewhere", async () => {
    const runs: string[][] = [];
    // Listed twice: before stopping anything, then after (the stopped ones are gone).
    const lists = [
      [
        { pid: 4242, ppid: 1, created: 100n },
        { pid: 50, ppid: 4242, created: 110n },
        { pid: 60, ppid: 4242, created: 90n },
      ],
      [{ pid: 60, ppid: 4242, created: 90n }],
    ];
    const list = async () => lists.shift();
    await killTree(4242, "win32", (file, args) => void runs.push([file, ...args]), undefined, list);
    expect(runs).toEqual([
      ["taskkill", "/PID", "50", "/F"],
      ["taskkill", "/PID", "4242", "/F"],
    ]);
    const kills: [number, string][] = [];
    await killTree(77, "linux", undefined, (pid, sig) => void kills.push([pid, sig]));
    expect(kills).toEqual([[-77, "SIGKILL"]]);
  });

  it("stops on Windows what the tree started while it was being stopped, and the orphans of a root that ended first", async () => {
    const runs: string[] = [];
    const taskkill = (_file: string, args: string[]) => void runs.push(args[1] as string);
    // Git's bash: the launcher (10) → usr\bin\bash (11) → find (12). While 12 and 11 were being
    // stopped, 11 went on to its next command (13); 99 was born after but is not theirs.
    const lists = [
      [p(10, 1, 100), p(11, 10, 101), p(12, 11, 102)],
      [p(13, 11, 105), p(99, 1, 106), p(14, 13, 107)],
    ];
    await killTree(10, "win32", taskkill, undefined, async () => lists.shift());
    expect(runs).toEqual(["12", "11", "10", "14", "13"]);

    // The launcher ended before its children: with its start known they are still found.
    runs.length = 0;
    const gone = [[p(11, 10, 101), p(12, 11, 102), p(40, 10, 50)], [p(12, 11, 102)]];
    await killTree(10, "win32", taskkill, undefined, async () => gone.shift(), 100n);
    expect(runs).toEqual(["12", "11", "12"]);
    // Without it nothing is stopped: the id may be anyone's now.
    runs.length = 0;
    await killTree(10, "win32", taskkill, undefined, async () => [p(11, 10, 101)]);
    expect(runs).toEqual([]);
  });

  it("stops only the root on Windows when the processes cannot be listed", async () => {
    for (const list of [async () => undefined, () => Promise.reject(new Error("no powershell"))]) {
      const runs: string[][] = [];
      await killTree(9, "win32", (file, args) => void runs.push([file, ...args]), undefined, list);
      expect(runs).toEqual([["taskkill", "/PID", "9", "/F"]]);
    }
  });

  // Each row: the processes as Windows lists them (pid, recorded parent id, creation) and what
  // stopping `root` must stop, leaves first and the root last.
  const p = (pid: number, ppid: number, created: number): ProcessEntry => ({
    pid,
    ppid,
    created: BigInt(created),
  });
  it.each<[string, number, ProcessEntry[], number[]]>([
    [
      "a normal chain",
      10,
      [p(10, 1, 100), p(11, 10, 101), p(12, 11, 102), p(13, 10, 103)],
      [12, 11, 13, 10],
    ],
    [
      // The bug of 2026-11-08: pg_ctl (id 10) started cmd.exe and postgres, then exited; the
      // agent's command later got id 10. Its own child counts, the database does not.
      "a reused id whose dead owner left the embedded database",
      10,
      [p(20, 10, 50), p(21, 20, 51), p(10, 1, 100), p(11, 10, 101)],
      [11, 10],
    ],
    ["a child created before its parent is a stranger", 10, [p(10, 1, 100), p(11, 10, 99)], [10]],
    [
      "a stranger's own children stay too",
      10,
      [p(10, 1, 100), p(11, 10, 99), p(12, 11, 150)],
      [10],
    ],
    ["a child created at the same instant counts", 10, [p(10, 1, 100), p(11, 10, 100)], [11, 10]],
    ["a root that has ended stops nothing", 10, [p(11, 10, 101), p(12, 1, 5)], []],
    ["a process naming itself as parent", 0, [p(0, 0, 0), p(4, 0, 1)], [4, 0]],
    ["a loop of recorded ids never repeats", 10, [p(10, 11, 100), p(11, 10, 100)], [11, 10]],
  ])("chooses the descendants on Windows: %s", (_name, root, list, expected) => {
    expect(windowsDescendants(root, list)).toEqual(expected);
  });

  // The root has ended (Git's launcher before its bash and find, 2026-11-08), but its start is
  // known: what it started since is its own, older orphans of the same id are not.
  it.each<[string, ProcessEntry[], number[]]>([
    ["its children and theirs", [p(11, 10, 101), p(12, 11, 102), p(13, 12, 103)], [13, 12, 11]],
    ["not the orphans of the id's earlier owner", [p(20, 10, 50), p(11, 10, 101)], [11]],
    ["not a child older than the start", [p(11, 10, 99)], []],
    ["a child born at the start counts", [p(11, 10, 100)], [11]],
    ["a living root keeps its own creation", [p(10, 1, 90), p(11, 10, 95)], [11, 10]],
  ])("finds the tree of a root that ended: %s", (_name, list, expected) => {
    expect(windowsDescendants(10, list, 100n)).toEqual(expected);
  });

  // The second look, after stopping: the tree as it was listed, perhaps gone since.
  it.each<[string, ProcessEntry[], ProcessEntry[], number[]]>([
    ["what a stopped shell started meanwhile", [p(11, 10, 101)], [p(13, 11, 105)], [13]],
    ["a process still dying, again", [p(11, 10, 101)], [p(11, 10, 101)], [11]],
    [
      "an id reused by a younger stranger, with its children",
      [p(11, 10, 101)],
      [p(11, 1, 200), p(12, 11, 201)],
      [],
    ],
    ["unrelated processes", [p(11, 10, 101)], [p(30, 1, 300), p(31, 30, 301)], []],
    ["a child older than its recorded parent", [p(11, 10, 101)], [p(12, 11, 100)], []],
  ])("looks again after stopping: %s", (_name, known, after, expected) => {
    expect(windowsTree(known, after)).toEqual(expected);
  });

  it("reads the Windows process list", () => {
    expect(parseProcessList("4 0 0\r\n10 4 134000000000000001\r\n\r\njunk\n")).toEqual([
      p(4, 0, 0),
      { pid: 10, ppid: 4, created: 134000000000000001n },
    ]);
    expect(parseProcessList("")).toBeUndefined();
  });

  it("parses a log made elsewhere (the server reads it after a restart)", () => {
    const log = parseLog(
      "# command  cmd_1\n# started  2026-11-07 15:03:12.000 +01:00\n# dropped  5 older lines\n[15:03:20.000 +8.000s] err  boom\n",
    );
    expect(log.lines).toEqual([
      { n: 6, clock: "15:03:20.000", at: 8, stream: "err", text: "boom" },
    ]);
    expect(secondsOf("15:03:22", log)).toBeCloseTo(10, 3);
    expect(queryLog(log, { since: "15:03:15" })).toHaveLength(1);
  });
});

// A foreground command still running after the threshold moves to the background by itself
// (2026-12-07: a sleep loop held the conversation for ten minutes).
describe.runIf(posix)("a foreground command that outlasts the threshold", () => {
  const quick = () => new BackgroundCommands({ foregroundMs: 400 });

  it("moves to the background, keeps running, and bash_output reads the rest", async () => {
    const fg = quick();
    const tool = bashTool(ws, "full", 30_000, fg);
    const out = bashOutputTool(fg, "full");
    const started = Date.now();
    const answer = text(await tool.run({ command: "echo first; sleep 1.5; echo second" }, ctx()));
    expect(Date.now() - started).toBeLessThan(1200);
    expect(answer).toMatch(/moved to the background as (cmd_[0-9a-f]+)/);
    expect(answer).toContain("first");
    expect(answer).not.toContain("second");
    const id = answer.match(/as (cmd_[0-9a-f]+)/)?.[1] as string;
    expect(answer).toContain(`bash_output {"id": "${id}"}`);
    expect(fg.get(id)?.status).toBe("running");
    const rest = text(await out.run({ id, wait_for: "second", timeout_s: 10 }, ctx()));
    expect(rest).toMatch(/«second» appeared/);
    await fg.settled(id);
    expect(fg.get(id)).toMatchObject({ status: "done", exitCode: 0 });
    const log = readFileSync(fg.get(id)?.file ?? "", "utf8");
    expect(log).toMatch(/out {2}first\n[^\n]*out {2}second/);
    await fg.stopAll();
  });

  it("leaves a command that ends before the threshold as it was", async () => {
    const fg = quick();
    const answer = text(
      await bashTool(ws, "full", 30_000, fg).run({ command: "echo hi; echo oops >&2" }, ctx()),
    );
    expect(answer).toMatch(/^Exit code: 0\nstdout:\nhi\n\nstderr:\noops/);
    expect(fg.list()).toHaveLength(0);
  });

  it("still stops at a timeout the agent asked for, also after the move", async () => {
    const fg = new BackgroundCommands({ foregroundMs: 1500 });
    const tool = bashTool(ws, "full", 30_000, fg);
    const early = await tool.run({ command: "sleep 30", timeout_ms: 1000 }, ctx());
    expect(text(early)).toMatch(/^Timed out after 1000 ms\./);
    expect((early as { isError: boolean }).isError).toBe(true);
    const longer = text(await tool.run({ command: "sleep 30", timeout_ms: 2500 }, ctx()));
    const id = longer.match(/as (cmd_[0-9a-f]+)/)?.[1] as string;
    await fg.settled(id);
    expect(fg.get(id)?.status).toBe("stopped");
  });

  it("stays in the foreground, then stops, when the conversation is at its limit", async () => {
    const fg = new BackgroundCommands({ foregroundMs: 300, maxPerSession: 0 });
    const answer = await bashTool(ws, "full", 30_000, fg).run(
      { command: "sleep 30", timeout_ms: 1000 },
      ctx(),
    );
    expect(text(answer)).toMatch(/^Timed out after 1000 ms\./);
  });
});

describe.runIf(posix)("a command started with a wake request", () => {
  it("carries the request, reports matching lines, and rejects a bad pattern", async () => {
    const seen: string[][] = [];
    const w = new BackgroundCommands({ onLines: (_c, lines) => void seen.push(lines) });
    const tool = bashTool(ws, "full", 30_000, w);
    const bad = await tool.run({ command: "true", background: true, wake_on_lines: "(" }, ctx());
    expect((bad as { isError: boolean }).isError).toBe(true);
    const started = text(
      await tool.run(
        {
          command: "echo fine; echo 'ERROR bad'; sleep 0.3",
          background: true,
          wake_on_exit: true,
          wake_on_lines: "error",
        },
        ctx(),
      ),
    );
    const id = started.match(/as (cmd_[0-9a-f]+)/)?.[1] as string;
    expect(w.get(id)?.wake).toEqual({ onExit: true, pattern: "error" });
    await w.settled(id);
    expect(seen.flat()).toContain("ERROR bad");
    await w.stopAll();
  });

  it("without a pattern nobody is called for lines", async () => {
    const seen: string[][] = [];
    const w = new BackgroundCommands({ onLines: (_c, lines) => void seen.push(lines) });
    const started = text(
      await bashTool(ws, "full", 30_000, w).run(
        { command: "echo hi", background: true, wake_on_exit: true },
        ctx(),
      ),
    );
    await w.settled(started.match(/as (cmd_[0-9a-f]+)/)?.[1] as string);
    expect(seen).toEqual([]);
  });
});
