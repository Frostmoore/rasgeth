// Claude on a flat subscription (G21.2), through Anthropic's own Claude Agent SDK: the official way to
// run Claude with a subscription's login (a token from `claude setup-token`). The SDK runs the model
// loop; its own tools are switched off and RedGiant's tools are offered as an in-process MCP server,
// so permissions, sandbox and the event log stay RedGiant's.
//
// This is the only file that knows the SDK. Its usage method is marked experimental: if it changes,
// only `limits` here needs fixing.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Engine, EngineTurn } from "@redgiant/agent";
import type { AssistantPart, MessageMetrics, ModelSpec } from "@redgiant/protocol";
import {
  anthropicModel,
  type Completion,
  type CompletionRequest,
  catalogModel,
  catalogModels,
  type ModelInfo,
  type Provider,
  ProviderError,
  type StreamEvent,
  type SubscriptionWindow,
} from "@redgiant/providers";
import { z } from "zod";
import { windowsBasics } from "./tools.js";

export const CLAUDE_SUBSCRIPTION = "claude-subscription";
const SERVER = "redgiant";
const PREFIX = `mcp__${SERVER}__`;

/** What the engine needs from the SDK; tests pass fakes, production passes the real module. */
export interface ClaudeSdk {
  query(o: { prompt: AsyncIterable<unknown>; options: Record<string, unknown> }): AsyncIterable<
    Record<string, unknown>
  > & {
    usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?(o?: {
      skipBehaviors?: boolean;
    }): Promise<unknown>;
    interrupt?(): Promise<void>;
    supportedModels?(): Promise<unknown>;
  };
  createSdkMcpServer(o: { name: string; tools: unknown[] }): unknown;
  tool(
    name: string,
    description: string,
    shape: Record<string, z.ZodType>,
    handler: (
      args: unknown,
      extra: unknown,
    ) => Promise<{
      content: (
        | { type: "text"; text: string }
        | { type: "image"; data: string; mimeType: string }
      )[];
      isError?: boolean;
    }>,
  ): unknown;
}

export interface ClaudeSubscriptionOptions {
  /** The subscription's long-lived token (`claude setup-token`). */
  token: string;
  /** Where the engine keeps its own state (sessions, settings), apart from the user's. */
  configDir: string;
  /** A directory the engine may call home (it touches no files: its tools are off). */
  cwd: string;
  sdk?: ClaudeSdk;
  /** Claude Code's program (found or downloaded, 2026-11-05); default the SDK's own. */
  executable?: string;
  now?: () => number;
  /**
   * The engine's own web search (2026-11-03) instead of RedGiant's `web_search`: Claude
   * searches with the subscription and cites its sources. Default on.
   */
  nativeWebSearch?: boolean;
  /**
   * The plan's limits read on their own when none is known or the last is old (3.9.8): an engine
   * started without a message answers the usage request (no model call). Off in tests that count
   * the engine's runs.
   */
  readPlan?: boolean;
  /** Where the last windows are kept, so a restart does not leave the header empty (3.9.8). */
  limitsFile?: string;
}

/** RedGiant's search tool, done by the engine itself when its own search is on. */
const OWN_SEARCH = "web_search";

const loadSdk = async (): Promise<ClaudeSdk> =>
  (await import("@anthropic-ai/claude-agent-sdk")) as unknown as ClaudeSdk;

/** RedGiant's JSON Schemas as the zod shapes the SDK asks for (it turns them back into JSON Schema). */
function shapeOf(schema: unknown): Record<string, z.ZodType> {
  try {
    const s = z.fromJSONSchema(schema as never) as unknown as { shape?: Record<string, z.ZodType> };
    return s.shape ?? {};
  } catch {
    return {};
  }
}

type Block = { type: string; [k: string]: unknown };

/** A message's usage as RedGiant's metrics (the window from the model's catalogue). */
function metricsOf(
  usage: Record<string, number> | undefined,
  model: string,
  started: number,
  now: number,
): MessageMetrics {
  const input = usage?.input_tokens ?? 0;
  const read = usage?.cache_read_input_tokens ?? 0;
  const write = usage?.cache_creation_input_tokens ?? 0;
  const out = usage?.output_tokens ?? 0;
  const window = anthropicModel(model)?.contextWindow ?? 200_000;
  return {
    startedAt: new Date(started).toISOString(),
    endedAt: new Date(now).toISOString(),
    inputTokens: input + read + write,
    cachedReadTokens: read,
    cacheWriteTokens: write,
    outputTokens: out,
    contextUsed: input + read + write + out,
    contextWindow: window,
    prefillMs: 0,
    decodeMs: 0,
    tokPerSec: 0,
    source: "server",
  };
}

/**
 * What the person writes while a turn runs, waiting to be read by the engine's input stream.
 * `push` says whether it was taken (false once closed: the caller keeps the message).
 */
