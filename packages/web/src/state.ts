import { computed, effect, type Signal, signal } from "@preact/signals";
import type {
  Answers,
  AsideView,
  AssistantPart,
  CanvasState,
  Event,
  FoundWidget,
  ImagePart,
  JobProgress,
  MessageMetrics,
  MessageQuote,
  PermissionKind,
  PermissionRequestInfo,
  ProductCard,
  Question,
  QuestionRequestInfo,
  ServerMessage,
  StoredImagePart,
  TopicRouted,
  TopicState,
  TopicVia,
  TopicView,
  TurnQueueView,
} from "@redgiant/protocol";
import {
  type AgentEditMode,
  answerSegments,
  type ClientMessage,
  type DocChange,
  type DocFile,
  type DocPresence,
  type DocProposal,
  type DocSnapshot,
  docKey,
  isCriticalRequest,
  PERSON,
  PRODUCT_NAME,
  SATELLITE_NAME,
} from "@redgiant/protocol";
import {
  type Agent,
  Api,
  ApiError,
  type Budget,
  Live,
  type PlatformInfo,
  type Project,
  type Room,
  type Subproject,
} from "./api.js";
import { bridgeResult } from "./artifact-bridge.js";
import { appCanvasNow, embedded, embedParams, toApp } from "./embed.js";
import { t, tOptional } from "./i18n.js";
import { notifyPage, type PageNotice } from "./notify.js";
import { coversNow } from "./phone.js";
import { providerName } from "./provider-name.js";
import {
  forgetPlace,
  forgetTab,
  kindOfTab,
  order,
  placeOf,
  settled,
  tabOpened,
} from "./viewers/live.js";
import { copyOriginal } from "./viewers/office-bridge.js";
import { stripVoiceHint } from "./voice/speakable.js";

/** What the canvas shows (G25.1): a file or folder of a workspace, or a port of an agent. */
export type CanvasTarget =
  | {
      kind: "file";
      scope: string;
      path: string;
      /** Where to open it (G36.4, a citation): a PDF's page, a text's line. */
      at?: { page?: number | undefined; line?: number | undefined } | undefined;
    }
  | { kind: "port"; agentId: string; port: number; path?: string | undefined };

// ---------- Chat items (pure) ----------

export type ChatItem =
  | {
      kind: "user";
      key: string;
      /** Its `message.user` event: what «Move» moves (3.12). */
      seq: number;
      text: string;
      ts: string;
      images: StoredImagePart[];
      from?: string;
      /** Passages of earlier messages it answers (G36.22). */
      quotes?: MessageQuote[];
      /** Sent by a button in an artifact or a widget (3.5.9). */
      via?: "artifact" | "voice";
      /** Moved here from another of God's topics by the person (3.12). */
      movedFrom?: { sessionId: string; seq: number };
      /** Events cut for this follower (p3.15.15): «Show all» reads them whole. */
      cut?: number[];
    }
  /**
   * Why the person's next message came to this topic of God (3.12, `topic.routed`): «in: Title ·
   * Move», prominent when the router was unsure. `userSeq`: that message, once it is in the log.
   */
  | {
      kind: "routed";
      key: string;
      seq: number;
      via: TopicVia;
      uncertain: boolean;
      userSeq?: number;
    }
  /** An exchange moved to another topic (3.12, `message.moved`): «Moved to Title». */
  | {
      kind: "moved";
      key: string;
      seq: number;
      throughSeq: number;
      toSessionId: string;
    }
  | {
      kind: "assistant";
      key: string;
      /** Its event and time: what a quote of it points at (G36.22). */
      seq: number;
      ts: string;
      parts: AssistantPart[];
      metrics: MessageMetrics;
      costUsd: number;
      /** The model's price is not known (3.5.4): the cost shows as "not known". */
      costUnknown?: boolean;
      model: string;
      stopReason: string;
      /** Brought in from another assistant (G36.7): no figures to show. */
      imported?: boolean;
      /**
       * The closing summary at the step limit, nothing written after it yet (3.5.6): the page
       * offers «Continue» under it.
       */
      stepLimit?: boolean;
      /** Events cut for this follower (p3.15.15): «Show all» reads them whole. */
      cut?: number[];
    }
  | {
      kind: "tool";
      key: string;
      callId: string;
      tool: string;
      input: unknown;
      result?: { ok: boolean; output: string; images?: StoredImagePart[] };
      /** Called by the agent's program (run_script), not by the model directly. */
      viaScript?: boolean;
      /** Events (call, result) cut for this follower (p3.15.15): «Show all» reads them whole. */
      cut?: number[];
    }
  | {
      kind: "question";
      key: string;
      requestId: string;
      questions: Question[];
      plan?: string;
      /** undefined: still open; null: nobody answered. */
      answers?: Answers | null;
    }
  /** The person's message looks like it holds a secret (`secret.flagged`, 2026-12-14). */
  | { kind: "flagged"; key: string; targetSeq: number }
  | {
      kind: "notice";
      key: string;
      tone: "info" | "warn" | "ok" | "error";
      text: string;
      /** A provider whose key was refused: the notice has a button to its key in Settings. */
      keyOf?: string;
    }
  /** God allowed (or took back) a key, a machine or a tool for an agent (2026-12-03): read only. */
  | {
      kind: "grant";
      key: string;
      god: string;
      agent: string;
      permission: PermissionKind;
      name: string;
      why: string;
      revoked: boolean;
    }
  /** A call that should have been in the cache was not (G24.14c). */
  | { kind: "cache"; key: string; expected: number; cached: number }
  /** A file the agent sent (G25.2): seen in place when it can be, otherwise opened or saved. */
  | {
      kind: "file";
      key: string;
      scope: string;
      path: string;
      name: string;
      size: number;
      mime: string;
      caption?: string;
    }
  /** Product cards an agent showed (G40.16): a carousel with the server's pictures. */
  | { kind: "products"; key: string; title?: string; products: ProductCard[] }
  /** A search widget (3.12.2): pictures, trains or flights, a route. */
  | { kind: "found"; key: string; widget: FoundWidget }
  /** A board of variants (G25.4): a card that opens it, with what the person said. */
  | {
      kind: "variants";
      key: string;
      sessionId: string;
      proposalId: string;
      title: string;
      count: number;
      chosen: number | null;
    }
  /** Something the agent showed in the canvas (G25.1): a card that opens it. */
  | { kind: "canvas"; key: string; title: string; target: CanvasTarget }
  /**
   * A ```widget block of an answer (3.5.9): run in the artifacts' frame, served from the log
   * (its answer's `seq` and its place among the answer's blocks).
   */
  | {
      kind: "widget";
      key: string;
      sessionId: string;
      seq: number;
      index: number;
      title: string;
    }
  /** Where a conversation that goes on from another one starts its own part (G36.23). */
  | {
      kind: "fork";
      key: string;
      fromSessionId: string;
      fromTitle?: string;
      how: "continue" | "edit";
    }
  /** The conversation was summarised here (G24.14). */
  | {
      kind: "compaction";
      key: string;
      seq: number;
      summary: string;
      reason: "auto" | "manual" | "emergency" | "engine";
      undone: boolean;
      /** The last summary asked by hand, nothing said since: it can be undone. */
      undoable: boolean;
    };

/**
 * An answer's parts without their closed ```widget blocks, and the widgets (3.5.9, pure). A block
 * still open (a cut answer) or over 64 KB stays text: it is never run.
 */
export function splitWidgets(parts: AssistantPart[]): {
  parts: AssistantPart[];
  widgets: { index: number; title: string }[];
} {
  const widgets: { index: number; title: string }[] = [];
  let n = 0;
  const out = parts.map((p) => {
    if (p.type !== "text" || !/^\s{0,3}(`{3,}|~{3,})\s*widget\b/im.test(p.text)) return p;
    const segs = answerSegments(p.text, n);
    n += segs.filter((x) => x.kind === "widget").length;
    const text = segs
      .map((x) => {
        if (x.kind === "text") return x.text;
        if (x.closed && !x.tooBig) {
          widgets.push({ index: x.index, title: x.title });
          return "";
        }
        return x.closed ? `\`\`\`html\n${x.html}\n\`\`\`` : `\`\`\`html\n${x.html}`;
      })
      .map((x) => x.replace(/^\n+|\n+$/g, ""))
      .filter((x) => x.trim())
      .join("\n\n");
    return { ...p, text };
  });
  return { parts: out, widgets };
}

/**
 * An answer being written (3.5.9): a widget block shows as a short line until it is closed and the
 * answer is recorded, never as its code.
 */
export function streamingWithoutWidgets(text: string): string {
  if (!/(`{3,}|~{3,})\s*widget\b/i.test(text)) return text;
  return answerSegments(text)
    .map((x) => (x.kind === "text" ? x.text : `\n_${t("widgetPreparing")}_\n`))
    .join("\n\n");
}

/** The conversation open in front of the person, if the active tab is one. */
/** The name the person knows an engine by (p3.15.12). */
function engineName(id: string): string {
  return id === "claude-subscription" ? "Claude" : id === "chatgpt-subscription" ? "ChatGPT" : id;
}

export function frontSession(): string | undefined {
  const tab = tabs.value.find((x) => x.id === activeTab.value);
  // Inside RGCompanion the conversation is the one the app opened the Canvas from (G42.0).
  return tab?.type === "chat" ? tab.sessionId : embedParams()?.session;
}

/** Their question card stands for these calls: no tool line for them. */
const QUESTION_TOOLS = new Set(["ask_user", "propose_plan"]);

/** Turns a session's events into what the chat shows. Pure: tested without a browser. */
/**
 * A note from the browser when the page is not in view (2026-11-05, as Zed and Claude Desktop
 * do): an agent finished, or waits for an approval or an answer; God's advice. Only once allowed
 * (Settings › Notifications), by the person's choices there; a click opens the right place (P.1).
 */
function notifyHidden(n: PageNotice): void {
  if (!noticeSettings.value) void loadNoticeSettings().catch(() => {});
  notifyPage(n, noticeSettings.value);
}

/** Our tools that make things, by what they make (2026-11-19). */
const GENERATION_TOOLS: Record<string, "image" | "video" | "audio"> = {
  image_generation: "image",
  generate_image: "image",
  video_generation: "video",
  audio_generation: "audio",
};

/**
 * What is being made right now (2026-11-19): the last call to a generation tool still without its
 * result, ours or the model's own (logged as ours). The chat shows «generating a picture» for it
 * instead of «reading the context».
 */
export function generatingNow(events: readonly Event[]): "image" | "video" | "audio" | undefined {
  const open = new Map<string, "image" | "video" | "audio">();
  for (const e of events) {
    if (!e.payload) continue;
    if (e.type === "tool.call") {
      const kind = GENERATION_TOOLS[e.payload.tool];
      if (kind) open.set(e.payload.callId, kind);
    } else if (e.type === "tool.result") open.delete(e.payload.callId);
    else if (e.type === "message.user" && e.payload.from !== "redgiant") open.clear();
  }
  return [...open.values()].at(-1);
}

/** What is wrong with a model that did not answer, in words (`turn.failed`, `turn.fallback`). */
export function turnWhy(f: { provider: string; why: string; detail?: string | undefined }): string {
  const vars = { provider: f.provider, detail: f.detail ?? "" };
  switch (f.why) {
    case "provider_missing":
      return t("turnWhy_provider_missing", vars);
    case "key_rejected":
      return t("turnWhy_key_rejected", vars);
    case "no_models":
      return t("turnWhy_no_models", vars);
    case "model_missing":
      return t("turnWhy_model_missing", vars);
    default:
      return t("turnWhy_error", vars);
  }
}

export function buildItems(events: Event[]): ChatItem[] {
  const items: ChatItem[] = [];
  // Calls by id, oldest first: an id given twice (an engine's two calls in the same instant,
  // 3.5.4) still pairs each result with its own call instead of leaving one spinning.
  const tools = new Map<string, Extract<ChatItem, { kind: "tool" }>[]>();
  /** Calls with no result yet: once the model speaks again they cannot be running any more. */
  const open = new Set<Extract<ChatItem, { kind: "tool" }>>();
  const asked = new Map<string, Extract<ChatItem, { kind: "question" }>>();
  /** The last closing summary at the step limit: a message after it takes its «Continue» away. */
  let limited: Extract<ChatItem, { kind: "assistant" }> | undefined;
  /** A routing line still waiting for its message (3.12). */
  let routing: Extract<ChatItem, { kind: "routed" }> | undefined;
  for (const e of events) {
    const key = `e${e.seq}`;
    if (e.payload === null) {
      items.push({ kind: "notice", key, tone: "warn", text: `${e.type} (erased)` });
      continue;
    }
    switch (e.type) {
      case "message.user":
        // RedGiant's own note to the model (the step limit): the answer is what the person reads.
        if (e.payload.from === "redgiant") break;
        if (limited) {
          delete limited.stepLimit;
          limited = undefined;
        }
        if (routing) {
          routing.userSeq = e.seq;
          routing = undefined;
        }
        items.push({
          kind: "user",
          key,
          seq: e.seq,
          // Said by voice (G38.4): the note for the model at its end is not the person's words.
          text: e.payload.via === "voice" ? stripVoiceHint(e.payload.text) : e.payload.text,
          ts: e.ts,
          images: e.payload.images ?? [],
          ...(e.payload.from && { from: e.payload.from }),
          ...(e.payload.quotes?.length && { quotes: e.payload.quotes }),
          ...(e.payload.via && { via: e.payload.via }),
          ...(e.payload.movedFrom && { movedFrom: e.payload.movedFrom }),
          ...(e.payload.truncated && { cut: [e.seq] }),
        });
        break;
      // God's topics (3.12): how a message got here, and an exchange moved elsewhere.
      case "secret.flagged":
        items.push({ kind: "flagged", key, targetSeq: e.payload.targetSeq });
        break;
      case "topic.routed":
        routing = {
          kind: "routed",
          key,
          seq: e.seq,
          via: e.payload.via,
          uncertain: e.payload.uncertain === true,
        };
        items.push(routing);
        break;
      case "message.moved":
        items.push({
          kind: "moved",
          key,
          seq: e.payload.seq,
          throughSeq: e.payload.throughSeq,
          toSessionId: e.payload.toSessionId,
        });
        break;
      case "session.forked":
        items.push({
          kind: "fork",
          key,
          fromSessionId: e.payload.fromSessionId,
          ...(e.payload.fromTitle && { fromTitle: e.payload.fromTitle }),
          how: e.payload.how ?? "edit",
        });
        break;
      case "message.assistant": {
        // A final answer after these calls (no tool asked for): whatever they were, they are
        // over, their result was lost (a turn cancelled while they ran). A message that asks
        // for tools may be recorded after its own calls started (an engine), so it does not.
        if (e.payload.stopReason !== "tool_use") {
          for (const c of open) c.result = { ok: false, output: t("toolNoResult") };
          open.clear();
        }
        // Its ```widget blocks become widgets after it (3.5.9); the text keeps the rest.
        const { parts, widgets } = splitWidgets(
          e.payload.parts.filter((p) => p.type !== "tool_call"),
        );
        items.push({
          kind: "assistant",
          key,
          seq: e.seq,
          ts: e.ts,
          parts,
          metrics: e.payload.metrics,
          costUsd: e.payload.costUsd,
          ...(e.payload.costUnknown && { costUnknown: true }),
          ...(e.payload.truncated && { cut: [e.seq] }),
          model: e.payload.model,
          stopReason: e.payload.stopReason,
          // Older or hand-made events may lack the provider. An external ACP agent's (G38.6) have
          // no figures either: its program counts nothing RedGiant could show.
          ...(((e.payload.provider ?? "").startsWith("import:") ||
            e.payload.provider === "acp") && {
            imported: true,
          }),
        });
        if (e.payload.stepLimit) {
          limited = items.at(-1) as Extract<ChatItem, { kind: "assistant" }>;
          limited.stepLimit = true;
        }
        if (e.sessionId)
          for (const w of widgets)
            items.push({
              kind: "widget",
              key: `${key}w${w.index}`,
              sessionId: e.sessionId,
              seq: e.seq,
              index: w.index,
              title: w.title,
            });
        break;
      }
      // A conversation brought in from ChatGPT or Claude (G36.7): said once, at its top.
      case "session.imported": {
        const source =
          e.payload.source === "chatgpt"
            ? "ChatGPT"
            : e.payload.source === "claude"
              ? "Claude"
              : e.payload.source;
        const at = e.payload.updatedAt ?? e.payload.createdAt;
        items.push({
          kind: "notice",
          key,
          tone: "info",
          text: t("impChatNotice", {
            source,
            date:
              at && !Number.isNaN(Date.parse(at)) ? ` (${new Date(at).toLocaleDateString()})` : "",
          }),
        });
        break;
      }
      case "tool.call": {
        if (QUESTION_TOOLS.has(e.payload.tool)) break;
        const item = {
          kind: "tool" as const,
          key,
          callId: e.payload.callId,
          tool: e.payload.tool,
          input: e.payload.input,
          ...(e.payload.truncated && { cut: [e.seq] }),
        };
        tools.set(e.payload.callId, [...(tools.get(e.payload.callId) ?? []), item]);
        open.add(item);
        items.push(item);
        break;
      }
      case "tool.result": {
        const same = tools.get(e.payload.callId) ?? [];
        const call = same.find((c) => !c.result) ?? same.at(-1);
        if (call) open.delete(call);
        if (call && e.payload.truncated) call.cut = [...(call.cut ?? []), e.seq];
        if (call)
          call.result = {
            ok: e.payload.ok,
            output: e.payload.output,
            // What canvas_look drew for the agent (G36.12): the person sees what it saw.
            ...(call.tool === "canvas_look" &&
              e.payload.images?.length && { images: e.payload.images }),
          };
        break;
      }
      // A call made by the agent's program (run_script): shown like any other, marked so.
      case "script.call":
        items.push({
          kind: "tool",
          key,
          callId: key,
          tool: e.payload.name,
          input: e.payload.input,
          result: { ok: e.payload.ok, output: e.payload.output },
          viaScript: true,
        });
        break;
      case "question.asked": {
        const item = {
          kind: "question" as const,
          key,
          requestId: e.payload.requestId,
          questions: e.payload.questions,
          ...(e.payload.plan !== undefined && { plan: e.payload.plan }),
        };
        asked.set(e.payload.requestId, item);
        items.push(item);
        break;
      }
      case "question.answered": {
        const item = asked.get(e.payload.requestId);
        if (item) item.answers = e.payload.answers;
        break;
      }
      case "permission.requested":
        items.push({
          kind: "notice",
          key,
          tone: "warn",
          text: `${e.payload.reason} (${e.payload.askedTo})`,
        });
        break;
      case "permission.granted":
        items.push({
          kind: "grant",
          key,
          god: e.payload.byName,
          agent: e.payload.agentName,
          permission: e.payload.kind,
          name: e.payload.name,
          why: e.payload.why,
          revoked: e.payload.action === "revoked",
        });
        break;
      case "permission.resolved":
        items.push({
          kind: "notice",
          key,
          tone:
            e.payload.decision === "allow"
              ? "ok"
              : e.payload.decision === "deny"
                ? "error"
                : "info",
          text: `${e.payload.decision} (${e.payload.by})${e.payload.reason ? `: ${e.payload.reason}` : ""}`,
        });
        break;
      case "hook.blocked":
        items.push({ kind: "notice", key, tone: "error", text: e.payload.reason });
        break;
      case "compaction":
        items.push({
          kind: "compaction",
          key,
          seq: e.seq,
          summary: e.payload.summary,
          reason: e.payload.reason ?? "auto",
          undone: false,
          undoable: false,
        });
        break;
      case "session.tools_added":
        // An MCP server connected while the conversation was open (p3.20.7).
        if (e.payload.by === "mcp")
          items.push({
            kind: "notice",
            key,
            tone: "info",
            text: t("mcpJoinedNotice", { server: e.payload.entry }),
          });
        break;
      case "engine.catch_up":
        items.push({
          kind: "notice",
          key,
          tone: "info",
          text: t("engineCatchUpNotice", {
            engine: engineName(e.payload.engine),
            turns: String(e.payload.turns),
          }),
        });
        break;
      case "engine.lost":
        items.push({ kind: "notice", key, tone: "warn", text: t("engineLostNotice") });
        break;
      case "engine.compacted":
        items.push({
          kind: "compaction",
          key,
          seq: e.seq,
          summary: "",
          reason: "engine",
          undone: false,
          undoable: false,
        });
        break;
      case "variants.proposed":
        items.push({
          kind: "variants",
          key,
          sessionId: e.sessionId ?? "",
          proposalId: e.payload.proposalId,
          title: e.payload.title,
          count: e.payload.variants.length,
          chosen: null,
        });
        break;
      case "variants.answered": {
        const v = items.find(
          (i) => i.kind === "variants" && i.proposalId === e.payload?.proposalId,
        );
        if (v?.kind === "variants" && e.payload.choice) v.chosen = e.payload.variant;
        break;
      }
      case "file.sent":
        items.push({ kind: "file", key, ...e.payload });
        break;
      case "products.shown":
        items.push({
          kind: "products",
          key,
          ...(e.payload.title && { title: e.payload.title }),
          products: e.payload.products,
        });
        break;
      case "found.shown":
        items.push({ kind: "found", key, widget: e.payload });
        break;
      case "canvas.show":
        items.push({ kind: "canvas", key, title: e.payload.title, target: e.payload.target });
        break;
      case "cache.missed":
        items.push({
          kind: "cache",
          key,
          expected: e.payload.expected,
          cached: e.payload.cached,
        });
        break;
      case "compaction.undone": {
        const c = items.find((i) => i.kind === "compaction" && i.seq === e.payload?.compactionSeq);
        if (c?.kind === "compaction") c.undone = true;
        break;
      }
      case "agent.woken": {
        const p = e.payload;
        const text =
          p.kind === "timer"
            ? t("wokenTimer", { why: p.why ?? "" })
            : p.kind === "lines"
              ? t("wokenLines", { id: p.commandId ?? "" })
              : p.kind === "restart"
                ? t("wokenRestart", { id: p.commandId ?? "" })
                : t(p.failed ? "wokenExitFailed" : "wokenExitDone", {
                    id: p.commandId ?? "",
                    code:
                      p.exitCode === null || p.exitCode === undefined ? "-" : String(p.exitCode),
                  });
        items.push({
          kind: "notice",
          key,
          tone: p.failed ? "warn" : "info",
          text:
            p.merged && p.merged > 1
              ? `${text}${t("wokenMerged", { n: String(p.merged - 1) })}`
              : text,
        });
        break;
      }
      case "agent.wake_refused":
        items.push({
          kind: "notice",
          key,
          tone: "warn",
          text: t(`wakeRefused_${e.payload.reason}`),
        });
        break;
      case "agent.wake_cancelled":
        items.push({
          kind: "notice",
          key,
          tone: "info",
          text: t(`wakeCancelled_${e.payload.by}`, { n: String(e.payload.count) }),
        });
        break;
      case "task.opened":
        items.push({
          kind: "notice",
          key,
          tone: "info",
          text: `${e.payload.taskId}: ${e.payload.title}`,
        });
        break;
      case "task.verified":
        items.push({
          kind: "notice",
          key,
          tone: e.payload.passed ? "ok" : "error",
          text: e.payload.verifier,
        });
        break;
      case "task.closed":
        items.push({
          kind: "notice",
          key,
          tone: e.payload.outcome === "abandoned" ? "error" : "ok",
          text: `${e.payload.taskId}: ${e.payload.outcome}`,
        });
        break;
      case "rule.stopped":
        items.push({
          kind: "notice",
          key,
          tone: "error",
          text: t("ruleStoppedNotice", { name: e.payload.ruleName, reason: e.payload.reason }),
        });
        break;
      case "turn.failed":
        items.push(
          e.payload.why === "key_rejected"
            ? {
                kind: "notice",
                key,
                tone: "error",
                text: t("keyInvalidNotice", { provider: providerName(e.payload.provider) }),
                keyOf: e.payload.provider,
              }
            : {
                kind: "notice",
                key,
                tone: "error",
                text: t("turnFailedNotice", {
                  model: `${e.payload.provider}/${e.payload.model}`,
                  reason: turnWhy(e.payload),
                }),
              },
        );
        break;
      case "turn.fallback":
        items.push({
          kind: "notice",
          key,
          tone: "info",
          text: t(e.payload.via === "backup" ? "turnFallbackBackup" : "turnFallbackDefault", {
            from: `${e.payload.from.provider}/${e.payload.from.model}`,
            to: `${e.payload.to.provider}/${e.payload.to.model}`,
            reason: turnWhy({ ...e.payload.from, why: e.payload.why }),
          }),
          ...(e.payload.why === "key_rejected" && { keyOf: e.payload.from.provider }),
        });
        break;
      case "budget.exceeded":
        items.push({
          kind: "notice",
          key,
          tone: "error",
          text: `$ budget ${e.payload.scope}: ${e.payload.used} / ${e.payload.limit}`,
        });
        break;
    }
  }
  const last = [...items].reverse().find((i) => i.kind === "compaction" && !i.undone);
  if (last?.kind === "compaction" && last.reason === "manual") {
    const after = items.slice(items.indexOf(last) + 1);
    last.undoable = !after.some((i) => i.kind === "user" || i.kind === "assistant");
  }
  return items;
}

