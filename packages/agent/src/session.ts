import { randomUUID } from "node:crypto";
import type { EventStore } from "@redgiant/events";
import {
  ASIDE_NOTE,
  type ChatMessage,
  type EventBody,
  type ImagePart,
  LOCAL_OWNER_ID,
  MAX_NOTES,
  type MessageMetrics,
  type MessageQuote,
  type ModelSpec,
  notedText,
  PRODUCT_NAME,
  quotedText,
  type StopReason,
  UNATTENDED_MAX_TURNS,
  type UserPart,
} from "@redgiant/protocol";
import {
  type Completion,
  type CompletionRequest,
  complete,
  costUsd,
  ENGINE_STALL,
  ProviderError,
  type ProviderRegistry,
  ProviderStalledError,
  STALL_RETRY_DELAYS_MS,
  StallWatch,
  type StreamEvent,
  stallLog,
  streamWithFallback,
  type ToolDef,
} from "@redgiant/providers";
import { z } from "zod";
import { catchUpBlock } from "./catch-up.js";
import {
  COMPACTION_PROMPT,
  keepFrom,
  summaryText,
  trimResult,
  withoutReasoning,
} from "./compaction.js";
import {
  type Engine,
  type EngineTurn,
  NATIVE_TOOL,
  type NativeKind,
  type NativeMade,
  nativeCallId,
} from "./engine.js";
import { sessionLog } from "./forks.js";
import type { Hooks, StopNote, ToolCallInfo } from "./hooks.js";
import { hydrateMessages, lightenHistory } from "./image-memory.js";
import { type HistoryEntry, rebuildHistory, summaryMessage } from "./rebuild.js";
import { repairJson } from "./repair.js";
import { TodoWatch } from "./todos.js";
import { canonicalTools, type Tool, type ToolContext, type ToolOutput } from "./tools.js";

export interface PermissionDecision {
  allow: boolean;
  reason?: string;
}

/** Told to an engine whose earlier try was cancelled after it had started working (3.5.4). */
/** Told to an engine whose turn stopped where tools joined (3.9.8): they are callable now. */
export const toolsReadyText = (names: readonly string[]) =>
  `[${PRODUCT_NAME}: the tools you switched on are ready now (${names.join(", ")}). Go on with the work where you were.]`;
const STALL_GO_ON = `[${PRODUCT_NAME}: the provider stopped answering and your request was cancelled. Go on from where you were; the tool results you already have are real.]`;

/** A message the person sent while the agent worked (see `AgentSessionOptions.interject`). */
export interface Interjected {
  text: string;
  images?: ImagePart[];
  quotes?: MessageQuote[];
  /** Who sent it, when not the person (an agent's task report, 3.5.7). */
  from?: string;
  /** A task's report (3.5.7): an open list of steps rides with it, as in `send`. */
  taskReport?: boolean;
  /** Sent through an artifact's or a widget's button (3.5.9). */
  via?: "artifact" | "voice";
  /** «Send anyway» on the secret warning (2026-11-19). */
  secretOk?: boolean;
  /** Where it looks like a secret nobody asked about (2026-12-14). */
  flagged?: SecretFlag[];
}

export interface SecretFlag {
  kind: "key" | "password" | "code" | "card" | "iban" | "export";
  start: number;
  end: number;
}

/** Messages claimed for an engine (p3.15.13): settled once, one way or the other. */
export interface InterjectClaim {
  items: Interjected[];
  delivered(): void;
  refused(): void;
}

export interface AgentSessionOptions {
  /**
   * Messages the person sent while the agent worked (2026-11-05): taken after each round of
   * tools and given to the model with the results, as Claude Code does.
   */
  interject?: () => Interjected[];
  /**
   * The same messages for an engine that runs its own loop (p3.15.13), taken in two steps: the
   * messages leave the line when claimed, and stay the engine's until it says whether it took
   * them. `delivered` makes them part of the turn (the person's words are heard, the waiting
   * sends are answered with the turn); `refused` puts them back at the head of the line, as if
   * never claimed, so the end-of-turn path sends them as a turn of their own. Never recorded
   * before the engine has them.
   */
  interjectClaim?: () => InterjectClaim | undefined;
  /**
   * Tools that only read (2026-11-05, as the Claude Agent SDK does): consecutive calls of these
   * run together; every other call runs alone, in the order the model gave.
   */
  readOnlyTools?: ReadonlySet<string>;
  /**
   * After the person stops the turn, how long a tool still running may take to end (p3.4.0,
   * default 10 s). Past it the call is answered as cancelled and the turn ends: a tool that
   * never comes back (a command whose output something keeps open) must not hold the
   * conversation, and the messages waiting after it, forever.
   */
  stopGraceMs?: number;
  store: EventStore;
  providers: ProviderRegistry;
  model: ModelSpec;
  /** Stable system prompt: part of the cached prefix, never changes within a session. */
  system: string;
  tools: Tool[];
  sessionId: string;
  ownerId?: string;
  projectId?: string | null;
  agentId?: string | null;
  hooks?: Hooks;
  /** Asked before every tool run, after hooks. Default: allow (the hierarchy plugs in here). */
  permission?: (call: ToolCallInfo, ctx: ToolContext) => Promise<PermissionDecision>;
  /**
   * Past this fraction of the window after a turn, the summary is made ahead of time, in the
   * background (default 0.8, as VS Code).
   */
  compactAt?: number;
  /** Past this fraction before a model call, the summary is made at once (default 0.9). */
  emergencyAt?: number;
  /**
   * Share of the window the recent turns kept word for word may take (default 0.25). Local
   * models want less: every kept token is computed again once.
   */
  keepRatio?: number;
  /** Tool results longer than this are cut as they enter the history (default 100,000). */
  maxResultChars?: number;
  /** The most an engine joining the conversation is told of it, in characters (p3.15.12; default 40 000). */
  catchUpChars?: number | undefined;
  /**
   * «Intanto» on a subscription's engine (p3.17.2): the model to ask instead when the engine
   * cannot answer a one-shot question (the person's cheapest API model, if they have one).
   */
  asideFallback?: (() => Promise<ModelSpec | undefined> | ModelSpec | undefined) | undefined;
  /** Reading back one's own conversation (default on; Demi-God only relays, RD8). */
  historyTool?: boolean;
  /**
   * Tools the person switched off, already left out of `tools` (G34.5): recorded when the
   * session starts, so a resumed one keeps the same set (the cached prefix does not move).
   */
  toolsOff?: readonly string[];
  /** Skills the person switched off, already left out of the index: recorded like `toolsOff`. */
  skillsOff?: readonly string[];
  /** Tools off by default (3.9.4), also left out of `tools`: recorded like `toolsOff`. */
  toolsDeferred?: readonly string[];
  /**
   * The tools left out of `tools` (switched off by the person, or off by default): declared to
   * the model as deferred, callable only once `addTools` switched them on (3.9.4).
   */
  aside?: readonly Tool[];
  /**
   * What the model's engine makes by itself in this conversation (2026-11-19, `image`…): recorded
   * at the start and told to the engine at every turn.
   */
  native?: readonly string[];
  /**
   * The engine made something with its own tool (2026-11-19): saved in the workspace and sent to
   * the person by the caller; the result is recorded as our tool's would be.
   */
  nativeMade?: (m: NativeMade, ctx: ToolContext) => Promise<{ ok: boolean; output: string }>;
  /** A summary is being made in the foreground (the chat says so) or done. */
  onCompacting?: (busy: boolean) => void;
  /**
   * Maximum model calls per `send`; null: no limit. A function is read at each `send`, with
   * whether the person started it (`send`'s `person`), so the person's setting applies to the
   * next message of a live session. Default (3.5.6): none in a turn the person started,
   * `UNATTENDED_MAX_TURNS` in any other.
   */
  maxTurns?: number | ((origin: { person: boolean }) => number | null);
  maxTokens?: number;
  /** Scheduling priority on shared local engines; set from the agent kind. */
  priority?: number;
  /** Scope of saved KV caches on local engines (normally the project). */
  cacheScope?: string;
  /** Live, non-persisted stream (text and thinking deltas) for connected clients. */
  live?: (event: StreamEvent) => void;
  /** Every completion, including summaries; budgets and counters plug in here. */
  onCompletion?: (completion: Completion, costUsd: number) => Promise<void> | void;
  /**
   * Asked before every model call, summaries included; budgets plug in here. A refusal
   * ends `send` with stopReason "budget".
   */
  beforeModelCall?: () => Promise<ModelGate>;
  /**
   * A model call failed before any output (2026-12-05): another model to try the same call on, or
   * undefined to let the turn fail. The session then goes on with it; the server records why.
   */
  onModelFailure?: (err: unknown, failed: ModelSpec) => Promise<ModelSpec | undefined>;
  /**
   * A flat subscription's own agent runs the turns (G21); the tools stay these. A function is read
   * at every `send` (3.9.8): the provider's engine comes up after the server started (its program
   * found or downloaded) and is made again when the person signs in anew.
   */
  engine?: Engine | (() => Engine | undefined);
  /**
   * The model runs only through an engine (a flat subscription, 3.9.8): never as a stream. A send
   * that finds no engine waits for it up to `waitMs` (default 3 minutes), then fails saying why.
   */
  engineOnly?: {
    name: string;
    waitMs?: number;
    /** Whether the provider is there: there without an engine, it streams (a stand-in). */
    present?: () => boolean;
  };
  /** Pauses before trying a silent engine again (3.5.4); tests make them short. */
  stallDelaysMs?: readonly number[];
}

/** The answer of `beforeModelCall`; `rule` names the person's rule that refused it. */
export interface ModelGate {
  allow: boolean;
  reason?: string;
  rule?: { id?: string; name: string; reason: string };
}

export interface SendResult {
  stopReason: StopReason | "max_turns" | "budget";
  /** Why the loop stopped early (budget), when it did. */
  reason?: string;
  /** The person's rule that stopped the turn, when one did (also written to the log). */
  rule?: { id?: string; name: string; reason: string };
  turns: number;
  lastCompletion?: Completion;
}