class Inbox<T> {
  private items: T[] = [];
  private waiting: ((v: T | undefined) => void) | undefined;
  private done = false;
  push(v: T): boolean {
    if (this.done) return false;
    if (this.waiting) {
      const w = this.waiting;
      this.waiting = undefined;
      w(v);
    } else this.items.push(v);
    return true;
  }
  close() {
    this.done = true;
    this.waiting?.(undefined);
    this.waiting = undefined;
  }
  next(): Promise<T | undefined> {
    const v = this.items.shift();
    if (v !== undefined) return Promise.resolve(v);
    if (this.done) return Promise.resolve(undefined);
    return new Promise((ok) => {
      this.waiting = ok;
    });
  }
}

/** One SDK turn: prompt in, assistant messages out, RedGiant's tools in between. */
export class ClaudeEngine implements Engine {
  readonly id = CLAUDE_SUBSCRIPTION;
  /** Full model ids the engine said the plan offers (`supportedModels`), newest reading. */
  offered: string[] = [];
  readonly offeredInfo = new Map<string, { displayName?: string; supportsEffort?: boolean }>();
  private askedModels = false;
  /**
   * The plan's windows, as the turns report them (the provider shows them). `coarse`: a turn's
   * rate-limit event, whose utilisation comes truncated to whole percents (0.03 for 3.5%).
   */
  onLimits: ((w: SubscriptionWindow[], coarse?: boolean) => void) | undefined;
  constructor(private readonly o: ClaudeSubscriptionOptions) {}

  private env(): Record<string, string> {
    return {
      ...windowsBasics(),
      ...(process.env.PATH && { PATH: process.env.PATH }),
      ...(process.env.Path && !process.env.PATH && { PATH: process.env.Path }),
      HOME: this.o.configDir,
      USERPROFILE: this.o.configDir,
      CLAUDE_CONFIG_DIR: this.o.configDir,
      // Without a token the engine uses the login already in its folder (`claude login`).
      ...(this.o.token && { CLAUDE_CODE_OAUTH_TOKEN: this.o.token }),
      // No self-updates. (CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC is left out on purpose: with
      // it the engine loads ~36k tokens of tool definitions it would otherwise defer.)
      DISABLE_AUTOUPDATER: "1",
    };
  }