/** The side questions «Intanto» of a conversation (G36.24), oldest first. Pure. */
export function asidesOf(events: Event[]): AsideView[] {
  const promoted = new Set(
    events.flatMap((e) => (e.type === "aside.promoted" && e.payload ? [e.payload.asideId] : [])),
  );
  return events.flatMap((e) =>
    e.type === "aside" && e.payload
      ? [
          {
            id: e.payload.id,
            seq: e.seq,
            at: e.ts,
            question: e.payload.question,
            answer: e.payload.answer,
            model: e.payload.model,
            costUsd: e.payload.costUsd,
            ...(e.payload.error && { error: e.payload.error }),
            promoted: promoted.has(e.payload.id),
          },
        ]
      : [],
  );
}

// ---------- Live session views ----------

export interface SessionView {
  events: Event[];
  text: string;
  thinking: string;
  state: "idle" | "running";
  synced: boolean;
  /** A summary is being made while the person waits (G24.14). */
  compacting?: boolean;
  /** generate_image at work: its step and latest preview (base64 PNG). */
  drawing?: { percent: number; preview?: string } | undefined;
  /** The model request now running (2026-11-03): its phases for the progress line. */
  call?: ModelCall | undefined;
  /** Older events than the first one are on the server (p3.15.15, history in pages). */
  more?: boolean;
  /** The page of older events is being asked for. */
  loadingOlder?: boolean;
}

/**
 * The agent is at work and nothing on screen says so (3.12.8, the person's report: «God lavora ma non appare nulla che
 * mostri che sta lavorando»): no model request under way, no answer streaming, no summary, and no tool card of its own
 * still turning. Then a quiet line says it works, since when, and the tool under way when its card shows nothing.
 * Anything else that shows activity (a question, a picture being made) is checked by the caller.
 */
export function quietWork(
  v: SessionView,
  items: ChatItem[],
): { since: number; tool?: string } | undefined {
  if (v.state !== "running" || v.call || v.compacting || v.drawing || v.thinking || v.text)
    return undefined;
  const last = items[items.length - 1];
  if (last?.kind === "tool" && !last.result) return undefined;
  const lastEvent = v.events[v.events.length - 1];
  const since = lastEvent ? Date.parse(lastEvent.ts) : Date.now();
  const done = new Set(
    v.events.flatMap((e) => (e.type === "tool.result" && e.payload ? [e.payload.callId] : [])),
  );
  const open = [...v.events]
    .reverse()
    .find((e) => e.type === "tool.call" && e.payload && !done.has(e.payload.callId));
  const tool = open?.type === "tool.call" ? open.payload?.tool : undefined;
  return { since: Number.isFinite(since) ? since : Date.now(), ...(tool && { tool }) };
}

/**
 * One model request seen live: when it started, how far the prompt was read (local engines
 * report it), when the first word came and how much has been written since.
 */
export interface ModelCall {
  since: number;
  prefill?: { total: number; cached: number; processed: number; ms: number };
  firstToken?: number;
  chars: number;
  writing?: "text" | "thinking";
}

const newCall = (): ModelCall => ({ since: Date.now(), chars: 0 });

const sessions = new Map<string, Signal<SessionView>>();

/** A conversation's live view if the page has one, without making it (G40.2: the mascots' state). */
export const peekSessionView = (id: string): Signal<SessionView> | undefined => sessions.get(id);

export function sessionView(id: string): Signal<SessionView> {
  let s = sessions.get(id);
  if (!s) {
    s = signal<SessionView>({ events: [], text: "", thinking: "", state: "idle", synced: false });
    sessions.set(id, s);
  }
  return s;
}

/**
 * The events with one more, in the log's order (p3.5.4): one older than the last (what a follow
 * again brings after a gap) goes in its place, so the chat is the one a reload shows.
 */
export function withEvent(events: Event[], e: Event): Event[] {
  const last = events.at(-1);
  if (!last || last.seq < e.seq) return [...events, e];
  const at = events.findIndex((x) => x.seq > e.seq);
  return [...events.slice(0, at), e, ...events.slice(at)];
}

const olderWaiting = new Map<string, { done: () => void; timer: ReturnType<typeof setTimeout> }>();

/** The answer (or the loss) of a page of older events came: whoever waits for it goes on. */
function settleOlder(sessionId: string): void {
  const w = olderWaiting.get(sessionId);
  if (!w) return;
  clearTimeout(w.timer);
  olderWaiting.delete(sessionId);
  w.done();
}

/** How long a page of older events is waited for before the view may ask again. */
export const OLDER_WAIT = 30_000;

/**
 * Asks for the page before the oldest event of a conversation (p3.15.15) and resolves once it
 * came (or after `OLDER_WAIT`, when the connection dropped). One request at a time per
 * conversation; nothing happens when there is no older event or the view is not following.
 */
export function loadOlder(
  sessionId: string,
  /** Where the request goes: the live connection (tests give their own). */
  send: ((m: ClientMessage) => void) | undefined = live ? (m) => live?.send(m) : undefined,
): Promise<void> {
  const view = sessionView(sessionId);
  const first = view.value.events[0]?.seq;
  const waiting = olderWaiting.get(sessionId);
  if (waiting) return new Promise<void>((ok) => chain(sessionId, ok));
  if (!view.value.more || first === undefined || !send) return Promise.resolve();
  view.value = { ...view.value, loadingOlder: true };
  return new Promise<void>((ok) => {
    const timer = setTimeout(() => {
      olderWaiting.delete(sessionId);
      view.value = { ...view.value, loadingOlder: false };
      ok();
    }, OLDER_WAIT);
    olderWaiting.set(sessionId, { done: ok, timer });
    send({ type: "session.page", sessionId, beforeSeq: first });
  });
}

function chain(sessionId: string, ok: () => void): void {
  const w = olderWaiting.get(sessionId);
  if (!w) {
    ok();
    return;
  }
  const done = w.done;
  w.done = () => {
    done();
    ok();
  };
}

/**
 * Loads older pages until the event with `seq` is in the view (p3.15.15: a saved passage, a
 * quote, a jump); false when it never comes (the log has no such event, or the link is down).
 */
export async function ensureLoaded(
  sessionId: string,
  seq: number,
  send?: (m: ClientMessage) => void,
): Promise<boolean> {
  const view = sessionView(sessionId);
  for (let guard = 0; guard < 500; guard++) {
    const events = view.value.events;
    if (events.some((e) => e.seq <= seq)) return true;
    if (!view.value.more) return false;
    const before = events[0]?.seq;
    await loadOlder(sessionId, send);
    if (view.value.events[0]?.seq === before) return false;
  }
  return false;
}

/**
 * Reads whole the events a follower was sent cut (p3.15.15, «Show all»): they take the place of
 * the cut ones in the conversation's view.
 */
export async function expandCut(
  sessionId: string,
  seqs: readonly number[],
  read: (seq: number) => Promise<Event> = (seq) => getApi().sessionEvent(sessionId, seq),
): Promise<void> {
  const whole = await Promise.all(seqs.map(read));
  const by = new Map(whole.map((e) => [e.seq, e]));
  const view = sessionView(sessionId);
  view.value = { ...view.value, events: view.value.events.map((e) => by.get(e.seq) ?? e) };
}

/** The events with these erased for good (3.9.8): their words gone, as the log has them now. */
export function withErased(events: Event[], seqs: readonly number[]): Event[] {
  const gone = new Set(seqs);
  return events.map((e) => (gone.has(e.seq) ? ({ ...e, payload: null } as unknown as Event) : e));
}

/**
 * The events with many more (a history), once each and in the log's order. The usual case, all
 * after the last one the view has, costs one copy.
 */