/** A provider saying the request does not fit in the model's window. */
const contextFull = (err: unknown) =>
  err instanceof ProviderError &&
  /context|too (long|many tokens)|maximum.*tokens|prompt is too long|exceeds/i.test(err.message);

/** Reads back the summarised part of one's own conversation (G24.14): nothing is ever lost. */
function historyTool(store: EventStore, sessionId: string): Tool {
  return {
    def: {
      name: "conversation_history",
      description:
        "Read earlier parts of this conversation exactly as they were, also those replaced by a summary: by event numbers (from_seq, to_seq) or by searching words (query).",
      inputSchema: {
        type: "object",
        properties: {
          from_seq: { type: "integer" },
          to_seq: { type: "integer" },
          query: { type: "string" },
        },
      },
    },
    schema: z.object({
      from_seq: z.number().int().optional(),
      to_seq: z.number().int().optional(),
      query: z.string().optional(),
    }),
    async run(i: { from_seq?: number; to_seq?: number; query?: string }) {
      const words = i.query?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
      const lines: string[] = [];
      for (const e of await sessionLog(store, sessionId)) {
        if (i.from_seq !== undefined && e.seq < i.from_seq) continue;
        if (i.to_seq !== undefined && e.seq > i.to_seq) continue;
        if (!e.payload) continue;
        const text =
          e.type === "message.user"
            ? `user: ${quotedText(e.payload.text, e.payload.quotes, e.payload.notes)}`
            : e.type === "message.assistant"
              ? `assistant: ${e.payload.parts
                  .map((p) =>
                    p.type === "text"
                      ? p.text
                      : p.type === "tool_call"
                        ? `[${p.name} ${JSON.stringify(p.input ?? null)}]`
                        : "",
                  )
                  .join(" ")}`
              : e.type === "tool.result"
                ? `result${e.payload.ok ? "" : " (error)"}: ${e.payload.output}`
                : e.type === "compaction"
                  ? `[summary made here, replacing ${e.payload.fromSeq}–${e.payload.toSeq}]`
                  : "";
        if (!text) continue;
        const lower = text.toLowerCase();
        if (words.length && !words.every((w) => lower.includes(w))) continue;
        // A search shows the words found with what is around them, not a whole long output.
        const at = words.length ? lower.indexOf(words[0] as string) : -1;
        const shown =
          at >= 0 && text.length > 600
            ? `${at > 200 ? "…" : ""}${text.slice(Math.max(0, at - 200), at + 300)}…`
            : text;
        lines.push(`#${e.seq} ${shown}`);
      }
      const out = lines.join("\n");
      if (!out) return "Nothing matches.";
      return out.length > 20_000
        ? `${out.slice(0, 20_000)}\n[… more: narrow it with from_seq/to_seq or a query]`
        : out;
    },
  } as Tool;
}

/**
 * One agent conversation. Every step is appended to the event log first; the in-memory
 * history is only a cache of what the log says, and `resume` rebuilds it from the log.
 */
/** A side question as recorded, with where and when (G36.24). */
export type AsideResult = Extract<EventBody, { type: "aside" }>["payload"] & {
  seq: number;
  at: string;
};

/**
 * A provider's own copy of a message with the arguments of some calls replaced (Anthropic's
 * `tool_use`, the Responses API's `function_call`). Content in a shape this does not know is
 * dropped: the provider then builds the message from its parts.
 */
function hideNative(
  native: Completion["message"]["native"],
  shown: ReadonlyMap<string, unknown>,
): Completion["message"]["native"] {
  if (!native) return native;
  if (!Array.isArray(native.content)) return undefined;
  const content = (native.content as Record<string, unknown>[]).map((item) => {
    const id =
      item.type === "tool_use" ? item.id : item.type === "function_call" ? item.call_id : undefined;
    if (typeof id !== "string" || !shown.has(id)) return item;
    const input = shown.get(id) ?? {};
    return item.type === "tool_use"
      ? { ...item, input }
      : { ...item, arguments: JSON.stringify(input) };
  });
  return { ...native, content };
}

const answerOf = (c: Completion) =>
  c.message.parts
    .flatMap((p) => (p.type === "text" ? [p.text] : []))
    .join("")
    .trim();

/**
 * The messages of a side question (G36.24): the conversation as it is now, unchanged, and the
 * question at its end. A turn in the middle of its tools has calls without results yet: they get
 * a placeholder, or the request would not be valid; the person's last message, if unanswered,
 * takes the question as one more part.
 */
export function asideMessages(history: readonly ChatMessage[], question: string): ChatMessage[] {
  const ask: UserPart = { type: "text", text: `${ASIDE_NOTE}\n\n${question}` };
  const last = history.at(-1);
  if (!last) return [{ role: "user", parts: [ask] }];
  if (last.role === "user")
    return [...history.slice(0, -1), { ...last, parts: [...(last.parts as UserPart[]), ask] }];
  const open = last.parts.flatMap((p) => (p.type === "tool_call" ? [p.callId] : []));
  return [
    ...history,
    {
      role: "user",
      parts: [
        ...open.map(
          (callId): UserPart => ({
            type: "tool_result",
            callId,
            content: "[Still running: the result is not in yet.]",
          }),
        ),
        ask,
      ],
    },
  ];
}

/** The hooks a turn on an engine hands the engine (the rest of `EngineTurn` is the session's own). */
type EngineHooks = Pick<
  EngineTurn,
  | "onMessage"
  | "runTool"
  | "toolsAdded"
  | "interject"
  | "onCompaction"
  | "onExternalTool"
  | "onExternalResult"
  | "onNativeStart"
  | "onNativeMade"
>;

/** An engine saying its own conversation is not there any more (Codex, the Claude Agent SDK). */
export function engineLost(err: unknown): boolean {
  const m = err instanceof Error ? err.message : String(err);
  return /no rollout found for thread id|no conversation found with session id/i.test(m);
}

/** After this many identical calls with identical results in a row, the result says so. */
const REPEAT_NOTE_AFTER = 3;

export class AgentSession {
  private history: HistoryEntry[] = [];
  /** Metrics of the latest model call since the last compaction; drives auto-compaction. */
  private lastMetrics: MessageMetrics | undefined;
  private tools: Tool[];
  /** Declared but not loaded (3.9.4): the tools left aside, sorted by name. */
  private readonly shelved: Tool[];
  /** Tools switched on while the conversation runs, in the order they came (after `tools`). */
  private added: Tool[] = [];
  /** The tools that joined because an MCP server was connected meanwhile (p3.20.7), by name. */
  private readonly mcpJoined = new Set<string>();
  private readonly ctx: ToolContext;
  /** Each engine's own conversation id (G21; per engine since p3.15.12), from the log. */
  private engineIds = new Map<string, string>();
  /** The last message of the history each engine has read in its own turns (p3.15.12). */
  private engineCovered = new Map<string, number>();
  /** A summary being made ahead of time, after a turn (G24.14). */
  private background: Promise<void> | undefined;
  /** The previous call's prompt, for noticing a cache that was lost (G24.14c). */
  private prevPrompt = 0;
  /** This provider has read from its cache in this session: a miss means something. */
  private sawCache = false;
  /** The agent's list of steps and the calls since it changed (3.5.6), rebuilt from the log. */
  private todos = new TodoWatch();

  constructor(private readonly o: AgentSessionOptions) {
    this.tools = canonicalTools(
      o.historyTool === false ? o.tools : [...o.tools, historyTool(o.store, o.sessionId)],
    );
    this.shelved = canonicalTools([...(o.aside ?? [])]);
    this.ctx = {
      ownerId: o.ownerId ?? LOCAL_OWNER_ID,
      projectId: o.projectId ?? null,
      agentId: o.agentId ?? null,
      sessionId: o.sessionId,
    };
  }

  /** Starts a new session: records it and runs the SessionStart hooks. */
  static async start(options: AgentSessionOptions): Promise<AgentSession> {
    const s = new AgentSession(options);
    await s.record({
      type: "session.started",
      payload: {
        sessionId: options.sessionId,
        system: options.system,
        tools: s.tools.map((t) => t.def.name),
        ...(options.toolsOff?.length && { toolsOff: [...options.toolsOff] }),
        ...(options.skillsOff?.length && { skillsOff: [...options.skillsOff] }),
        ...(options.toolsDeferred?.length && { toolsDeferred: [...options.toolsDeferred] }),
        ...(options.native && { native: [...options.native] }),
      },
    });
    for (const h of options.hooks?.sessionStart ?? []) await h(s.ctx);
    return s;
  }

  /**
   * A session that records nothing (2026-11-05): what a new conversation of this agent would send,
   * so its start (system and tools) can be computed ahead. Never sent to; never in the log.
   */
  static preview(options: AgentSessionOptions): AgentSession {
    return new AgentSession(options);
  }