  /** The common options: no own tools, no settings files, only RedGiant's server. */
  options(model: ModelSpec, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      model: model.model,
      ...(model.effort && { effort: model.effort }),
      // The reasoning as a summary while it happens (2026-12-03): the engine's default is
      // «omitted», empty thinking pieces, and the page could only say «waiting for the first token».
      thinking: { type: "adaptive", display: "summarized" },
      // Only the engine's own web search among its tools (the rest are RedGiant's).
      tools: this.o.nativeWebSearch === false ? [] : ["WebSearch"],
      // No skills listing, no settings files: the agent is RedGiant's, not Claude Code's.
      skills: [],
      // Only RedGiant's MCP server: the account's claude.ai connectors would add tens of
      // thousands of tokens of tools to every call (they load in the background).
      strictMcpConfig: true,
      settingSources: [],
      cwd: this.o.cwd,
      env: this.env(),
      ...(this.o.executable && { pathToClaudeCodeExecutable: this.o.executable }),
      ...extra,
    };
  }

  /**
   * Once per run, the models the plan offers, as the engine itself lists them (3.5.4): asked of
   * the query already running, so it costs no model call. Aliases ("opus") count through the id
   * they resolve to; only full `claude-` ids are kept.
   */
  private learnModels(q: { supportedModels?(): Promise<unknown> }): void {
    if (this.askedModels || !q.supportedModels) return;
    this.askedModels = true;
    void Promise.race([
      q.supportedModels(),
      new Promise<undefined>((r) => setTimeout(() => r(undefined), 5000).unref?.()),
    ])
      .then((list) => {
        if (!Array.isArray(list)) return;
        const ids: string[] = [];
        for (const raw of list as {
          value?: unknown;
          resolvedModel?: unknown;
          displayName?: unknown;
          supportsEffort?: unknown;
        }[]) {
          const id = [raw.resolvedModel, raw.value].find(
            (v): v is string => typeof v === "string" && /^claude-[a-z0-9-]+$/.test(v),
          );
          if (!id || ids.includes(id)) continue;
          ids.push(id);
          this.offeredInfo.set(id, {
            ...(typeof raw.displayName === "string" && { displayName: raw.displayName }),
            ...(typeof raw.supportsEffort === "boolean" && { supportsEffort: raw.supportsEffort }),
          });
        }
        if (ids.length) this.offered = ids;
      })
      .catch(() => {});
  }

  /** The plan's full reading (5 hours, 7 days, per-model windows such as Fable), never waited for. */
  private readUsage(q: {
    usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?(o?: {
      skipBehaviors?: boolean;
    }): Promise<unknown>;
  }): void {
    const usage = q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?.({
      skipBehaviors: true,
    });
    if (!usage) return;
    void Promise.race([usage, new Promise((r) => setTimeout(r, 10_000).unref?.())])
      .then((u) => {
        const w = claudeWindows(u);
        if (w.length) this.onLimits?.(w);
      })
      .catch(() => {});
  }

  /**
   * The plan's windows read on their own (3.9.8): the engine started without a message (it makes
   * no model call) answers the usage request and is closed at once. Empty when the plan has no
   * readable limits (a `setup-token` token lacks the profile scope) or the engine does not answer.
   */
  async readPlan(timeoutMs = 15_000): Promise<SubscriptionWindow[]> {
    const sdk = this.o.sdk ?? (await loadSdk());
    const abort = new AbortController();
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    // The engine's input: nothing, until it is closed.
    // biome-ignore lint/correctness/useYield: the engine's input stays empty until it is closed
    async function* idle(): AsyncIterable<unknown> {
      await gate;
    }
    try {
      const { model: _none, ...options } = this.options(
        { provider: CLAUDE_SUBSCRIPTION, model: "" },
        { abortController: abort, permissionMode: "dontAsk" },
      );
      const q = sdk.query({ prompt: idle(), options });
      const usage = q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?.({
        skipBehaviors: true,
      });
      if (!usage) return [];
      let timer: ReturnType<typeof setTimeout> | undefined;
      const u = await Promise.race([
        usage,
        new Promise<undefined>((r) => {
          timer = setTimeout(() => r(undefined), timeoutMs);
          timer.unref?.();
        }),
      ]).finally(() => clearTimeout(timer));
      return claudeWindows(u);
    } catch {
      return [];
    } finally {
      release();
      abort.abort();
    }
  }

  async turn(
    t: EngineTurn,
  ): Promise<{ resume: string; stopReason: "end_turn" | "aborted" | "tools_added" }> {
    const sdk = this.o.sdk ?? (await loadSdk());
    const now = this.o.now ?? Date.now;
    // The SDK's tool calls reach our handlers without their tool_use id: each call takes the
    // oldest announced id with that name (the assistant message always comes first).
    const pending = new Map<string, string[]>();
    let calls = 0;
    // Ids already given to a call: announced later, they are not handed out again.
    const used = new Set<string>();
    const native = this.o.nativeWebSearch !== false;
    const offered = native ? t.tools.filter((d) => d.name !== OWN_SEARCH) : t.tools;
    // An answer of the model is recorded once it is whole (3.14.4): its pieces (one engine message per block) wait
    // until the model's call ends, so the message carries the call's real usage (the engine's assistant messages
    // carry the usage of the call's start: an output of a token or two). Always before a tool of it runs.
    let flush: () => Promise<void> = async () => {};
    const tools = offered.map((d) =>
      sdk.tool(d.name, d.description, shapeOf(d.inputSchema), async (args, extra) => {
        // The call's own id when the engine passes it along; otherwise the oldest announced one
        // with that name; otherwise a unique one, even for two calls in the same millisecond
        // (sharing an id, the first line would never show its result).
        const own = (extra as { _meta?: Record<string, unknown> } | undefined)?._meta?.[
          "claudecode/toolUseId"
        ];
        const announced = pending.get(d.name);
        if (typeof own === "string" && announced?.includes(own))
          announced.splice(announced.indexOf(own), 1);
        const callId =
          (typeof own === "string" && own) ||
          announced?.shift() ||
          `call_${d.name}_${now()}_${++calls}`;
        used.add(callId);
        await flush();
        const r = await t.runTool({ callId, name: d.name, input: args });
        // The step boundary (p3.15.13): what the person wrote meanwhile goes into the input before
        // this result goes back, so the model's next request reads it.
        await pull();
        return {
          content: [
            { type: "text", text: r.content },
            ...(r.images ?? []).map((im) => ({
              type: "image" as const,
              data: im.data,
              mimeType: im.mediaType,
            })),
          ],
          ...(r.isError && { isError: true }),
        };
      }),
    );
    const user = {
      type: "user",
      parent_tool_use_id: null,
      message: {
        role: "user",
        content: [
          { type: "text", text: t.text },
          ...t.images.map((im) => ({
            type: "image",
            source: { type: "base64", media_type: im.mediaType, data: im.data },
          })),
        ],
      },
    };
    // The prompt stays open for the turn only when the person's messages can join it (p3.15.13): it
    // yields the first message, then whatever `pull` pushes, and ends when the turn is over.
    // Without that channel it ends at once, as before (kept open the engine switches to its
    // interactive mode and loads ~44k more tokens of context on every call).
    const inbox = new Inbox<unknown>();
    async function* prompt() {
      yield user;
      if (!t.interject) return;
      for (;;) {
        const next = await inbox.next();
        if (next === undefined) return;
        yield next;
      }
    }
    // Messages pushed that no model request has read yet: a request that began before the push
    // cannot have seen them, so a `result` while any is unread is not the end of the turn.
    let unread = 0;
    let boundary: Promise<void> = Promise.resolve();
    const pull = (): Promise<void> => {
      if (!t.interject || stoppedForTools || t.toolsAdded?.() || t.signal?.aborted) return boundary;
      const ask = t.interject;
      boundary = boundary.then(async () => {
        const m = await ask();
        if (!m) return;
        const sent = inbox.push({
          type: "user",
          parent_tool_use_id: null,
          message: {
            role: "user",
            content: [
              { type: "text", text: m.text },
              ...m.images.map((im) => ({
                type: "image",
                source: { type: "base64", media_type: im.mediaType, data: im.data },
              })),
            ],
          },
        });
        if (!sent) return m.refused();
        unread++;
        await m.taken();
      });
      boundary = boundary.catch(() => {});
      return boundary;
    };
    const abort = new AbortController();
    const stop = () => abort.abort();
    t.signal?.addEventListener("abort", stop, { once: true });
    let session = t.resume ?? "";
    let started = now();
    let stopReason: "end_turn" | "aborted" | "tools_added" = "end_turn";
    type Held = {
      id: string;
      parts: AssistantPart[];
      usage: Record<string, number>;
      model?: string;
    };
    let held: Held | undefined;
    let streaming: string | undefined;
    let anon = 0;
    const final = new Map<string, Record<string, number>>();
    flush = async () => {
      if (!held) return;
      const h = held;
      held = undefined;
      if (h.parts.length === 0) return;
      const usage = { ...h.usage, ...(final.get(h.id) ?? {}) };
      final.delete(h.id);
      await t.onMessage({
        parts: h.parts,
        metrics: metricsOf(usage, t.model.model, started, now()),
        stopReason: h.parts.some((p) => p.type === "tool_call") ? "tool_use" : "end_turn",
        model: h.model ?? t.model.model,
      });
      started = now();
    };
    // Tools joined in this turn (3.9.8): the engine's list is fixed for its run, so it stops right
    // after these results (its PostToolUse hook ends the loop before the next model call) and the
    // session starts the next turn with the whole list.
    let stoppedForTools = false;
    const afterTool = async () => {
      if (!t.toolsAdded?.()) return { continue: true };
      stoppedForTools = true;
      return { continue: false, stopReason: "Tools joined: the turn goes on with them." };
    };
    try {
      const q = sdk.query({
        prompt: prompt(),
        options: this.options(t.model, {
          systemPrompt: t.system,
          mcpServers: { [SERVER]: sdk.createSdkMcpServer({ name: SERVER, tools }) },
          allowedTools: [
            ...offered.map((d) => `${PREFIX}${d.name}`),
            ...(native ? ["WebSearch"] : []),
          ],
          // Only RedGiant's tools are allowed, and RedGiant asks its own permissions inside
          // each of them; anything else the engine would refuse without asking.
          permissionMode: "dontAsk",
          hooks: { PostToolUse: [{ hooks: [afterTool] }] },
          // Always: every piece of the answer tells the session the engine is alive (3.5.4).
          includePartialMessages: true,
          abortController: abort,
          ...(t.resume && { resume: t.resume }),
        }),
      });
      this.learnModels(q);
      let askedUsage = false;
      for await (const m of q) {
        t.alive?.();
        // The plan's windows (5 hours, 7 days, per model) once per turn, asked as soon as the engine
        // runs (3.9.8): asked at the end, the engine was already closing and never answered, so the
        // header stayed empty. No model call: the engine reads the plan's usage page.
        if (!askedUsage && m.type === "system") {
          askedUsage = true;
          this.readUsage(q);
        }
        if (typeof m.session_id === "string") session = m.session_id;
        // The engine summarised its own context (Claude Agent SDK "compact_boundary").
        if (m.type === "system" && (m as { subtype?: string }).subtype === "compact_boundary") {
          const meta = (m as { compact_metadata?: { trigger?: string; pre_tokens?: number } })
            .compact_metadata;
          t.onCompaction?.({ trigger: meta?.trigger ?? "auto", preTokens: meta?.pre_tokens });
        }
        if (m.type === "stream_event") {
          const e = m.event as {
            type?: string;
            delta?: { type?: string; text?: string; thinking?: string };
            content_block?: { type?: string };
            message?: { id?: string };
            usage?: Record<string, number>;
          };
          if (e.type === "message_start") unread = 0;
          if (e.type === "message_start" && e.message?.id) streaming = e.message.id;
          if (e.type === "message_delta" && e.usage && streaming)
            final.set(streaming, { ...(final.get(streaming) ?? {}), ...e.usage });
          if (e.type === "message_stop" && held && held.id === streaming) await flush();
          // A reasoning block starts: the page says «reasoning» from now, before its first words.
          if (e.type === "content_block_start" && e.content_block?.type === "thinking")
            t.live?.({ type: "thinking_delta", text: "" });
          if (e.type === "content_block_delta" && e.delta?.type === "text_delta" && e.delta.text)
            t.live?.({ type: "text_delta", text: e.delta.text });
          if (
            e.type === "content_block_delta" &&
            e.delta?.type === "thinking_delta" &&
            e.delta.thinking
          )
            t.live?.({ type: "thinking_delta", text: e.delta.thinking });
          continue;
        }
        if (m.type === "assistant" && m.parent_tool_use_id === null) {
          const msg = m.message as {
            content?: Block[];
            usage?: Record<string, number>;
            model?: string;
            stop_reason?: string;
          };
          const parts: AssistantPart[] = [];
          for (const b of msg.content ?? []) {
            if (b.type === "text" && typeof b.text === "string" && b.text)
              parts.push({ type: "text", text: b.text });
            else if (b.type === "thinking" && typeof b.thinking === "string" && b.thinking)
              parts.push({ type: "thinking", text: b.thinking });
            else if (b.type === "tool_use" && typeof b.name === "string") {
              const name = b.name.startsWith(PREFIX) ? b.name.slice(PREFIX.length) : b.name;
              const callId = String(b.id);
              if (!used.has(callId)) pending.set(name, [...(pending.get(name) ?? []), callId]);
              parts.push({
                type: "tool_call",
                callId,
                name,
                input: b.input,
                rawInput: JSON.stringify(b.input ?? {}),
              });
            }
          }
          const id = (msg as { id?: string }).id ?? `anon-${++anon}`;
          if (held && held.id !== id) await flush();
          held ??= {
            id,
            parts: [],
            usage: msg.usage ?? {},
            ...(msg.model && { model: msg.model }),
          };
          held.parts.push(...parts);
          continue;
        }
        // Anything else of the engine after an answer (its tools' results, the end): the answer is whole.
        if (m.type === "user" || m.type === "result") await flush();
        // A tool result of the engine's own tools: also a step boundary.
        if (m.type === "user") await pull();
        if (m.type === "rate_limit_event") {
          const w = eventWindows(m.rate_limit_info);
          if (w.length) this.onLimits?.(w, true);
          continue;
        }
        if (m.type === "result") {
          // A message may have been pushed while the model wrote its last answer: the engine reads
          // it next and ends with another result. Never end the turn with one unread.
          await boundary;
          if (unread > 0 && !stoppedForTools && !abort.signal.aborted && m.is_error !== true)
            continue;
          inbox.close();
          if (m.subtype !== "success" && !stoppedForTools) {
            const why = Array.isArray(m.errors)
              ? (m.errors as string[]).join("; ")
              : String(m.subtype);
            if (abort.signal.aborted) stopReason = "aborted";
            else throw new ProviderError(`Claude subscription: ${why}`, false);
          }
          if (m.is_error === true && typeof m.result === "string" && !stoppedForTools) {
            const text = m.result;
            throw new ProviderError(
              `Claude subscription: ${text}`,
              false,
              /401|authentication|invalid.*token|oauth|logged in|\/login/i.test(text)
                ? { status: 401 }
                : {},
            );
          }
        }
      }
      await flush();
    } catch (err) {
      if (abort.signal.aborted) {
        stopReason = "aborted";
        // What the model had said before the stop is kept, as it was when every piece was recorded at once.
        await flush().catch(() => {});
      } else throw err;
    } finally {
      t.signal?.removeEventListener("abort", stop);
      inbox.close();
    }
    if (stoppedForTools && stopReason === "end_turn") stopReason = "tools_added";
    return { resume: session, stopReason };
  }

  /**
   * One answer without tools, outside any session (3.9.8): the person's classifier and the other
   * side requests. Without it every classifier decision on a Claude subscription was a "no" (the
   * subscription had no way to answer but a session's turn). The conversation goes as one prompt.
   */
  async once(req: CompletionRequest, signal?: AbortSignal): Promise<Completion> {
    const sdk = this.o.sdk ?? (await loadSdk());
    const now = this.o.now ?? Date.now;
    const started = now();
    const text = req.messages
      .map((m) => {
        const words = (m.parts as { type: string; text?: string }[])
          .flatMap((p) => (p.type === "text" && p.text ? [p.text] : []))
          .join("\n");
        return req.messages.length > 1
          ? `${m.role === "user" ? "User" : "Assistant"}: ${words}`
          : words;
      })
      .join("\n\n");
    async function* prompt() {
      yield {
        type: "user",
        parent_tool_use_id: null,
        message: { role: "user", content: [{ type: "text", text }] },
      };
    }
    const abort = new AbortController();
    const stop = () => abort.abort();
    signal?.addEventListener("abort", stop, { once: true });
    const model = { model: req.model, ...(req.effort && { effort: req.effort }) } as ModelSpec;
    let got: { answer: string; usage: Record<string, number> | undefined; model: string };
    try {
      const q = sdk.query({
        prompt: prompt(),
        options: this.options(model, {
          systemPrompt: req.system,
          tools: [],
          allowedTools: [],
          permissionMode: "dontAsk",
          maxTurns: 1,
          abortController: abort,
        }),
      });
      got = await this.collect(q, req.model);
    } finally {
      signal?.removeEventListener("abort", stop);
    }
    const { answer, usage, model: used } = got;
    const metrics = metricsOf(usage, used, started, now());
    return {
      message: { role: "assistant", parts: answer ? [{ type: "text", text: answer }] : [] },
      stopReason: "end_turn",
      usage: {
        inputTokens: usage?.input_tokens ?? 0,
        cachedReadTokens: usage?.cache_read_input_tokens ?? 0,
        cacheWriteTokens: usage?.cache_creation_input_tokens ?? 0,
        outputTokens: usage?.output_tokens ?? 0,
      },
      metrics,
      model: used,
      provider: CLAUDE_SUBSCRIPTION,
    };
  }

  /** One answer without tools read from the engine: its text, usage and model; errors thrown. */
  private async collect(
    q: AsyncIterable<Record<string, unknown>>,
    model: string,
  ): Promise<{ answer: string; usage: Record<string, number> | undefined; model: string }> {
    let answer = "";
    let usage: Record<string, number> | undefined;
    let used = model;
    for await (const m of q) {
      if (m.type === "assistant" && m.parent_tool_use_id === null) {
        const msg = m.message as {
          content?: Block[];
          usage?: Record<string, number>;
          model?: string;
        };
        for (const b of msg.content ?? [])
          if (b.type === "text" && typeof b.text === "string") answer += b.text;
        usage = msg.usage ?? usage;
        used = msg.model ?? used;
      }
      if (m.type === "rate_limit_event") {
        const w = eventWindows(m.rate_limit_info);
        if (w.length) this.onLimits?.(w, true);
      }
      // The whole call's usage is on the result (3.14.4): an assistant message carries the usage of its start, with
      // an output of a token or two (the wiki on Coder counted 45 tokens for ten pages).
      if (m.type === "result" && m.usage && typeof m.usage === "object")
        usage = { ...(usage ?? {}), ...(m.usage as Record<string, number>) };
      if (m.type === "result" && (m.subtype !== "success" || m.is_error === true)) {
        const why =
          typeof m.result === "string" && m.result
            ? m.result
            : Array.isArray(m.errors)
              ? (m.errors as string[]).join("; ")
              : String(m.subtype);
        throw new ProviderError(`Claude subscription: ${why}`, false);
      }
    }
    return { answer, usage, model: used };
  }

  /**
   * An engine started ahead of its one prompt (3.12, God's topics' warm router): the process starts
   * now with the fixed instructions and waits; `ask` gives it the message and reads one answer
   * without tools, with none of the start-up wait (~15 s cold). Used once, then closed.
   */
  prewarm(req: { model: string; system: string; effort?: string }): {
    ask(text: string, signal?: AbortSignal): Promise<string>;
    close(): void;
  } {
    const abort = new AbortController();
    let give: (text: string | undefined) => void = () => {};
    const input = new Promise<string | undefined>((r) => {
      give = r;
    });
    async function* prompt(): AsyncIterable<unknown> {
      const text = await input;
      if (text === undefined) return;
      yield {
        type: "user",
        parent_tool_use_id: null,
        message: { role: "user", content: [{ type: "text", text }] },
      };
    }
    const model = { model: req.model, ...(req.effort && { effort: req.effort }) } as ModelSpec;
    const started = (async () => {
      const sdk = this.o.sdk ?? (await loadSdk());
      return sdk.query({
        prompt: prompt(),
        options: this.options(model, {
          systemPrompt: req.system,
          tools: [],
          allowedTools: [],
          permissionMode: "dontAsk",
          maxTurns: 1,
          abortController: abort,
        }),
      });
    })();
    started.catch(() => {});
    let closed = false;
    return {
      ask: async (text, signal) => {
        if (closed)
          throw new ProviderError("Claude subscription: the warm engine was closed", true);
        const stop = () => abort.abort();
        signal?.addEventListener("abort", stop, { once: true });
        try {
          const q = await started;
          give(text);
          return (await this.collect(q, req.model)).answer;
        } finally {
          signal?.removeEventListener("abort", stop);
        }
      },
      close: () => {
        if (closed) return;
        closed = true;
        give(undefined);
        abort.abort();
      },
    };
  }
}