export function withEvents(events: Event[], more: Event[]): Event[] {
  if (more.length === 0) return events;
  const last = events.at(-1)?.seq ?? -1;
  let sorted = true;
  for (let i = 0; i < more.length; i++)
    if ((more[i] as Event).seq <= (i === 0 ? last : (more[i - 1] as Event).seq)) sorted = false;
  if (sorted) return events.length === 0 ? more : [...events, ...more];
  const bySeq = new Map<number, Event>();
  for (const e of events) bySeq.set(e.seq, e);
  for (const e of more) if (!bySeq.has(e.seq)) bySeq.set(e.seq, e);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

/** Applies one server message to the views (events deduplicated by sequence number). */
/** The agents' browser (G24.14b): its latest frame and who drives it. */
export const browserScreen = signal<{
  frame?: { data: string; width: number; height: number };
  control: "agents" | "person";
  url: string;
  /** The agent being taught a task. */
  teaching?: string | undefined;
  unavailable?: boolean;
}>({ control: "agents", url: "" });

/** Each open device's screen (3.11): its latest frame, state and who drives it. */
export interface DeviceScreenState {
  frame?: { data: string; width: number; height: number };
  state: "off" | "starting" | "on" | "unauthorized" | "offline";
  control: "agents" | "person";
  error?: string | undefined;
  /** Several taps changed nothing: offer «Repair touches» (3.12.2). */
  hint?: "touches" | undefined;
}
export const deviceScreens = signal<Record<string, DeviceScreenState>>({});
/** Where each open device's H.264 goes (3.11 phase 7): its view's decoder, by device id. */
export const deviceVideoSinks = new Map<
  string,
  (m: Extract<ServerMessage, { type: "device.video" }>) => void
>();

function deviceScreen(id: string, patch: Partial<DeviceScreenState>): void {
  const cur = deviceScreens.value[id] ?? { state: "starting", control: "agents" };
  deviceScreens.value = { ...deviceScreens.value, [id]: { ...cur, ...patch } };
}

/** Opens a device in the area on the right (3.11). */
export function openDevice(device: string, title: string): void {
  openTab({ id: `device:${device}`, type: "device", title, device });
}

export function applyMessage(m: ServerMessage): void {
  switch (m.type) {
    // A new link, the first or after a drop (p3.8.9: the person's server restarted after a
    // blackout): the server sends every waiting request and question again right after it, so the
    // ones answered elsewhere meanwhile, or gone with the old process, go from the page too.
    // What changed in the lists meanwhile never came as a message: they are read again.
    case "welcome":
      approvals.value = [];
      questions.value = [];
      if (api) {
        refreshSoon(true);
        void refreshProjects().catch(() => {});
      }
      return;
    case "browser.frame":
      browserScreen.value = {
        ...browserScreen.value,
        frame: { data: m.data, width: m.width, height: m.height },
      };
      return;
    case "device.frame":
      deviceScreen(m.id, { frame: { data: m.data, width: m.width, height: m.height } });
      return;
    case "device.state":
      deviceScreen(m.id, { state: m.state, control: m.control, error: m.error, hint: m.hint });
      return;
    case "device.video":
      deviceVideoSinks.get(m.id)?.(m);
      return;
    case "browser.state":
      browserScreen.value = {
        ...browserScreen.value,
        control: m.control,
        url: m.url,
        teaching: m.teaching,
      };
      return;
    // The editor (G37.1): one file's revisions, in the host's order.
    case "doc.opened":
    case "doc.changed":
    case "doc.ack":
    case "doc.rejected":
    case "doc.replaced":
    case "doc.presence":
    case "doc.proposals":
    case "doc.mode":
    case "doc.saved":
    case "doc.held":
      docMessage(m);
      return;
    // An agent looks at the canvas (G36.12): what it shows and where the person is, once.
    // After the moves and the tabs it just got (p3.5.6), never more than a moment later.
    case "canvas.query": {
      const requestId = m.requestId;
      const open = sideViews.value.filter((v) => v.type === "canvas").map((v) => v.id);
      void settled(open).then(() =>
        live?.send({ type: "canvas.state", requestId, state: canvasSnapshot() }),
      );
      return;
    }
    case "error":
      if (m.code === "unavailable")
        browserScreen.value = { ...browserScreen.value, unavailable: true };
      else lastError.value = tOptional(`err_${m.code}`, m.params ?? {}) ?? m.message;
      return;
    case "event": {
      const v = sessionView(m.sessionId);
      if (v.value.events.some((e) => e.seq === m.event.seq)) return;
      const done = m.event.type === "message.assistant";
      // Shown while the person watches: the canvas opens by itself (not when the log replays).
      if (v.value.synced) canvasEvent(m.sessionId, m.event);
      // A request ends with its message; while the turn runs, a user message or a tool's
      // result means the next request is being prepared.
      const next =
        v.value.state === "running" &&
        (m.event.type === "tool.result" || m.event.type === "message.user");
      // A tool runs (2026-11-19: an engine's own picture comes without a model message first):
      // no model request is under way until its result.
      const tooling = m.event.type === "tool.call";
      v.value = {
        ...v.value,
        events: withEvent(v.value.events, m.event),
        ...(done && { text: "", thinking: "", call: undefined }),
        ...(next && { call: newCall() }),
        ...(tooling && { call: undefined }),
        // The picture is in the tool's result now: the live preview goes.
        ...(m.event.type === "tool.result" && { drawing: undefined }),
      };
      return;
    }
    case "turns.queue": {
      const { type: _type, ...view } = m;
      turnQueue.value = view;
      return;
    }
    // An agent of the person's showed a file from a conversation this page does not follow
    // (p3.5.3): the canvas opens all the same (the server sends live events only).
    case "canvas.open":
      canvasEvent(m.sessionId, m.event);
      return;
    // One of the person's conversations started or stopped (p3.5.3), followed or not.
    // A conversation the list does not have (a task just handed over) is fetched at once; a
    // known one may have just taken a task or closed one (p3.5.4): fetched again for its title.
    case "session.activity": {
      const known = sessionRows.value.find((r) => r.id === m.sessionId);
      if (known)
        sessionRows.value = sessionRows.value.map((r) =>
          r.id === m.sessionId
            ? {
                ...r,
                running: m.state === "running",
                ...(m.repliedAt && { repliedAt: m.repliedAt }),
              }
            : r,
        );
      if (!known || (m.state === "running") !== !!known.task) refreshSoon();
      // An agent made after the page loaded (one God just created and handed a task to,
      // p3.5.6): the team lines need it under its parent.
      if (!agents.value.some((a) => a.id === m.agentId)) refreshSoon(true);
      return;
    }
    // Agents, projects (with their subprojects) or conversations made or changed elsewhere
    // (p3.8.9: another page, the app, God, an automation): read again at once, not at the next
    // 15-second refresh.
    case "lists.changed":
      if (!api) return;
      if (m.lists.includes("prefs")) void refreshTeamOrder().catch(() => {});
      if (m.lists.includes("sessions") || m.lists.includes("agents"))
        refreshSoon(m.lists.includes("agents"));
      if (m.lists.includes("projects")) {
        void refreshProjects().catch(() => {});
        void refreshSubprojects().catch(() => {});
      }
      return;
    case "image.progress": {
      const v = sessionView(m.sessionId);
      v.value = {
        ...v.value,
        drawing: {
          percent: m.percent,
          ...((m.preview ?? v.value.drawing?.preview) && {
            preview: m.preview ?? v.value.drawing?.preview,
          }),
        },
      };
      return;
    }
    case "delta": {
      const v = sessionView(m.sessionId);
      const c = v.value.call ?? newCall();
      const call: ModelCall = {
        ...c,
        firstToken: c.firstToken ?? Date.now(),
        chars: c.chars + m.text.length,
        writing: m.kind,
      };
      v.value =
        m.kind === "text"
          ? { ...v.value, text: v.value.text + m.text, call }
          : { ...v.value, thinking: v.value.thinking + m.text, call };
      return;
    }
    case "prefill": {
      const v = sessionView(m.sessionId);
      const { total, cached, processed, ms } = m;
      v.value = {
        ...v.value,
        call: { ...(v.value.call ?? newCall()), prefill: { total, cached, processed, ms } },
      };
      return;
    }
    case "session.state":
      if (m.state === "idle" && sessionView(m.sessionId).value.state === "running")
        notifyHidden({
          kind: "message",
          title: PRODUCT_NAME,
          body: t("notifyDone"),
          tag: m.sessionId,
          open: () => void openSessionById(m.sessionId),
        });
      sessionView(m.sessionId).value = {
        ...sessionView(m.sessionId).value,
        state: m.state,
        call: m.state === "running" ? newCall() : undefined,
      };
      // A turn just ended: the plan's limits may have moved.
      if (m.state === "idle") void refreshLimits().catch(() => {});
      sessionRows.value = sessionRows.value.map((r) =>
        r.id === m.sessionId ? { ...r, running: m.state === "running" } : r,
      );
      return;
    case "session.compacting":
      sessionView(m.sessionId).value = { ...sessionView(m.sessionId).value, compacting: m.busy };
      return;
    // The stored history in one message (p3.5.4, as Officina's H14): one update, so one drawing
    // and one scroll, never one per event. Merged with what the view has (it is never emptied
    // first); a replay opens no canvas and rings nothing.
    case "session.history": {
      const v = sessionView(m.sessionId);
      // An older page (p3.15.15), asked for with `session.page`: before what the view has, and
      // nothing else changes (it is not the state of the conversation).
      if (m.beforeSeq !== undefined) {
        v.value = {
          ...v.value,
          events: withEvents(v.value.events, m.events),
          more: m.hasMore === true,
          loadingOlder: false,
        };
        settleOlder(m.sessionId);
        return;
      }
      // A tail page (p3.15.15) says whether older events remain; a follow again that only adds
      // what came since (incremental) or finds older events already here changes nothing.
      const first = m.events[0]?.seq;
      const haveOlder = first !== undefined && v.value.events.some((e) => e.seq < first);
      const more = m.incremental || haveOlder ? v.value.more : m.hasMore === true;
      v.value = {
        ...v.value,
        events: withEvents(v.value.events, m.events),
        synced: true,
        text: "",
        thinking: "",
        drawing: undefined,
        ...(more !== undefined && { more }),
        loadingOlder: false,
      };
      settleOlder(m.sessionId);
      return;
    }
    // Followed (again, after a reconnection): what was streaming before is stale (p3.5.4); what
    // comes next and the state that follows say where the conversation really is.
    case "session.synced":
      sessionView(m.sessionId).value = {
        ...sessionView(m.sessionId).value,
        synced: true,
        text: "",
        thinking: "",
        drawing: undefined,
      };
      return;
    case "permission.request":
      if (!approvals.value.some((r) => r.requestId === m.request.requestId)) {
        approvals.value = [...approvals.value, m.request];
        notifyHidden({
          kind: "request",
          critical: Array.isArray(m.request.danger) && isCriticalRequest(m.request),
          title: PRODUCT_NAME,
          body: t("notifyApproval", { name: m.request.agentName }),
          tag: `req:${m.request.requestId}`,
          open: () => {
            if (m.request.sessionId) void openSessionById(m.request.sessionId);
          },
        });
      }
      return;
    case "permission.closed":
      approvals.value = approvals.value.filter((r) => r.requestId !== m.requestId);
      return;
    // An artifact's bridge call answered (3.6, G38.7): to the frame that asked.
    case "artifact.bridge.result":
      bridgeResult(m);
      return;
    case "question.request":
      if (!questions.value.some((q) => q.requestId === m.request.requestId)) {
        questions.value = [...questions.value, m.request];
        // A conversation the list does not have yet (a task just handed over): fetch it.
        if (!sessionRows.value.some((r) => r.id === m.request.sessionId)) refreshSoon();
        notifyHidden({
          kind: "question",
          title: PRODUCT_NAME,
          body: t("notifyQuestion", { name: m.request.agentName }),
          tag: `req:${m.request.requestId}`,
          open: () => void openSessionById(m.request.sessionId),
        });
      }
      return;
    case "question.closed":
      questions.value = questions.value.filter((q) => q.requestId !== m.requestId);
      return;
    case "board.changed":
      boardVersion.value++;
      return;
    case "room.changed":
      roomsVersion.value++;
      void refreshRooms();
      return;
    case "automations.changed":
      automationsVersion.value++;
      return;
    case "rules.changed":
      rulesVersion.value++;
      return;
    // God's friendly nudge (3.12.1): a notification, never a request; nothing waits for it.
    case "god.nudge":
      if (godNudge.value?.id !== m.nudge.id) {
        godNudge.value = m.nudge;
        // The full view's bell shows it too (God's name; «Open» goes to its topic, if any).
        // A personal word is Satellite's (13 December); work stays God's.
        const god =
          m.nudge.from === "satellite"
            ? SATELLITE_NAME
            : (agents.value.find((a) => a.kind === "god")?.name ?? "God");
        notices.value = [
          {
            runId: `nudge:${m.nudge.id}`,
            name: god,
            status: "ok",
            sessionId: m.nudge.topicId,
            text: m.nudge.text,
          },
          ...notices.value,
        ].slice(0, 50);
        notifyHidden({
          kind: "nudge",
          title: god,
          body: m.nudge.text,
          tag: `nudge:${m.nudge.id}`,
          open: () => openNudge(m.nudge),
        });
      }
      return;
    // God's advice (p3.16.0): «Oggi» and the counters refresh.
    case "god.advice":
      void loadGodToday().catch(() => {});
      return;
    case "automation.notice":
      if (!notices.value.some((n) => n.runId === m.runId)) {
        notices.value = [
          { runId: m.runId, name: m.name, status: m.status, sessionId: m.sessionId, text: m.text },
          ...notices.value,
        ].slice(0, 50);
        notifyHidden({
          kind: "automation",
          title: PRODUCT_NAME,
          body: `${m.name}: ${m.text.slice(0, 200)}`,
          tag: m.runId,
          open: () => {
            if (m.sessionId) void openSessionById(m.sessionId);
          },
        });
      }
      return;
    // God's topics changed (3.12): «Oggi» reads them again.
    case "topics.changed":
      if (api) refreshTopicsSoon();
      return;
    case "session.routed":
      lastRouted.value = { ...lastRouted.value, [m.sessionId]: m.routed };
      if (api) refreshTopicsSoon();
      return;
    case "platform.changed":
      platformVersion.value++;
      // A project archived or restored (here, by God or on another page) moves at once.
      void refreshProjects().catch(() => {});
      return;
  }
}

// ---------- Global state ----------

export const token = signal<string | null>(localStorage.getItem("rg.token"));
export const status = signal<"online" | "offline" | "connecting">("offline");
/** The page was connected once: losing it now is news (p3.5.4, «Collegamento perso»). */
export const everOnline = signal(false);
/** The projects in use: every list and choice shows these. */
export const projects = signal<Project[]>([]);
/** Archived projects (2026-11-09): only in their own section, read only. */
export const archivedProjects = signal<Project[]>([]);
/** Whether a project is archived now (its conversations and files are read only). */
export const isArchived = (projectId: string | null | undefined) =>
  !!projectId && archivedProjects.value.some((p) => p.id === projectId);
/** The projects from the server, split into those in use and the archived ones. */
export async function refreshProjects(): Promise<void> {
  setProjects(await getApi().projects());
}
function setProjects(all: Project[]): void {
  projects.value = all.filter((p) => !p.archivedAt);
  archivedProjects.value = all.filter((p) => p.archivedAt);
}
export const agents = signal<Agent[]>([]);
/** The Team page's order (p3.20.2), shared with the app through the server. */
export const teamOrderPref = signal<import("./api.js").TeamOrderPref>({
  teamOrder: "recent",
  teamManual: [],
});
export async function refreshTeamOrder(): Promise<void> {
  const p = await getApi().teamOrder();
  if (p && (p.teamOrder === "recent" || p.teamOrder === "mine") && Array.isArray(p.teamManual))
    teamOrderPref.value = p;
}
/** Chooses the order at once and keeps it on the server; the old one comes back if that fails. */
export async function saveTeamOrder(p: import("./api.js").TeamOrderPref): Promise<void> {
  const before = teamOrderPref.value;
  teamOrderPref.value = p;
  try {
    await getApi().setTeamOrder(p);
  } catch (err) {
    teamOrderPref.value = before;
    throw err;
  }
}
/**
 * The removed agents (p3.8.9), one entry per removal (those removed with it in `with`): their
 * history stays readable, «Restore» brings them back.
 */
export const removedAgents = signal<import("./api.js").RemovedAgent[]>([]);
export async function refreshRemovedAgents(): Promise<void> {
  const list = await getApi().removedAgents();
  removedAgents.value = Array.isArray(list) ? list : [];
}
/** The removal an agent went with (it, or the one above it removed with it), if it is removed. */
export function removalOf(agentId: string): import("./api.js").RemovedAgent | undefined {
  return removedAgents.value.find(
    (r) => r.id === agentId || r.removed.with.some((w) => w.id === agentId),
  );
}
/** Agents, conversations and removed agents again (after a removal or a restore). */
export async function refreshTeam(): Promise<void> {
  const [list] = await Promise.all([
    getApi().agents(),
    refreshConversations().catch(() => {}),
    refreshRemovedAgents().catch(() => {}),
  ]);
  agents.value = list;
}

/**
 * A project's orchestrator (3.8.9): the active one. One replaced after a stop stays in the list,
 * stopped, and the project opened it with its old sub-agents instead of the working team.
 */
export function projectLead(projectId: string, list: Agent[] = agents.value): Agent | undefined {
  const all = list.filter(
    (a) => a.kind === "orchestrator" && a.projectId === projectId && !a.subprojectId,
  );
  return all.find((a) => a.status === "active") ?? all.at(-1);
}
export const approvals = signal<PermissionRequestInfo[]>([]);
/** Automation messages sent to the web page, newest first, until the person dismisses them. */
export const notices = signal<
  { runId: string; name: string; status: string; sessionId: string | null; text: string }[]
>([]);
/** Questions and plans waiting for the human (G20.3). */
export const questions = signal<QuestionRequestInfo[]>([]);
export const budgets = signal<Budget[]>([]);
export const lastError = signal<string | null>(null);
/**
 * The «cannot be reached» banner closed by the person (p3.18.5), for the parts it named: it stays closed while the same
 * parts wait, and comes back when another one stops answering.
 */
export const noInternetClosed = signal<string | null>(localStorage.getItem("rg.noInternetClosed"));
export const waitingKey = (parts: { id: string }[]): string =>
  parts
    .map((p) => p.id)
    .sort()
    .join(",");
export function closeNoInternet(key: string): void {
  noInternetClosed.value = key;
  localStorage.setItem("rg.noInternetClosed", key);
}
/** The attachment being sent now, with its progress (p3.18.4: files of any size take time). */
export const uploadProgress = signal<JobProgress | null>(null);
/** Bumped on every board change pushed by the server: board views reload. */
export const boardVersion = signal(0);
/** Bumped when an automation is edited or one of its runs starts or ends. */
export const automationsVersion = signal(0);
/** Grows when the server says the person's rules changed (3.12, `rules.changed`). */
export const rulesVersion = signal(0);
/** Group chats (G24.12) and a counter that moves when any of them changes. */
export const rooms = signal<Room[]>([]);
/** Every project's subprojects (G24.13). */
export const subprojects = signal<Subproject[]>([]);
export async function refreshSubprojects(): Promise<void> {
  const a = getApi();
  const all = await Promise.all(
    projects.value.map((p) => a.subprojects(p.id).catch(() => [] as Subproject[])),
  );
  subprojects.value = all.flat();
}
export const roomsVersion = signal(0);
export async function refreshRooms(): Promise<void> {
  rooms.value = await getApi()
    .rooms()
    .catch(() => rooms.value);
}
/** Bumped on every platform change; the platform view reloads. */
export const platformVersion = signal(0);
/** How the platform runs: the header warns about metal and unisolated sandboxes. */
export const platformInfo = signal<PlatformInfo | null>(null);
/** The setup wizard has never been completed: it takes the whole page. */
export const firstRun = signal(false);

let api: Api | undefined;
let live: Live | undefined;

export const getApi = (): Api => {
  if (!api) throw new Error("Not signed in");
  return api;
};
export const getLive = (): Live => {
  if (!live) throw new Error("Not signed in");
  return live;
};

/** The flat subscriptions' windows (the header's bars when the open chat uses one). */
export const limits = signal<import("./api.js").PlanLimits[]>([]);
export async function refreshLimits(): Promise<void> {
  limits.value = await getApi()
    .limits()
    .catch(() => limits.value);
}

/**
 * A plan's bars in the header: 5h first (always there: a dash while the plan gives no figure for
 * it, 3.12.3), then the 7-day window, then the rest as the provider sent them (per-model ones).
 */
export function planBars(
  windows: import("./api.js").PlanLimits["windows"],
): { id: string; label: string; usedPct: number | null; resetsAt?: string | undefined }[] {
  const all: { id: string; label: string; usedPct: number | null; resetsAt?: string }[] = [
    ...windows,
  ];
  if (!all.some((w) => w.id === "5h")) all.push({ id: "5h", label: "5h", usedPct: null });
  const rank = (id: string) => (id === "5h" ? 0 : id === "7d" ? 1 : 2);
  return all.sort((a, b) => rank(a.id) - rank(b.id));
}

/** How often the open page asks for the plan's windows again (the server shares one reading). */
export const LIMITS_POLL_MS = 60_000;
let limitsTimer: ReturnType<typeof setInterval> | undefined;
/** While the page is open and the conversation uses a plan, read the windows every minute (3.15.12). */
export function startLimitsPolling(): void {
  if (limitsTimer) return;
  limitsTimer = setInterval(() => {
    if (typeof document !== "undefined" && document.hidden) return;
    const provider = activeChat()?.model?.provider;
    if (provider && limits.value.some((l) => l.provider === provider))
      void refreshLimits().catch(() => {});
  }, LIMITS_POLL_MS);
}

/** The model an agent inherits from its ancestors (RD13). */
export function inheritedModel(agentId: string) {
  let a = agents.value.find((x) => x.id === agentId);
  while (a) {
    if (a.model) return a.model;
    a = agents.value.find((x) => x.id === a?.parentId);
  }
  return undefined;
}

/** The open conversation and the model it uses (its own, or its agent's). */
export function activeChat() {
  const tab = tabs.value.find((x) => x.id === activeTab.value);
  if (tab?.type !== "chat") return undefined;
  const own = sessionRows.value.find((r) => r.id === tab.sessionId)?.model ?? undefined;
  const agent = agents.value.find((a) => a.id === tab.agentId);
  return { sessionId: tab.sessionId, model: own ?? agent?.model ?? inheritedModel(tab.agentId) };
}

export async function refresh(): Promise<void> {
  startLimitsPolling();
  const a = getApi();
  let all: Project[];
  [all, agents.value, approvals.value, budgets.value, platformInfo.value] = await Promise.all([
    a.projects(),
    a.agents(),
    a.approvals(),
    a.budgets(),
    a.platform(),
  ]);
  setProjects(all);
  // The rest in one round trip (3.5.11): awaited one after the other they were five more round
  // trips before the page showed (seconds on a slow phone network).
  await Promise.all([
    refreshConversations().catch(() => {}),
    refreshRemovedAgents().catch(() => {}),
    a
      .chatAgentIdOf()
      .catch(() => ({ id: null }))
      .then((r) => {
        chatAgentId.value = r.id;
      }),
    refreshRooms(),
    refreshSubprojects(),
    refreshLimits(),
  ]);
}

/**
 * What a link brings after '#' (G39.7): `#token=…` from the apps, the console or the installer
 * (a fragment never reaches the server, so no log holds it), `#tavola=…` from Telegram and
 * `#open=settings` from RGCompanion's «All settings» (G40.8, with its device token). All are taken
 * out of the address bar at once, the rest of the fragment stays; the token is kept by `signIn`
 * when it works.
 */
export function takeFromLink(): {
  token?: string;
  board?: string;
  open?: "settings";
  /**
   * A file to show in the Canvas (`#open=canvas&scope=…&path=…`, G42.8): RGCompanion's «Open in
   * the browser» for a document its web view cannot edit. No token: the person signs in here.
   */
  file?: { scope: string; path: string };
  /** RGCompanion's theme and language (G42.0): for this page only, never saved. */
  theme?: "light" | "dark";
  lang?: "it" | "en";
} {
  const hash = new URLSearchParams(location.hash.slice(1));
  const token = hash.get("token")?.trim() || undefined;
  const board = hash.get("tavola") || undefined;
  const open = hash.get("open") === "settings" ? "settings" : undefined;
  const scope = hash.get("scope")?.trim();
  const path = hash.get("path")?.trim();
  const file =
    hash.get("open") === "canvas" && scope && path && scope.length <= 200 && path.length <= 4000
      ? { scope, path }
      : undefined;
  const t = hash.get("theme");
  const theme = t === "light" || t === "dark" ? t : undefined;
  const l = hash.get("lang");
  const lang = l === "it" || l === "en" ? l : undefined;
  if (!hash.has("token") && !hash.has("tavola") && !hash.has("open")) return {};
  hash.delete("token");
  hash.delete("tavola");
  hash.delete("open");
  if (file) {
    hash.delete("scope");
    hash.delete("path");
  }
  hash.delete("theme");
  hash.delete("lang");
  const rest = hash.toString();
  history.replaceState(
    history.state,
    "",
    location.pathname + location.search + (rest ? `#${rest}` : ""),
  );
  return {
    ...(token && { token }),
    ...(board && { board }),
    ...(open && { open }),
    ...(file && { file }),
    ...(open && theme && { theme }),
    ...(open && lang && { lang }),
  };
}

/** Signs in with [t]; `keep: false` (the page inside RGCompanion, G42.0): the token stays in memory. */
export async function signIn(t: string, o: { keep?: boolean } = {}): Promise<void> {
  api = new Api(t);
  await api.projects(); // throws on a wrong token
  if (o.keep !== false) localStorage.setItem("rg.token", t);
  token.value = t;
  live?.close();
  live = new Live(t, applyMessage, (s) => {
    status.value = s;
    if (s === "online") everOnline.value = true;
  });
  // Asked together with the rest (3.5.11).
  const setup = api.setup().catch(() => ({ config: { completed: true } }));
  await refresh();
  const config = (await setup).config as { completed: boolean; ui?: UiMode; personName?: string };
  firstRun.value = !config.completed;
  setupLoaded(config);
}

export function signOut(): void {
  live?.close();
  live = undefined;
  api = undefined;
  localStorage.removeItem("rg.token");
  token.value = null;
}

/** Runs an action and shows its error in the header instead of throwing. */
export async function attempt<T>(f: () => Promise<T>): Promise<T | undefined> {
  try {
    lastError.value = null;
    return await f();
  } catch (err) {
    const code = err instanceof ApiError ? err.code : undefined;
    lastError.value = (code && tOptional(`err_${code}`)) || (err as Error).message;
    return undefined;
  }
}

// ---------- Layout (as in Officina): tabs in the middle, files and terminals on the right ----------

/** What the middle shows. */
export type Tab =
  | { id: string; type: "chat"; title: string; sessionId: string; agentId: string }
  | { id: string; type: "dailychat"; title: string; chatId: string | null }
  | { id: string; type: "board"; title: string; projectId: string | null }
  | { id: string; type: "inspector"; title: string; projectId: string }
  | { id: string; type: "settings"; title: string; section?: SettingsSection }
  | { id: string; type: "room"; title: string; roomId: string }
  /** A personal assistant's page, or a new one when `agentId` is null (G24.11). */
  | { id: string; type: "assistant"; title: string; agentId: string | null }
  /** Every chat, as cards in folders, and the group chats (2026-11-03). */
  | { id: string; type: "chats"; title: string }
  /** The person's saved passages (G40.14), opened from the Chat's page. */
  | { id: string; type: "saved"; title: string }
  /** The agents of one project, as a tree. */
  | { id: string; type: "agents"; title: string; projectId: string }
  /** An archived project, read only (2026-11-09): conversations, tasks, files; «Restore». */
  | { id: string; type: "archived"; title: string; projectId: string }
  /** A board of variants an agent published (G25.4), a page of its own as in Officina. */
  | { id: string; type: "tavola"; title: string; sessionId: string; proposalId: string };

/** What the area on the right shows, next to the chat. */
export type SideView =
  | { id: string; type: "terminal"; title: string; scope: string }
  /** The personal agents' browser, live (G24.14b). */
  | { id: string; type: "screen"; title: string }
  /** What an agent showed (G25.1). */
  | { id: string; type: "canvas"; title: string; target: CanvasTarget }
  /** An Android emulator or phone, live (3.11): `device` is its id (`avd:<name>` or a serial). */
  | { id: string; type: "device"; title: string; device: string };

export type SettingsSection =
  | "general"
  /** God, who follows the person's day: «Oggi» and the round's settings (p3.16.0). */
  | "god"
  /** The person's own rules (3.12): when, if, then. */
  | "rules"
  /** The machine, the role, storage and backups, SSH (G39.3). */
  | "system"
  | "setup"
  | "agents"
  | "memory"
  /** The person's portrait, built by itself from the conversations (3.9.4). */
  | "portrait"
  | "knowledge"
  | "automations"
  | "skills"
  | "connections"
  | "generation"
  | "keychain"
  | "telegram"
  | "chats"
  /** The secretary that answers other people on a business number or bot (3.12.4). */
  | "secretary"
  | "budgets"
  | "subscriptions"
  | "code"
  | "remote"
  | "backup"
  | "platform"
  /** The common tools, switched on and off (G34.5). */
  | "tools"
  /** Import from other agents (G36.7). */
  | "import"
  /** Background commands' and bash's limits (G36.16). */
  | "commands"
  /** What reaches the person, their classifier and its decisions (G36.17). */
  | "requests"
  /** The projects: archive one, the archived ones and «Restore» (2026-11-09). */
  | "projects"
  /** Every artifact of the person: open, export, import, delete (3.5.9). */
  | "artifacts"
  /** External ACP agents as workers, and RedGiant inside editors (G38.6). */
  | "acp"
  /** The person's machines over SSH (G38.2). */
  | "machines"
  /** Other RedGiant machines paired with this one (G39.4). */
  | "nodes"
  /** Android SDK, emulators, phones and iOS simulators here and on the nodes (3.11). */
  | "emulators"
  /** The person's phones and computers with RGCompanion, each with its own token (G40.1). */
  | "devices"
  /** Which notices reach the person, quiet hours, a test (P.1, 3.16). */
  | "notices"
  /** Hands-free voice on this device (G38.4). */
  | "voice";

/** Older ways to open things, still used by the views: they land in the new places. */
export type OpenRequest =
  | Tab
  | SideView
  | {
      id: string;
      type:
        | "files"
        | "extensions"
        | "telegram"
        | "automations"
        | "platform"
        | "setup"
        | "hierarchy"
        | "approvals"
        | "budgets";
      title: string;
      scope?: string;
    };

/** The ids each kind of tab needs to be drawn (a chat without its conversation cannot follow it). */
const TAB_NEEDS: Partial<Record<Tab["type"], string[]>> = {
  chat: ["sessionId", "agentId"],
  tavola: ["sessionId", "proposalId"],
  inspector: ["projectId"],
  agents: ["projectId"],
  archived: ["projectId"],
  room: ["roomId"],
};

/**
 * Whether a tab kept in the page's storage can be shown again: an id, a type, a title and the ids
 * its kind needs. One without them (written by hand, or by an older page) is left out: a chat tab
 * with no conversation sent the server a `session.follow` it rejects («Invalid message»).
 */
export function keptTab(x: unknown): x is Tab {
  if (!x || typeof x !== "object") return false;
  const o = x as Record<string, unknown>;
  if (typeof o.id !== "string" || typeof o.type !== "string" || typeof o.title !== "string")
    return false;
  return (TAB_NEEDS[o.type as Tab["type"]] ?? []).every(
    (k) => typeof o[k] === "string" && o[k] !== "",
  );
}

/** The middle's tabs as the page's storage kept them (`raw`), the ones that cannot be shown left out. */
export const loadTabs = (
  raw = localStorage.getItem("rg.tabs"),
): { tabs: Tab[]; active: string | null } => {
  try {
    const saved = JSON.parse(raw ?? "") as {
      tabs: unknown;
      active: string | null;
    };
    if (Array.isArray(saved.tabs)) {
      const kept = saved.tabs.filter(keptTab);
      const active = kept.some((x) => x.id === saved.active) ? saved.active : (kept[0]?.id ?? null);
      return { tabs: kept, active };
    }
  } catch {
    // fresh layout
  }
  return { tabs: [], active: null };
};

/**
 * A conversation in a window of its own (p3.20.0): the address carries `#session=<id>`. That window
 * shows this conversation alone, starts with no saved tabs and never writes them (the main window's
 * layout, in the same browser storage, stays as it is). Read once, before the address is cleaned.
 */
export const soloSession: string | null = (() => {
  try {
    const id = new URLSearchParams(location.hash.slice(1)).get("session")?.trim() ?? "";
    return /^[\w.:-]{1,120}$/.test(id) ? id : null;
  } catch {
    return null;
  }
})();

/**
 * The reasoning of a conversation in a window of its own (p3.20.6): `#reasoning=<id>[&seq=<n>]`.
 * Without `seq` it follows the newest reasoning live; with it, that stored answer's. Like the
 * conversation's window it starts with no saved tabs and never writes them.
 */
export const reasoningRoute: { sessionId: string; seq: number | null } | null = (() => {
  try {
    const q = new URLSearchParams(location.hash.slice(1));
    const id = q.get("reasoning")?.trim() ?? "";
    if (!/^[\w.:-]{1,120}$/.test(id)) return null;
    const raw = q.get("seq");
    const seq = raw !== null && /^\d{1,12}$/.test(raw) ? Number(raw) : null;
    return { sessionId: id, seq };
  } catch {
    return null;
  }
})();

/** A window of its own (the conversation's or its reasoning's): no saved tabs, never written. */
const aloneWindow = soloSession !== null || reasoningRoute !== null;

/** The address that opens a reasoning alone in a new window of this page. */
export function reasoningWindowUrl(sessionId: string, seq?: number | null): string {
  const base = `${location.origin}${location.pathname}#reasoning=${encodeURIComponent(sessionId)}`;
  return seq == null ? base : `${base}&seq=${seq}`;
}

/** Opens the reasoning of a conversation (of answer `seq` when given) in a new window. */
export function openReasoningWindow(sessionId: string, seq?: number | null): void {
  window.open(reasoningWindowUrl(sessionId, seq), "_blank", "noopener");
}

/**
 * The reasoning to show: the stored answer `seq`'s when given, else the one streaming now, else
 * the newest stored answer's that has any (until the next turn starts reasoning). Pure.
 */
export function reasoningOf(events: Event[], live: string, seq: number | null = null): string {
  const stored = buildItems(events).flatMap((i) =>
    i.kind === "assistant"
      ? [
          {
            seq: i.seq,
            text: i.parts
              .flatMap((p) => (p.type === "thinking" && p.text ? [p.text] : []))
              .join("\n\n"),
          },
        ]
      : [],
  );
  if (seq !== null) return stored.find((a) => a.seq === seq)?.text ?? "";
  if (live) return live;
  return stored.filter((a) => a.text).at(-1)?.text ?? "";
}

/** The address that opens a conversation alone in a new window of this page. */
export function sessionWindowUrl(sessionId: string): string {
  return `${location.origin}${location.pathname}#session=${encodeURIComponent(sessionId)}`;
}

/** Opens a conversation in a new window (a tab of the browser): signed in through the same storage. */
export function openSessionWindow(sessionId: string): void {
  window.open(sessionWindowUrl(sessionId), "_blank", "noopener");
}

const initialTabs = aloneWindow ? { tabs: [] as Tab[], active: null } : loadTabs();
export const tabs = signal<Tab[]>(initialTabs.tabs);
export const activeTab = signal<string | null>(initialTabs.active);
/**
 * What the canvas showed survives a reload (G34.1): its tabs are kept in the page's storage
 * (titles and targets only; the files are read again through their links).
 */
const loadCanvas = (): { views: SideView[]; active: string | null } => {
  try {
    const saved = JSON.parse(localStorage.getItem("rg.canvas") ?? "") as {
      views: SideView[];
      active: string | null;
    };
    const kept = Array.isArray(saved.views) ? saved.views.filter((v) => v.type === "canvas") : [];
    // Ids as they are now (p3.5.4: an open copy's old tab joins its original's), each once.
    const views: SideView[] = [];
    const renamed = new Map<string, string>();
    for (const v of kept) {
      const id = v.type === "canvas" ? canvasViewId(v.target) : v.id;
      renamed.set(v.id, id);
      const at = views.findIndex((x) => x.id === id);
      if (at >= 0) views[at] = { ...v, id };
      else views.push({ ...v, id });
    }
    const active = saved.active ? (renamed.get(saved.active) ?? null) : null;
    return { views, active };
  } catch {
    return { views: [], active: null };
  }
};
const initialCanvas = aloneWindow ? { views: [] as SideView[], active: null } : loadCanvas();
/** Files and terminals open on the right (terminals never survive a reload: their shells are gone). */
export const sideViews = signal<SideView[]>(initialCanvas.views);
export const activeSide = signal<string | null>(
  initialCanvas.active ?? initialCanvas.views[0]?.id ?? null,
);
/** On a phone the area on the right covers the chat: put aside (not closed) to see the chat. */
export const sideAside = signal(initialCanvas.views.length > 0);

/**
 * The area's width next to the chat (p3.3.2): dragged on its divider, kept on this device. Null is
 * the normal width (half of the room); the area never gets narrower than `SIDE_MIN` and always
 * leaves the chat `CHAT_MIN`.
 */
export const SIDE_MIN = 300;
export const CHAT_MIN = 420;
export const loadSideWidth = (): number | null => {
  try {
    const n = Number(localStorage.getItem("rg.sideWidth"));
    return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
  } catch {
    return null;
  }
};
export const sideWidth = signal<number | null>(loadSideWidth());
/** The area over the whole window (p3.3.2): the chat hidden, the tabs and «Back to chat» kept. */
export const sideMax = signal(false);

/** The width the area may take: at least `SIDE_MIN`, at most what leaves the chat its own. */
export function clampSideWidth(width: number, room: number): number {
  const most = Math.max(SIDE_MIN, room - CHAT_MIN);
  return Math.round(Math.min(most, Math.max(SIDE_MIN, width)));
}

/** Sets the area's width (clamped to the room it shares with the chat) and keeps it. */
export function setSideWidth(width: number, room: number): void {
  const w = clampSideWidth(width, room);
  sideWidth.value = w;
  try {
    localStorage.setItem("rg.sideWidth", String(w));
  } catch {
    // A full storage only forgets the width.
  }
}

/** Back to the normal width (a double click on the divider, or Enter on it). */
export function resetSideWidth(): void {
  sideWidth.value = null;
  try {
    localStorage.removeItem("rg.sideWidth");
  } catch {
    // nothing to forget
  }
}

/**
 * The divider with the keyboard: the arrows move it (Shift: further), Home and End take the
 * narrowest and widest area. The area is on the right, so the left arrow widens it. Null: a key
 * the divider leaves alone.
 */
export function sideWidthByKey(
  key: string,
  shift: boolean,
  width: number,
  room: number,
): number | null {
  const step = shift ? 120 : 24;
  if (key === "ArrowLeft") return clampSideWidth(width + step, room);
  if (key === "ArrowRight") return clampSideWidth(width - step, room);
  if (key === "Home") return clampSideWidth(SIDE_MIN, room);
  if (key === "End") return clampSideWidth(room, room);
  return null;
}

function persistCanvas(): void {
  // Inside RGCompanion the app keeps the tabs (G42.6): the page's own reopening stays as it was.
  if (embedded() || aloneWindow) return;
  const views = sideViews.value.filter((v) => v.type === "canvas");
  try {
    localStorage.setItem(
      "rg.canvas",
      JSON.stringify({
        views: views.slice(-12),
        active: views.some((v) => v.id === activeSide.value) ? activeSide.value : null,
      }),
    );
  } catch {
    // A full storage only loses the reopening.
  }
}
/** The project's file explorer on the right. */
export const explorerOpen = signal(localStorage.getItem("rg.explorer") === "1");
/** The phone's drawer with the left bar. */
export const drawerOpen = signal(false);

const persistTabs = () =>
  !aloneWindow &&
  localStorage.setItem("rg.tabs", JSON.stringify({ tabs: tabs.value, active: activeTab.value }));

/** The advice on NVIDIA's «CUDA Sysmem Fallback» closed by the person (G32.1): shown once. */
export const sysmemAdviceClosed = signal(localStorage.getItem("rg.sysmemAdvice") === "1");

export function closeSysmemAdvice(): void {
  sysmemAdviceClosed.value = true;
  localStorage.setItem("rg.sysmemAdvice", "1");
}

export function toggleExplorer(open = !explorerOpen.value): void {
  explorerOpen.value = open;
  localStorage.setItem("rg.explorer", open ? "1" : "0");
}

/**
 * The area on the right brought forward (a terminal, a file, a screen). On a phone the project's
 * files and the area both cover the chat, and the last one opened is the one on top: the files
 * close, so what was just opened is seen and used (the files' button brings them back over it).
 */
export function showSideArea(): void {
  sideAside.value = false;
  if (explorerOpen.value && coversNow()) toggleExplorer(false);
}

/**
 * A credential waiting to be written in the keychain (G33.4): from a magic automation's need
 * (service and host filled in) or from a secret the person was about to send in a chat (its value
 * too, kept only here in the page until saved or dropped).
 */
export const vaultDraft = signal<{
  service?: string;
  name?: string;
  hosts?: string[];
  value?: string;
} | null>(null);

/** The provider whose key Settings > Models opens at (set by «Renew or remove the key»). */
export const keyFocus = signal<string | undefined>(undefined);

/** Opens Settings at one provider's key, to renew or remove it. */
export function openProviderKey(provider: string): void {
  keyFocus.value = provider;
  openTab({ id: "settings", type: "settings", title: "", section: "subscriptions" });
}

/** Opens the keychain with a credential to add, already filled in. */
export function openVaultDraft(d: NonNullable<typeof vaultDraft.value>): void {
  vaultDraft.value = d;
  openTab({ id: "settings", type: "settings", title: "", section: "keychain" });
}

const SECTIONS: Record<string, SettingsSection> = {
  extensions: "connections",
  telegram: "telegram",
  automations: "automations",
  platform: "platform",
  setup: "setup",
  hierarchy: "agents",
  budgets: "budgets",
};

/** Opens something where it belongs: a tab in the middle, or a file or terminal on the right. */
export function openTab(req: OpenRequest): void {
  drawerOpen.value = false;
  if (req.type === "terminal" || req.type === "screen" || req.type === "device") {
    if (!sideViews.value.some((v) => v.id === req.id)) sideViews.value = [...sideViews.value, req];
    activeSide.value = req.id;
    showSideArea();
    return;
  }
  if (req.type === "files") {
    toggleExplorer(true);
    return;
  }
  if (req.type === "approvals") return;
  const tab: Tab =
    req.type in SECTIONS
      ? {
          id: "settings",
          type: "settings",
          title: "",
          section: SECTIONS[req.type] as SettingsSection,
        }
      : (req as Tab);
  const existing = tabs.value.find((x) => x.id === tab.id);
  tabs.value = existing ? tabs.value.map((x) => (x.id === tab.id ? tab : x)) : [...tabs.value, tab];
  activeTab.value = tab.id;
  persistTabs();
}

export function activateTab(id: string): void {
  activeTab.value = id;
  persistTabs();
}

export function closeTab(id: string): void {
  const index = tabs.value.findIndex((x) => x.id === id);
  tabs.value = tabs.value.filter((x) => x.id !== id);
  if (activeTab.value === id)
    activeTab.value = tabs.value[Math.min(index, tabs.value.length - 1)]?.id ?? null;
  persistTabs();
}

export function closeSide(id: string): void {
  forgetTab(id);
  const index = sideViews.value.findIndex((x) => x.id === id);
  sideViews.value = sideViews.value.filter((x) => x.id !== id);
  if (activeSide.value === id)
    activeSide.value = sideViews.value[Math.min(index, sideViews.value.length - 1)]?.id ?? null;
  // The last tab closed: the chat comes back, never an empty window.
  if (sideViews.value.length === 0) sideMax.value = false;
  persistCanvas();
}

/** A canvas tab's id: one tab per file (wherever it opens) or per port and page. */
/** A tab's id: an open copy shares its original's (p3.5.4, one tab per document). */
export function canvasViewId(target: CanvasTarget): string {
  return target.kind === "file"
    ? `canvas:${target.scope}:${copyOriginal(target.path) ?? target.path}`
    : `canvas:${target.agentId}:${target.port}:${target.path ?? ""}`;
}

/**
 * Opens (or brings forward) what an agent showed, in the area on the right (G25.1). `keep`: a
 * tab already open stays as it is (an agent moving in it, G36.12), only brought forward.
 */
export function openCanvas(title: string, target: CanvasTarget, keep = false): string {
  const id = canvasViewId(target);
  // Inside RGCompanion (G42.6) this page is one tab of the app's Canvas: another tab is the app's.
  if (embedded() && !sideViews.value.some((v) => v.id === id)) {
    toApp({ t: "open", title: title.slice(0, 300), target });
    return id;
  }
  // An open copy is shown in its original's tab, under the original's name (p3.5.4).
  const original = target.kind === "file" ? copyOriginal(target.path) : undefined;
  if (original) title = original.split(/[\\/]/).pop() ?? title;
  const view: SideView = { id, type: "canvas", title, target };
  const was = sideViews.value.find((v) => v.id === id);
  const open = !!was;
  // The tab gets another file (an open copy in its original's tab): its old place goes.
  if (!open) tabOpened(id);
  else if (
    !keep &&
    was.type === "canvas" &&
    was.target.kind === "file" &&
    target.kind === "file" &&
    was.target.path !== target.path
  )
    forgetPlace(id);
  if (!(open && keep))
    sideViews.value = open
      ? sideViews.value.map((v) => (v.id === id ? view : v))
      : [...sideViews.value, view];
  activeSide.value = id;
  showSideArea();
  persistCanvas();
  return id;
}

/**
 * A tab's file replaced by another in the same tab, without bringing it forward (p3.5.12: an
 * original shown through its open copy, found once the tab asked). Nothing when it is closed.
 */
export function retargetCanvas(id: string, target: CanvasTarget): void {
  const was = sideViews.value.find((v) => v.id === id);
  if (!was || was.type !== "canvas") return;
  if (was.target.kind === "file" && target.kind === "file" && was.target.path === target.path)
    return;
  forgetPlace(id);
  sideViews.value = sideViews.value.map((v) => (v.id === id ? { ...was, target } : v));
  persistCanvas();
}

/** What the canvas shows now, for an agent that looks (G36.12): tabs, the active one, places. */
export function canvasSnapshot(): CanvasState {
  const views = sideViews.value.filter(
    (v): v is Extract<SideView, { type: "canvas" }> => v.type === "canvas",
  );
  // Inside RGCompanion (G42.6): the app's tabs, with what this page knows of its own one.
  const app = embedded() ? appCanvasNow() : null;
  if (embedded()) {
    const own = views[0];
    const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    const tabs = app?.tabs ?? (own ? [{ title: own.title, target: own.target, active: true }] : []);
    return {
      visible: !hidden && (app ? app.visible : !!own),
      tabs: tabs.slice(-50).map((tab) => {
        const id = canvasViewId(tab.target);
        const place = id === own?.id ? placeOf(id) : undefined;
        const kind = id === own?.id ? kindOfTab(id) : undefined;
        return {
          ...tab,
          ...(kind && { kind }),
          ...(place && {
            place: {
              ...place,
              ...(place.selection && { selection: place.selection.slice(0, 2000) }),
            },
          }),
        };
      }),
    };
  }
  const active = views.find((v) => v.id === activeSide.value);
  const narrow = coversNow();
  const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
  return {
    visible: !!active && !hidden && !(narrow && sideAside.value),
    tabs: views.slice(-50).map((v) => {
      const place = placeOf(v.id);
      const kind = kindOfTab(v.id);
      return {
        title: v.title,
        target: v.target,
        active: v.id === active?.id,
        ...(kind && { kind }),
        ...(place && {
          place: {
            ...place,
            ...(place.selection && { selection: place.selection.slice(0, 2000) }),
          },
        }),
      };
    }),
  };
}

/**
 * Opens a knowledge citation (G36.4) at its point: a file in the Canvas at its page or line, a
 * web page in a new window of the browser.
 */
export async function openCitation(chunkId: string): Promise<void> {
  const r = await getApi().knowledgeOpen(chunkId);
  if ("url" in r) window.open(r.url, "_blank", "noopener,noreferrer");
  else if ("chat" in r)
    openSession({ id: r.chat.sessionId, agentId: r.chat.agentId, title: r.title });
  else if ("text" in r) citationNote.value = { title: r.title, text: r.text };
  else openCanvas(r.title, r.target);
}

/**
 * Asks the Knowledge page to open a collection's wiki (3.14.0): from a search hit that is a wiki
 * page (at that page) or from the collection's window.
 */
export const wikiAsk = signal<{ collectionId: string; slug?: string } | null>(null);

/** A cited mail's text (G36.6): it lives in the mailbox, so it is shown in a window. */
export const citationNote = signal<{ title: string; text: string } | null>(null);

/**
 * A citation in an answer (`#kb:<piece>`, made by renderAnswer from the agent's sources) opens
 * its file at the page or line instead of following the address.
 */
if (typeof document !== "undefined")
  document.addEventListener("click", (e) => {
    const a = (e.target as Element | null)?.closest?.("a[href^='#kb:']");
    if (!a) return;
    e.preventDefault();
    const id = (a.getAttribute("href") ?? "").slice(4);
    if (/^\d+$/.test(id)) void openCitation(id).catch(() => {});
  });

/**
 * A past conversation an agent found (`#conv:<session>`, Echo 3.9.6, `search_conversations`)
 * opens in its tab instead of following the address.
 */
if (typeof document !== "undefined")
  document.addEventListener("click", (e) => {
    const a = (e.target as Element | null)?.closest?.("a[href^='#conv:']");
    if (!a) return;
    e.preventDefault();
    const id = (a.getAttribute("href") ?? "").slice(6);
    if (/^[\w-]{1,200}$/.test(id)) void openSessionById(id).catch(() => {});
  });

/** Opens a board of variants as a page of its own (G25.4). */
export function openBoard(sessionId: string, proposalId: string, title: string): void {
  openTab({ id: `tavola:${proposalId}`, type: "tavola", title, sessionId, proposalId });
}

/** The scope the explorer shows: the active conversation's project, or God's platform. */
export function currentScope(): {
  scope: string;
  title: string;
  focus?: string;
  /** An archived project's files: shown, never changed (2026-11-09). */
  readOnly?: boolean;
} {
  const tab = tabs.value.find((x) => x.id === activeTab.value);
  const projectOf = (id: string | null | undefined) =>
    projects.value.find((p) => p.id === id) ?? archivedProjects.value.find((p) => p.id === id);
  let projectId: string | null | undefined;
  const agent =
    tab?.type === "chat"
      ? agents.value.find((a) => a.id === tab.agentId)
      : tab?.type === "assistant"
        ? agents.value.find((a) => a.id === tab.agentId)
        : undefined;
  // The personal agents' shared desk (G24.11).
  if (agent?.kind === "assistant") return { scope: "assistants", title: "Agents" };
  if (agent) projectId = agent.projectId;
  else if (tab?.type === "board" || tab?.type === "inspector" || tab?.type === "archived")
    projectId = tab.projectId;
  const project = projectOf(projectId ?? undefined);
  // A subproject's agent: the explorer opens on its folder (G24.13).
  const sub = agent?.subprojectId
    ? subprojects.value.find((x) => x.id === agent.subprojectId)
    : undefined;
  return project
    ? {
        scope: `project:${project.id}`,
        title: project.name,
        ...(sub && { focus: sub.dir }),
        ...(project.archivedAt && { readOnly: true }),
      }
    : { scope: "platform", title: "Platform" };
}

// ---------- Conversations for the left bar ----------

export interface SessionRow {
  id: string;
  agentId: string;
  projectId: string | null;
  createdAt: string;
  lastAt: string | null;
  /** When the agent last answered the person here (3.8.1): its mascot stays awake a while. */
  repliedAt?: string | null;
  title: string | null;
  pinned: boolean;
  archived: boolean;
  running: boolean;
  model?: { provider: string; model: string; effort?: string } | null;
  /** Its folder, if the person put it in one. */
  folder?: string | null;
  /** The conversation it goes on from (G36.23). */
  forkedFrom?: string | null;
  /** The title of the task it works on, while one is open (p3.5.4). */
  task?: string | null;
}

export const sessionRows = signal<SessionRow[]>([]);

/**
 * The person's agents at work and the line of turns waiting for a place (3.8.10, `turns.queue`):
 * the order is the server's, the one they start in.
 */
export const turnQueue = signal<TurnQueueView>({
  limit: null,
  working: 0,
  running: [],
  queued: [],
});

/** A waiting conversation's place in line, 1-based, and the line's length («2nd of 3»). */
export function queuePlace(sessionId: string): { place: number; of: number } | undefined {
  const q = turnQueue.value.queued;
  const i = q.findIndex((x) => x.sessionId === sessionId);
  return i < 0 ? undefined : { place: i + 1, of: q.length };
}
/** The Chat's agent (2026-11-03): its conversations are the chats. */
export const chatAgentId = signal<string | null>(null);
export const chatRows = signal<import("./api.js").ChatSummary[]>([]);

export async function refreshConversations(): Promise<void> {
  const a = getApi();
  [sessionRows.value, chatRows.value] = await Promise.all([
    a.sessions() as Promise<SessionRow[]>,
    a.chats(),
  ]);
}

/** The conversations again, once for a burst of news about ones the list does not have. */
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let refreshAgentsToo = false;
function refreshSoon(withAgents = false): void {
  if (withAgents) refreshAgentsToo = true;
  if (refreshTimer) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = undefined;
    const alsoAgents = refreshAgentsToo;
    refreshAgentsToo = false;
    void refreshConversations().catch(() => {});
    if (alsoAgents) {
      void getApi()
        .agents()
        .then((list) => {
          agents.value = list;
        })
        .catch(() => {});
      // Removed, restored, stopped or resumed elsewhere (p3.8.9): «Removed agents» follows too.
      void refreshRemovedAgents().catch(() => {});
    }
  }, 250);
}