  /** Reopens an existing session from the event log. */
  static async resume(options: AgentSessionOptions): Promise<AgentSession> {
    // A conversation that goes on from another one (G36.23) has the origin's start and history.
    // Pictures stay out of memory (p3.20.9): old inline ones move to the blob store (the log is not
    // rewritten), and the history holds references; the bytes are put back right before a request.
    const events = await options.store.lightenImages(
      await sessionLog(options.store, options.sessionId),
    );
    // The system prompt the conversation started with, never the one rebuilt now (2026-11-05:
    // notes or skills changed meanwhile altered the cached prefix when a session was reloaded).
    const started = events.find((e) => e.type === "session.started" && e.payload);
    const system =
      started?.type === "session.started" && started.payload ? started.payload.system : undefined;
    const s = new AgentSession(system !== undefined ? { ...options, system } : options);
    s.history = rebuildHistory(events, { maxResultChars: s.maxResultChars });
    s.todos = TodoWatch.fromEvents(events);
    for (const e of events) {
      if (e.type === "compaction" || e.type === "compaction.undone") s.lastMetrics = undefined;
      if (e.type === "message.assistant" && e.payload) s.lastMetrics = e.payload.metrics;
      // Tools switched on in the conversation, in the same order (3.9.4); before 3.9.4 (no `by`)
      // they joined the sorted set, as they did then.
      if (e.type === "session.tools_added" && e.payload) {
        s.switchedOn(e.payload.tools, !e.payload.by);
        if (e.payload.by === "mcp") for (const n of e.payload.tools) s.mcpJoined.add(n);
      }
      // An engine's own conversation belongs to the session that had it, not to its forks.
      if (e.payload && e.sessionId === options.sessionId) {
        if (e.type === "engine.session") s.engineIds.set(e.payload.engine, e.payload.id);
        if (e.type === "engine.lost") {
          s.engineIds.delete(e.payload.engine);
          s.engineCovered.delete(e.payload.engine);
        }
        if (e.type === "message.assistant")
          s.engineCovered.set(e.payload.engine ?? e.payload.provider, e.seq);
      }
    }
    return s;
  }

  private get maxResultChars(): number {
    return this.o.maxResultChars ?? 100_000;
  }

  /**
   * Tools switched on while the conversation runs (G36.15; 3.9.4): recorded first, then part of
   * every later request, after the ones it started with. Returns the names the tool result must
   * surface (`refs`): a provider with deferred loading reads them there and its cached prefix stays
   * the same; another gets them at the end of its tool list (the prefix changes once, here).
   */
  async addTools(
    tools: Tool[],
    payload: {
      entry: string;
      why: string;
      scope: "session" | "agent";
      by?: "agent" | "person" | "god" | "mcp";
    },
  ): Promise<string[]> {
    const fresh = tools.filter((t) => !this.callable.some((x) => x.def.name === t.def.name));
    if (fresh.length === 0) return [];
    const names = fresh.map((t) => t.def.name).sort();
    await this.record({
      type: "session.tools_added",
      payload: {
        tools: names,
        ...payload,
        by: payload.by ?? "person",
        ...(fresh.every((t) => this.shelved.includes(t)) && { deferred: true }),
      },
    });
    this.switchedOn(names, false, fresh);
    if (payload.by === "mcp") for (const n of names) this.mcpJoined.add(n);
    return names;
  }

  /** Moves tools into the callable set: at the end, or (`sorted`, before 3.9.4) into the base. */
  private switchedOn(names: readonly string[], sorted: boolean, given: readonly Tool[] = []) {
    const pick = names.flatMap((n) => {
      if (this.callable.some((t) => t.def.name === n)) return [];
      const t = this.shelved.find((x) => x.def.name === n) ?? given.find((x) => x.def.name === n);
      return t ? [t] : [];
    });
    if (sorted) this.tools = canonicalTools([...this.tools, ...pick]);
    else this.added.push(...canonicalTools(pick));
  }

  /** What the model may call: the tools it started with, then those switched on, in order. */
  private get callable(): Tool[] {
    return [...this.tools, ...this.added];
  }

  /** The tools as the model receives them, in order (the tools page weighs them, G34.5). */
  get toolDefs(): Tool["def"][] {
    return this.callable.map((t) => t.def);
  }

  /**
   * The tool list of a request (3.9.4): the loaded tools, then every tool left aside declared as
   * deferred (sorted, the same for the whole conversation). A tool switched on stays deferred while
   * a result in the history names it; after a summary dropped that result it is loaded again.
   */
  private requestTools(messages: readonly ChatMessage[]): ToolDef[] {
    const named = new Set(
      messages.flatMap((m) =>
        m.role === "user"
          ? m.parts.flatMap((p) => (p.type === "tool_result" ? (p.refs ?? []) : []))
          : [],
      ),
    );
    const loaded = [...this.tools, ...this.added.filter((t) => !named.has(t.def.name))];
    const deferred = this.shelved.filter((t) => !loaded.includes(t));
    return [...loaded.map((t) => t.def), ...deferred.map((t) => ({ ...t.def, deferred: true }))];
  }

  get messages(): ChatMessage[] {
    return this.history.map((h) => h.message);
  }

  /** A rule that refused the turn says so in the conversation (never a silent stop). */
  private async ruleStopped(gate: ModelGate) {
    if (!gate.rule) return;
    await this.record({
      type: "rule.stopped",
      payload: {
        ...(gate.rule.id && { ruleId: gate.rule.id }),
        ruleName: gate.rule.name,
        reason: gate.rule.reason,
      },
    });
  }

  private async record(body: EventBody) {
    return this.o.store.append({
      ownerId: this.ctx.ownerId,
      projectId: this.ctx.projectId,
      agentId: this.ctx.agentId,
      sessionId: this.ctx.sessionId,
      body,
    });
  }

  private request() {
    const messages = this.messages;
    return {
      system: this.o.system,
      tools: this.requestTools(messages),
      messages,
      ...(this.o.maxTokens !== undefined && { maxTokens: this.o.maxTokens }),
      cacheKey: this.ctx.sessionId,
      ...(this.o.priority !== undefined && { priority: this.o.priority }),
      ...(this.o.cacheScope !== undefined && { cacheScope: this.o.cacheScope }),
    };
  }

  /**
   * A call that appends to the previous one should find that one's prompt in the cache. When it
   * finds less than half of it (and the provider does cache), something changed the prefix:
   * recorded, so the chat can say so. A summary in between resets the expectation.
   */
  private async watchCache(c: Completion): Promise<void> {
    const u = c.usage;
    if (u.cachedReadTokens > 0) this.sawCache = true;
    if (this.sawCache && this.prevPrompt > 2048 && u.cachedReadTokens < 0.5 * this.prevPrompt)
      await this.record({
        type: "cache.missed",
        payload: { expected: this.prevPrompt, cached: u.cachedReadTokens, provider: c.provider },
      });
    this.prevPrompt = u.inputTokens;
  }

  private async priced(c: Completion): Promise<number> {
    const usd = costUsd(c.usage, this.o.providers.get(c.provider).modelInfo(c.model).pricing);
    // Awaited: the next turn's budget check must see this spend.
    await this.o.onCompletion?.(c, usd);
    return usd;
  }

  /** A model the catalog does not know (3.5.4): its cost is not known, not zero. */
  private unpriced(c: Completion): boolean {
    const info = this.o.providers.get(c.provider).modelInfo(c.model);
    return info.unconfirmed === true && !info.pricing;
  }

  /** Whether an engine runs this conversation's turns (now or once it comes up). */
  private get onEngine(): boolean {
    return this.o.engine !== undefined || this.o.engineOnly !== undefined;
  }

  /**
   * The engine for this send (3.9.8): the provider's current one. A conversation that runs only
   * through an engine waits for it while it comes up (after a restart its program is found or
   * downloaded first), then fails saying so: it never falls back to a stream the provider lacks.
   */
  private async engineNow(signal?: AbortSignal): Promise<Engine | undefined> {
    const read = () => (typeof this.o.engine === "function" ? this.o.engine() : this.o.engine);
    let engine = read();
    const only = this.o.engineOnly;
    if (engine || !only || only.present?.()) return engine;
    const end = Date.now() + (only.waitMs ?? 180_000);
    while (!engine && !only.present?.() && Date.now() < end && !signal?.aborted) {
      await new Promise((r) => setTimeout(r, Math.min(500, Math.max(1, end - Date.now()))));
      engine = read();
    }
    if (engine || only.present?.()) return engine;
    if (signal?.aborted) throw new ProviderError("Stopped", false);
    throw new ProviderError(
      `The ${only.name} is not ready yet: its program is still starting after the server's start, or it is not signed in. Send the message again in a minute.`,
      false,
    );
  }

  /** The step limit of one `send`, read when it starts (Infinity: none). */
  private turnLimit(person: boolean): number {
    const m = this.o.maxTurns;
    const v = typeof m === "function" ? m({ person }) : m;
    if (v === null) return Number.POSITIVE_INFINITY;
    return v ?? (person ? Number.POSITIVE_INFINITY : UNATTENDED_MAX_TURNS);
  }