/** The SDK's window names as ours. */
const EVENT_WINDOWS: Record<string, [string, string]> = {
  five_hour: ["5h", "5h"],
  seven_day: ["7d", "7g"],
};

/**
 * A `rate_limit_event`'s windows (utilisation as a fraction or a percentage, reset in seconds).
 * The SDK sends one window per event (`rateLimitType`, `utilization`, `resetsAt`: 3.9.8, on Coder
 * the header stayed empty because only the older `unifiedWindows` form was read); both are read.
 */
export function eventWindows(info: unknown): SubscriptionWindow[] {
  const flat = info as
    | { rateLimitType?: string; utilization?: number; resetsAt?: number }
    | undefined;
  const named = flat?.rateLimitType ? EVENT_WINDOWS[flat.rateLimitType] : undefined;
  if (named && typeof flat?.utilization === "number") {
    const [id, label] = named;
    const pct = flat.utilization <= 1 ? flat.utilization * 100 : flat.utilization;
    return [
      {
        id,
        label,
        usedPct: Math.round(pct),
        ...(flat.resetsAt && {
          resetsAt: new Date(flat.resetsAt * (flat.resetsAt < 1e12 ? 1000 : 1)).toISOString(),
        }),
      },
    ];
  }
  const u = (
    info as
      | { unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number }> }
      | undefined
  )?.unifiedWindows;
  const out: SubscriptionWindow[] = [];
  for (const [key, id, label] of [
    ["five_hour", "5h", "5h"],
    ["seven_day", "7d", "7g"],
  ] as const) {
    const w = u?.[key];
    if (typeof w?.utilization !== "number") continue;
    const pct = w.utilization <= 1 ? w.utilization * 100 : w.utilization;
    out.push({
      id,
      label,
      usedPct: Math.round(pct),
      ...(w.resetsAt && {
        resetsAt: new Date(w.resetsAt * (w.resetsAt < 1e12 ? 1000 : 1)).toISOString(),
      }),
    });
  }
  return out;
}

