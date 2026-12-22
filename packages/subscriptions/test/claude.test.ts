import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EngineTurn } from "@redgiant/agent";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  type ClaudeSdk,
  ClaudeSubscriptionProvider,
  claudeWindows,
  eventWindows,
} from "../src/index.js";

type Tool = {
  name: string;
  handler: (
    args: unknown,
    extra: unknown,
  ) => Promise<{ content: { type?: string; text: string }[] }>;
};

/**
 * The Agent SDK in miniature: one assistant message calling a tool, the tool through the MCP
 * server the engine passed, then the answer and the result. It records the options it got.
 */
function fakeSdk(script: "tools" | "refused") {
  const asked: Record<string, unknown>[] = [];
  const sdk: ClaudeSdk = {
    tool: (name, _d, _s, handler) => ({ name, handler }),
    createSdkMcpServer: (o) => o,
    query({ prompt, options }) {
      asked.push(options);
      const server = (options.mcpServers as Record<string, { tools: Tool[] }> | undefined)
        ?.redgiant;
      // As the real engine: it answers control requests while it works, not once its result is out.
      let closing = false;
      async function* run() {
        for await (const _ of prompt) break;
        if (script === "refused") {
          yield {
            type: "result",
            subtype: "success",
            is_error: true,
            result: "Not logged in · Please run /login",
            session_id: "s-x",
          };
          return;
        }
        yield { type: "system", subtype: "init", session_id: "sess-1" };
        yield {
          type: "assistant",
          parent_tool_use_id: null,
          session_id: "sess-1",
          message: {
            model: "claude-opus-5-5",
            usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 5 },
            content: [
              { type: "thinking", thinking: "Let me check." },
              {
                type: "tool_use",
                id: "toolu_1",
                name: "mcp__redgiant__read_file",
                input: { path: "a.txt" },
              },
            ],
          },
        };
        const out = await server?.tools
          .find((t) => t.name === "read_file")
          ?.handler({ path: "a.txt" }, {});
        yield {
          type: "assistant",
          parent_tool_use_id: null,
          session_id: "sess-1",
          message: {
            model: "claude-opus-5-5",
            usage: { input_tokens: 3, cache_read_input_tokens: 120, output_tokens: 7 },
            content: [{ type: "text", text: `It says: ${out?.content[0]?.text}` }],
          },
        };
        yield {
          type: "rate_limit_event",
          // The SDK's form: one window per event.
          rate_limit_info: {
            status: "allowed",
            rateLimitType: "seven_day",
            utilization: 0.12,
            resetsAt: 1793728800,
          },
        };
        closing = true;
        yield { type: "result", subtype: "success", session_id: "sess-1", result: "done" };
      }
      const it = run() as ReturnType<ClaudeSdk["query"]>;
      it.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET = async () =>
        closing
          ? new Promise(() => {})
          : {
              rate_limits: {
                five_hour: { utilization: 36.4, resets_at: "2026-11-01T18:00:00Z" },
                seven_day: { utilization: 12, resets_at: null },
                model_scoped: [{ display_name: "Fable", utilization: 80 }],
              },
            };
      it.supportedModels = async () => [
        { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default" },
        { value: "claude-nova-6", displayName: "Nova 6", supportsEffort: true },
        { value: "sonnet", displayName: "Sonnet" },
      ];
      return it;
    },
  };
  return { sdk, asked };
}

const turn = (over: Partial<EngineTurn> = {}) => {
  const log: string[] = [];
  const t: EngineTurn = {
    text: "What is in a.txt?",
    images: [],
    system: "You are God.",
    tools: [
      {
        name: "read_file",
        description: "Read",
        inputSchema: {
          type: "object",
          properties: { path: { type: "string" } },
          required: ["path"],
        },
      },
    ],
    model: { provider: "claude-subscription", model: "claude-opus-5-5", effort: "high" },
    resume: undefined,
    runTool: async (c) => {
      log.push(`tool ${c.callId} ${c.name} ${JSON.stringify(c.input)}`);
      return { content: "hello", isError: false };
    },
    onMessage: async (m) => {
      log.push(
        `message ${m.stopReason} ${m.parts.map((p) => p.type).join(",")} ctx=${m.metrics.contextUsed}`,
      );
    },
    ...over,
  };
  return { t, log };
};