/** Canvas events already acted on (the followed and the owner-wide copy may both arrive). */
const canvasSeen = new Set<string>();
/** An agent shows a file or acts on the canvas (G34.1, G36.12): its tab opens, once. */
function canvasEvent(sessionId: string, e: Event): void {
  if (e.type !== "canvas.show" && e.type !== "canvas.act") return;
  if (!e.payload) return;
  const key = `${sessionId}:${e.seq}`;
  if (canvasSeen.has(key)) return;
  canvasSeen.add(key);
  if (canvasSeen.size > 500) canvasSeen.delete(canvasSeen.values().next().value as string);
  // Inside RGCompanion (G42.6) the app opens the tabs itself (its own connection sees the same
  // events); this page only takes an agent's move in the tab it is.
  if (embedded()) {
    const id = canvasViewId(e.payload.target);
    if (e.type === "canvas.act" && sideViews.value.some((v) => v.id === id))
      order(id, e.payload.do);
    return;
  }
  if (e.type === "canvas.show") openCanvas(e.payload.title, e.payload.target);
  else order(openCanvas(e.payload.title, e.payload.target, true), e.payload.do);
}

/**
 * Opens a conversation by its id (the bell's and the requests' «apri», p3.5.3): from the list
 * when it is there, fetched again when it is not (a task handed over after the page loaded),
 * opened with the agent the request names otherwise. One that cannot be found says so.
 */