/** The SDK's usage answer as windows (5 hours, 7 days, and per-model ones like Fable). */
export function claudeWindows(r: unknown): SubscriptionWindow[] {
  const rl = (r as { rate_limits?: Record<string, unknown> | null } | undefined)?.rate_limits ?? {};
  type W = { utilization?: number | null; resets_at?: string | null; display_name?: string };
  const out: SubscriptionWindow[] = [];
  const add = (id: string, label: string, w: W | null | undefined) => {
    if (typeof w?.utilization === "number")
      out.push({
        id,
        label,
        usedPct: Math.round(w.utilization),
        ...(w.resets_at && { resetsAt: w.resets_at }),
      });
  };
  add("5h", "5h", rl.five_hour as W | undefined);
  add("7d", "7g", rl.seven_day as W | undefined);
  for (const m of (rl.model_scoped as W[] | null | undefined) ?? [])
    if (m.display_name) add(`model:${m.display_name}`, m.display_name, m);
  return out;
}

/**
 * A reading older than this is read again when someone looks (3.9.8; every 2 minutes since
 * 3.12.3, every minute since 3.15.12, so the header follows the plan: the usage request makes no
 * model call). The pages and the app look this often while open; one reading is shared by all.
 */
export const STALE_MS = 60_000;
/** After a reading that gave nothing, the next try waits this long (also between failures). */
const RETRY_MS = 60_000;
/** How long the first look waits for a reading on its own. */
const FIRST_WAIT_MS = 2500;