describe("Claude on a subscription", () => {
  it("returns a tool's picture to the engine as an image content block next to the text", async () => {
    let out: { content: unknown[] } | undefined;
    const sdk: ClaudeSdk = {
      tool: (name, _d, _s, handler) => ({ name, handler }),
      createSdkMcpServer: (o) => o,
      query({ prompt, options }) {
        const server = (options.mcpServers as Record<string, { tools: Tool[] }> | undefined)
          ?.redgiant;
        async function* run() {
          for await (const _ of prompt) break;
          yield { type: "system", subtype: "init", session_id: "s" };
          out = await server?.tools.find((x) => x.name === "read_file")?.handler({}, {});
          yield { type: "result", subtype: "success", session_id: "s", result: "done" };
        }
        return run() as ReturnType<ClaudeSdk["query"]>;
      },
    };
    const p = new ClaudeSubscriptionProvider({ token: "x", configDir: "/tmp/c", cwd: "/tmp", sdk });
    const { t } = turn({
      runTool: async () => ({
        content: "Image a.png",
        isError: false,
        images: [{ type: "image", mediaType: "image/png", data: "QUJD" }],
      }),
    });
    await p.engine.turn(t);
    expect(out?.content).toEqual([
      { type: "text", text: "Image a.png" },
      { type: "image", data: "QUJD", mimeType: "image/png" },
    ]);
  });

  it("runs the turn in the engine with Rasgeth's tools only, and continues the same session", async () => {
    const { sdk, asked } = fakeSdk("tools");
    const p = new ClaudeSubscriptionProvider({
      token: "sk-ant-oat01-x",
      configDir: "/tmp/c",
      cwd: "/tmp",
      sdk,
    });
    const { t, log } = turn();
    expect(await p.engine.turn(t)).toEqual({ resume: "sess-1", stopReason: "end_turn" });
    expect(log).toEqual([
      "message tool_use thinking,tool_call ctx=105",
      'tool toolu_1 read_file {"path":"a.txt"}',
      "message end_turn text ctx=130",
    ]);
    expect(asked[0]).toMatchObject({
      model: "claude-opus-5-5",
      effort: "high",
      // Only its own web search: no AskUserQuestion (3.9.5), questions go through ask_user's card.
      tools: ["WebSearch"],
      skills: [],
      strictMcpConfig: true,
      permissionMode: "dontAsk",
      settingSources: [],
      systemPrompt: "You are God.",
      allowedTools: ["mcp__redgiant__read_file", "WebSearch"],
      env: { CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-x", CLAUDE_CONFIG_DIR: "/tmp/c" },
    });
    expect(asked[0]).not.toHaveProperty("resume");
    await p.engine.turn(turn({ resume: "sess-1" }).t);
    expect(asked[1]).toMatchObject({ resume: "sess-1" });
  });

  it("records each answer whole with the call's real usage, before its tools run (3.14.4)", async () => {
    // The engine's assistant messages carry the usage of the call's start (an output of a token); the real one comes
    // with message_delta. Two blocks of one answer are one message, recorded once.
    const sdk: ClaudeSdk = {
      tool: (name, _d, _s, handler) => ({ name, handler }),
      createSdkMcpServer: (o) => o,
      query({ prompt, options }) {
        const server = (options.mcpServers as Record<string, { tools: Tool[] }> | undefined)
          ?.redgiant;
        async function* run() {
          for await (const _ of prompt) break;
          yield { type: "system", subtype: "init", session_id: "s2" };
          const start = (id: string) => ({
            type: "stream_event",
            event: { type: "message_start", message: { id } },
          });
          const delta = (out: number) => ({
            type: "stream_event",
            event: { type: "message_delta", usage: { output_tokens: out } },
          });
          const stopped = { type: "stream_event", event: { type: "message_stop" } };
          const said = (id: string, content: unknown[]) => ({
            type: "assistant",
            parent_tool_use_id: null,
            session_id: "s2",
            message: {
              id,
              model: "claude-opus-5-5",
              usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 1 },
              content,
            },
          });
          yield start("msg_1");
          yield said("msg_1", [{ type: "text", text: "Let me read it." }]);
          yield said("msg_1", [
            {
              type: "tool_use",
              id: "toolu_9",
              name: "mcp__redgiant__read_file",
              input: { path: "a.txt" },
            },
          ]);
          yield delta(250);
          yield stopped;
          await server?.tools.find((x) => x.name === "read_file")?.handler({ path: "a.txt" }, {});
          yield start("msg_2");
          yield said("msg_2", [{ type: "text", text: "It says hello." }]);
          yield delta(40);
          yield stopped;
          yield { type: "result", subtype: "success", session_id: "s2", result: "done" };
        }
        return run() as ReturnType<ClaudeSdk["query"]>;
      },
    };
    const p = new ClaudeSubscriptionProvider({ token: "t", configDir: "/tmp/c", cwd: "/tmp", sdk });
    const log: string[] = [];
    const { t } = turn({
      runTool: async (c) => {
        log.push(`tool ${c.callId}`);
        return { content: "hello", isError: false };
      },
      onMessage: async (m) => {
        log.push(`message ${m.parts.map((x) => x.type).join(",")} out=${m.metrics.outputTokens}`);
      },
    });
    await p.engine.turn(t);
    expect(log).toEqual(["message text,tool_call out=250", "tool toolu_9", "message text out=40"]);
  });

  it("asks for the reasoning as a summary and says «reasoning» as soon as a reasoning block starts (2026-12-03)", async () => {
    // Seen with the real engine: with its default display the reasoning pieces arrive empty, so the page
    // stayed on «waiting for the first token» while the model reasoned for seconds.
    const asked: Record<string, unknown>[] = [];
    const sdk: ClaudeSdk = {
      tool: (name, _d, _s, handler) => ({ name, handler }),
      createSdkMcpServer: (o) => o,
      query({ prompt, options }) {
        asked.push(options);
        async function* run() {
          for await (const _ of prompt) break;
          yield { type: "system", subtype: "init", session_id: "s3" };
          const ev = (event: unknown) => ({ type: "stream_event", event });
          yield ev({ type: "message_start", message: { id: "m1" } });
          yield ev({ type: "content_block_start", content_block: { type: "thinking" } });
          yield ev({
            type: "content_block_delta",
            delta: { type: "thinking_delta", thinking: "" },
          });
          yield ev({
            type: "content_block_delta",
            delta: { type: "thinking_delta", thinking: "Conto i minuti." },
          });
          yield ev({ type: "content_block_start", content_block: { type: "text" } });
          yield ev({ type: "content_block_delta", delta: { type: "text_delta", text: "12" } });
          yield ev({ type: "message_stop" });
          yield { type: "result", subtype: "success", session_id: "s3", result: "12" };
        }
        return run() as ReturnType<ClaudeSdk["query"]>;
      },
    };
    const p = new ClaudeSubscriptionProvider({ token: "t", configDir: "/tmp/c", cwd: "/tmp", sdk });
    const seen: string[] = [];
    const { t } = turn({});
    t.live = (e) => {
      if (e.type === "thinking_delta" || e.type === "text_delta") seen.push(`${e.type}:${e.text}`);
    };
    await p.engine.turn(t);
    expect(asked[0]).toMatchObject({ thinking: { type: "adaptive", display: "summarized" } });
    expect(seen).toEqual(["thinking_delta:", "thinking_delta:Conto i minuti.", "text_delta:12"]);
  });

  it("reports a refused token as a rejected key", async () => {
    const { sdk } = fakeSdk("refused");
    const p = new ClaudeSubscriptionProvider({
      token: "bad",
      configDir: "/tmp/c",
      cwd: "/tmp",
      sdk,
    });
    await expect(p.engine.turn(turn().t)).rejects.toMatchObject({ rejectedKey: true });
  });

  it("keeps the plan's limits the turns report: events first, then the full reading", async () => {
    const { sdk, asked } = fakeSdk("tools");
    // Before the windows' resets (a window past its reset shows 0%).
    const p = new ClaudeSubscriptionProvider({
      token: "t",
      configDir: "/tmp/c",
      cwd: "/tmp",
      sdk,
      now: () => Date.parse("2026-10-31T12:00:00Z"),
    });
    expect(await p.limits()).toEqual([]);
    await p.engine.turn(turn().t);
    expect(await p.limits()).toEqual([
      { id: "5h", label: "5h", usedPct: 36, resetsAt: "2026-11-01T18:00:00Z" },
      { id: "7d", label: "7g", usedPct: 12, resetsAt: "2026-11-03T18:00:00.000Z" },
      { id: "model:Fable", label: "Fable", usedPct: 80 },
    ]);
    // Reading them made no extra request.
    expect(asked).toHaveLength(1);
    expect(
      eventWindows({ unifiedWindows: { seven_day: { utilization: 0.36, resetsAt: 1793728800 } } }),
    ).toEqual([{ id: "7d", label: "7g", usedPct: 36, resetsAt: "2026-11-03T18:00:00.000Z" }]);
    // The SDK's own form (3.9.8): one window per event.
    expect(
      eventWindows({
        status: "allowed",
        rateLimitType: "five_hour",
        utilization: 0.07,
        resetsAt: 1793728800,
      }),
    ).toEqual([{ id: "5h", label: "5h", usedPct: 7, resetsAt: "2026-11-03T18:00:00.000Z" }]);
    expect(eventWindows({ status: "allowed", rateLimitType: "seven_day" })).toEqual([]);
    // As recorded from the engine (2026-11-20): the flat form without a figure, the figure in
    // `unifiedWindows`.
    expect(
      eventWindows({
        status: "allowed",
        resetsAt: 1795543200,
        rateLimitType: "seven_day",
        overageStatus: "allowed",
        isUsingOverage: false,
        unifiedWindows: {
          seven_day: { utilization: 0.01, resetsAt: 1795543200, status: "allowed" },
        },
      }),
    ).toEqual([{ id: "7d", label: "7g", usedPct: 1, resetsAt: "2026-11-24T18:00:00.000Z" }]);
    expect(claudeWindows({})).toEqual([]);
  });

  it("reads the plan's limits on its own, without a message, and keeps them over a restart (3.9.8)", async () => {
    // The engine's usage answer as recorded on a Max plan (2026-11-20): no 5-hour window.
    const recorded = {
      subscription_type: "max",
      rate_limits_available: true,
      rate_limits: {
        five_hour: null,
        seven_day: { utilization: 2, resets_at: "2026-11-24T17:59:59.663875+00:00" },
        seven_day_opus: null,
        model_scoped: [
          { display_name: "Fable", utilization: 0, resets_at: "2026-11-24T18:00:00+00:00" },
        ],
      },
    };
    let clock = Date.parse("2026-11-20T17:00:00Z");
    const runs: { messages: number; aborted: () => boolean; options: Record<string, unknown> }[] =
      [];
    let answer: unknown = recorded;
    const sdk = {
      tool: () => ({}),
      createSdkMcpServer: (o: unknown) => o,
      query({
        prompt,
        options,
      }: {
        prompt: AsyncIterable<unknown>;
        options: Record<string, unknown>;
      }) {
        const run = {
          messages: 0,
          aborted: () => (options.abortController as AbortController).signal.aborted,
          options,
        };
        runs.push(run);
        void (async () => {
          for await (const _ of prompt) run.messages++;
        })();
        const it = (async function* () {})() as ReturnType<ClaudeSdk["query"]>;
        it.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET = async (o) => {
          expect(o).toEqual({ skipBehaviors: true });
          return answer;
        };
        return it;
      },
    } as unknown as ClaudeSdk;
    const dir = await mkdtemp(join(tmpdir(), "rg-limits-"));
    const file = join(dir, "plan-limits.json");
    const make = () =>
      new ClaudeSubscriptionProvider({
        token: "",
        configDir: dir,
        cwd: dir,
        sdk,
        readPlan: true,
        limitsFile: file,
        now: () => clock,
      });
    const p = make();
    const read = [
      { id: "7d", label: "7g", usedPct: 2, resetsAt: "2026-11-24T17:59:59.663875+00:00" },
      { id: "model:Fable", label: "Fable", usedPct: 0, resetsAt: "2026-11-24T18:00:00+00:00" },
    ];
    expect(await p.limits()).toEqual(read);
    // One engine run, no message sent to it (no model call), closed at once, no model chosen.
    expect(runs).toHaveLength(1);
    expect(runs[0]?.messages).toBe(0);
    expect(runs[0]?.aborted()).toBe(true);
    expect(runs[0]?.options).not.toHaveProperty("model");
    // Looked at again soon (3.15.12: read again after a minute): no new run.
    clock += 30_000;
    expect(await p.limits()).toEqual(read);
    expect(runs).toHaveLength(1);
    expect(p.readAt()).toBe("2026-11-20T17:00:00.000Z");
    clock += 30_000;
    // Three minutes after the first look (3.12.3: every 2 minutes), looked at by two pages at once: one new
    // reading shared by both, with the new figure and the new reading time.
    clock += 2 * 60_000;
    answer = {
      rate_limits: { seven_day: { utilization: 3, resets_at: "2026-11-24T17:59:59.663875+00:00" } },
    };
    const [one, two] = await Promise.all([p.limits(), p.limits()]);
    expect(one).toEqual(two);
    // The reading runs in the background: waited for, not timed (20 ms were not enough on GitHub's macOS, 3.12.7).
    await vi.waitFor(() => expect(p.readAt()).toBe("2026-11-20T17:03:00.000Z"));
    expect(runs).toHaveLength(2);
    expect((await p.limits()).find((w) => w.id === "7d")?.usedPct).toBe(3);
    // A reading that gives nothing keeps the old figures, and is tried again only after the pause.
    clock += 2 * 60_000 + 1;
    answer = { rate_limits_available: false, rate_limits: null };
    await p.limits();
    await vi.waitFor(() => expect(runs).toHaveLength(3));
    // ...and its engine run closed: the reading is over (a new look meanwhile would join it, not start another).
    await vi.waitFor(() => expect(runs[2]?.aborted()).toBe(true));
    expect(p.readAt()).toBe("2026-11-20T17:03:00.000Z");
    clock += 60_000;
    await p.limits();
    expect(runs).toHaveLength(3);
    clock += 61_000;
    await p.limits();
    await vi.waitFor(() => expect(runs).toHaveLength(4));
    await vi.waitFor(() => expect(runs[3]?.aborted()).toBe(true));
    answer = recorded;
    clock = Date.parse("2026-11-20T17:10:00Z");
    await p.limits();
    await vi.waitFor(() => expect(p.readAt()).toBe("2026-11-20T17:10:00.000Z"));
    await p.limits();
    // A restart shows the kept windows at once, before any reading answers: once they are written.
    await vi.waitFor(async () =>
      expect(JSON.parse(await readFile(file, "utf8")).windows).toEqual(read),
    );
    answer = new Promise(() => {});
    const again = make();
    expect(await again.limits()).toEqual(read);
    // After the week's reset the kept figure is 0%, not last week's.
    clock = Date.parse("2026-11-25T09:00:00Z");
    expect(await again.limits()).toEqual([
      { id: "7d", label: "7g", usedPct: 0 },
      { id: "model:Fable", label: "Fable", usedPct: 0 },
    ]);
    // A token without the profile scope reads nothing: no bars, and no new run at every look.
    answer = { rate_limits_available: false, rate_limits: null };
    const dir2 = await mkdtemp(join(tmpdir(), "rg-limits-"));
    const bare = new ClaudeSubscriptionProvider({
      token: "t",
      configDir: dir2,
      cwd: dir2,
      sdk,
      readPlan: true,
      now: () => clock,
    });
    const before = runs.length;
    expect(await bare.limits()).toEqual([]);
    expect(await bare.limits()).toEqual([]);
    expect(runs.length).toBe(before + 1);
  });

  it("a turn's truncated window never pulls the full reading back (3.15.12)", async () => {
    // Before the windows' resets (3.17.7: past them, a window shows 0% and the test read nothing).
    vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 14, 8) });
    onTestFinished(() => vi.useRealTimers());
    const dir = await mkdtemp(join(tmpdir(), "rg-coarse-"));
    const p = new ClaudeSubscriptionProvider({ token: "t", configDir: dir, cwd: dir });
    const reset = "2026-12-15T17:59:59.770136+00:00";
    // The turn's full reading (the plan's 4 for 3.5%), then its rate-limit event (0.03).
    p.engine.onLimits?.([{ id: "7d", label: "7g", usedPct: 4, resetsAt: reset }]);
    p.engine.onLimits?.(
      eventWindows({ unifiedWindows: { seven_day: { utilization: 0.03, resetsAt: 1797357600 } } }),
      true,
    );
    expect((await p.limits())[0]?.usedPct).toBe(4);
    // An event that says more wins, and so does one for a window that restarted.
    p.engine.onLimits?.([{ id: "7d", label: "7g", usedPct: 6, resetsAt: reset }], true);
    expect((await p.limits())[0]?.usedPct).toBe(6);
    p.engine.onLimits?.(
      [{ id: "7d", label: "7g", usedPct: 1, resetsAt: "2026-12-22T17:59:59Z" }],
      true,
    );
    expect((await p.limits())[0]?.usedPct).toBe(1);
    // Inside one window the use only grows: a lower truncated figure is kept out.
    p.engine.onLimits?.([{ id: "5h", label: "5h", usedPct: 10 }], true);
    p.engine.onLimits?.([{ id: "5h", label: "5h", usedPct: 9 }], true);
    expect((await p.limits()).find((w) => w.id === "5h")?.usedPct).toBe(10);
  });

  it("offers the catalog's models and those the engine says the plan has (3.5.4)", async () => {
    const { sdk } = fakeSdk("tools");
    const p = new ClaudeSubscriptionProvider({ token: "t", configDir: "/tmp/c", cwd: "/tmp", sdk });
    const before = await p.models();
    expect(before).toEqual([
      "claude-fable-5-2",
      "claude-opus-5-6",
      "claude-opus-5-5",
      "claude-sonnet-5-6",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
    ]);
    await p.engine.turn(turn().t);
    await new Promise((r) => setTimeout(r, 10));
    expect(await p.models()).toEqual([...before, "claude-nova-6"]);
    expect(p.modelInfo("claude-nova-6")).toMatchObject({ unconfirmed: true, name: "Nova 6" });
    expect(p.modelInfo("claude-fable-5-2")).toMatchObject({
      contextWindow: 1_000_000,
      name: "Claude Fable 5.2",
    });
  });

  it("gives two calls of one tool in the same instant two ids (no line left spinning)", async () => {
    const ids: string[] = [];
    const sdk: ClaudeSdk = {
      tool: (name, _d, _s, handler) => ({ name, handler }),
      createSdkMcpServer: (o) => o,
      query({ prompt, options }) {
        const server = (options.mcpServers as Record<string, { tools: Tool[] }>).redgiant;
        async function* run() {
          for await (const _ of prompt) break;
          // The engine calls the tools before its message reaches the loop, both at once.
          const bash = server?.tools.find((t) => t.name === "read_file");
          await Promise.all([bash?.handler({ path: "a" }, {}), bash?.handler({ path: "b" }, {})]);
          yield { type: "result", subtype: "success", session_id: "s", result: "done" };
        }
        return run() as ReturnType<ClaudeSdk["query"]>;
      },
    };
    const p = new ClaudeSubscriptionProvider({
      token: "t",
      configDir: "/tmp/c",
      cwd: "/tmp",
      sdk,
      now: () => 1000,
    });
    await p.engine.turn(
      turn({
        runTool: async (c) => {
          ids.push(c.callId);
          return { content: "x", isError: false };
        },
      }).t,
    );
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });
});