export async function openSessionById(sessionId: string, agentId?: string): Promise<boolean> {
  let row = sessionRows.value.find((r) => r.id === sessionId);
  if (!row) {
    await refreshConversations().catch(() => {});
    row = sessionRows.value.find((r) => r.id === sessionId);
  }
  if (row) {
    openSession(row);
    return true;
  }
  if (agentId && agents.value.some((a) => a.id === agentId)) {
    openSession({ id: sessionId, agentId, title: null });
    return true;
  }
  lastError.value = t("sessionNotFound");
  return false;
}

/** Opens one of an agent's conversations in the middle. */
export function openSession(row: { id: string; agentId: string; title: string | null }): void {
  const agent = agents.value.find((a) => a.id === row.agentId);
  openTab({
    id: `chat:${row.id}`,
    type: "chat",
    title: row.title ?? agent?.name ?? "",
    sessionId: row.id,
    agentId: row.agentId,
  });
}

/**
 * A place to go to once a conversation shows (G40.14: a saved passage opened from «Salvati»):
 * the view that shows it scrolls there, lights the passage up and clears this.
 */
export const pendingJump = signal<
  | { sessionId: string; seq: number; start?: number; end?: number; text: string }
  | { chatId: string; messageId: number; text: string }
  | null
>(null);

/** «Salvati» (G40.14): the person's saved passages, a tab of its own. */
export function openSaved(): void {
  openTab({ id: "saved", type: "saved", title: t("savedTitle") });
}

/** A new conversation with an agent. */
export async function newSession(agent: Agent): Promise<void> {
  const { sessionId } = await getApi().startSession(agent.id);
  await refreshConversations();
  openSession({ id: sessionId, agentId: agent.id, title: null });
}

/**
 * A project's name clicked in the left bar (p3.5.4): its orchestrator's latest conversation
 * (pinned or not, never an archived one) opens, or a new one starts when there is none.
 */
export async function openOrchestrator(agent: Agent): Promise<void> {
  const latest = sessionRows.value
    .filter((r) => r.agentId === agent.id && !r.archived)
    .sort((a, b) => (b.lastAt ?? b.createdAt).localeCompare(a.lastAt ?? a.createdAt))[0];
  if (latest) openSession(latest);
  else await newSession(agent);
}

/** Opens the latest conversation with an agent, or starts one. */
export async function openAgent(agent: Agent, fresh = false): Promise<void> {
  const a = getApi();
  // Demi-God and God: the conversation the chats use, so it goes on wherever the person writes.
  const shared = !fresh && (agent.kind === "demigod" || agent.kind === "god");
  const existing = fresh || shared ? [] : await a.sessions(agent.id);
  const sessionId = shared
    ? (await a.workSession(agent.id)).sessionId
    : (existing.at(-1)?.id ?? (await a.startSession(agent.id)).sessionId);
  openTab({
    id: `chat:${sessionId}`,
    type: "chat",
    title: agent.name,
    sessionId,
    agentId: agent.id,
  });
}

/**
 * Agents whose job changed a lot (G36.14): their instructions editor offers to have God rewrite
 * them for the new job. Only offered, never done by itself; cleared when answered.
 */
export const promptRewriteOffer = signal<Record<string, true>>({});
export function offerPromptRewrite(agentId: string, on: boolean): void {
  const { [agentId]: _was, ...rest } = promptRewriteOffer.value;
  promptRewriteOffer.value = on ? { ...rest, [agentId]: true } : rest;
}

// ---------- Sub-agents' tabs (p3.3.1, as Officina shows them) ----------

/** A sub-agent started from a conversation: its tab there. */
export interface SubTab {
  childSessionId: string;
  childAgentId: string;
  callId?: string | undefined;
  via: string;
  title: string;
  task: string;
  /** Its part of its conversation: the events after this one (a work conversation is reused). */
  fromSeq: number;
  startedAt: string;
  endedAt?: string | undefined;
  /** undefined while no end is recorded (working, or died with a restart). */
  ended?: "done" | "failed" | "stopped" | undefined;
  summary?: string | undefined;
  closed: boolean;
}

/** The tabs of a conversation's sub-agents, from its events (pure). A new task reopens a tab. */
export function subagentTabs(events: Event[]): SubTab[] {
  const tabs = new Map<string, SubTab>();
  for (const e of events) {
    if (e.payload === null) continue;
    if (e.type === "subagent.started") {
      const p = e.payload;
      // The same conversation given work again (a persistent agent): the tab follows the newest.
      tabs.delete(p.childSessionId);
      tabs.set(p.childSessionId, {
        childSessionId: p.childSessionId,
        childAgentId: p.childAgentId,
        callId: p.callId,
        via: p.via,
        title: p.title,
        task: p.task,
        // A brand-new conversation is all its own; a reused one from this task on.
        fromSeq: p.via.startsWith("run_subagent") ? 0 : e.seq,
        startedAt: e.ts,
        closed: false,
      });
    } else if (e.type === "subagent.ended") {
      const tab = tabs.get(e.payload.childSessionId);
      if (tab) {
        tab.ended = e.payload.status;
        tab.endedAt = e.ts;
        tab.summary = e.payload.summary;
      }
    } else if (e.type === "subagent.closed") {
      const tab = tabs.get(e.payload.childSessionId);
      if (tab) tab.closed = true;
    }
  }
  return [...tabs.values()];
}

/** What a tab's dot says: working, finished, failed, or stopped (also: died with a restart). */
export function subStatus(
  tab: SubTab,
  childRunning: boolean,
  parentRunning: boolean,
): "running" | "done" | "failed" | "stopped" {
  if (tab.ended) return tab.ended;
  return childRunning || parentRunning ? "running" : "stopped";
}

/** The last event of each sub-agent's conversation the person has seen (its "new" mark). */
export const subSeen = signal<Record<string, number>>(
  (() => {
    try {
      return JSON.parse(localStorage.getItem("rg.subSeen") ?? "{}") as Record<string, number>;
    } catch {
      return {};
    }
  })(),
);
export function markSubSeen(childSessionId: string, seq: number): void {
  if ((subSeen.value[childSessionId] ?? 0) >= seq) return;
  subSeen.value = { ...subSeen.value, [childSessionId]: seq };
  try {
    localStorage.setItem("rg.subSeen", JSON.stringify(subSeen.value));
  } catch {}
}

/** Which tab is open in each conversation, level by level (the sub-agents' sessions). */
export const subPath = signal<Record<string, string[]>>({});
export function openSubPath(rootSessionId: string, path: string[]): void {
  subPath.value = { ...subPath.value, [rootSessionId]: path };
}

// ---------- Background commands (p3.3.1) ----------

/** A background command as the strip shows it. */
export interface CommandRow {
  id: string;
  command: string;
  by: string;
  cwd: string;
  path: string;
  startedAt: string;
  endedAt?: string | undefined;
  status: "running" | "done" | "failed" | "stopped" | "interrupted";
  exitCode: number | null;
  /** Why it ended the way it did, when the code does not say (the person's stop, connection lost). */
  reason?: string | undefined;
  closed: boolean;
  /**
   * A restart cut it but it may still run on its machine (its process is recorded): shown with
   * «Stop», which goes to the machine. False once it ended.
   */
  canStop?: boolean | undefined;
}

/** The background commands of a conversation, from its events (pure). */
export function commandRows(events: Event[]): CommandRow[] {
  const rows = new Map<string, CommandRow>();
  const remoteIds = new Set<string>();
  for (const e of events) {
    if (e.payload === null) continue;
    if (e.type === "command.started")
      rows.set(e.payload.id, {
        id: e.payload.id,
        command: e.payload.command,
        by: e.payload.by,
        cwd: e.payload.cwd,
        path: e.payload.path,
        startedAt: e.ts,
        status: "running",
        exitCode: null,
        closed: false,
      });
    else if (e.type === "command.remote") remoteIds.add(e.payload.id);
    else if (e.type === "command.interrupted") {
      const r = rows.get(e.payload.id);
      if (r && r.status === "running") {
        r.status = "interrupted";
        if (remoteIds.has(r.id)) r.canStop = true;
      }
    } else if (e.type === "command.ended") {
      const r = rows.get(e.payload.id);
      if (r)
        Object.assign(r, {
          canStop: false,
          status: e.payload.status,
          exitCode: e.payload.exitCode,
          endedAt: e.ts,
          ...(e.payload.reason && { reason: e.payload.reason }),
        });
    } else if (e.type === "command.closed") {
      const r = rows.get(e.payload.id);
      if (r) r.closed = true;
    }
  }
  return [...rows.values()];
}

/** A wake still waiting, as the strip shows it. */
export interface WakeRow {
  wakeId: string;
  kind: "timer" | "command";
  dueAt?: string | undefined;
  why?: string | undefined;
  commandId?: string | undefined;
  pattern?: string | undefined;
}

/** The wakes a conversation still has, from its events (pure): set, minus woken, ended, cancelled. */
export function wakeRows(events: Event[]): WakeRow[] {
  const rows = new Map<string, WakeRow>();
  for (const e of events) {
    if (e.payload === null) continue;
    if (e.type === "agent.wake_set") {
      const p = e.payload;
      rows.set(
        p.wakeId,
        p.kind === "timer"
          ? { wakeId: p.wakeId, kind: "timer", dueAt: p.dueAt, why: p.why }
          : { wakeId: p.wakeId, kind: "command", commandId: p.commandId, pattern: p.pattern },
      );
    } else if (e.type === "agent.woken") {
      for (const id of e.payload.wakeIds) {
        const r = rows.get(id);
        if (r?.kind === "timer") rows.delete(id);
      }
    } else if (e.type === "command.ended") {
      for (const [id, r] of rows) if (r.commandId === e.payload.id) rows.delete(id);
    } else if (e.type === "agent.wake_cancelled") {
      if (e.payload.wakeId) rows.delete(e.payload.wakeId);
      else rows.clear();
    }
  }
  return [...rows.values()];
}