/**
 * The provider RedGiant sees: models to pick, their windows, the engine, the plan's limits.
 * It has no `stream`: sessions on it always go through the engine.
 */
export class ClaudeSubscriptionProvider implements Provider {
  readonly id = CLAUDE_SUBSCRIPTION;
  readonly engine: ClaudeEngine;
  private readonly now: () => number;
  /** When the windows were last reported (a turn or a reading); 0: never. */
  private at = 0;
  /** When a reading on its own was last tried, and the one running. */
  private tried = 0;
  private reading: Promise<void> | undefined;
  private readonly loaded: Promise<void>;

  constructor(private readonly o: ClaudeSubscriptionOptions) {
    this.now = o.now ?? Date.now;
    this.engine = new ClaudeEngine(o);
    this.engine.onLimits = (w, coarse) => this.merge(w, coarse);
    this.loaded = this.load();
  }

  /** The windows the last run of the server knew (3.9.8): shown until a newer report. */
  private async load(): Promise<void> {
    if (!this.o.limitsFile) return;
    try {
      const kept = JSON.parse(await readFile(this.o.limitsFile, "utf8")) as {
        at?: number;
        windows?: SubscriptionWindow[];
      };
      if (!Array.isArray(kept.windows) || this.windows.length) return;
      this.windows = kept.windows.filter(
        (w) => typeof w?.id === "string" && typeof w.label === "string",
      );
      this.at = typeof kept.at === "number" ? kept.at : 0;
    } catch {
      // Nothing kept yet.
    }
  }

