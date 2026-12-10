// Agents that wake themselves (2026-12-07): exit, lines, timers, caps, restarts, queueing.
import type { ToolContext } from "@redgiant/agent";
import type { Event } from "@redgiant/protocol";
import type { BackgroundCommand } from "@redgiant/tools";
import { describe, expect, it } from "vitest";
import {
  LINE_BATCH_MS,
  LINE_GAP_MS,
  WAKES_PER_HOUR,
  type WakeHost,
  WakeService,
  wakeMeTool,
} from "../src/wakes.js";

const MIN = 60_000;
const ctx: ToolContext = { ownerId: "me", projectId: "p1", agentId: "a1", sessionId: "s1" };

function world() {
  let t = Date.parse("2026-12-07T10:00:00Z");
  const events: Event[] = [];
  const listeners: ((e: Event) => void)[] = [];
  const delivered: string[] = [];
  const state = { busy: false, closed: undefined as string | undefined };
  const store = {
    append: async (input: {
      sessionId?: string | null;
      body: { type: string; payload: unknown };
    }) => {
      const e = {
        id: `e${events.length}`,
        seq: events.length,
        ts: new Date(t).toISOString(),
        ownerId: "me",
        projectId: "p1",
        agentId: "a1",
        sessionId: input.sessionId ?? null,
        type: input.body.type,
        payload: input.body.payload,
      } as unknown as Event;
      events.push(e);
      for (const l of listeners) l(e);
      return e;
    },
    list: async (f: { types?: string[] } = {}) =>
      events.filter((e) => !f.types || f.types.includes(e.type)),
    subscribe: (l: (e: Event) => void) => {
      listeners.push(l);
      return () => {};
    },
  };
  const host = (): WakeHost => ({
    now: () => t,
    store: store as unknown as WakeHost["store"],
    busy: () => state.busy,
    deliver: async (_s, text) => {
      delivered.push(text);
      return "started";
    },
    closedReason: async () => state.closed,
    tail: () => ["building", "[err] boom"],
  });
  const make = () => new WakeService(host());
  return {
    wakes: make(),
    make,
    events,
    delivered,
    state,
    store,
    advance: (ms: number) => {
      t += ms;
    },
    of: (type: string) => events.filter((e) => e.type === type),
  };
}

const command = (over: Partial<BackgroundCommand> = {}): BackgroundCommand => ({
  id: "cmd_1",
  sessionId: "s1",
  command: "make install",
  file: "/x.log",
  path: ".redgiant/commands/cmd_1.log",
  cwd: "/w",
  by: "agent",
  startedAt: "2026-12-07T10:00:00Z",
  status: "done",
  exitCode: 0,
  ...over,
});

describe("a command's exit wakes its agent", () => {
  it("wakes on a clean exit when asked, with the code and the last lines", async () => {
    const w = world();
    const c = command({ wake: { onExit: true } });
    await w.wakes.commandStarted(c, ctx);
    expect(w.of("agent.wake_set")).toHaveLength(1);
    await w.wakes.commandEnded(c, ctx);
    expect(w.delivered).toHaveLength(1);
    expect(w.delivered[0]).toMatch(/cmd_1 .* ended well \(exit code 0\)/);
    expect(w.delivered[0]).toContain("[err] boom");
    expect(w.of("agent.woken")[0]?.payload).toMatchObject({ kind: "exit", commandId: "cmd_1" });
  });

  it("stays quiet on a clean exit nobody asked about", async () => {
    const w = world();
    await w.wakes.commandEnded(command(), ctx);
    expect(w.delivered).toEqual([]);
  });

  it("always wakes on a failure, even without a request", async () => {
    const w = world();
    await w.wakes.commandEnded(command({ status: "failed", exitCode: 1 }), ctx);
    expect(w.delivered[0]).toMatch(/FAILED \(failed, exit code 1\)/);
    expect(w.of("agent.woken")[0]?.payload).toMatchObject({ failed: true, exitCode: 1 });
  });

  it("a command cut by a restart wakes too", async () => {
    const w = world();
    await w.wakes.commandEnded(command({ status: "interrupted", exitCode: null }), ctx, true);
    expect(w.delivered[0]).toMatch(/cut off when Rasgeth restarted/);
  });
});