  /** Sends a user message and runs the model/tool loop until the model stops. */
  async send(
    text: string,
    signal?: AbortSignal,
    extra: {
      images?: ImagePart[];
      from?: string;
      quotes?: MessageQuote[];
      /** RedGiant's lines after the text (G37.1): files changed while the agent was away. */
      notes?: string[];
      /** The report of a task this agent handed over (3.5.6): an open list of steps is shown again. */
      taskReport?: boolean;
      /** The person started this turn (3.5.6): it has no step limit unless they set one. */
      person?: boolean;
      /** Sent through an artifact's or a widget's button (3.5.9). */
      via?: "artifact" | "voice";
      /** «Send anyway» on the secret warning (2026-11-19): recorded with the message. */
      secretOk?: boolean;
      /** Where the words look like a secret the client did not ask about: recorded after the message. */
      flagged?: SecretFlag[];
      /** Moved here from another topic of God (3.12): recorded with the message. */
      movedFrom?: { sessionId: string; seq: number };
    } = {},
  ): Promise<SendResult> {
    const ctx = { ...this.ctx, signal };
    const images = extra.images ?? [];
    const quotes = extra.quotes ?? [];
    const notes = [...(extra.notes ?? [])];
    if (extra.taskReport && this.todos.open && notes.length < MAX_NOTES) {
      notes.push(this.todos.text("report"));
      this.todos.reminded();
    }
    // What the model reads: the quoted passages first, each with its reply (G36.22).
    const said = quotedText(text, quotes, notes);
    // An engine's turn needs the engine: it may still be coming up after a restart (3.9.8).
    const engine = await this.engineNow(signal);
    // A summary made after the last turn is applied first: the message lands after it.
    await this.background;
    const first = await this.record({
      type: "message.user",
      payload: {
        text,
        ...(images.length > 0 && { images }),
        ...(extra.from && { from: extra.from }),
        ...(quotes.length > 0 && { quotes }),
        ...(notes.length > 0 && { notes }),
        ...(extra.via && { via: extra.via }),
        ...(extra.secretOk && { secretOk: true }),
        ...(extra.movedFrom && { movedFrom: extra.movedFrom }),
      },
    });
    if (extra.flagged?.length)
      await this.record({
        type: "secret.flagged",
        payload: { targetSeq: first.seq, spans: extra.flagged },
      });
    this.history.push({
      message: { role: "user", parts: [{ type: "text", text: said }, ...images] },
      firstSeq: first.seq,
    });

    const limit = this.turnLimit(extra.person === true);
    if (engine) return this.sendToEngine(engine, said, images, ctx, limit, first.seq);

    let last: Completion | undefined;
    // Calls cut by the output limit, answered with an error and retried (at most twice).
    let cutCalls = 0;
    for (let turn = 1; turn <= limit; turn++) {
      const gate = await this.o.beforeModelCall?.();
      if (gate && !gate.allow) {
        await this.ruleStopped(gate);
        return {
          stopReason: "budget",
          turns: turn - 1,
          ...(gate.reason && { reason: gate.reason }),
          ...(gate.rule && { rule: gate.rule }),
          ...(last && { lastCompletion: last }),
        };
      }
      const m = this.lastMetrics;
      // The window is nearly full in the middle of the work: summarise everything now.
      if (m && m.contextUsed >= (this.o.emergencyAt ?? 0.9) * m.contextWindow)
        await this.compactNow({ reason: "emergency", signal });
      let completion: Completion;
      try {
        completion = await this.callModel(signal);
      } catch (err) {
        // The provider says it does not fit: summarise and try once more.
        if (!contextFull(err)) throw err;
        await this.compactNow({ reason: "emergency", signal });
        completion = await this.callModel(signal);
      }
      last = completion;
      this.lastMetrics = completion.metrics;
      await this.watchCache(completion);
      const event = await this.record({
        type: "message.assistant",
        payload: {
          parts: completion.message.parts,
          ...(completion.message.native !== undefined && { native: completion.message.native }),
          stopReason: completion.stopReason,
          ...(completion.stopDetails && { stopDetails: completion.stopDetails }),
          provider: completion.provider,
          model: completion.model,
          metrics: completion.metrics,
          costUsd: await this.priced(completion),
          ...(this.unpriced(completion) && { costUnknown: true }),
        },
      });
      this.history.push({
        message: {
          role: "assistant",
          parts: completion.message.parts,
          native: completion.message.native,
        },
        firstSeq: event.seq,
      });

      switch (completion.stopReason) {
        case "tool_use":
          await this.runTools(completion, ctx);
          continue;
        case "pause":
          continue;
        case "end_turn": {
          const more = await this.stopHooks(completion, ctx);
          if (more === undefined) {
            this.compactAhead();
            return { stopReason: "end_turn", turns: turn, lastCompletion: completion };
          }
          const e = await this.recordStopNote(more);
          this.history.push({
            message: { role: "user", parts: [{ type: "text", text: stopText(more) }] },
            firstSeq: e.seq,
          });
          continue;
        }
        default: {
          // Cut by the output limit in the middle of a tool call (a long write_file): the call
          // gets an error result, so the conversation stays valid, and the model tries again in
          // smaller steps. Twice at most in a row.
          const cut = completion.message.parts.some((p) => p.type === "tool_call");
          if (completion.stopReason === "max_tokens" && cut && cutCalls < 2) {
            cutCalls++;
            await this.failCalls(
              completion,
              "Your output reached its length limit before this call was complete, so it did not run. Make a smaller step: for example write the file in parts, or edit it instead of rewriting it.",
            );
            continue;
          }
          return { stopReason: completion.stopReason, turns: turn, lastCompletion: completion };
        }
      }
    }
    // Out of steps in the middle of the work: one more call, same request, to say where it is.
    if (last?.stopReason === "tool_use" && !signal?.aborted) {
      const gate = await this.o.beforeModelCall?.();
      if (!gate || gate.allow) last = (await this.closingSummary(signal)) ?? last;
    }
    return {
      stopReason: "max_turns",
      turns: limit,
      ...(last && { lastCompletion: last }),
    };
  }

  /**
   * The step limit is reached: the model writes what is done and what is left, so the person
   * can say "go on". Same tools and system (the cache holds); a call it still makes is answered
   * with an error, not run.
   */
  private async closingSummary(signal: AbortSignal | undefined): Promise<Completion | undefined> {
    const text = `[${PRODUCT_NAME}: you reached the limit of steps for one message. Do not call any more tools. In a few lines, tell the person what you did, what is left, and what you would do next: they can tell you to go on.]`;
    // It joins the last results' message, as the person's own words in the middle of work do.
    const results = this.history.at(-1)?.message;
    if (results?.role !== "user") return undefined;
    await this.record({ type: "message.user", payload: { text, steer: true, from: "redgiant" } });
    results.parts.push({ type: "text", text });
    try {
      const completion = await this.callModel(signal);
      this.lastMetrics = completion.metrics;
      const event = await this.record({
        type: "message.assistant",
        payload: {
          parts: completion.message.parts,
          ...(completion.message.native !== undefined && { native: completion.message.native }),
          stopReason: completion.stopReason,
          provider: completion.provider,
          model: completion.model,
          metrics: completion.metrics,
          costUsd: await this.priced(completion),
          ...(this.unpriced(completion) && { costUnknown: true }),
          // The page offers «Continue» under it (3.5.6); the model never sees this mark.
          stepLimit: true,
        },
      });
      this.history.push({
        message: {
          role: "assistant",
          parts: completion.message.parts,
          native: completion.message.native,
        },
        firstSeq: event.seq,
      });
      if (completion.message.parts.some((p) => p.type === "tool_call"))
        await this.failCalls(
          completion,
          "Not run: the limit of steps for this message is reached.",
        );
      return completion;
    } catch {
      return undefined;
    }
  }

  /** The engine's native calls already logged (one `tool.call` each, at their start or end). */
  private readonly nativeCalls = new Set<string>();

  /** Logs an engine's own making as our tool's call, once (2026-11-19). */
  private async nativeCall(
    engine: string,
    m: { id: string; kind: NativeKind; prompt?: string | undefined },
  ): Promise<void> {
    if (this.nativeCalls.has(m.id)) return;
    this.nativeCalls.add(m.id);
    await this.record({
      type: "tool.call",
      payload: {
        callId: nativeCallId(m.id),
        tool: NATIVE_TOOL[m.kind],
        input: { ...(m.prompt && { prompt: m.prompt }), by: engine },
      },
    });
  }