/** The strip reduced to one line, or open (remembered on this device). */
export const commandStripMin = signal(
  typeof localStorage !== "undefined" && localStorage.getItem("rg.cmdStrip") === "min",
);
export function setCommandStripMin(min: boolean): void {
  commandStripMin.value = min;
  try {
    localStorage.setItem("rg.cmdStrip", min ? "min" : "open");
  } catch {}
}

// ---------- The editor (G37.1) ----------

/** What the editor's shell shows of one open file: the panel «Modifiche», who is in it, the rule. */
export interface DocView {
  status: "loading" | "ready";
  revision: number;
  /** The latest first. */
  changes: DocChange[];
  proposals: DocProposal[];
  presence: DocPresence[];
  /** When the presence was told (an agent's «sta modificando» fades a minute after). */
  presenceAt: number;
  mode: AgentEditMode;
  modeOwn: boolean;
  /** The agents whose own rule is «come proposte» (when the file has no rule of its own). */
  agentsPropose?: string[] | undefined;
  /** The last refusal of something the person asked (an undo, a proposal), with the host's words. */
  refusal?: { clientId: string; code: string; reason: string; conflict?: number } | undefined;
  /** The last save the host told (G37.3; every family since p3.5.1: «Salvato»). */
  saved?:
    | { revision: number; error?: string | undefined; waitsFor?: string | undefined }
    | undefined;
  /** The revision the file opened at: what is on disk until a save says otherwise. */
  opened?: number | undefined;
  /** Ctrl+S asked, the host has not answered yet (p3.5.1). */
  saving?: boolean | undefined;
  /** The file's family (`text`: the person's typing waits for Save, p3.20.0). */
  family?: string | undefined;
  /** Text: the person typed and has not saved (the tab's dot, «Salva» enabled). */
  unsaved?: boolean | undefined;
  /** Save found the file changed on disk under the typing: overwrite or read it again. */
  conflict?: boolean | undefined;
  /** The file changed on disk from outside the editor (p3.5.1): told until the person closes it. */
  outside?: { revision: number; ts: string } | undefined;
  /**
   * The page found it no longer matched the host and read the file again (p3.5.7): said until the
   * person closes it; `lost`, the person's unconfirmed typing was let go with it.
   */
  resynced?: { at: number; lost: boolean } | undefined;
  /**
   * An agent's edit stopped because of the person (p3.5.4): typing there now (`busy`) or having
   * changed the same place (`conflict`). Shown a moment, or until closed.
   */
  held?:
    | {
        who: string;
        name?: string | undefined;
        code: "busy" | "conflict";
        line?: number | undefined;
        at: number;
      }
    | undefined;
}

export const emptyDocView = (): DocView => ({
  status: "loading",
  revision: 0,
  changes: [],
  proposals: [],
  presence: [],
  presenceAt: 0,
  mode: "now",
  modeOwn: false,
});

type DocMessage = Extract<
  ServerMessage,
  {
    type:
      | "doc.opened"
      | "doc.changed"
      | "doc.ack"
      | "doc.rejected"
      | "doc.replaced"
      | "doc.presence"
      | "doc.proposals"
      | "doc.mode"
      | "doc.saved"
      | "doc.held";
  }
>;

const withChange = (list: DocChange[], c: DocChange): DocChange[] => {
  const undone = new Set(c.undoOf ?? []);
  // An undo taken back (a redo, p3.5.6) gives its own targets back, as the host does.
  const back = new Map<number, number>();
  for (const y of list)
    if (undone.has(y.revision)) for (const x of y.undoOf ?? []) back.set(x, y.revision);
  const marked = undone.size
    ? list.map((x) => {
        if (undone.has(x.revision)) return { ...x, undoneBy: c.revision };
        if (x.undoneBy !== undefined && back.get(x.revision) === x.undoneBy) {
          const { undoneBy: _back, ...rest } = x;
          return rest;
        }
        return x;
      })
    : list;
  return [c, ...marked.filter((x) => x.revision !== c.revision)].slice(0, 300);
};

/** How long an agent counts as editing a file after the host last said so (its own minute). */
export const AGENT_EDITING_MS = 60_000;

/** Whether an agent is editing the file now («… sta modificando», p3.5.6: highlights stay). */
export const agentEditingNow = (
  v: Pick<DocView, "presence" | "presenceAt">,
  now = Date.now(),
): boolean =>
  now - v.presenceAt < AGENT_EDITING_MS && v.presence.some((p) => p.who !== PERSON && p.editing);

// ---- the agents' changes highlighted now (p3.5.6) ----

/**
 * The revisions an editor shows highlighted now, per file: the shell offers «Annulla questa
 * modifica» on each while it lasts (the person's test of 3.5.5: the highlight was there, nothing
 * to undo it with).
 */
const docMarks = new Map<string, Signal<number[]>>();
export function markedChanges(file: DocFile): Signal<number[]> {
  const key = docKey(file);
  let s = docMarks.get(key);
  if (!s) {
    s = signal([]);
    docMarks.set(key, s);
  }
  return s;
}
export function markChange(file: DocFile, revision: number): void {
  const s = markedChanges(file);
  if (!s.value.includes(revision)) s.value = [...s.value, revision].slice(-50);
}
export function unmarkChange(file: DocFile, revision?: number): void {
  const s = markedChanges(file);
  const next = revision === undefined ? [] : s.value.filter((r) => r !== revision);
  if (next.length !== s.value.length) s.value = next;
}

/**
 * The highlights held in a file's editors, told when one of its changes is undone (p3.5.7, the
 * person's test of 3.5.6: after «Annulla questa modifica» the others lost their highlight): each
 * counts its time again, so every remaining change of the turn stays highlighted while the person
 * goes through them.
 */
const markKeepers = new Map<string, Set<() => void>>();
export function onKeepMarks(file: DocFile, keep: () => void): () => void {
  const key = docKey(file);
  let set = markKeepers.get(key);
  if (!set) {
    set = new Set();
    markKeepers.set(key, set);
  }
  set.add(keep);
  return () => {
    set.delete(keep);
    if (set.size === 0 && markKeepers.get(key) === set) markKeepers.delete(key);
  };
}
export function keepMarks(file: DocFile): void {
  for (const keep of markKeepers.get(docKey(file)) ?? []) keep();
}

/** One message of the host applied to a file's view (pure: tested as a table). */
export function reduceDoc(v: DocView, m: DocMessage): DocView {
  switch (m.type) {
    case "doc.opened":
      return {
        status: "ready",
        revision: m.revision,
        changes: m.changes,
        proposals: m.proposals,
        presence: m.presence,
        presenceAt: Date.now(),
        mode: m.mode,
        modeOwn: m.modeOwn,
        agentsPropose: m.agentsPropose,
        opened: m.revision,
        family: m.family,
        ...(m.unsaved && { unsaved: true }),
        // Read again because the page had drifted (p3.5.7): still said after the new text.
        ...(v.resynced && { resynced: v.resynced }),
      };
    case "doc.changed":
      return {
        ...v,
        revision: m.revision,
        changes: withChange(v.changes, m.change),
        ...(v.family === "text" && m.change.author === PERSON && { unsaved: true }),
      };
    case "doc.replaced":
      return {
        ...v,
        unsaved: false,
        conflict: false,
        revision: m.revision,
        changes: withChange(v.changes, m.change),
        // «Ricarica dal disco» (author `disk`) is the person's own choice: nothing to tell.
        ...(m.change.author !== "disk" && {
          outside: { revision: m.revision, ts: m.change.ts },
        }),
        // What is shown is the disk now.
        saved: { revision: m.revision },
      };
    case "doc.ack":
      return {
        ...v,
        revision: Math.max(v.revision, m.revision),
        ...(v.family === "text" && m.change?.author === PERSON && { unsaved: true }),
        ...(m.change && { changes: withChange(v.changes, m.change) }),
      };
    case "doc.rejected":
      return {
        ...v,
        refusal: {
          clientId: m.clientId,
          code: m.code,
          reason: m.reason,
          ...(m.conflict !== undefined && { conflict: m.conflict }),
        },
      };
    case "doc.presence":
      return { ...v, presence: m.presence, presenceAt: Date.now() };
    case "doc.proposals":
      return { ...v, proposals: m.proposals };
    case "doc.mode":
      return { ...v, mode: m.mode, modeOwn: m.modeOwn, agentsPropose: m.agentsPropose };
    case "doc.held":
      return {
        ...v,
        held: {
          who: m.who,
          ...(m.name && { name: m.name }),
          code: m.code,
          ...(m.line !== undefined && { line: m.line }),
          at: Date.now(),
        },
      };
    case "doc.saved":
      return {
        ...v,
        saving: false,
        conflict: m.conflict === true,
        // Written: nothing is waiting any more (a failure or a conflict leaves it waiting).
        ...(!m.error && !m.conflict && { unsaved: false }),
        saved: {
          revision: m.revision,
          ...(m.error && { error: m.error }),
          ...(m.waitsFor && { waitsFor: m.waitsFor }),
        },
      };
  }
}

/** The open editor of a file: it is told the revisions to apply to its text. */
export interface DocPeer {
  opened(snapshot: DocSnapshot, revision: number): void;
  changed(m: Extract<ServerMessage, { type: "doc.changed" }>): void;
  ack(m: Extract<ServerMessage, { type: "doc.ack" }>): void;
  rejected(m: Extract<ServerMessage, { type: "doc.rejected" }>): void;
  replaced(m: Extract<ServerMessage, { type: "doc.replaced" }>): void;
}

const docViews = new Map<string, Signal<DocView>>();
const docPeers = new Map<string, DocPeer>();

const docFiles = new Map<string, DocFile>();

export function docView(file: DocFile): Signal<DocView> {
  const key = docKey(file);
  let v = docViews.get(key);
  if (!v) {
    v = signal(emptyDocView());
    docViews.set(key, v);
    docFiles.set(key, file);
  }
  return v;
}

/** An editor's own way to save (it sends its last keystrokes first): the button and Ctrl+S use it. */
const savers = new Map<string, (overwrite: boolean) => void>();
export function onSaveRequest(file: DocFile, fn: (overwrite: boolean) => void): () => void {
  const key = docKey(file);
  savers.set(key, fn);
  return () => {
    if (savers.get(key) === fn) savers.delete(key);
  };
}
/** «Salva»: through the open editor when there is one, else straight to the host. */
export function requestSave(file: DocFile, overwrite = false): void {
  const fn = savers.get(docKey(file));
  if (fn) {
    fn(overwrite);
    return;
  }
  if (overwrite) {
    const v = docView(file);
    v.value = { ...v.value, saving: true };
    live?.send({ type: "doc.save", file, overwrite: true });
    watchSave(file, 0);
  } else saveDoc(file);
}

/** The files open in this page whose typing waits for Save (p3.20.0). */
export function unsavedDocs(): DocFile[] {
  const out: DocFile[] = [];
  for (const [key, v] of docViews) {
    const file = docFiles.get(key);
    if (file && v.value.unsaved && docPeers.has(key)) out.push(file);
  }
  return out;
}

/** Whether a file's typing waits for Save (reads the signal: a component redraws with it). */
export const isUnsaved = (file: DocFile): boolean => docView(file).value.unsaved === true;

/** «Non salvare» / «Ricarica dal disco»: the typing is let go, the file is read again. */
export function discardDoc(file: DocFile): void {
  live?.send({ type: "doc.discard", file });
}

/**
 * Save and wait for the host's word: `saved`, `conflict` (the file changed on disk under the
 * typing: nothing written, the person chooses) or `failed`. `overwrite` writes over the disk.
 */
export function saveDocAndWait(
  file: DocFile,
  overwrite = false,
): Promise<"saved" | "conflict" | "failed"> {
  const v = docView(file);
  if (!v.value.unsaved && !overwrite) return Promise.resolve("saved");
  return new Promise((done) => {
    let first = true;
    const off = v.subscribe((now) => {
      if (first) return;
      if (now.saving) return;
      if (now.conflict) done("conflict");
      else if (now.saved?.error) done("failed");
      else if (!now.unsaved) done("saved");
      else return;
      off();
    });
    first = false;
    v.value = { ...v.value, conflict: false, saved: undefined };
    requestSave(file, overwrite);
  });
}

function docMessage(m: DocMessage): void {
  const v = docView(m.file);
  v.value = reduceDoc(v.value, m);
  if ((m.type === "doc.changed" || m.type === "doc.ack") && m.change?.undoOf?.length)
    keepMarks(m.file);
  const peer = docPeers.get(docKey(m.file));
  if (!peer) return;
  if (m.type === "doc.opened") peer.opened(m.snapshot, m.revision);
  else if (m.type === "doc.changed") peer.changed(m);
  else if (m.type === "doc.ack") peer.ack(m);
  else if (m.type === "doc.rejected") peer.rejected(m);
  else if (m.type === "doc.replaced") peer.replaced(m);
}

/** Opens a file in the editor: the host sends it, then every change; the function closes it. */
export function openDoc(file: DocFile, peer: DocPeer): () => void {
  const key = docKey(file);
  docPeers.set(key, peer);
  docView(file).value = emptyDocView();
  live?.send({ type: "doc.open", file });
  return () => {
    if (docPeers.get(key) === peer) docPeers.delete(key);
    live?.send({ type: "doc.close", file });
  };
}

/**
 * «Chiedi all'agente qui» (G41.5d, A4): a message about a part of an open file, sent to the
 * conversation the person is in: the active chat, else the latest open chat with an agent of the
 * file's project, else the latest open chat. That conversation comes to the front (on a phone the
 * area on the right steps aside). Undefined when no conversation is open: the editor says so.
 */