describe("an end the agent already read does not wake it (2026-12-11)", () => {
  it("drops the wake queued while the turn ran, and says why in the log", async () => {
    const w = world();
    const c = command({ wake: { onExit: true } });
    await w.wakes.commandStarted(c, ctx);
    w.state.busy = true;
    await w.wakes.commandEnded(c, ctx);
    expect(w.delivered).toEqual([]);
    // The turn polls the command and reads its end, then finishes.
    await w.wakes.endSeen(c, ctx);
    w.state.busy = false;
    w.wakes.turnEnded("s1");
    await w.wakes.tick();
    expect(w.delivered).toEqual([]);
    expect(w.of("agent.woken")).toHaveLength(0);
    expect(w.of("agent.wake_skipped")[0]?.payload).toMatchObject({
      why: "seen",
      commandId: "cmd_1",
    });
  });

  it("drops it when the read came before the end was noted", async () => {
    const w = world();
    const c = command({ wake: { onExit: true } });
    await w.wakes.commandStarted(c, ctx);
    await w.wakes.endSeen(c, ctx);
    await w.wakes.commandEnded(c, ctx);
    expect(w.delivered).toEqual([]);
    expect(w.of("agent.wake_skipped")).toHaveLength(1);
  });

  it("a failure the agent already read does not wake it either", async () => {
    const w = world();
    const c = command({ status: "failed", exitCode: 1 });
    await w.wakes.endSeen(c, ctx);
    await w.wakes.commandEnded(c, ctx);
    expect(w.delivered).toEqual([]);
  });

  it("an end the agent did not read wakes it as before, even after it read another command", async () => {
    const w = world();
    const c = command({ wake: { onExit: true } });
    await w.wakes.commandStarted(c, ctx);
    w.state.busy = true;
    await w.wakes.commandEnded(c, ctx);
    await w.wakes.endSeen(command({ id: "cmd_2" }), ctx);
    w.state.busy = false;
    w.wakes.turnEnded("s1");
    await w.wakes.tick();
    expect(w.delivered).toHaveLength(1);
    expect(w.delivered[0]).toMatch(/cmd_1 .* ended well/);
    expect(w.of("agent.wake_skipped")).toHaveLength(0);
  });

  it("only the exit is dropped: a timer and the lines still wake, together", async () => {
    const w = world();
    const c = command({ wake: { onExit: true, pattern: "ready" } });
    await w.wakes.commandStarted(c, ctx);
    await w.wakes.setTimer(ctx, 1, "check the build");
    w.state.busy = true;
    w.wakes.commandLines(c, ["ready"]);
    await w.wakes.commandEnded(c, ctx);
    await w.wakes.endSeen(c, ctx);
    w.advance(MIN + LINE_BATCH_MS);
    await w.wakes.tick();
    w.state.busy = false;
    w.wakes.turnEnded("s1");
    await w.wakes.tick();
    expect(w.delivered).toHaveLength(1);
    expect(w.delivered[0]).toContain("check the build");
    expect(w.delivered[0]).not.toMatch(/ended well/);
  });
});

describe("lines that match", () => {
  it("come as one wake per batch, the others ignored, with a gap between wakes", async () => {
    const w = world();
    const c = command({ status: "done", wake: { onExit: false, pattern: "error|done" } });
    await w.wakes.commandStarted(c, ctx);
    w.wakes.commandLines(c, ["compiling", "ERROR one"]);
    w.advance(300);
    w.wakes.commandLines(c, ["still going", "error two"]);
    await w.wakes.tick();
    expect(w.delivered).toEqual([]);
    w.advance(LINE_BATCH_MS);
    await w.wakes.tick();
    expect(w.delivered).toHaveLength(1);
    expect(w.delivered[0]).toContain("ERROR one");
    expect(w.delivered[0]).toContain("error two");
    expect(w.delivered[0]).not.toContain("compiling");
    // A second burst right after waits for the gap.
    w.wakes.commandLines(c, ["done now"]);
    w.advance(LINE_BATCH_MS);
    await w.wakes.tick();
    expect(w.delivered).toHaveLength(1);
    w.advance(LINE_GAP_MS);
    await w.wakes.tick();
    expect(w.delivered).toHaveLength(2);
  });
});