  /**
   * A turn on an external engine (G21): the engine runs the model, RedGiant runs and logs the
   * tools. Stop hooks still apply: their reminder is the next turn's message.
   */
  private async sendToEngine(
    engine: Engine,
    text: string,
    images: ImagePart[],
    ctx: ToolContext,
    limit: number,
    before: number,
  ): Promise<SendResult> {
    let message = text;
    let pictures = images;
    // An MCP server connected while the conversation was open (p3.20.7): an engine that took its
    // tools when its own conversation started (Codex) cannot call them there. Its conversation is
    // left and a new one starts with every tool, the history carried over as for a model switch.
    const had = this.engineIds.get(engine.id);
    if (had && this.mcpJoined.size > 0 && engine.addable?.(had, [...this.mcpJoined]) === false) {
      this.engineIds.delete(engine.id);
      this.engineCovered.delete(engine.id);
    }
    // What this engine has not read yet goes before the person's message, once (p3.15.12).
    const intro = await this.engineCatchUp(engine, before);
    if (intro) message = intro + message;
    for (let turn = 1; turn <= limit; turn++) {
      const gate = await this.o.beforeModelCall?.();
      if (gate && !gate.allow) {
        await this.ruleStopped(gate);
        return {
          stopReason: "budget",
          turns: turn - 1,
          ...(gate.reason && { reason: gate.reason }),
          ...(gate.rule && { rule: gate.rule }),
        };
      }
      // Tools switched on by a call of this engine turn (3.9.8): the engine's list is its own.
      let joined: string[] = [];
      const hooks = (watch: StallWatch, said: () => void): EngineHooks => ({
        toolsAdded: () => joined.length > 0,
        interject: this.engineInterject(engine),
        onCompaction: (info) =>
          void this.record({
            type: "engine.compacted",
            payload: {
              engine: engine.id,
              trigger: info.trigger,
              ...(info.preTokens !== undefined && { preTokens: info.preTokens }),
            },
          }).catch(() => {}),
        onMessage: async (rawMessage) => {
          watch.touch();
          said();
          const m = {
            ...rawMessage,
            parts: rawMessage.parts.map((p) =>
              p.type === "tool_call" && this.redacts(p.name)
                ? { ...p, input: this.shownInput(p.name, p.input), rawInput: "" }
                : p,
            ),
          };
          this.lastMetrics = m.metrics;
          const e = await this.record({
            type: "message.assistant",
            payload: {
              parts: m.parts,
              stopReason: m.stopReason,
              provider: this.o.model.provider,
              engine: engine.id,
              model: m.model,
              metrics: m.metrics,
              // A flat subscription: nothing is paid per token.
              costUsd: 0,
            },
          });
          this.history.push({ message: { role: "assistant", parts: m.parts }, firstSeq: e.seq });
          this.engineCovered.set(engine.id, e.seq);
        },
        onExternalTool: async (call) => {
          watch.touch();
          said();
          await this.record({
            type: "tool.call",
            payload: {
              callId: call.callId,
              tool: call.name,
              input: this.shownInput(call.name, call.input),
            },
          });
        },
        onExternalResult: async (result) => {
          watch.touch();
          said();
          await this.record({
            type: "tool.result",
            payload: { callId: result.callId, ok: result.ok, output: result.output },
          });
        },
        // The engine's own picture (2026-11-19): logged as our tool's call and result, so the
        // chat shows «generating» and then the file; the watch waits while it draws.
        onNativeStart: async (m) => {
          said();
          watch.pause();
          await this.nativeCall(engine.id, m);
        },
        onNativeMade: async (m) => {
          said();
          watch.resume();
          await this.nativeCall(engine.id, m);
          const r = m.error
            ? { ok: false, output: `Not made: ${m.error}` }
            : ((await this.o.nativeMade?.(m, ctx).catch((err: Error) => ({
                ok: false,
                output: err.message,
              }))) ?? { ok: false, output: "Nobody keeps what the engine makes here." });
          await this.record({
            type: "tool.result",
            payload: { callId: nativeCallId(m.id), ok: r.ok, output: r.output },
          });
        },
        runTool: async (call) => {
          // A tool's time is not the provider's: the watch waits while it runs.
          watch.pause();
          said();
          try {
            await this.record({
              type: "tool.call",
              payload: {
                callId: call.callId,
                tool: call.name,
                input: this.shownInput(call.name, call.input),
              },
            });
            const before = new Set(this.callable.map((t) => t.def.name));
            const r = await this.runOne(
              { callId: call.callId, name: call.name, input: call.input },
              JSON.stringify(call.input ?? null),
              ctx,
            );
            const fresh = this.callable.map((t) => t.def.name).filter((n) => !before.has(n));
            // Never «it is on» for a tool this engine conversation cannot call (3.9.8).
            if (
              fresh.length > 0 &&
              engine.addable?.(this.engineIds.get(engine.id), fresh) === false
            )
              r.content = `${r.content}\n\nBut this conversation runs on an engine that took its tools when it started, and these were not among them: you cannot call ${fresh.join(", ")} here. Hand the work that needs them to an agent (delegate), or tell the person a new conversation has them.`;
            else joined = [...joined, ...fresh];
            const reminder = this.todoReminder(call.name, call.input, r);
            const e = await this.record({
              type: "tool.result",
              payload: {
                callId: call.callId,
                ok: !r.isError,
                output: r.content,
                ...(r.images?.length && { images: r.images }),
                ...(reminder && { reminder }),
                ...(r.refs?.length ? { refs: r.refs } : {}),
              },
            });
            this.history.push({
              message: {
                role: "user",
                parts: [
                  {
                    type: "tool_result",
                    callId: call.callId,
                    content: trimResult(r.content, this.maxResultChars),
                    ...(r.isError && { isError: true }),
                    ...(r.refs?.length ? { refs: r.refs } : {}),
                  },
                  ...(r.images ?? []),
                ],
              },
              firstSeq: e.seq,
            });
            return r;
          } finally {
            watch.resume();
          }
        },
      });
      let r: Awaited<ReturnType<typeof this.engineTurnWatched>>;
      try {
        r = await this.engineTurnWatched(engine, message, pictures, ctx, hooks);
      } catch (err) {
        // The engine's own conversation is gone (its files wiped, a new login): once, it starts
        // again with the whole history as text, never in a loop (p3.15.12).
        const id = this.engineIds.get(engine.id);
        if (!id || !engineLost(err) || ctx.signal?.aborted) throw err;
        this.engineIds.delete(engine.id);
        this.engineCovered.delete(engine.id);
        await this.record({ type: "engine.lost", payload: { engine: engine.id, id } });
        const again = (await this.engineCatchUp(engine, before)) ?? "";
        r = await this.engineTurnWatched(engine, again + message, pictures, ctx, hooks);
      }
      if (r.resume && r.resume !== this.engineIds.get(engine.id)) {
        this.engineIds.set(engine.id, r.resume);
        await this.record({ type: "engine.session", payload: { engine: engine.id, id: r.resume } });
      }
      // The engine stopped where tools joined (3.9.8): the next engine turn has them all, at once.
      if (r.stopReason === "tools_added") {
        const note = toolsReadyText(joined);
        const e = await this.recordStopNote({ text: note, quiet: true });
        this.history.push({
          message: { role: "user", parts: [{ type: "text", text: note }] },
          firstSeq: e.seq,
        });
        message = note;
        pictures = [];
        continue;
      }
      if (r.stopReason !== "end_turn") return { stopReason: r.stopReason, turns: turn };
      const more = await this.engineStopHooks(ctx);
      if (more === undefined) return { stopReason: "end_turn", turns: turn };
      const e = await this.recordStopNote(more);
      this.history.push({
        message: { role: "user", parts: [{ type: "text", text: stopText(more) }] },
        firstSeq: e.seq,
      });
      message = stopText(more);
      pictures = [];
    }
    return { stopReason: "max_turns", turns: limit };
  }

  /**
   * What the engine has not read of this conversation (p3.15.12), as the text that goes before the
   * person's message: all of it for an engine with no conversation of its own, otherwise what
   * happened since its last turn (other engines, API models). Logged as `engine.catch_up`.
   */
  private async engineCatchUp(engine: Engine, before: number): Promise<string> {
    const covered = this.engineCovered.get(engine.id) ?? -1;
    const missed = this.history.filter((h) => h.firstSeq > covered && h.firstSeq < before);
    const fresh = !this.engineIds.has(engine.id);
    const block = catchUpBlock(missed, { fresh, cap: this.o.catchUpChars });
    if (!block) return "";
    await this.record({
      type: "engine.catch_up",
      payload: {
        engine: engine.id,
        turns: block.turns,
        chars: block.chars,
        fresh,
        ...(block.cut > 0 && { cut: block.cut }),
      },
    });
    return block.text;
  }

  /**
   * One engine turn under a stall watch (3.5.4). When the engine sends nothing for too long (its
   * tools' time excluded) the turn is cancelled for real (the engine's process with it) and made
   * again, at most twice, with a growing pause: the same message when nothing came of it yet,
   * otherwise a note to go on. Then the agent's fallback model on the same engine, if it has one,
   * else a `ProviderStalledError`. The conversation's model is never changed. One log line per
   * stalled try.
   */
  private async engineTurnWatched(
    engine: Engine,
    text: string,
    images: ImagePart[],
    ctx: ToolContext,
    hooks: (watch: StallWatch, said: () => void) => EngineHooks,
  ): Promise<{ resume: string; stopReason: StopReason | "tools_added" }> {
    const limits = engine.stall ?? ENGINE_STALL;
    const delays = this.o.stallDelaysMs ?? STALL_RETRY_DELAYS_MS;
    let spec: ModelSpec | undefined = this.o.model;
    let tries = 0;
    let began: number | undefined;
    let message = text;
    let pictures = images;
    for (;;) {
      const model: ModelSpec = spec ?? this.o.model;
      const inner = new AbortController();
      const cancel = () => inner.abort();
      ctx.signal?.addEventListener("abort", cancel, { once: true });
      if (ctx.signal?.aborted) inner.abort();
      let stalled: "first" | "idle" | undefined;
      let stalledNow: () => void = () => {};
      const stalledP = new Promise<void>((ok) => {
        stalledNow = ok;
      });
      const watch = new StallWatch(limits, (kind) => {
        stalled = kind;
        inner.abort();
        stalledNow();
      });
      let anything = false;
      const started = Date.now();
      began ??= started;
      const turn = engine
        .turn({
          text: message,
          images: pictures,
          system: this.o.system,
          tools: this.callable.map((t) => t.def),
          aside: this.shelved.filter((t) => !this.callable.includes(t)).map((t) => t.def),
          model,
          resume: this.engineIds.get(engine.id),
          ...(this.o.native && { native: this.o.native }),
          signal: inner.signal,
          alive: () => watch.touch(),
          live: (e) => {
            watch.touch();
            this.o.live?.(e);
          },
          ...hooks(watch, () => {
            anything = true;
          }),
        })
        .then(
          (r) => ({ r }),
          (err: unknown) => ({ err }),
        );
      // Cancelled for a stall: the engine gets a little time to stop, then the turn moves on.
      const out = await Promise.race([
        turn,
        stalledP.then(() =>
          Promise.race([
            turn,
            new Promise<undefined>((r) => setTimeout(() => r(undefined), 15_000)),
          ]),
        ),
      ]);
      watch.stop();
      ctx.signal?.removeEventListener("abort", cancel);
      if (!stalled) {
        if (!out || "err" in out) throw out?.err;
        return out.r;
      }
      // What the engine said before it went silent: the next try goes on from there.
      if (out && "r" in out && out.r.resume) this.engineIds.set(engine.id, out.r.resume);
      if (ctx.signal?.aborted)
        return { resume: this.engineIds.get(engine.id) ?? "", stopReason: "aborted" };
      const waited = Math.round((Date.now() - started) / 1000);
      const what = stalled === "first" ? "no first token" : "the answer stopped";
      const where = `${engine.id}/${model.model}`;
      const pause = delays[tries];
      if (pause !== undefined) {
        tries++;
        stallLog(
          `provider ${where}: ${what} after ${waited}s, cancelled; trying again in ${Math.round(pause / 1000)}s (${tries}/${delays.length})`,
        );
        await new Promise<void>((ok) => {
          const t = setTimeout(ok, pause);
          ctx.signal?.addEventListener(
            "abort",
            () => {
              clearTimeout(t);
              ok();
            },
            { once: true },
          );
        });
        if (ctx.signal?.aborted)
          return { resume: this.engineIds.get(engine.id) ?? "", stopReason: "aborted" };
      } else if (spec?.fallback && spec.fallback.provider === engine.id) {
        stallLog(
          `provider ${where}: ${what} after ${waited}s, cancelled; ${tries} new tries done, moving to ${spec.fallback.model}`,
        );
        spec = { ...spec.fallback, effort: spec.fallback.effort ?? spec.effort };
        tries = 0;
      } else {
        stallLog(
          `provider ${where}: ${what} after ${waited}s, cancelled; ${tries} new tries done, the turn stops`,
        );
        const minutes = Math.max(1, Math.round((Date.now() - began) / 60_000));
        throw new ProviderStalledError(engine.id, model.model, minutes, tries);
      }
      if (anything) {
        message = STALL_GO_ON;
        pictures = [];
      }
    }
  }