export function askAgentAbout(file: DocFile, text: string): { to: string } | undefined {
  const chats = tabs.value.filter((x): x is Extract<Tab, { type: "chat" }> => x.type === "chat");
  const project = /^project:(.+)$/.exec(file.scope)?.[1];
  const active = chats.find((x) => x.id === activeTab.value);
  const ofProject = [...chats]
    .reverse()
    .find((x) => project && agents.value.find((a) => a.id === x.agentId)?.projectId === project);
  const to = active ?? ofProject ?? chats.at(-1);
  if (!to || !live) return undefined;
  live.send({
    type: "session.send",
    sessionId: to.sessionId,
    text,
    clientId: `p${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
  });
  activeTab.value = to.id;
  sideAside.value = true;
  return { to: to.title };
}

/** A message about an open file (operations, undo, presence, a proposal's answer). */
export function sendDoc(m: Extract<ClientMessage, { file: DocFile }>): void {
  live?.send(m);
}

/**
 * Ctrl+S (p3.5.1): the host writes the file now. `send: false` when the editor sends it itself a
 * moment later (its last keystrokes still in flight): the indicator says «Salvataggio…» at once.
 */
export function saveDoc(file: DocFile, send = true): void {
  const v = docView(file);
  v.value = { ...v.value, saving: true };
  if (send) live?.send({ type: "doc.save", file });
  watchSave(file, 0);
}

/** How long «Salvataggio…» waits for the host's answer before asking again (p3.5.3). */
export const SAVE_WATCH_MS = 6000;
const saveWatch = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * «Salvataggio…» never stays forever (p3.5.3, the person's test on Windows: the file was saved,
 * the bar never said «Salvato»): with no answer the save is asked once more (an acknowledgement
 * the editor waited for may have been lost), then the bar goes back to what the revisions say.
 */
function watchSave(file: DocFile, tries: number): void {
  const key = docKey(file);
  const was = saveWatch.get(key);
  if (was) clearTimeout(was);
  saveWatch.set(
    key,
    setTimeout(() => {
      saveWatch.delete(key);
      const v = docView(file);
      if (!v.value.saving) return;
      if (tries === 0) {
        live?.send({ type: "doc.save", file });
        watchSave(file, 1);
      } else v.value = { ...v.value, saving: false };
    }, SAVE_WATCH_MS),
  );
}

/** The notice of a refusal (a conflict, a proposal that cannot apply), closed by the person. */
export function dismissRefusal(file: DocFile): void {
  const v = docView(file);
  if (v.value.refusal && v.value.refusal.clientId !== "open")
    v.value = { ...v.value, refusal: undefined };
}

/** How long the notice of an agent stopped by the person stays (p3.5.4). */
export const HELD_NOTICE_MS = 12_000;

/** The notice of an agent stopped by the person, closed (by them, or after a moment). */
export function dismissHeld(file: DocFile, at?: number): void {
  const v = docView(file);
  if (v.value.held && (at === undefined || v.value.held.at === at))
    v.value = { ...v.value, held: undefined };
}

/** The notice of a change from outside, closed by the person. */
/** The editor read the file again because it no longer matched the host (p3.5.7). */
export function docResynced(file: DocFile, lost: boolean): void {
  const v = docView(file);
  v.value = { ...v.value, resynced: { at: Date.now(), lost: lost || !!v.value.resynced?.lost } };
}

export function dismissResynced(file: DocFile): void {
  const v = docView(file);
  v.value = { ...v.value, resynced: undefined };
}

export function dismissOutside(file: DocFile): void {
  const v = docView(file);
  v.value = { ...v.value, outside: undefined };
}

/** The person's rule for the agents' edits of one file (Settings keep it, with its history). */
export async function setDocMode(file: DocFile, mode: AgentEditMode | "default"): Promise<void> {
  const a = getApi();
  const { settings } = await a.editorSettings();
  const files = { ...settings.files };
  if (mode === "default") delete files[docKey(file)];
  else files[docKey(file)] = mode;
  await a.setEditorSettings({ ...settings, files });
}

// ---- The full document editor coming down (p3.5.7) ----

/** Where the page's one document editor is (OfficeEditor's phases), for the line under the head. */
export type OfficeLoadPhase =
  | { at: "checking" }
  | { at: "server"; job: string }
  | { at: "browser"; done: number; total: number }
  | { at: "opening" }
  | { at: "ready" }
  | { at: "fallback" };

export interface OfficeLoad {
  at: OfficeLoadPhase["at"];
  /** The server's download, as a job (its progress has speed and time left). */
  job?: string;
  /** Into this browser: amounts, speed and time left, measured here. */
  progress?: JobProgress;
  /** When and from where the copy into this browser was measured. */
  since?: { at: number; done: number };
  /** The editor came down in this page: «downloaded» stays until the person closes it. */
  downloaded?: boolean;
}

/** A copy into the browser this short came from its storage, not over the network. */
const FROM_STORAGE_MS = 1500;

/**
 * The editor's next state, pure (p3.5.7, the person's test of 3.5.6: «about 51 MB the first time»
 * vanished as «Edit» opened the copy, before it could be read, and the copy into the browser had
 * a bar without speed or time left): speed and time left measured from the first amount seen, and
 * a real download (on the server, or a copy that took time) remembered once it is over.
 */
export function officeLoadStep(
  prev: OfficeLoad | undefined,
  ph: OfficeLoadPhase,
  now: number,
): OfficeLoad {
  const kept = prev?.downloaded ? { downloaded: true } : {};
  if (ph.at === "server") return { ...kept, at: "server", job: ph.job };
  if (ph.at === "browser") {
    const since =
      prev?.at === "browser" && prev.since ? prev.since : { at: now, done: Math.max(0, ph.done) };
    const seconds = (now - since.at) / 1000;
    const total = ph.total > 1 ? ph.total : null;
    const rate = seconds >= 0.5 && ph.done > since.done ? (ph.done - since.done) / seconds : null;
    return {
      ...kept,
      at: "browser",
      since,
      ...(prev?.job && { job: prev.job }),
      progress: {
        done: ph.done,
        total,
        rate,
        secondsLeft: rate && total ? Math.max(0, (total - ph.done) / rate) : null,
      },
    };
  }
  const came =
    prev?.at === "server" ||
    (prev?.at === "browser" && !!prev.job) ||
    (prev?.at === "browser" && !!prev.since && now - prev.since.at >= FROM_STORAGE_MS);
  if (ph.at === "fallback") return { at: "fallback" };
  return { at: ph.at, ...((prev?.downloaded || came) && { downloaded: true }) };
}

export const officeLoad = signal<OfficeLoad | undefined>(undefined);

/** The editor's phase, told by the tab that holds it. */
export function setOfficeLoad(ph: OfficeLoadPhase): void {
  officeLoad.value = officeLoadStep(officeLoad.value, ph, Date.now());
}

/** The person closed the «downloaded» line. */
export function dismissOfficeDownloaded(): void {
  const v = officeLoad.value;
  if (v?.downloaded) officeLoad.value = { ...v, downloaded: false };
}

// ---- G41.5a: the preview of a timeline ------------------------------------------------------

/** The exact preview's lengths offered (seconds from the cursor). */
export const EXACT_LENGTHS = ["5", "10", "30"] as const;
export type ExactLength = (typeof EXACT_LENGTHS)[number];

/** One open timeline's preview: the cursor, playing or not, the exact preview asked. */
export interface VideoViewState {
  frame: number;
  playing: boolean;
  exactLength: ExactLength;
  /** The job making an exact preview, then its link and where it starts. */
  exactJob?: string;
  exact?: { url: string; from: number; frames: number; warnings: string[] };
}

const VIDEO_VIEW: VideoViewState = { frame: 0, playing: false, exactLength: "5" };

/** By `scope:path`: the preview of every timeline opened in the canvas. */
export const videoViews = signal<Record<string, VideoViewState>>({});

export const videoViewKey = (file: { scope: string; path: string }) => `${file.scope}:${file.path}`;

export const videoViewOf = (key: string): VideoViewState => videoViews.value[key] ?? VIDEO_VIEW;

export function setVideoView(key: string, patch: Partial<VideoViewState>): void {
  const now = videoViewOf(key);
  const next = { ...now, ...patch };
  // Dropping a field: `undefined` in the patch takes it away.
  for (const [k, v] of Object.entries(patch))
    if (v === undefined) delete (next as Record<string, unknown>)[k];
  videoViews.value = { ...videoViews.value, [key]: next };
}

/** The timeline's files as the server made them (links, probes, jobs), by `scope:path`. */
export const videoMedia = signal<Record<string, import("@redgiant/protocol").VideoPrepared>>({});

export function setVideoMedia(key: string, prepared: import("@redgiant/protocol").VideoPrepared) {
  videoMedia.value = { ...videoMedia.value, [key]: prepared };
}

// ---- G41.5b: the timeline editor ---------------------------------------------------------------

/** A (selection), B (blade), T (ripple trim): the tools of Resolve. */
export type VideoTool = "select" | "blade" | "trim";

/** One open timeline's editor: everything but the timeline itself (that is the host's). */
export interface VideoEditState {
  tool: VideoTool;
  /** Clip ids selected. */
  sel: string[];
  /** A gap chosen with a click (Delete closes it). */
  gap?: { track: string; frame: number };
  snapping: boolean;
  /** A click takes the linked clips too (Ctrl+Shift+L). */
  linkedSel: boolean;
  /** Pixels per frame; undefined until the first fit. */
  ppf?: number;
  /** The zoom follows the width (fitted, not zoomed by hand since): a wider canvas fits again. */
  fitted?: boolean;
  /** Where F9/F10/Shift+F12 place: a video and an audio track (null: none). */
  targets: { video: string | null; audio: string | null };
  /** The source viewer: a file, its In and Out, where it is (frames at the timeline's rate). */
  source?: { media: string; in: number; out: number; at: number };
  sourceOpen: boolean;
  help: boolean;
  /** Files brought in this time (not in the timeline yet): the pool's row shows them. */
  pool: string[];
  /** G41.5c: a transition or a subtitle chosen (the inspector shows it). */
  trans?: string;
  cap?: string;
  /** A narrow canvas: the inspector opened as a panel. */
  inspOpen?: boolean;
  /** The «Trascrizione» panel, and its chosen words (indices of `transcriptOf`). */
  transcript?: boolean;
  words?: { a: number; b: number };
  /** A phone: every track shown (otherwise one video and one audio). */
  allTracks?: boolean;
  /** A text clip edited on the picture. */
  editText?: string;
}

const VIDEO_EDIT: VideoEditState = {
  tool: "select",
  sel: [],
  snapping: true,
  linkedSel: true,
  targets: { video: "V1", audio: "A1" },
  sourceOpen: false,
  help: false,
  pool: [],
};

/** By `scope:path` (as `videoViews`). */
export const videoEdits = signal<Record<string, VideoEditState>>({});

export const videoEditOf = (key: string): VideoEditState => videoEdits.value[key] ?? VIDEO_EDIT;

export function setVideoEdit(key: string, patch: Partial<VideoEditState>): void {
  const next = { ...videoEditOf(key), ...patch };
  for (const [k, v] of Object.entries(patch))
    if (v === undefined) delete (next as Record<string, unknown>)[k];
  videoEdits.value = { ...videoEdits.value, [key]: next };
}

/** Clips copied (Ctrl+C), for any timeline open (Ctrl+V pastes on the same tracks). */
export const videoClipboard = signal<import("@redgiant/protocol").VideoClip[]>([]);

// ---------- The simple interface (3.12, «B · Assistente», memory/plan_god_argomenti.md) ----------
//
// For everyday people: «Oggi» (a greeting, one big box for God, the topics in progress), a topic
// read as a clean document with its decisions in a box, a few settings and «Full view». No agents,
// tools or figures in sight. Built on God's topics (`topics.ts` in the protocol).

export type UiMode = "simple" | "full";
const UI_KEY = "rg.ui";
const savedUi = typeof localStorage !== "undefined" ? localStorage.getItem(UI_KEY) : null;
/** This device's own choice; null: not chosen yet, the installation's default applies. */
export const uiChoice = signal<UiMode | null>(
  savedUi === "simple" || savedUi === "full" ? savedUi : null,
);
/** The installation's default for devices that never chose (the first-start wizard's answer). */
export const uiDefault = signal<UiMode | null>(null);

/**
 * The interface to show: the device's choice, else the installation's, else the simple one (3.12.1:
 * an installation that never chose opens with the simple interface). Pure.
 */
export function effectiveUi(device: UiMode | null, installed: UiMode | null | undefined): UiMode {
  return device ?? installed ?? "simple";
}
export const uiMode = computed(() => effectiveUi(uiChoice.value, uiDefault.value));

/** Switches this device's interface, remembered on it (the other devices keep theirs). */
export function setUiMode(m: UiMode): void {
  uiChoice.value = m;
  localStorage.setItem(UI_KEY, m);
  if (m === "simple") simpleScreen.value = { kind: "today" };
}

/** What the person likes to be called (the greeting); "" for no name. */
export const personName = signal("");

/** The installation's interface and the person's name, from the setup's state. */
export function setupLoaded(config: { ui?: UiMode | undefined; personName?: string | undefined }) {
  uiDefault.value = config.ui ?? null;
  personName.value = config.personName ?? "";
}

/** The simple interface's screens. */
export type SimpleScreen =
  | { kind: "today" }
  | { kind: "topic"; id: string; title: string }
  /** The archived topics, with their search. */
  | { kind: "archive" }
  /** The small apps agents made, to open again in the Canvas (3.12.9). */
  | { kind: "artifacts" }
  /** Requests and questions that belong to no topic (an automation's). */
  | { kind: "requests" }
  /** A conversation with the Chat (Satellite, 3.12.1), read as a document like a topic. */
  | { kind: "chat"; id: string; title: string }
  /** The Chat's older conversations, with their search (2026-12-05). */
  | { kind: "chatArchive" }
  | { kind: "settings" }
  /** «What I know about you» (p3.17.0): the shared memory, in the simple interface. */
  | { kind: "memory" };
export const simpleScreen = signal<SimpleScreen>({ kind: "today" });

/**
 * Ready-made assistants for everyday life (3.12, «Assistenti pronti»: Ricercatore, Segretario,
 * Messaggi…): still to be defined with the person. The simple interface shows them in «Oggi» when
 * this list has some; empty, nothing is shown.
 */
export interface SimpleAssistant {
  id: string;
  name: string;
  /** One line about what it does, in plain words. */
  line: string;
  /** The first message to God that puts it to work. */
  ask: string;
}
export const simpleAssistants = signal<readonly SimpleAssistant[]>([]);

/** God's active topics («Oggi»), pinned first, then by latest activity (as the server sends). */
export const topics = signal<TopicView[]>([]);
/** How many are archived («Archive (n)»). */
export const archivedCount = signal(0);
/** The first list arrived. */
export const topicsLoaded = signal(false);
/** What the router decided last for each topic (`session.routed`, live). */
export const lastRouted = signal<Record<string, TopicRouted>>({});

/**
 * Why the topics did not come (3.12.1): `old`, a server before 3.12 (no `/api/god/topics`, 404);
 * `failed`, any other error. Null while they come, or once they came.
 */
export const topicsTrouble = signal<"old" | "failed" | null>(null);

export async function refreshTopics(): Promise<void> {
  try {
    const list = await getApi().topics();
    if (topicsLoaded.value && finishedWork(topics.value, list.topics)) cheerGiant();
    topics.value = list.topics;
    archivedCount.value = list.archived;
    topicsLoaded.value = true;
    topicsTrouble.value = null;
  } catch (e) {
    // Never «Un momento…» for ever: say why, in words (the screen offers what to do).
    if (!topicsLoaded.value) topicsTrouble.value = topicsMissing(e) ? "old" : "failed";
    throw e;
  }
}

/** A server before 3.12 answers 404 to God's topics. Pure. */
export function topicsMissing(e: unknown): boolean {
  return (e as { status?: unknown } | null)?.status === 404;
}

let topicsTimer: ReturnType<typeof setTimeout> | undefined;
function refreshTopicsSoon(): void {
  if (topicsTimer) return;
  topicsTimer = setTimeout(() => {
    topicsTimer = undefined;
    void refreshTopics().catch(() => {});
  }, 200);
}

/** The archive's topics for some words (titles and summaries). */
export const archivedTopics = signal<TopicView[]>([]);
export async function searchArchive(q: string): Promise<void> {
  const list = await getApi().topics({ archived: true, q });
  archivedTopics.value = list.topics;
}

/** The greeting's words for the hour of the day. Pure. */
export function greetingKey(hour: number): "smpMorning" | "smpAfternoon" | "smpEvening" {
  return hour >= 5 && hour < 13
    ? "smpMorning"
    : hour >= 13 && hour < 18
      ? "smpAfternoon"
      : "smpEvening";
}

/** A topic's state in words («ti aspetto», «al lavoro», «pronto»). */
export const TOPIC_STATE_WORDS: Record<TopicState, "smpWaiting" | "smpWorking" | "smpReady"> = {
  waiting: "smpWaiting",
  working: "smpWorking",
  ready: "smpReady",
};

/** A topic's title as the page knows it (active or found in the archive). */
export function topicTitle(id: string): string | undefined {
  return (
    topics.value.find((x) => x.id === id)?.title ??
    archivedTopics.value.find((x) => x.id === id)?.title
  );
}

/** An item's own event, where it has one. */
const seqOf = (i: ChatItem): number | undefined =>
  "seq" in i && typeof i.seq === "number"
    ? i.seq
    : Number(/^e(\d+)/.exec(i.key)?.[1] ?? Number.NaN);

/** What the simple interface shows of a conversation: the words, the decisions, what was found. */
const DOCUMENT_KINDS = new Set<ChatItem["kind"]>([
  "user",
  "assistant",
  "question",
  "products",
  "found",
  "file",
  "widget",
  "canvas",
  // A board of variants to choose from (3.12.9, the user: «il canvas, i widget, gli artefatti e
  // le tavole ci devono essere»).
  "variants",
  "routed",
  "moved",
]);

/**
 * A topic as a document (3.12, pure): the person's messages, the answers, the questions, what was
 * found and shown; no tools, figures or technical notices. An exchange moved elsewhere leaves only
 * its «Moved to» line; a routing line «written here» says nothing new and goes too.
 */
export function documentItems(items: ChatItem[]): ChatItem[] {
  const moved = items.flatMap((i) => (i.kind === "moved" ? [[i.seq, i.throughSeq] as const] : []));
  const gone = (at: number | undefined) =>
    at !== undefined && !Number.isNaN(at) && moved.some(([from, to]) => at >= from && at <= to);
  return items.filter((i) => {
    if (!DOCUMENT_KINDS.has(i.kind)) return false;
    // A routing line goes with its message: moved together.
    if (i.kind === "routed") return i.via !== "here" && !gone(i.userSeq ?? i.seq);
    if (i.kind === "moved") return true;
    if (i.kind === "assistant" && !i.parts.some((p) => p.type === "text" && p.text.trim()))
      return false;
    return !gone(seqOf(i));
  });
}

/** Requests and questions waiting in a topic (God's own, or of an agent under him). */
export function waitingIn(topicId: string): {
  approvals: PermissionRequestInfo[];
  questions: QuestionRequestInfo[];
} {
  return {
    approvals: approvals.value.filter((r) => r.topic?.id === topicId || r.sessionId === topicId),
    questions: questions.value.filter((q) => q.topic?.id === topicId || q.sessionId === topicId),
  };
}

/** Requests and questions of no topic (an automation's): «Oggi» shows a line for them. */
export function waitingElsewhere(): {
  approvals: PermissionRequestInfo[];
  questions: QuestionRequestInfo[];
} {
  const known = new Set(topics.value.map((x) => x.id));
  const mine = (topic: { id: string } | undefined, sessionId?: string) =>
    (topic && known.has(topic.id)) || (sessionId !== undefined && known.has(sessionId));
  return {
    approvals: approvals.value.filter((r) => !mine(r.topic, r.sessionId)),
    questions: questions.value.filter((q) => !mine(q.topic, q.sessionId)),
  };
}

/** Opens a topic; its news counts as read. */
export function openTopic(id: string, title: string): void {
  simpleScreen.value = { kind: "topic", id, title };
  const known = topics.value.find((x) => x.id === id);
  if (known && known.unread > 0) {
    topics.value = topics.value.map((x) => (x.id === id ? { ...x, unread: 0 } : x));
    void getApi()
      .topicAction(id, "read")
      .catch(() => {});
  }
}

/**
 * A message to God: from «Oggi» it is routed (and its topic opens), inside a topic it stays there.
 * Returns where it went, or undefined when it failed (the error is in the banner).
 */
export async function askGod(
  text: string,
  o: {
    topicId?: string;
    newTopic?: boolean;
    title?: string;
    images?: ImagePart[];
    /** The contact of God's this answers: God remembers what it said (p3.17.0). */
    adviceId?: string;
  } = {},
): Promise<{ sessionId: string; routed: TopicRouted } | undefined> {
  const words = text.trim();
  if (!words) return undefined;
  godRouting.value = true;
  // From «Oggi» the message shows at once while God chooses its topic (3.12.1: no wait in silence).
  if (o.topicId === undefined) godRoutingText.value = words;
  const { images, ...rest } = o;
  const r = await attempt(() =>
    getApi().godMessage({ text: words, ...rest, ...(images?.length ? { images } : {}) }),
  ).finally(() => {
    godRouting.value = false;
    godRoutingText.value = null;
  });
  if (!r) return undefined;
  simpleLastSent.value = r.sessionId;
  lastRouted.value = { ...lastRouted.value, [r.sessionId]: r.routed };
  if (o.topicId === undefined) openTopic(r.sessionId, r.routed.title);
  refreshTopicsSoon();
  return r;
}

/** «Move» an exchange to another topic ("new": a topic of its own); God answers there again. */
export async function moveExchange(
  sessionId: string,
  seq: number,
  to: string,
  title?: string,
): Promise<boolean> {
  const r = await attempt(() =>
    getApi().moveMessage(sessionId, seq, { to, ...(title?.trim() && { title: title.trim() }) }),
  );
  if (!r) return false;
  openTopic(r.sessionId, r.routed.title);
  refreshTopicsSoon();
  return true;
}

/** Archives a topic by hand (it comes back by itself when it is needed again). */
export async function archiveTopic(id: string): Promise<void> {
  if ((await attempt(() => getApi().topicAction(id, "archive"))) === undefined) return;
  topics.value = topics.value.filter((x) => x.id !== id);
  archivedCount.value++;
  simpleScreen.value = { kind: "today" };
  refreshTopicsSoon();
}

/** Takes a topic back from the archive and opens it. */
export async function restoreTopic(id: string, title: string): Promise<void> {
  if ((await attempt(() => getApi().topicAction(id, "restore"))) === undefined) return;
  archivedTopics.value = archivedTopics.value.filter((x) => x.id !== id);
  await refreshTopics().catch(() => {});
  openTopic(id, title);
}

// ---------- God's giant mascot on «Oggi» (3.12.1, tavole-mascotte-chat/luna.html) ----------
//
// Its mood follows what really happens: resting, listening while the person types, thinking while
// God routes a message, working while agents work, waiting for a decision of the person, happy
// when a piece of work finishes, worried on an error. Still, it makes a small gesture now and then.

export type GiantMood = "rest" | "listen" | "think" | "work" | "wait" | "happy" | "worried";

/** What the giant's mood is made of, each a real fact of the page. */
export interface GiantFacts {
  /** The person is writing in the box. */
  typing: boolean;
  /** A message to God is being routed (`askGod` in flight). */
  routing: boolean;
  /** A topic or God is at work. */
  working: boolean;
  /** A request or a question waits for the person, or a topic does. */
  waiting: boolean;
  /** A piece of work just finished (a few seconds). */
  happy: boolean;
  /** An error is shown, or the topics did not come. */
  error: boolean;
}

/** The mood from the facts, the most urgent first. Pure. */
export function giantMood(f: GiantFacts): GiantMood {
  if (f.error) return "worried";
  if (f.routing) return "think";
  if (f.typing) return "listen";
  if (f.happy) return "happy";
  if (f.waiting) return "wait";
  if (f.working) return "work";
  return "rest";
}

/** The drawing's state for each mood (the page adds the mood's own movement on top). */
export const GIANT_STATE: Record<GiantMood, import("@redgiant/protocol").MascotState> = {
  rest: "active",
  listen: "active",
  think: "think",
  work: "work",
  wait: "wait",
  happy: "active",
  worried: "error",
};

/** The small gestures of a still mascot. */
export type IdleGesture = "look-l" | "look-r" | "hop" | "wiggle" | "wink" | "nod";
export const IDLE_GESTURES: readonly IdleGesture[] = [
  "look-l",
  "look-r",
  "hop",
  "wiggle",
  "wink",
  "nod",
];

/** The next gesture: any of [from] but the last one, so never the same twice in a row. Pure. */
export function nextGesture(
  last: IdleGesture | null,
  from: readonly IdleGesture[],
  rand: () => number,
): IdleGesture {
  const pool = from.filter((g) => g !== last);
  const list = pool.length > 0 ? pool : from;
  return list[Math.min(list.length - 1, Math.floor(rand() * list.length))] as IdleGesture;
}

/** How long a still mascot waits before its next gesture: 3.5 to 8 s, never a fixed beat. Pure. */
export function gestureDelay(rand: () => number): number {
  return Math.round(3500 + rand() * 4500);
}

/** How long a gesture lasts, in ms. */
export const GESTURE_MS: Record<IdleGesture, number> = {
  "look-l": 1600,
  "look-r": 1600,
  hop: 800,
  wiggle: 900,
  wink: 700,
  nod: 900,
};

/** The person is writing in the simple interface's box (the giant listens). */
export const simpleTyping = signal(false);
/** A message to God is being routed (the giant thinks). */
export const godRouting = signal(false);
/** What the person sent from «Oggi» while God chooses its topic (shown at once, 3.12.1). */
export const godRoutingText = signal<string | null>(null);
/** A piece of work just finished (the giant is happy for a few seconds). */
export const giantCheer = signal(false);

let cheerTimer: ReturnType<typeof setTimeout> | undefined;
/** The giant is happy for [ms]. */
export function cheerGiant(ms = 4000): void {
  giantCheer.value = true;
  if (cheerTimer) clearTimeout(cheerTimer);
  cheerTimer = setTimeout(() => {
    cheerTimer = undefined;
    giantCheer.value = false;
  }, ms);
}

/** Whether a topic that was at work is now ready (a piece of work finished). Pure. */
export function finishedWork(before: readonly TopicView[], after: readonly TopicView[]): boolean {
  const was = new Map(before.map((x) => [x.id, x.state]));
  return after.some((x) => x.state === "ready" && was.get(x.id) === "working");
}

// ---------- Satellite and the Chat on «Oggi» (3.12.1, tavole-mascotte-chat/luna.html) ----------
//
// Satellite, the Chat's mascot, goes round God on the same orbit: a swipe, a tap on the one behind
// or on the names under it bring the other in front, and the screen below follows (greeting, box,
// the list: God's topics or the latest chats). Writing there talks to the Chat agent.

export type StageFront = "god" | "chat";
/** The side the person chose, remembered on this device (2026-12-05). */
export const SIDE_KEY = "rg.simpleSide";
const savedSide = typeof localStorage !== "undefined" ? localStorage.getItem(SIDE_KEY) : null;
export const stageFront = signal<StageFront>(savedSide === "chat" ? "chat" : "god");
effect(() => {
  if (typeof localStorage !== "undefined") localStorage.setItem(SIDE_KEY, stageFront.value);
});

/** How far round the orbit the one behind sits (radians, the board's). */
export const ORBIT_BACK = 2.55;

/**
 * Where a mascot at [theta] on the orbit is drawn (0: in front, in the middle): its shift, its
 * size and how far back it is (dimmer and a little blurred behind). Pure.
 */
export function orbitPlace(
  theta: number,
  radius: number,
): { x: number; y: number; scale: number; z: number; light: number; blur: number } {
  const z = Math.cos(theta);
  const near = (z + 1) / 2;
  const r = (v: number) => Math.round(v * 100) / 100 || 0;
  return {
    x: r(Math.sin(theta) * radius * 0.95),
    y: r((1 - z) * -38),
    scale: r(0.42 + 0.58 * near),
    z: Math.round(z * 100) + 100,
    light: r(0.55 + 0.45 * near),
    blur: r((1 - z) * 0.9),
  };
}

/** The Chat's latest conversations, newest first (the list under Satellite). */
export function recentChats(
  rows: readonly SessionRow[],
  chatId: string | null,
  n = 5,
): SessionRow[] {
  if (!chatId) return [];
  return rows
    .filter((r) => r.agentId === chatId && !r.archived)
    .sort((a, b) => (b.lastAt ?? b.createdAt).localeCompare(a.lastAt ?? a.createdAt))
    .slice(0, n);
}

/**
 * The Chat's older conversations for the «Archiviate» screen, newest first. Without a search: all
 * but the latest [n] that «Oggi» already shows (archived ones included). With one: every chat of
 * the Chat whose title has the words, or whose id is in [byContent] (found by their content). Pure.
 */
export function archivedChats(
  rows: readonly SessionRow[],
  chatId: string | null,
  query = "",
  byContent: ReadonlySet<string> = new Set(),
  n = 5,
): SessionRow[] {
  if (!chatId) return [];
  const all = rows
    .filter((r) => r.agentId === chatId)
    .sort((a, b) => (b.lastAt ?? b.createdAt).localeCompare(a.lastAt ?? a.createdAt));
  const q = query.trim().toLowerCase();
  if (!q) {
    const recent = new Set(recentChats(rows, chatId, n).map((r) => r.id));
    return all.filter((r) => !recent.has(r.id));
  }
  return all.filter((r) => (r.title ?? "").toLowerCase().includes(q) || byContent.has(r.id));
}

/** A message to the Chat is on its way (Satellite thinks). */
export const chatSending = signal(false);

/** The Chat agent's id, made by the server the first time. */
export async function ensureChatAgent(): Promise<string> {
  if (chatAgentId.value) return chatAgentId.value;
  const a = await getApi().chatAgent();
  chatAgentId.value = a.id;
  if (!agents.value.some((x) => x.id === a.id)) agents.value = [...agents.value, a];
  return a.id;
}

/** Opens a conversation with the Chat in the simple interface. */
export function openChat(id: string, title: string): void {
  simpleScreen.value = { kind: "chat", id, title };
}

/**
 * From «Oggi» with Satellite in front: a new conversation with the Chat, its first message sent,
 * and it opens. Undefined when it failed (the error is in the banner).
 */
export async function askChat(
  text: string,
  images: ImagePart[] = [],
): Promise<{ sessionId: string } | undefined> {
  const words = text.trim();
  if (!words) return undefined;
  chatSending.value = true;
  const r = await attempt(async () => {
    const id = await ensureChatAgent();
    const { sessionId } = await getApi().startSession(id);
    getLive().send({
      type: "session.send",
      sessionId,
      text: words,
      ...(images.length ? { images } : {}),
      clientId: `p${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
    });
    return { sessionId };
  }).finally(() => {
    chatSending.value = false;
  });
  if (!r) return undefined;
  simpleLastSent.value = r.sessionId;
  openChat(r.sessionId, words.length > 48 ? `${words.slice(0, 47)}…` : words);
  void refreshConversations().catch(() => {});
  return r;
}