  private async save(): Promise<void> {
    const file = this.o.limitsFile;
    if (!file) return;
    try {
      await mkdir(dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      await writeFile(tmp, JSON.stringify({ at: this.at, windows: this.windows }));
      await rename(tmp, file);
    } catch {
      // Only a convenience for the next start.
    }
  }

  /**
   * The models to offer (3.5.4): the catalog's current generation, and the models the engine
   * itself says the plan has (`supportedModels`, read during a turn, no extra call) that the
   * catalog does not know yet ("data to be confirmed"). Without a turn yet, the catalog's.
   */
  async models(): Promise<string[]> {
    const current = catalogModels("anthropic")
      .filter(([, m]) => m.status === "current" && m.subscription !== false)
      .map(([id]) => id);
    // Unknown to the catalog, or known but API-only so far: offered as soon as the engine says the plan has it.
    const extra = this.engine.offered.filter((id) => {
      const known = catalogModel("anthropic", id);
      return (!known || known.subscription === false) && !current.includes(id);
    });
    return [...current, ...extra];
  }

  modelInfo(model: string): ModelInfo {
    const e = anthropicModel(model);
    const seen = this.engine.offeredInfo.get(model);
    return {
      id: model,
      contextWindow: e?.contextWindow ?? 200_000,
      maxOutputTokens: e?.maxOutputTokens ?? 64_000,
      supportsEffort: e?.supportsEffort ?? seen?.supportsEffort ?? true,
      ...((e?.name ?? seen?.displayName) && { name: e?.name ?? seen?.displayName }),
      ...(!e && { unconfirmed: true }),
      ...(e?.isNew && { isNew: true }),
    };
  }

  /**
   * Sessions run through the engine (`turn`); a request without tools (the classifier, a title)
   * gets one answer from it (3.9.8). A request with tools never streams here.
   */
  async *stream(req: CompletionRequest, signal?: AbortSignal): AsyncIterable<StreamEvent> {
    if (req.tools.length > 0)
      throw new ProviderError(
        "A Claude subscription runs through its engine, not as a stream",
        false,
      );
    const completion = await this.engine.once(req, signal);
    for (const p of completion.message.parts)
      if (p.type === "text") yield { type: "text_delta", text: p.text };
    yield { type: "done", completion };
  }

  private windows: SubscriptionWindow[] = [];

  /** When the windows were last read (ISO), for the header's tooltip; undefined: never. */
  readAt(): string | undefined {
    return this.at > 0 ? new Date(this.at).toISOString() : undefined;
  }

  /**
   * The plan's limits: what the turns report (their rate-limit events and the usage reading), and,
   * with `readPlan`, a reading on its own when none is known or the last is older than
   * {@link STALE_MS} (3.9.8: after a restart the header stayed empty until God's next turn). The
   * answer never waits long for it: the first one waits at most {@link FIRST_WAIT_MS}, the others
   * get the windows known and the next look gets the new ones. A window past its reset shows 0%.
   */
  async limits(): Promise<SubscriptionWindow[]> {
    await this.loaded;
    const now = this.now();
    if (
      this.o.readPlan &&
      !this.reading &&
      now - this.at > STALE_MS &&
      now - this.tried > RETRY_MS
    ) {
      this.tried = now;
      this.reading = this.engine
        .readPlan()
        .then((w) => {
          if (w.length) this.merge(w);
        })
        .finally(() => {
          this.reading = undefined;
        });
    }
    if (!this.windows.length && this.reading) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        this.reading,
        new Promise<void>((r) => {
          timer = setTimeout(r, FIRST_WAIT_MS);
          timer.unref?.();
        }),
      ]).finally(() => clearTimeout(timer));
    }
    return this.windows.map((w) => {
      if (!w.resetsAt || Date.parse(w.resetsAt) > now) return w;
      const { resetsAt: _past, ...rest } = w;
      return { ...rest, usedPct: 0 };
    });
  }

  /**
   * A turn's rate-limit event (`coarse`) is truncated (0.03 for 3.5%) and came after the turn's own
   * full reading, so it used to pull the header back a point on every turn (3.15.12: 3% beside the
   * plan's 4%). It replaces a window only when it says more, or the window restarted.
   */
  private merge(fresh: SubscriptionWindow[], coarse = false): void {
    const byId = new Map(this.windows.map((w) => [w.id, w]));
    for (const w of fresh) {
      const old = byId.get(w.id);
      if (coarse && old && !coarseWins(old, w)) continue;
      byId.set(w.id, w);
    }
    const order = (id: string) => (id === "5h" ? 0 : id === "7d" ? 1 : 2);
    this.windows = [...byId.values()].sort((a, b) => order(a.id) - order(b.id));
    this.at = this.now();
    void this.save();
  }
}

/** A turn's truncated window replaces a known one only when it says more or the window restarted. */
export function coarseWins(known: SubscriptionWindow, coarse: SubscriptionWindow): boolean {
  if ((coarse.usedPct ?? 0) > (known.usedPct ?? 0)) return true;
  const was = known.resetsAt ? Date.parse(known.resetsAt) : Number.NaN;
  const is = coarse.resetsAt ? Date.parse(coarse.resetsAt) : Number.NaN;
  return Number.isFinite(is) && (!Number.isFinite(was) || is - was > 60 * 60_000);
}