  /** Stop hooks for engines: they see the last assistant text as a completion. */
  private async engineStopHooks(ctx: ToolContext): Promise<StopNote | undefined> {
    const last = [...this.history].reverse().find((h) => h.message.role === "assistant");
    const completion = {
      message: { role: "assistant", parts: last?.message.parts ?? [] },
      stopReason: "end_turn",
    } as unknown as Completion;
    return this.stopHooks(completion, ctx);
  }

  private async callModel(signal?: AbortSignal): Promise<Completion> {
    try {
      return await this.streamModel(signal);
    } catch (err) {
      // The model itself does not answer (a refused key, a model that is not there): the server may
      // hand the turn to the person's backup model, saying so in the log. Asked once per call.
      if (signal?.aborted || !this.o.onModelFailure) throw err;
      const next = await this.o.onModelFailure(err, this.o.model).catch(() => undefined);
      if (!next) throw err;
      this.o.model = next;
      return this.streamModel(signal);
    }
  }

  /**
   * The request with the bytes of every picture put back (p3.20.9): the history holds them only
   * by reference. Pictures new to the history go to the blob store first.
   */
  private async fullRequest() {
    await lightenHistory(this.o.store, this.ctx.ownerId, this.history);
    const r = this.request();
    return { ...r, messages: await hydrateMessages(this.o.store, r.messages) };
  }

  private async streamModel(signal?: AbortSignal): Promise<Completion> {
    for await (const e of streamWithFallback(
      this.o.providers,
      this.o.model,
      await this.fullRequest(),
      signal,
    )) {
      if (e.type === "done") return this.hideSecrets(e.completion);
      this.o.live?.(e.type === "tool_call" ? this.hideEvent(e) : e);
    }
    throw new Error("Model stream ended without a completion");
  }

  /** What a tool with secrets in its input shows (the log, the history, the requests). */
  private shownInput(name: string, input: unknown): unknown {
    const tool =
      this.callable.find((t) => t.def.name === name) ??
      this.shelved.find((t) => t.def.name === name);
    if (!tool?.redact) return input;
    try {
      return tool.redact(input);
    } catch {
      return {};
    }
  }

  private redacts(name: string): boolean {
    return [...this.callable, ...this.shelved].some((t) => t.def.name === name && t.redact);
  }

  /** The real arguments of calls whose recorded form is redacted, until the call runs. */
  private readonly kept = new Map<string, { input: unknown; rawInput: string }>();

  private hideEvent(e: Extract<StreamEvent, { type: "tool_call" }>): StreamEvent {
    if (!this.redacts(e.name)) return e;
    const input = e.input === undefined ? undefined : this.shownInput(e.name, e.input);
    return { ...e, input, rawInput: input === undefined ? "" : JSON.stringify(input) };
  }

  /**
   * A model's answer with the secrets of its calls blanked (keychain_save): what is recorded,
   * kept in the history and sent back to the model never holds them; the real arguments wait in
   * memory for the call to run. Native blocks (the provider's own copy of the calls) are blanked too.
   */
  private hideSecrets(c: Completion): Completion {
    const hidden = c.message.parts.filter((p) => p.type === "tool_call" && this.redacts(p.name));
    if (hidden.length === 0) return c;
    const shown = new Map<string, unknown>();
    const parts = c.message.parts.map((p) => {
      if (p.type !== "tool_call" || !this.redacts(p.name)) return p;
      this.kept.set(p.callId, { input: p.input, rawInput: p.rawInput });
      const input = p.input === undefined ? undefined : this.shownInput(p.name, p.input);
      shown.set(p.callId, input);
      return { ...p, input, rawInput: input === undefined ? "" : JSON.stringify(input) };
    });
    return { ...c, message: { ...c.message, parts, native: hideNative(c.message.native, shown) } };
  }

  /** A stop hook's message in the log: the person's to see, or RedGiant's quiet note. */
  private recordStopNote(note: StopNote) {
    return this.record({
      type: "message.user",
      payload: typeof note === "string" ? { text: note } : { text: note.text, from: "redgiant" },
    });
  }

  private async stopHooks(completion: Completion, ctx: ToolContext): Promise<StopNote | undefined> {
    for (const h of this.o.hooks?.stop ?? []) {
      const more = await h(completion, ctx);
      if (more !== undefined) return more;
    }
    return undefined;
  }

  /** Every call of a message answered with the same error, without running anything. */
  private async failCalls(completion: Completion, why: string): Promise<void> {
    const calls = completion.message.parts.flatMap((p) => (p.type === "tool_call" ? [p] : []));
    let firstSeq: number | undefined;
    for (const c of calls) {
      await this.record({
        type: "tool.call",
        payload: { callId: c.callId, tool: c.name, input: c.input },
      });
    }
    for (const c of calls) {
      // Counted like every result, so a resumed session counts the same (no reminder here).
      this.todos.result(c.name, c.input, false);
      const e = await this.record({
        type: "tool.result",
        payload: { callId: c.callId, ok: false, output: why },
      });
      firstSeq ??= e.seq;
    }
    this.history.push({
      message: {
        role: "user",
        parts: calls.map((c) => ({
          type: "tool_result" as const,
          callId: c.callId,
          content: why,
          isError: true,
        })),
      },
      firstSeq: firstSeq ?? 0,
    });
  }

  /** The last tool call and its result, and how many times in a row they came back the same. */
  private repeats = { key: "", count: 0 };

  private async runTools(completion: Completion, ctx: ToolContext): Promise<void> {
    const calls = completion.message.parts.flatMap((p) => (p.type === "tool_call" ? [p] : []));
    // Calls are recorded in order, run in parallel, and their results recorded in order:
    // the log stays deterministic whatever finishes first.
    for (const c of calls) {
      await this.record({
        type: "tool.call",
        payload: { callId: c.callId, tool: c.name, input: c.input },
      });
    }
    // Reads run together; writes, commands and everything else one at a time (two edits of one
    // file, or two commands, must not race). After a stop, what has not started is not run.
    const results: Awaited<ReturnType<AgentSession["runOne"]>>[] = [];
    const readOnly = (name: string) => this.o.readOnlyTools?.has(name) === true;
    for (let i = 0; i < calls.length; ) {
      let j = i + 1;
      if (readOnly(calls[i]?.name ?? ""))
        while (j < calls.length && readOnly(calls[j]?.name ?? "")) j++;
      const batch = calls.slice(i, j);
      results.push(
        ...(await Promise.all(
          batch.map((c) =>
            ctx.signal?.aborted
              ? Promise.resolve({
                  content: "Cancelled: the person stopped the turn.",
                  isError: true,
                })
              : this.runOne({ callId: c.callId, name: c.name, input: c.input }, c.rawInput, ctx),
          ),
        )),
      );
      i = j;
    }
    let firstSeq: number | undefined;
    for (const [i, r] of results.entries()) {
      const callId = calls[i]?.callId ?? "";
      // The same call with the same answer again and again: the model is stuck, say so.
      const key = `${calls[i]?.name}\u0000${JSON.stringify(calls[i]?.input ?? null)}\u0000${r.content}`;
      this.repeats =
        key === this.repeats.key ? { key, count: this.repeats.count + 1 } : { key, count: 1 };
      if (this.repeats.count >= REPEAT_NOTE_AFTER)
        r.content = `${r.content}\n\n[${PRODUCT_NAME}: this is the ${this.repeats.count}th time in a row you make exactly this call and get exactly this result. Repeating it will not change anything: try a different approach, or stop and tell the person what blocks you.]`;
      const reminder = this.todoReminder(calls[i]?.name, calls[i]?.input, r);
      const images = "images" in r ? r.images : undefined;
      const e = await this.record({
        type: "tool.result",
        payload: {
          callId,
          ok: !r.isError,
          output: r.content,
          ...(images && { images }),
          ...(reminder && { reminder }),
          ...(r.refs?.length ? { refs: r.refs } : {}),
        },
      });
      firstSeq ??= e.seq;
    }
    // Pictures follow every result, in the same message (G24.14c).
    const pictures = results.flatMap((r) => ("images" in r && r.images ? r.images : []));
    this.history.push({
      message: {
        role: "user",
        parts: [
          ...results.map((r, i) => ({
            type: "tool_result" as const,
            callId: calls[i]?.callId ?? "",
            content: trimResult(r.content, this.maxResultChars),
            ...(r.isError && { isError: true }),
            ...(r.refs?.length ? { refs: r.refs } : {}),
          })),
          ...pictures,
          ...(await this.interjections()),
        ],
      },
      firstSeq: firstSeq ?? 0,
    });
  }

  /**
   * Counts a result for the list of steps (3.5.6) and, when a reminder is due, appends it to the
   * result (the output that is logged, so the history rebuilds the same) and says so.
   */
  private todoReminder(
    tool: string | undefined,
    input: unknown,
    r: { content: string; isError: boolean },
  ): "todos" | undefined {
    this.todos.result(tool, input, !r.isError);
    if (!this.todos.due) return undefined;
    r.content = notedText(r.content, [this.todos.text("calls")]);
    this.todos.reminded();
    return "todos";
  }

  /** What the person wrote meanwhile, recorded and returned as parts of the results' message. */
  private async interjections(): Promise<UserPart[]> {
    const parts: UserPart[] = [];
    for (const m of this.o.interject?.() ?? []) {
      const notes = this.interjectionNotes(m);
      await this.recordInterjection(m, notes);
      parts.push({ type: "text", text: quotedText(m.text, m.quotes, notes) }, ...(m.images ?? []));
    }
    return parts;
  }

  /** The notes that ride with a message written meanwhile (a task's report brings the open steps). */
  private interjectionNotes(m: Interjected): string[] {
    const notes: string[] = [];
    if (m.taskReport && this.todos.open) {
      notes.push(this.todos.text("report"));
      this.todos.reminded();
    }
    return notes;
  }