/**
 * The conversation the simple interface's big box sent to last (God's topic, or the Chat's new
 * conversation): «Stop» on «Oggi» stops its turn (3.12.2).
 */
export const simpleLastSent = signal<string | null>(null);

/** «Stop»: the same as the full interface's, interrupts the running turn of a conversation. */
export function interruptSession(sessionId: string): void {
  // With the connection lost, «Stop» waits for it (p3.5.4): said, not silent.
  if (status.value !== "online") lastError.value = t("stopWhenBack");
  getLive().send({ type: "session.interrupt", sessionId });
}

/** A message inside an open conversation with the Chat. */
export function sendInChat(sessionId: string, text: string, images: ImagePart[] = []): boolean {
  const words = text.trim();
  if (!words) return false;
  getLive().send({
    type: "session.send",
    sessionId,
    text: words,
    ...(images.length ? { images } : {}),
    clientId: `p${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
  });
  return true;
}

// ---------- The agents' strip at the bottom of «Oggi» (3.12.1, «Striscia fitta») ----------

/**
 * The agents in the strip: every working agent with a face of its own (sub-agents have none),
 * but God and the Chat, already on the orbit above; in the order they were made. Pure.
 */
export function stripAgents(
  list: readonly import("./api.js").Agent[],
  chatId: string | null,
): import("./api.js").Agent[] {
  return list.filter(
    (a) =>
      a.status === "active" &&
      a.kind !== "god" &&
      a.kind !== "subagent" &&
      a.id !== chatId &&
      !(a as { archived?: boolean }).archived,
  );
}

/** The strip's mascot nearest to [x], from their centres; -1 with none. Pure. */
export function nearestIndex(centres: readonly number[], x: number): number {
  let best = -1;
  let d = Number.POSITIVE_INFINITY;
  centres.forEach((c, i) => {
    if (Math.abs(c - x) < d) {
      d = Math.abs(c - x);
      best = i;
    }
  });
  return best;
}

/** Opens an agent's latest conversation in the simple interface (a new one when it has none). */
export async function openAgentConversation(agentId: string, name: string): Promise<void> {
  const latest = sessionRows.value
    .filter((r) => r.agentId === agentId && !r.archived)
    .sort((a, b) => (b.lastAt ?? b.createdAt).localeCompare(a.lastAt ?? a.createdAt))[0];
  if (latest) {
    openChat(latest.id, latest.title ?? name);
    return;
  }
  const r = await attempt(() => getApi().startSession(agentId));
  if (!r) return;
  openChat(r.sessionId, name);
  void refreshConversations().catch(() => {});
}

// ---------- God's friendly nudges (3.12.1, `nudges.ts` in the protocol) ----------

// ---------- Settings › Notifications (P.1, `notices.ts` in the protocol) ----------

/** The person's choices: which kinds reach them and the quiet hours (kept on the server). */
export const noticeSettings = signal<import("@redgiant/protocol").NoticeSettings | null>(null);

export async function loadNoticeSettings(): Promise<void> {
  noticeSettings.value = await getApi().noticeSettings();
}

export async function saveNoticeSettings(
  s: import("@redgiant/protocol").NoticeSettings,
): Promise<void> {
  const before = noticeSettings.value;
  noticeSettings.value = s;
  const saved = await attempt(() => getApi().setNoticeSettings(s));
  if (saved === undefined) noticeSettings.value = before;
}

/**
 * «Send a test notification»: the server sends it to every device (the apps ask for it at once),
 * and this page shows its own browser notification, even in view, when they are allowed.
 */
export async function sendTestNotice(): Promise<boolean> {
  const sent = await attempt(() => getApi().sendTestNotice());
  notifyPage(
    { kind: "test", title: PRODUCT_NAME, body: t("ntTestBody"), tag: "test" },
    noticeSettings.value,
    undefined,
    true,
  );
  return sent !== undefined;
}

/** The latest nudge that reached this page, until the person opens or closes it. */
export const godNudge = signal<import("@redgiant/protocol").GodNudge | null>(null);

/** On or off, and how often (Settings, and the simple interface's settings). */
export const nudgeSettings = signal<import("@redgiant/protocol").NudgeSettings | null>(null);

export async function loadNudgeSettings(): Promise<void> {
  nudgeSettings.value = await getApi().nudgeSettings();
}

export async function saveNudgeSettings(
  s: import("@redgiant/protocol").NudgeSettings,
): Promise<void> {
  const before = nudgeSettings.value;
  nudgeSettings.value = s;
  if ((await attempt(() => getApi().setNudgeSettings(s))) === undefined)
    nudgeSettings.value = before;
}

/**
 * Opens a nudge: about a topic, that topic; a generic one, only «Oggi» with God in front and the
 * invitation in the box. Nothing is created: a topic comes only when the person writes, and the
 * nudge is written into no topic.
 */
export function openNudge(n: import("@redgiant/protocol").GodNudge): void {
  godNudge.value = null;
  // God's advice (p3.16.0): «Oggi» shows it with its buttons, and the contact stands out. A word
  // of Satellite already answered opens its Chat conversation instead.
  if (n.adviceId) {
    const adviceId = n.adviceId;
    if (n.from === "satellite") {
      void getApi()
        .godAdvice(adviceId)
        .then((a) => {
          if (a?.chatId) openChatSession(a.chatId, a.title);
          else focusAdvice(adviceId);
        })
        .catch(() => focusAdvice(adviceId));
      return;
    }
    focusAdvice(adviceId);
    return;
  }
  if (n.topicId) {
    openTopic(n.topicId, topicTitle(n.topicId) ?? "");
    return;
  }
  stageFront.value = "god";
  simpleScreen.value = { kind: "today" };
  nudgeInvite.value = n.text;
  nudgeInviteSatellite.value = false;
}

// ---------- God's advice and «Oggi» (p3.16.0, `god-advice.ts` in the protocol) ----------

/** Today's summary and the open advices. */
export const godToday = signal<import("@redgiant/protocol").GodToday | null>(null);
/** The round's settings (Settings › God, and the simple settings). */
export const godSettings = signal<import("@redgiant/protocol").GodSettings | null>(null);
export const godStats = signal<import("@redgiant/protocol").GodStats | null>(null);

export async function loadGodToday(): Promise<void> {
  const r = await getApi().godToday();
  // A server before p3.16.0 has no advice: an answer that is not one leaves «Oggi» as it was.
  if (r && Array.isArray(r.advices))
    godToday.value = {
      summary: r.summary ?? null,
      advices: r.advices,
      reminders: r.reminders ?? [],
      goals: r.goals ?? [],
      doing: r.doing ?? [],
    };
}

export async function loadGodSettings(): Promise<void> {
  const [s, st] = await Promise.all([getApi().godRound(), getApi().godStats()]);
  if (s && typeof s === "object" && "follow" in s) godSettings.value = s;
  if (st && typeof st === "object" && "contactsToday" in st) godStats.value = st;
}

export async function saveGodSettings(s: import("@redgiant/protocol").GodSettings): Promise<void> {
  const before = godSettings.value;
  godSettings.value = s;
  if ((await attempt(() => getApi().setGodRound(s))) === undefined) godSettings.value = before;
  else
    godStats.value = await getApi()
      .godStats()
      .catch(() => godStats.value);
}

/** «What I know about you»: Settings › that section in the full interface, a screen in the simple one. */
export function openMemory(): void {
  if (uiMode.value === "simple") simpleScreen.value = { kind: "memory" };
  else openTab({ id: "settings", type: "settings", title: t("settings"), section: "memory" });
}

/** «Oggi» of God's advice: Settings › God in the full interface, the front screen in the simple one. */
export function openGodToday(): void {
  if (uiMode.value === "simple") {
    stageFront.value = "god";
    simpleScreen.value = { kind: "today" };
  } else {
    openTab({ id: "settings", type: "settings", title: t("settings"), section: "god" });
  }
  void loadGodToday().catch(() => {});
}

/**
 * A button of an advice pressed: the server records it and says where it leads. A topic opens,
 * a request opens, an invitation puts God's words in the box; a topic is made only when the
 * person writes. Returns the undo token of something God did, if any.
 */
export async function answerAdvice(
  advice: import("@redgiant/protocol").GodAdvice,
  index: number,
  folder?: string,
): Promise<string | null> {
  const r = await attempt(() =>
    folder === undefined
      ? getApi().answerAdvice(advice.id, index)
      : getApi().answerAdvice(advice.id, index, folder),
  );
  if (!r) return null;
  const open = r.open;
  const simple = uiMode.value === "simple";
  if (open?.kind === "topic") {
    if (simple) openTopic(open.topicId, topicTitle(open.topicId) ?? "");
    else void openSessionById(open.topicId).catch(() => {});
  } else if (open?.kind === "request") {
    if (simple) simpleScreen.value = { kind: "requests" };
    else openTab({ id: "settings", type: "settings", title: t("settings"), section: "requests" });
  } else if (open?.kind === "mail") {
    // «Apri la mail»: shown in «Oggi» as data, never as instructions.
    godMailOpen.value = (await attempt(() => getApi().godMail(open.mailId))) ?? null;
  } else if (open?.kind === "chat") {
    openChatSession(open.sessionId, advice.title);
  } else if (open?.kind === "invite") {
    // Satellite's own word: the answer is a Chat conversation, so Satellite comes in front.
    const satellite = open.from === "satellite";
    if (simple) {
      stageFront.value = satellite ? "chat" : "god";
      simpleScreen.value = { kind: "today" };
      nudgeInvite.value = open.text;
      nudgeInviteAdvice.value = advice.id;
      nudgeInviteSatellite.value = satellite;
    } else if (satellite) satelliteReplying.value = advice.id;
  }
  await loadGodToday().catch(() => {});
  return r.actedId;
}

export async function undoGodActed(id: string): Promise<void> {
  await attempt(() => getApi().undoGodActed(id));
  await loadGodToday().catch(() => {});
}

/** What «Prova adesso» came to, for the line under its buttons (null: nothing asked yet). */
export const godTryResult = signal<
  { busy: true } | { busy?: false; sent: boolean; reason: string; from?: string } | null
>(null);

/** «Prova adesso» (Settings › God): a round now of this kind; the result is a short line. */
export async function tryGod(kind: "work" | "personal"): Promise<void> {
  godTryResult.value = { busy: true };
  const r = await attempt(() => getApi().tryGod(kind));
  godTryResult.value = r
    ? { sent: r.sent, reason: r.reason, ...(r.from && { from: r.from }) }
    : null;
  await loadGodToday().catch(() => {});
}

/** The contact a notification opened: «Oggi» scrolls to it and marks it. */
export const godFocus = signal<string | null>(null);

function focusAdvice(adviceId: string): void {
  godFocus.value = adviceId;
  openGodToday();
}

/** A Chat conversation, in either interface. */
function openChatSession(sessionId: string, title: string): void {
  if (uiMode.value === "simple") openChat(sessionId, title);
  else void openSessionById(sessionId).catch(() => {});
}

/** The personal word of Satellite the person is answering in the full interface (its inline box). */
export const satelliteReplying = signal<string | null>(null);

/**
 * The person answers a word of Satellite: a Chat conversation is born now (Satellite's words
 * first, never a God topic) and opens. Undefined when it failed (the error is in the banner).
 */
export async function replyToSatellite(
  adviceId: string,
  text: string,
  images: ImagePart[] = [],
): Promise<{ sessionId: string } | undefined> {
  const words = text.trim();
  if (!words) return undefined;
  chatSending.value = true;
  const r = await attempt(() =>
    getApi().replyAdvice(adviceId, {
      text: words,
      ...(images.length ? { images } : {}),
      clientId: `p${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
    }),
  ).finally(() => {
    chatSending.value = false;
  });
  if (!r) return undefined;
  satelliteReplying.value = null;
  nudgeInvite.value = null;
  nudgeInviteAdvice.value = null;
  nudgeInviteSatellite.value = false;
  simpleLastSent.value = r.sessionId;
  const title = godToday.value?.advices.find((a) => a.id === adviceId)?.title ?? words.slice(0, 48);
  openChatSession(r.sessionId, title);
  void refreshConversations().catch(() => {});
  await loadGodToday().catch(() => {});
  return r;
}

/** The mail «Apri la mail» opened (p3.17.0, P.9). */
export const godMailOpen = signal<import("@redgiant/protocol").GodMailView | null>(null);

/** A generic nudge opened: its words invite the person in «Oggi»'s box, until they write. */
export const nudgeInvite = signal<string | null>(null);
/** The contact whose invitation is showing: the first message sent carries it (p3.17.0). */
export const nudgeInviteAdvice = signal<string | null>(null);
/** The invitation showing is Satellite's: the answer goes to the Chat, with Satellite in front. */
export const nudgeInviteSatellite = signal(false);

// ---------- A conversation in the simple interface (3.12.1) ----------
//
// No technical details: no tool calls nor their results, no reasoning, no figures per message, no
// compaction notices (`documentItems` keeps the words, the decisions and what was found). While
// the agent works, only its mascot and a short line in plain words.

/** Tools that look things up: the agent «is searching». */
const SEARCH_TOOLS = /search|fetch|browse|read_url|web|lookup|find/i;

/** What the agent is doing, in a word (pure): null when it is not working nor waiting. */
export function workWord(
  events: readonly Event[],
  running: boolean,
  thinking: boolean,
  waiting: boolean,
): "smpDoingWait" | "smpDoingThink" | "smpDoingSearch" | "smpDoingWork" | null {
  if (waiting) return "smpDoingWait";
  if (!running) return null;
  if (thinking) return "smpDoingThink";
  const open = new Map<string, string>();
  for (const e of events) {
    if (!e.payload) continue;
    if (e.type === "tool.call") open.set(e.payload.callId, e.payload.tool);
    else if (e.type === "tool.result") open.delete(e.payload.callId);
  }
  const tool = [...open.values()].at(-1);
  if (tool === undefined) return "smpDoingThink";
  return SEARCH_TOOLS.test(tool) ? "smpDoingSearch" : "smpDoingWork";
}

/** What this conversation cost so far, in dollars (the top of a conversation, for everyone). */
export function conversationCost(events: readonly Event[]): number {
  let usd = 0;
  for (const e of events)
    if (e.type === "message.assistant" && typeof e.payload?.costUsd === "number")
      usd += e.payload.costUsd;
  return usd;
}