describe("messages in the middle of a turn (p3.15.13)", () => {
  const input = (it: { content?: unknown }) =>
    ((it.content as { type: string; text?: string }[]) ?? [])
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("");
  const assistant = (content: unknown[]) => ({
    type: "assistant",
    parent_tool_use_id: null,
    session_id: "s",
    message: { id: `m${Math.random()}`, usage: {}, model: "claude-opus-5-5", content },
  });
  const start = { type: "stream_event", event: { type: "message_start", message: { id: "x" } } };

  /** What the person wrote meanwhile, given once, as the session would claim it. */
  const waiting = (texts: string[], log: string[]) => {
    const queue = [...texts];
    return async () => {
      const text = queue.shift();
      if (text === undefined) return undefined;
      return {
        text,
        images: [{ type: "image" as const, mediaType: "image/png", data: "QUJD" }],
        taken: async () => {
          log.push(`taken ${text}`);
        },
        refused: () => {
          log.push(`refused ${text}`);
        },
      };
    };
  };

  it("pushes a message into the input after the tool, before its result goes back, and ends after the answer", async () => {
    const log: string[] = [];
    const seen: string[] = [];
    const sdk: ClaudeSdk = {
      tool: (name, _d, _s, handler) => ({ name, handler }),
      createSdkMcpServer: (o) => o,
      query({ prompt, options }) {
        const server = (options.mcpServers as Record<string, { tools: Tool[] }> | undefined)
          ?.redgiant;
        async function* run() {
          const it = prompt[Symbol.asyncIterator]();
          seen.push(input(((await it.next()).value as { message: object }).message));
          yield { type: "system", subtype: "init", session_id: "s" };
          yield assistant([
            { type: "tool_use", id: "t1", name: "mcp__redgiant__read_file", input: {} },
          ]);
          await server?.tools.find((x) => x.name === "read_file")?.handler({}, {});
          log.push("tool result back");
          const next = await it.next();
          seen.push(
            next.done
              ? "closed"
              : `${input((next.value as { message: object }).message)}|${JSON.stringify(
                  ((next.value as { message: { content: object[] } }).message
                    .content[1] as object) ?? null,
                )}`,
          );
          yield start;
          yield assistant([{ type: "text", text: "obeyed" }]);
          yield { type: "result", subtype: "success", session_id: "s", result: "done" };
          // The turn is over: the input must end.
          seen.push((await it.next()).done ? "input ended" : "input still open");
        }
        return run() as ReturnType<ClaudeSdk["query"]>;
      },
    };
    const p = new ClaudeSubscriptionProvider({ token: "x", configDir: "/tmp/c", cwd: "/tmp", sdk });
    const { t } = turn({
      runTool: async () => {
        log.push("tool ran");
        return { content: "hello", isError: false };
      },
      interject: waiting(["use b.txt instead"], log),
    });
    const r = await p.engine.turn(t);
    expect(r.stopReason).toBe("end_turn");
    expect(log).toEqual(["tool ran", "taken use b.txt instead", "tool result back"]);
    expect(seen[0]).toBe("What is in a.txt?");
    expect(seen[1]).toContain("use b.txt instead|");
    expect(seen[1]).toContain('"media_type":"image/png"');
    expect(seen[2]).toBe("input ended");
  });

  it("keeps reading after a result when a message was pushed after the last request began", async () => {
    const log: string[] = [];
    const seen: string[] = [];
    let results = 0;
    const sdk: ClaudeSdk = {
      tool: (name, _d, _s, handler) => ({ name, handler }),
      createSdkMcpServer: (o) => o,
      query({ prompt }) {
        async function* run() {
          const it = prompt[Symbol.asyncIterator]();
          await it.next();
          yield { type: "system", subtype: "init", session_id: "s" };
          // The model starts its last answer, then the engine's own tool ends: a step boundary
          // after the request began.
          yield start;
          yield assistant([{ type: "text", text: "first answer" }]);
          yield { type: "user", parent_tool_use_id: null, message: { role: "user", content: [] } };
          yield { type: "result", subtype: "success", session_id: "s", result: "first" };
          results++;
          const next = await it.next();
          seen.push(next.done ? "closed" : input((next.value as { message: object }).message));
          yield start;
          yield assistant([{ type: "text", text: "second answer" }]);
          yield { type: "result", subtype: "success", session_id: "s", result: "second" };
          results++;
        }
        return run() as ReturnType<ClaudeSdk["query"]>;
      },
    };
    const p = new ClaudeSubscriptionProvider({ token: "x", configDir: "/tmp/c", cwd: "/tmp", sdk });
    const { t, log: said } = turn({ interject: waiting(["and also c.txt"], log) });
    await p.engine.turn(t);
    expect(seen).toEqual(["and also c.txt"]);
    expect(results).toBe(2);
    expect(log).toEqual(["taken and also c.txt"]);
    expect(said.filter((l) => l.startsWith("message"))).toHaveLength(2);
  });

  it("gives the message back when the input is already closed", async () => {
    const log: string[] = [];
    const sdk: ClaudeSdk = {
      tool: (name, _d, _s, handler) => ({ name, handler }),
      createSdkMcpServer: (o) => o,
      query({ prompt }) {
        async function* run() {
          for await (const _ of prompt) break;
          yield { type: "result", subtype: "success", session_id: "s", result: "done" };
          yield { type: "user", parent_tool_use_id: null, message: { role: "user", content: [] } };
        }
        return run() as ReturnType<ClaudeSdk["query"]>;
      },
    };
    const p = new ClaudeSubscriptionProvider({ token: "x", configDir: "/tmp/c", cwd: "/tmp", sdk });
    const { t } = turn({ interject: waiting(["too late"], log) });
    await p.engine.turn(t);
    expect(log).toEqual(["refused too late"]);
  });
});