  private async recordInterjection(m: Interjected, notes: string[]) {
    const e = await this.record({
      type: "message.user",
      payload: {
        text: m.text,
        ...(m.images?.length && { images: m.images }),
        ...(m.from && { from: m.from }),
        ...(m.quotes?.length && { quotes: m.quotes }),
        ...(notes.length > 0 && { notes }),
        ...(m.via && { via: m.via }),
        ...(m.secretOk && { secretOk: true }),
        steer: true,
      },
    });
    if (m.flagged?.length)
      await this.record({
        type: "secret.flagged",
        payload: { targetSeq: e.seq, spans: m.flagged },
      });
    return e;
  }

  /**
   * The engine asks for what the person wrote meanwhile (p3.15.13), at a step boundary. The
   * messages are claimed, not recorded: only `taken()` (the engine really has them) records each
   * as `message.user` with `steer: true`, in the history where it happened, and marks the engine
   * as having read it (`engineCovered`), so the catch-up never sends it again. `refused()` (the
   * engine could not take them: its turn is over) gives them back to the line untouched.
   */
  private engineInterject(engine: Engine): EngineTurn["interject"] {
    if (!this.o.interjectClaim) return undefined;
    return async () => {
      const claim = this.o.interjectClaim?.();
      if (!claim) return undefined;
      const notes = claim.items.map((m) => this.interjectionNotes(m));
      let settled = false;
      return {
        text: claim.items.map((m, i) => quotedText(m.text, m.quotes, notes[i])).join("\n\n"),
        images: claim.items.flatMap((m) => m.images ?? []),
        taken: async () => {
          if (settled) return;
          settled = true;
          claim.delivered();
          for (const [i, m] of claim.items.entries()) {
            const e = await this.recordInterjection(m, notes[i] ?? []);
            const parts: UserPart[] = [
              { type: "text", text: quotedText(m.text, m.quotes, notes[i]) },
              ...(m.images ?? []),
            ];
            // As `rebuildHistory` reads it: with the tool results it followed, else on its own.
            const last = this.history.at(-1)?.message;
            if (last?.role === "user" && last.parts.some((p) => p.type === "tool_result"))
              last.parts.push(...parts);
            else this.history.push({ message: { role: "user", parts }, firstSeq: e.seq });
            this.engineCovered.set(engine.id, e.seq);
          }
        },
        refused: () => {
          if (settled) return;
          settled = true;
          claim.refused();
        },
      };
    };
  }