describe("timers", () => {
  it("fire at their time, once, and survive a restart (rebuilt from the log)", async () => {
    const w = world();
    expect(await w.wakes.setTimer(ctx, 5, "check the install")).toMatch(/^Set wake_/);
    w.advance(4 * MIN);
    await w.wakes.tick();
    expect(w.delivered).toEqual([]);
    // The server restarts: a new service reads the log.
    const again = w.make();
    await again.start(0);
    expect(again.active("me", "s1")).toHaveLength(1);
    w.advance(MIN);
    await again.tick();
    expect(w.delivered).toHaveLength(1);
    expect(w.delivered[0]).toContain("check the install");
    expect(w.of("agent.woken")[0]?.payload).toMatchObject({
      kind: "timer",
      why: "check the install",
    });
    await again.tick();
    expect(w.delivered).toHaveLength(1);
    // A third start sees it done.
    const third = w.make();
    await third.start(0);
    expect(third.active("me")).toEqual([]);
  });

  it("a timer that ran out while the server was down fires once at start", async () => {
    const w = world();
    await w.wakes.setTimer(ctx, 2, "report");
    w.advance(30 * MIN);
    const again = w.make();
    await again.start(0);
    expect(w.delivered).toHaveLength(1);
    const more = w.make();
    await more.start(0);
    expect(w.delivered).toHaveLength(1);
  });

  it("refuses minutes out of range and says so when too many wait", async () => {
    const w = world();
    expect(await w.wakes.setTimer(ctx, 0, "x")).toMatch(/between 1 and 120/);
    expect(await w.wakes.setTimer(ctx, 121, "x")).toMatch(/between 1 and 120/);
    for (let i = 0; i < 10; i++) await w.wakes.setTimer(ctx, 10, `t${i}`);
    expect(await w.wakes.setTimer(ctx, 10, "eleventh")).toMatch(/already waiting/);
    expect(w.of("agent.wake_refused")[0]?.payload).toMatchObject({ reason: "cap_active" });
  });

  it("the hourly cap refuses and logs", async () => {
    const w = world();
    for (let i = 0; i < WAKES_PER_HOUR; i++) {
      await w.wakes.setTimer(ctx, 1, `n${i}`);
      w.advance(MIN);
      await w.wakes.tick();
    }
    expect(w.delivered).toHaveLength(WAKES_PER_HOUR);
    await w.wakes.setTimer(ctx, 1, "one too many");
    w.advance(MIN);
    await w.wakes.tick();
    expect(w.delivered).toHaveLength(WAKES_PER_HOUR);
    expect(w.of("agent.wake_refused").at(-1)?.payload).toMatchObject({ reason: "cap_hour" });
  });
});

describe("taking wakes away", () => {
  it("the person's stop clears timers and command watches, and logs it", async () => {
    const w = world();
    await w.wakes.setTimer(ctx, 5, "later");
    await w.wakes.commandStarted(command({ wake: { onExit: true } }), ctx);
    expect(w.wakes.active("me", "s1")).toHaveLength(2);
    await w.wakes.cancel({ ...ctx, projectId: "p1", agentId: "a1" }, undefined, "person");
    expect(w.wakes.active("me", "s1")).toEqual([]);
    expect(w.of("agent.wake_cancelled")[0]?.payload).toMatchObject({ by: "person", count: 2 });
    w.advance(10 * MIN);
    await w.wakes.tick();
    await w.wakes.commandEnded(command({ wake: { onExit: true } }), ctx);
    expect(w.delivered).toEqual([]);
    // The rebuilt service does not bring the timer back.
    const again = w.make();
    await again.start(0);
    expect(again.active("me")).toEqual([]);
  });

  it("closing the task cancels the conversation's wakes", async () => {
    const w = world();
    await w.wakes.start(0);
    await w.wakes.setTimer(ctx, 5, "later");
    await w.store.append({
      sessionId: "s1",
      body: { type: "task.closed", payload: { taskId: "t1", outcome: "verified" } },
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(w.wakes.active("me", "s1")).toEqual([]);
    expect(w.of("agent.wake_cancelled")[0]?.payload).toMatchObject({ by: "task_closed" });
  });

  it("an archived conversation takes no wake: refused and logged", async () => {
    const w = world();
    await w.wakes.setTimer(ctx, 1, "later");
    w.state.closed = "the conversation is archived";
    w.advance(MIN);
    await w.wakes.tick();
    expect(w.delivered).toEqual([]);
    expect(w.of("agent.wake_refused")[0]?.payload).toMatchObject({ reason: "closed" });
  });

  it("the agent lists and cancels its own wakes with wake_me", async () => {
    const w = world();
    const tool = wakeMeTool(w.wakes);
    const set = await tool.run({ minutes: 3, why: "look at the build" }, ctx);
    expect(set).toMatch(/^Set wake_/);
    expect(await tool.run({ list: true }, ctx)).toMatch(/timer at .*look at the build/);
    expect(await tool.run({ minutes: 3 }, ctx)).toMatchObject({ isError: true });
    expect(await tool.run({ cancel: "all" }, ctx)).toBe("Cancelled 1 wake.");
    expect(await tool.run({ list: true }, ctx)).toBe("No wakes are waiting.");
  });
});

describe("never two turns at once", () => {
  it("what comes while a turn runs waits and goes as one wake at its end", async () => {
    const w = world();
    w.state.busy = true;
    await w.wakes.commandEnded(command({ status: "failed", exitCode: 2 }), ctx);
    await w.wakes.setTimer(ctx, 1, "report");
    w.advance(MIN);
    await w.wakes.tick();
    expect(w.delivered).toEqual([]);
    w.state.busy = false;
    w.wakes.turnEnded("s1");
    await new Promise((r) => setTimeout(r, 10));
    expect(w.delivered).toHaveLength(1);
    expect(w.delivered[0]).toMatch(/2 things woke you together/);
    expect(w.delivered[0]).toContain("FAILED");
    expect(w.delivered[0]).toContain("report");
    expect(w.of("agent.woken")[0]?.payload).toMatchObject({ kind: "exit", merged: 2 });
  });
});