describe("one answer without tools (3.9.8: the person's classifier)", () => {
  function onceSdk(result: {
    subtype: string;
    is_error?: boolean;
    result?: string;
    usage?: Record<string, number>;
  }) {
    const asked: Record<string, unknown>[] = [];
    const prompts: unknown[] = [];
    const sdk: ClaudeSdk = {
      tool: (name, _d, _s, handler) => ({ name, handler }),
      createSdkMcpServer: (o) => o,
      query({ prompt, options }) {
        asked.push(options);
        async function* run() {
          for await (const m of prompt) prompts.push(m);
          yield { type: "system", subtype: "init", session_id: "s1" };
          yield {
            type: "assistant",
            parent_tool_use_id: null,
            session_id: "s1",
            message: {
              model: "claude-opus-5-5",
              content: [{ type: "text", text: '{"decision":"allow","reason":"ok"}' }],
              usage: { input_tokens: 10, output_tokens: 5 },
            },
          };
          yield { type: "result", session_id: "s1", ...result };
        }
        return run();
      },
    };
    return { sdk, asked, prompts };
  }
  const request = {
    model: "claude-opus-5-5",
    system: "You decide.",
    tools: [],
    messages: [{ role: "user" as const, parts: [{ type: "text" as const, text: "May it?" }] }],
  };

  it("counts the whole answer's tokens from the result, not the start of the message (3.14.4)", async () => {
    // On Coder the wiki counted 45 tokens for ten pages: an assistant message carries the usage of its start.
    const f = onceSdk({
      subtype: "success",
      usage: { input_tokens: 10, cache_read_input_tokens: 2000, output_tokens: 812 },
    });
    const p = new ClaudeSubscriptionProvider({ configDir: "/tmp/x", cwd: "/tmp", sdk: f.sdk });
    const events = [];
    for await (const e of p.stream(request)) events.push(e);
    const done = events.at(-1);
    if (done?.type !== "done") throw new Error("no answer");
    expect(done.completion.usage.outputTokens).toBe(812);
    expect(done.completion.usage.cachedReadTokens).toBe(2000);
  });

  it("answers through the engine with no tools at all", async () => {
    const f = onceSdk({ subtype: "success" });
    const p = new ClaudeSubscriptionProvider({ configDir: "/tmp/x", cwd: "/tmp", sdk: f.sdk });
    const events = [];
    for await (const e of p.stream(request)) events.push(e);
    const done = events.at(-1);
    expect(done?.type).toBe("done");
    if (done?.type !== "done") return;
    expect(done.completion.message.parts).toEqual([
      { type: "text", text: '{"decision":"allow","reason":"ok"}' },
    ]);
    expect(done.completion.provider).toBe("claude-subscription");
    expect(done.completion.usage.outputTokens).toBe(5);
    expect(f.asked[0]).toMatchObject({
      tools: [],
      allowedTools: [],
      maxTurns: 1,
      systemPrompt: "You decide.",
    });
    expect(f.asked[0]?.mcpServers).toBeUndefined();
    expect(JSON.stringify(f.prompts)).toContain("May it?");
  });

  it("an engine error is an error, never an answer", async () => {
    const f = onceSdk({ subtype: "success", is_error: true, result: "rate limited" });
    const p = new ClaudeSubscriptionProvider({ configDir: "/tmp/x", cwd: "/tmp", sdk: f.sdk });
    await expect(async () => {
      for await (const _ of p.stream(request));
    }).rejects.toThrow(/rate limited/);
  });

  it("a request with tools still never streams", async () => {
    const p = new ClaudeSubscriptionProvider({
      configDir: "/tmp/x",
      cwd: "/tmp",
      sdk: onceSdk({ subtype: "success" }).sdk,
    });
    await expect(async () => {
      for await (const _ of p.stream({
        ...request,
        tools: [{ name: "x", description: "x", inputSchema: {} }],
      }));
    }).rejects.toThrow(/runs through its engine/);
  });
});