  /** A tool's run, cut short `stopGraceMs` after the turn is stopped (p3.4.0). */
  private untilStopped(
    run: Promise<ToolOutput>,
    signal: AbortSignal | undefined,
  ): Promise<ToolOutput> {
    if (!signal) return run;
    const cancelled: ToolOutput = {
      content:
        "Cancelled: the person stopped the turn, and this call had not finished; what it did so far is not known.",
      isError: true,
    };
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const onAbort = () => {
        timer = setTimeout(() => resolve(cancelled), this.o.stopGraceMs ?? 10_000);
      };
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
      run.then(resolve, reject).finally(() => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
      });
    });
  }

  private async runOne(
    call: ToolCallInfo,
    rawInput: string,
    base: ToolContext,
  ): Promise<{ content: string; isError: boolean; images?: ImagePart[]; refs?: string[] }> {
    const ctx: ToolContext = { ...base, callId: call.callId };
    const fail = (content: string) => ({ content, isError: true });
    const tool = this.callable.find((t) => t.def.name === call.name);
    if (!tool)
      return fail(
        this.shelved.some((t) => t.def.name === call.name)
          ? `"${call.name}" is off in this conversation: switch its group on with request_tool first.`
          : `Unknown tool "${call.name}".`,
      );
    // A tool with secrets in its input: the recorded call is redacted, the real arguments are here.
    const real = this.kept.get(call.callId);
    this.kept.delete(call.callId);
    if (real) rawInput = real.rawInput;
    let input: unknown = real ? real.input : call.input;
    if (input === undefined) {
      // Small models often write almost-JSON; repair it when that needs no guessing.
      input = repairJson(rawInput);
      if (input === undefined) {
        return fail(
          `The arguments are not valid JSON.${tool.redact ? "" : ` Received: ${rawInput.slice(0, 2000)}`}`,
        );
      }
    }
    // What hooks and the permission request see: never the secrets.
    const seen = () => ({
      ...call,
      input: tool.redact ? this.shownInput(call.name, input) : input,
    });
    for (const h of this.o.hooks?.preToolUse ?? []) {
      const r = await h(seen(), ctx);
      if (r.action === "block") {
        await this.record({
          type: "hook.blocked",
          payload: { hook: "preToolUse", callId: call.callId, reason: r.reason },
        });
        return fail(`Blocked: ${r.reason}`);
      }
      if (r.action === "modify") input = r.input;
    }
    if (tool.schema) {
      let parsed = tool.schema.safeParse(input);
      // Some engines hand over an object, array, number or boolean argument as its JSON text
      // (p3.3.1: blender's render). Read such strings once and try again.
      const decoded = parsed.success ? undefined : decodeJsonStrings(input);
      if (decoded !== undefined) {
        const again = tool.schema.safeParse(decoded);
        if (again.success) parsed = again;
      }
      if (!parsed.success) {
        return fail(
          `Invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`,
        );
      }
      input = parsed.data;
    }
    if (this.o.permission) {
      const d = await this.o.permission(seen(), ctx);
      if (!d.allow) return fail(`Permission denied${d.reason ? `: ${d.reason}` : ""}.`);
    }

    let result: { content: string; isError: boolean };
    let images: ImagePart[] = [];
    let refs: string[] = [];
    try {
      const out = await this.untilStopped(tool.run(input, ctx), ctx.signal);
      result =
        typeof out === "string"
          ? { content: out, isError: false }
          : { content: out.content, isError: out.isError ?? false };
      if (typeof out !== "string" && out.images?.length) images = out.images;
      if (typeof out !== "string" && out.refs?.length) refs = out.refs;
    } catch (err) {
      result = fail(`Tool failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    for (const h of this.o.hooks?.postToolUse ?? []) {
      result = (await h(seen(), result, ctx)) ?? result;
    }
    return {
      ...result,
      ...(images.length > 0 && { images }),
      ...(refs.length > 0 && { refs }),
    };
  }

  /**
   * After a turn, past `compactAt`: the summary is made now, in the background, and applied as
   * soon as it is ready (the session is idle). The next message waits for it if needed, and on
   * a local engine finds the new history already computed.
   */
  /**
   * A local engine computes this conversation as it stands, in its slot, before the person
   * writes (after a summary; at start, 2026-11-05: the first message read the whole context
   * again). Exactly what the next request will send, minus the new message. Nothing elsewhere.
   */
  /**
   * The start every new conversation of this agent shares (system and tools: 5,500 tokens and
   * 205 s for GLM-4.5 Air on Rig), computed ahead and kept by a local engine: the first message
   * of a new conversation then reads only itself. Nothing when it is already kept.
   */
  async prefillStart(signal?: AbortSignal): Promise<void> {
    if (this.onEngine) return;
    const p = this.o.providers.get(this.o.model.provider) as {
      prefill?: (
        r: ReturnType<AgentSession["request"]>,
        signal?: AbortSignal,
        o?: { onlyStart?: boolean },
      ) => Promise<void>;
    };
    await p.prefill?.(
      {
        ...this.request(),
        // One character after the start: the cache keeps everything before it.
        messages: [{ role: "user", parts: [{ type: "text", text: "." }] }],
        model: this.o.model.model,
        ...(this.o.model.effort && { effort: this.o.model.effort }),
      } as never,
      signal,
      { onlyStart: true },
    );
  }

  async prefill(signal?: AbortSignal): Promise<void> {
    if (this.onEngine) return;
    const p = this.o.providers.get(this.o.model.provider) as {
      prefill?: (r: ReturnType<AgentSession["request"]>, signal?: AbortSignal) => Promise<void>;
    };
    await p.prefill?.(
      {
        ...this.request(),
        model: this.o.model.model,
        ...(this.o.model.effort && { effort: this.o.model.effort }),
      } as never,
      signal,
    );
  }

  private compactAhead(): void {
    const m = this.lastMetrics;
    if (!m || this.onEngine || m.contextUsed < (this.o.compactAt ?? 0.8) * m.contextWindow) return;
    this.background = this.compactNow({ reason: "auto" })
      .then(async (done) => {
        if (!done) return;
        // A local engine computes the new history now, not when the person writes (G24.14).
        await this.prefill().catch(() => {});
      })
      .catch((err) => console.warn(`compaction of ${this.ctx.sessionId}: ${String(err)}`))
      .finally(() => {
        this.background = undefined;
      });
  }

  /**
   * Replaces the older part of the history with a summary. The request that makes it is the
   * last turn's request (or a prefix of it) plus one message, so it is all in the cache; the
   * new history costs one computation, once. Kept turns stay word for word, without their
   * reasoning. In an emergency (the window is full in the middle of the work) nothing is kept:
   * the summary covers everything, and the work goes on from it.
   * Returns false when there was nothing to summarise, or a hook postponed it.
   */
  async compactNow(
    o: {
      reason: "auto" | "manual" | "emergency";
      instructions?: string | undefined;
      signal?: AbortSignal | undefined;
    } = {
      reason: "manual",
    },
  ): Promise<boolean> {
    const extra: string[] = o.instructions ? [`The person asks: ${o.instructions}`] : [];
    for (const h of this.o.hooks?.preCompact ?? []) {
      const r = await h(this.messages, this.ctx);
      if (r === false) return false;
      if (r) extra.push(r);
    }
    const window = this.lastMetrics?.contextWindow ?? 0;
    const cut =
      o.reason === "emergency" || window === 0
        ? this.history.length
        : keepFrom(this.history, Math.floor((this.o.keepRatio ?? 0.25) * window));
    const toSummarise = this.history.slice(0, cut);
    const kept = this.history.slice(cut);
    if (toSummarise.length === 0) return false;

    this.o.onCompacting?.(true);
    try {
      const prompt = [COMPACTION_PROMPT, ...extra].join("\n\n");
      // Same system, tools, effort and history as a normal turn, with only the summary prompt
      // appended: the request reuses the whole cached prefix (prompt cache or KV cache).
      // Changing tools or tool_choice would invalidate it, so `none` is only a fallback for a
      // model that calls a tool anyway.
      await lightenHistory(this.o.store, this.ctx.ownerId, this.history);
      const summaryRequest = {
        ...this.request(),
        messages: [
          ...(await hydrateMessages(
            this.o.store,
            toSummarise.map((h) => h.message),
          )),
          { role: "user" as const, parts: [{ type: "text" as const, text: prompt }] },
        ],
      };
      const gate = await this.o.beforeModelCall?.();
      if (gate && !gate.allow) return false;
      let c = await complete(
        streamWithFallback(this.o.providers, this.o.model, summaryRequest, o.signal),
      );
      if (c.message.parts.some((p) => p.type === "tool_call")) {
        await this.priced(c);
        c = await complete(
          streamWithFallback(
            this.o.providers,
            this.o.model,
            { ...summaryRequest, toolChoice: "none" },
            o.signal,
          ),
        );
      }
      await this.priced(c);
      const raw = c.message.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("");
      const summary =
        summaryText(raw) +
        (o.reason === "emergency"
          ? "\n\n(The conversation was summarised in the middle of the work: carry on from the work in progress.)"
          : "");
      const fromSeq = toSummarise[0]?.firstSeq ?? 0;
      const toSeq = (kept[0]?.firstSeq ?? Number.MAX_SAFE_INTEGER) - 1;
      const stripped = kept.length > 0;
      const e = await this.record({
        type: "compaction",
        payload: { summary, fromSeq, toSeq, reason: o.reason, ...(stripped && { stripped }) },
      });
      this.history = [
        { message: summaryMessage(summary), firstSeq: e.seq },
        ...kept.map((h) => ({ ...h, message: withoutReasoning(h.message) })),
      ];
      this.lastMetrics = undefined;
      this.prevPrompt = 0;
      return true;
    } finally {
      this.o.onCompacting?.(false);
    }
  }

  /** @deprecated Kept for callers of the first version: a foreground summary, nothing kept. */
  async compact(signal?: AbortSignal): Promise<void> {
    await this.compactNow({ reason: "emergency", ...(signal && { signal }) });
  }

  /**
   * Undoes the last summary the person asked for, if nothing was said since: the whole history
   * comes back from the log (nothing was ever deleted). Returns false when it cannot.
   */
  async undoCompaction(): Promise<boolean> {
    await this.background;
    const events = await sessionLog(this.o.store, this.ctx.sessionId);
    const undone = new Set(
      events.flatMap((e) =>
        e.type === "compaction.undone" && e.payload ? [e.payload.compactionSeq] : [],
      ),
    );
    const last = [...events].reverse().find((e) => e.type === "compaction" && !undone.has(e.seq));
    if (!last || last.type !== "compaction" || last.payload?.reason !== "manual") return false;
    if (
      events.some(
        (e) => e.seq > last.seq && (e.type === "message.user" || e.type === "message.assistant"),
      )
    )
      return false;
    await this.record({ type: "compaction.undone", payload: { compactionSeq: last.seq } });
    this.history = rebuildHistory(
      await this.o.store.lightenImages(await sessionLog(this.o.store, this.ctx.sessionId)),
      {
        maxResultChars: this.maxResultChars,
      },
    );
    this.lastMetrics = undefined;
    this.prevPrompt = 0;
    return true;
  }

  /**
   * A side question «Intanto» (G36.24, Claude Code's /btw): a request of its own with this
   * conversation's system, tools and history (so the cached prefix is reused) plus the question,
   * also while a turn runs. Recorded as an `aside` event, never in the history: the conversation
   * and its memory go on as if it was never asked. Tools are not run; the tool choice changes only
   * if the model calls one anyway (as the summaries do), because changing it costs the cache.
   */
  async aside(question: string, signal?: AbortSignal): Promise<AsideResult> {
    const id = `aside_${randomUUID().slice(0, 12)}`;
    const done = async (payload: Extract<EventBody, { type: "aside" }>["payload"]) => {
      const e = await this.record({ type: "aside", payload });
      return { ...payload, seq: e.seq, at: e.ts };
    };
    const failed = (error: string) =>
      done({
        id,
        question,
        answer: "",
        provider: this.o.model.provider,
        model: this.o.model.model,
        costUsd: 0,
        error,
      });
    const onEngine = this.onEngine;
    // An engine keeps its own conversation, which a side question must not touch (no resume id,
    // no `engine.session`): it gets a one-shot request without tools, the conversation so far
    // as plain text and the question. Everything else is as for an API model.
    const base: Omit<CompletionRequest, "model"> = onEngine
      ? {
          system: this.o.system,
          tools: [],
          messages: this.engineAsideMessages(question),
          ...(this.o.maxTokens !== undefined && { maxTokens: this.o.maxTokens }),
          cacheKey: `${this.ctx.sessionId}:aside`,
        }
      : {
          ...this.request(),
          messages: asideMessages((await this.fullRequest()).messages, question),
          // Its own key: a turn running now keeps its local engine slot.
          cacheKey: `${this.ctx.sessionId}:aside`,
        };
    let usd = 0;
    let last: Completion | undefined;
    const ask = async (spec: ModelSpec, requests: readonly Omit<CompletionRequest, "model">[]) => {
      for (const req of requests) {
        const gate = await this.o.beforeModelCall?.();
        if (gate && !gate.allow) return gate.reason ?? "budget";
        let c: Completion | undefined;
        for await (const e of streamWithFallback(this.o.providers, spec, req, signal))
          if (e.type === "done") c = e.completion;
        if (!c) throw new Error("Model stream ended without a completion");
        usd += await this.priced(c);
        last = c;
        if (answerOf(c) || !c.message.parts.some((p) => p.type === "tool_call")) break;
      }
      return undefined;
    };
    try {
      const refused = await ask(
        this.o.model,
        onEngine ? [base] : [base, { ...base, toolChoice: "none" as const }],
      );
      if (refused) return failed(refused);
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      if (!onEngine || signal?.aborted) return failed(why);
      // The engine could not answer: the person's cheapest API model, if they have one.
      const spec = await this.o.asideFallback?.();
      if (!spec || !this.o.providers.has(spec.provider))
        return failed(
          `The subscription's engine could not answer a side question (${why}), and there is no other model to ask. Ask in the chat.`,
        );
      try {
        usd = 0;
        const refused = await ask(spec, [base]);
        if (refused) return failed(refused);
      } catch (err2) {
        return failed(err2 instanceof Error ? err2.message : String(err2));
      }
    }
    const c = last as Completion;
    return done({
      id,
      question,
      answer: answerOf(c),
      provider: c.provider,
      model: c.model,
      metrics: c.metrics,
      costUsd: usd,
    });
  }

  /**
   * The side question for an engine (p3.17.2): one message with the conversation so far as plain
   * text (the catch-up block an engine joining gets, capped) and the question.
   */
  private engineAsideMessages(question: string): ChatMessage[] {
    const block = catchUpBlock(this.history, { fresh: true, cap: this.o.catchUpChars });
    return [
      {
        role: "user",
        parts: [{ type: "text", text: `${block?.text ?? ""}${ASIDE_NOTE}\n\n${question}` }],
      },
    ];
  }

  /**
   * «Porta nella chat» (G36.24): the side question and its answer become a normal exchange at the
   * end of the conversation, appended as any message is (no new model call). Only between turns.
   */
  async adoptAside(
    a: Pick<AsideResult, "id" | "question" | "answer" | "provider" | "model" | "metrics">,
  ): Promise<void> {
    await this.background;
    const user = await this.record({ type: "message.user", payload: { text: a.question } });
    this.history.push({
      message: { role: "user", parts: [{ type: "text", text: a.question }] },
      firstSeq: user.seq,
    });
    const parts = [{ type: "text" as const, text: a.answer }];
    const reply = await this.record({
      type: "message.assistant",
      payload: {
        parts,
        stopReason: "end_turn",
        provider: a.provider,
        model: a.model,
        metrics: a.metrics ?? {
          startedAt: new Date().toISOString(),
          inputTokens: 0,
          cachedReadTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 0,
          contextUsed: 0,
          contextWindow: 1,
          source: "server",
        },
        // Already counted when it was asked.
        costUsd: 0,
      },
    });
    this.history.push({ message: { role: "assistant", parts }, firstSeq: reply.seq });
    await this.record({ type: "aside.promoted", payload: { asideId: a.id } });
  }

  /** Resolves when no summary is being made in the background. */
  async settled(): Promise<void> {
    await this.background;
  }

  /** Records the end of the session. */
  async end(reason: string): Promise<void> {
    await this.record({ type: "session.ended", payload: { reason } });
  }
}

/**
 * The input with its top-level string values that are JSON objects, arrays, numbers or
 * booleans read as such; undefined when there is none.
 */
export function decodeJsonStrings(input: unknown): Record<string, unknown> | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    out[k] = v;
    if (typeof v !== "string") continue;
    const t = v.trim();
    if (!/^([{[]|-?\d|true$|false$)/.test(t)) continue;
    try {
      const parsed: unknown = JSON.parse(t);
      if (typeof parsed !== "string") {
        out[k] = parsed;
        changed = true;
      }
    } catch {
      // Not JSON: left as it is.
    }
  }
  return changed ? out : undefined;
}

/** A stop hook's message as the model reads it. */
const stopText = (note: StopNote) => (typeof note === "string" ? note : note.text);