describe("the warm engine (3.12, God's topics' router)", () => {
  it("starts the engine ahead, answers its one prompt with the router's instructions, then closes", async () => {
    const runs: { options: Record<string, unknown>; got?: string; at: number }[] = [];
    let clock = 0;
    const sdk: ClaudeSdk = {
      tool: (name, _d, _s, handler) => ({ name, handler }),
      createSdkMcpServer: (o) => o,
      query({ prompt, options }) {
        const run: { options: Record<string, unknown>; got?: string; at: number } = {
          options,
          at: clock,
        };
        runs.push(run);
        async function* out() {
          for await (const m of prompt) {
            const c = (m as { message: { content: { text: string }[] } }).message.content;
            run.got = c[0]?.text;
            break;
          }
          if (run.got === undefined) return;
          yield {
            type: "assistant",
            parent_tool_use_id: null,
            message: {
              model: "claude-haiku-4-5",
              content: [{ type: "text", text: '{"topic":"new","confidence":0.9}' }],
            },
          };
          yield { type: "result", subtype: "success", is_error: false, result: "" };
        }
        return out();
      },
    };
    const dir = await mkdtemp(join(tmpdir(), "rg-warm-"));
    const p = new ClaudeSubscriptionProvider({ token: "t", configDir: dir, cwd: dir, sdk });
    const warm = p.engine.prewarm({ model: "claude-haiku-4-5", system: "ROUTER" });
    // Started before anything is asked.
    await new Promise((r) => setTimeout(r, 0));
    expect(runs).toHaveLength(1);
    expect(runs[0]?.options).toMatchObject({
      systemPrompt: "ROUTER",
      maxTurns: 1,
      allowedTools: [],
    });
    clock = 15_000;
    expect(await warm.ask("<message>hi</message>")).toBe('{"topic":"new","confidence":0.9}');
    expect(runs[0]?.got).toBe("<message>hi</message>");
    warm.close();
    await expect(warm.ask("again")).rejects.toThrow(/closed/);
    // One closed before it was asked never sends anything.
    const idle = p.engine.prewarm({ model: "claude-haiku-4-5", system: "ROUTER" });
    idle.close();
    await new Promise((r) => setTimeout(r, 0));
    expect(runs[1]?.got).toBeUndefined();
  });
});
