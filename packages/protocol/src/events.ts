import { z } from "zod";
import { AgentSpec, ModelSpec } from "./agents.js";
import { AutomationRunStatus, AutomationTrigger } from "./automations.js";
import { CanvasDo, CanvasTargetSchema } from "./canvas.js";
import { MAX_NOTES, MAX_QUOTES, MessageQuote } from "./chat-tools.js";
import { DocDecidedPayload, DocOpsPayload, DocProposedPayload, DocReplacedPayload } from "./doc.js";
import { FoundWidget } from "./found.js";
import {
  GodActedPayload,
  GodAdvicePayload,
  GodAnsweredPayload,
  GodReminderPayload,
  GodRoundPayload,
} from "./god-advice.js";
import {
  GoalCheckinPayload,
  GoalClosedPayload,
  GoalSetPayload,
  GoalUpdatedPayload,
} from "./god-goals.js";
import { MemoryCategory, MemoryDay } from "./memory.js";
import { AssistantPart, NativeContent, StopReason, StoredImagePart } from "./messages.js";
import { MessageMetrics } from "./metrics.js";
import { PortraitAgents, PortraitTraitPayload } from "./portrait.js";
import { ProductsShownPayload } from "./products.js";
import { Answers, Question } from "./questions.js";
import {
  MessageMovedPayload,
  TaskRedirectedPayload,
  TopicArchivedPayload,
  TopicOpenedPayload,
  TopicRestoredPayload,
  TopicRoutedPayload,
  TopicSummarizedPayload,
} from "./topics.js";
import {
  WikiDecidedPayload,
  WikiPagePayload,
  WikiProposalPayload,
  WikiReportPayload,
  WikiRunPayload,
  WikiSchemaPayload,
} from "./wiki.js";

/** Hex-encoded SHA-256. */
export const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

/** Owner used while RedGiant runs single-user; every record still carries an owner id. */
export const LOCAL_OWNER_ID = "local";

const text = z.object({ text: z.string() });

/** What is wrong with a model that did not answer (`turn.failed`, `turn.fallback`). */
export const TurnFailureWhy = z.enum([
  "provider_missing",
  "key_rejected",
  "no_models",
  "model_missing",
  "error",
]);
export type TurnFailureWhy = z.infer<typeof TurnFailureWhy>;

/** Typed payloads, discriminated by `type`. */
export const EventBody = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("session.started"),
    payload: z.object({
      sessionId: z.string(),
      system: z.string(),
      tools: z.array(z.string()),
      /** Tools the person had switched off when it started (G34.5): resuming keeps them off. */
      toolsOff: z.array(z.string()).optional(),
      /** Skills the person had switched off when it started: resuming keeps them off. */
      skillsOff: z.array(z.string()).optional(),
      /**
       * Tools off by default when it started (3.9.4): the agent switches them on itself with
       * request_tool (`session.tools_added`, by "agent"); resuming keeps the same split.
       */
      toolsDeferred: z.array(z.string()).optional(),
      /**
       * What the model's engine makes by itself in this conversation (2026-11-19: `image`…, see
       * `capabilities.ts`): fixed at its start, resuming keeps it.
       */
      native: z.array(z.string()).optional(),
    }),
  }),
  /**
   * Tools switched back on in a running conversation (G36.15): the agent asked with request_tool and
   * the person said yes. The one exception to a fixed tool set: the prefix is rebuilt once, here,
   * like a compaction; resuming the conversation gives it the same tools.
   */
  z.object({
    type: z.literal("session.tools_added"),
    payload: z.object({
      tools: z.array(z.string()),
      /** The catalog entry the person switched on. */
      entry: z.string(),
      why: z.string(),
      /** "session": this conversation only; "agent": from now on for this agent too. */
      scope: z.enum(["session", "agent"]),
      /**
       * Who switched them on (3.9.4): the agent itself (tools off by default), or the person's yes
       * (absent: the person, as before), or "mcp" (p3.20.7): an MCP server was connected while the
       * conversation was open; `entry` is the server's name. Engines that took their tools when
       * their own conversation started begin a new one.
       */
      by: z.enum(["agent", "person", "god", "mcp"]).optional(),
      /**
       * They were declared from the start as deferred tools and surfaced by reference in
       * request_tool's result (Anthropic's deferred loading): the cached prefix did not change.
       */
      deferred: z.boolean().optional(),
    }),
  }),
  /**
   * The agent's model changed at the person's request (G38.9): another agent asked with
   * set_agent_model and the person said yes. Recorded in the agent's open conversations between
   * two turns, never inside one; the next request is built once with the new model (the prefix
   * changes here, like a compaction), and resuming reads the agent's model as it is now.
   */
  z.object({
    type: z.literal("session.model_changed"),
    payload: z.object({
      model: ModelSpec,
      /** The agent that made the change for the person. */
      by: z.object({ agentId: z.string(), name: z.string() }),
    }),
  }),
  /** A flat-subscription engine's own conversation id (G21): resuming continues it. */
  z.object({
    type: z.literal("engine.session"),
    payload: z.object({ engine: z.string(), id: z.string() }),
  }),
  /**
   * An engine joined the conversation, or came back after turns it did not run (p3.15.12): the
   * turns it had missed were sent to it as text in that turn's message. `fresh`: it had no
   * conversation of its own yet. `cut`: older turns did not fit and were left out.
   */
  z.object({
    type: z.literal("engine.catch_up"),
    payload: z.object({
      engine: z.string(),
      turns: z.number().int().nonnegative(),
      chars: z.number().int().nonnegative(),
      fresh: z.boolean(),
      cut: z.number().int().nonnegative().optional(),
    }),
  }),
  /** An engine no longer had its own conversation (p3.15.12): its id is dropped, a new one starts. */
  z.object({
    type: z.literal("engine.lost"),
    payload: z.object({ engine: z.string(), id: z.string() }),
  }),
  z.object({
    type: z.literal("session.ended"),
    payload: z.object({ reason: z.string() }),
  }),
  z.object({
    /**
     * The person's message looks like it holds a secret and the client did not ask first
     * (2026-12-14): it was delivered as written; this says where, never what. The page and the app
     * offer «remove it from the message» (the erase path) or «leave it».
     */
    type: z.literal("secret.flagged"),
    payload: z.object({
      /** The `message.user` event it is about. */
      targetSeq: z.number().int(),
      spans: z.array(
        z.object({
          kind: z.enum(["key", "password", "code", "card", "iban", "export"]),
          start: z.number().int(),
          end: z.number().int(),
        }),
      ),
    }),
  }),
  z.object({
    type: z.literal("hook.blocked"),
    payload: z.object({ hook: z.string(), callId: z.string().optional(), reason: z.string() }),
  }),
  z.object({
    type: z.literal("message.user"),
    payload: z.object({
      text: z.string(),
      /** Cut for a follower (p3.15.15): the full event is `GET /api/sessions/:id/events/:seq`. */
      truncated: z.boolean().optional(),
      images: z.array(StoredImagePart).optional(),
      /** Who wrote it when not the user: an agent's id, "automation:<name>", "telegram"… */
      from: z.string().optional(),
      /**
       * Sent while the agent worked (2026-11-05, as in Officina and Claude Code): it joins the
       * turn after the tool results, in the same message the model reads next.
       */
      steer: z.boolean().optional(),
      /**
       * Passages of earlier messages it answers (G36.22): the model reads them as a block before
       * the text (`quotedText`); the history before it never changes.
       */
      quotes: z.array(MessageQuote).max(MAX_QUOTES).optional(),
      /**
       * Lines from RedGiant the model reads after the text (G37.1: «the person changed notes.txt
       * while you were away»); the page shows them apart from the person's words.
       */
      notes: z.array(z.string().max(2000)).max(MAX_NOTES).optional(),
      /**
       * Sent by the person through an artifact or a widget (3.5.9): a button they clicked in it
       * («send to chat»). Shown like their other messages, marked.
       */
      via: z.enum(["artifact", "voice"]).optional(),
      /**
       * The person chose «Send anyway» on the page's or the app's secret warning (2026-11-19):
       * their words were not blanked, by their choice (the log's Redactor still applies).
       */
      secretOk: z.boolean().optional(),
      /**
       * Moved here from another topic by the person (3.12, «Move»): where it was written. God's
       * earlier answer rides in `notes` as data.
       */
      movedFrom: z.object({ sessionId: z.string(), seq: z.number().int() }).optional(),
    }),
  }),
  z.object({ type: z.literal("message.assistant.delta"), payload: text }),
  z.object({
    type: z.literal("message.assistant"),
    payload: z.object({
      parts: z.array(AssistantPart),
      /** Cut for a follower (p3.15.15): the full event is `GET /api/sessions/:id/events/:seq`. */
      truncated: z.boolean().optional(),
      native: NativeContent.optional(),
      stopReason: StopReason,
      /** Why the provider refused (safety classifiers), when it says. */
      stopDetails: z
        .object({ category: z.string().nullable(), explanation: z.string().nullable() })
        .optional(),
      provider: z.string(),
      model: z.string(),
      metrics: MessageMetrics,
      costUsd: z.number().nonnegative(),
      /** A model the catalog does not know (3.5.4): `costUsd` is 0 because the price is unknown. */
      costUnknown: z.boolean().optional(),
      /** The closing summary at the step limit (3.5.6): the page offers to go on. */
      stepLimit: z.boolean().optional(),
      /** The subscription engine that ran the turn (p3.15.12): what each engine has already read. */
      engine: z.string().optional(),
    }),
  }),
  z.object({
    type: z.literal("tool.call"),
    payload: z.object({
      callId: z.string(),
      tool: z.string(),
      input: z.unknown(),
      /** Cut for a follower (p3.15.15): the full event is `GET /api/sessions/:id/events/:seq`. */
      truncated: z.boolean().optional(),
    }),
  }),
  z.object({
    type: z.literal("tool.result"),
    payload: z.object({
      callId: z.string(),
      ok: z.boolean(),
      output: z.string(),
      /** Cut for a follower (p3.15.15): the full event is `GET /api/sessions/:id/events/:seq`. */
      truncated: z.boolean().optional(),
      /** Pictures the tool returned (a screenshot), for models that see (G24.14c). */
      images: z.array(StoredImagePart).optional(),
      /**
       * The output ends with RedGiant's reminder of the agent's open list of steps (3.5.6): already
       * in `output`, marked so a resumed session counts the next calls from the same point.
       */
      reminder: z.enum(["todos"]).optional(),
      /**
       * Deferred tools the result surfaces by name (3.9.4, request_tool): the provider loads their
       * definitions from here on (Anthropic's `tool_reference`), the prefix stays the same.
       */
      refs: z.array(z.string()).optional(),
    }),
  }),
  /**
   * God allowed (or took back) a key, a machine, a tool or an action for an agent (2026-12-03):
   * on his own (`grant_permission`) or answering the agent's `request_permission`. The person
   * reads it in the conversation: who, what, why.
   */
  z.object({
    type: z.literal("permission.granted"),
    payload: z.object({
      /** Who decided: God's id and name (the actor of the log). */
      by: z.string(),
      byName: z.string(),
      /** The agent that got it (or lost it). */
      agentId: z.string(),
      agentName: z.string(),
      kind: z.enum(["credential", "machine", "tool", "action"]),
      name: z.string(),
      why: z.string(),
      action: z.enum(["granted", "revoked"]),
      /** "request": the agent asked; "initiative": God gave it on his own. */
      via: z.enum(["request", "initiative"]),
      requestId: z.string().optional(),
    }),
  }),
  /** What a payment that went through cost (2026-12-03): the day's total per agent survives a restart. */
  z.object({
    type: z.literal("payment.spent"),
    payload: z.object({ amount: z.number() }),
  }),
  z.object({
    type: z.literal("permission.requested"),
    payload: z.object({
      requestId: z.string(),
      callId: z.string(),
      reason: z.string(),
      askedTo: z.string(),
    }),
  }),
  z.object({
    type: z.literal("permission.resolved"),
    payload: z.object({
      requestId: z.string(),
      decision: z.enum(["allow", "deny", "escalate"]),
      by: z.string(),
      /**
       * Where the person answered (p3.5.4): "web", a chat platform ("telegram", "whatsapp"…),
       * "timeout". Absent in older logs and when an agent or the classifier decided.
       */
      via: z.string().optional(),
      /**
       * «Always allow for this job» (3.9.8): the person's yes covers the same kind of command on
       * the same machine for the rest of the conversation; `kind` says which, in words.
       */
      scope: z.literal("work").optional(),
      kind: z.string().optional(),
      /**
       * Why it was decided without asking (2026-12-05): «nominato dalla persona: …» when the person
       * named exactly what is deleted in their own recent words (`by`: "person-named").
       */
      reason: z.string().optional(),
    }),
  }),
  /**
   * A request decided without the person (G36.17): by their classifier, or because the time ran
   * out. "blocked" and `review` only in older logs (special requests now reach the person).
   */
  z.object({
    type: z.literal("request.unattended"),
    payload: z.object({
      decisionId: z.string(),
      requestId: z.string(),
      kind: z.string(),
      what: z.string(),
      decision: z.enum(["allow", "deny", "answered", "blocked"]),
      by: z.enum(["classifier", "timeout"]),
      reason: z.string(),
      model: z.string().optional(),
      review: z.boolean().optional(),
    }),
  }),
  /** An agent asked the human (ask_user) or proposed a plan (propose_plan). */
  z.object({
    type: z.literal("question.asked"),
    payload: z.object({
      requestId: z.string(),
      questions: z.array(Question),
      plan: z.string().optional(),
    }),
  }),
  z.object({
    type: z.literal("question.answered"),
    payload: z.object({
      requestId: z.string(),
      /** null: nobody answered (the turn was interrupted). */
      answers: Answers.nullable(),
      by: z.string(),
      /** Where the person answered (p3.5.4), like `permission.resolved`; absent in older logs. */
      via: z.string().optional(),
    }),
  }),
  z.object({
    type: z.literal("compaction"),
    payload: z.object({
      summary: z.string(),
      fromSeq: z.number().int(),
      toSeq: z.number().int(),
      /** G24.14: why (ahead of time, by the person, or because the window was full). */
      reason: z.enum(["auto", "manual", "emergency"]).optional(),
      /** The kept turns lost their reasoning (it belonged to the summarised conversation). */
      stripped: z.boolean().optional(),
    }),
  }),
  /** A subscription's engine summarised its own conversation (RedGiant's history is untouched). */
  z.object({
    type: z.literal("engine.compacted"),
    payload: z.object({
      engine: z.string(),
      trigger: z.string(),
      preTokens: z.number().optional(),
    }),
  }),
  /**
   * A call that should have been read from the cache was not (G24.14): what it reused against
   * what the previous call had computed.
   */
  z.object({
    type: z.literal("cache.missed"),
    payload: z.object({ expected: z.number(), cached: z.number(), provider: z.string() }),
  }),
  /**
   * Something an agent made, shown in the canvas (G25.1): a file or folder of a workspace, or a
   * program serving on a port of the agent's container. Not part of the model's history.
   */
  /**
   * A sub-agent at work for this conversation (p3.3.1, as Officina shows them: a tab per
   * sub-agent): run_subagent(s), delegate, ask_assistant. Written in the PARENT session; the
   * sub-agent's own conversation is `childSessionId`, its part of it the events after this one.
   */
  z.object({
    type: z.literal("subagent.started"),
    payload: z.object({
      childSessionId: z.string(),
      childAgentId: z.string(),
      /** The tool call that started it. */
      callId: z.string().optional(),
      via: z.string(),
      title: z.string(),
      /** The task it was given (cut at 20,000 characters). */
      task: z.string(),
    }),
  }),
  z.object({
    type: z.literal("subagent.ended"),
    payload: z.object({
      childSessionId: z.string(),
      status: z.enum(["done", "failed", "stopped"]),
      summary: z.string().optional(),
    }),
  }),
  /**
   * A background command (p3.3.1): started by bash with background, in the conversation that
   * started it. `file` is its log on the server (every line with its time and stream).
   */
  z.object({
    type: z.literal("command.started"),
    payload: z.object({
      id: z.string(),
      command: z.string(),
      file: z.string(),
      path: z.string(),
      cwd: z.string(),
      by: z.string(),
      callId: z.string().optional(),
      pid: z.number().int().optional(),
    }),
  }),
  z.object({
    type: z.literal("command.ended"),
    payload: z.object({
      id: z.string(),
      status: z.enum(["done", "failed", "stopped", "interrupted"]),
      exitCode: z.number().int().nullable(),
      /** Why, when the exit code does not say: stopped by the person, connection lost… */
      reason: z.string().optional(),
    }),
  }),
  /**
   * A command on another machine: the process that runs it there, recorded when it is known
   * (p3.15.14). The log is the truth after a restart: with it «Stop» can still reach the process
   * the server no longer holds. `token` is part of the command line there: a reused pid is told
   * apart by it.
   */
  z.object({
    type: z.literal("command.remote"),
    payload: z.object({
      id: z.string(),
      machine: z.string(),
      pid: z.number().int(),
      os: z.enum(["posix", "windows"]),
      token: z.string(),
    }),
  }),
  /**
   * A restart cut a command that runs on another machine: it may still be running there. Not an
   * end: the page shows it as interrupted with a «Stop» that works, and only `command.ended`
   * closes it.
   */
  z.object({
    type: z.literal("command.interrupted"),
    payload: z.object({ id: z.string() }),
  }),
  /**
   * What an agent did on one of the person's machines (G38.2): a command (with its exit code and
   * how long it took), a copy, a look at a folder or a file. Never a secret: the command as the
   * agent wrote it, which machine, how it went.
   */
  z.object({
    type: z.literal("remote.command"),
    payload: z.object({
      machine: z.string(),
      kind: z.enum(["run", "upload", "download", "list", "read"]),
      command: z.string(),
      cwd: z.string().optional(),
      status: z.enum(["done", "failed", "timeout", "stopped", "refused", "background"]),
      exitCode: z.number().int().nullable(),
      durationMs: z.number().int().nonnegative(),
      bytes: z.number().int().nonnegative().optional(),
      callId: z.string().optional(),
    }),
  }),
  /**
   * Something between this machine and one of its nodes (G39.4), on both sides: a pair, a grant
   * given or taken away, a command, a model's answer, a file kept there. `side`: this machine
   * asked, or did it for the other. Never a secret.
   */
  z.object({
    type: z.literal("node.action"),
    payload: z.object({
      peer: z.string(),
      peerName: z.string(),
      side: z.enum(["asked", "served"]),
      kind: z.string(),
      what: z.string(),
      status: z.enum(["done", "failed", "refused"]),
      durationMs: z.number().int().nonnegative().optional(),
    }),
  }),
  /** Taken off the strip by the person: stays off on every device and after a restart. */
  z.object({
    type: z.literal("command.closed"),
    payload: z.object({ id: z.string() }),
  }),
  /**
   * An agent asked to be woken (2026-12-07): by a timer (`wake_me`) or by a background command (on
   * its exit, and on the lines that match `pattern`). The log is the truth: a restart rebuilds the
   * active wakes from these events.
   */
  z.object({
    type: z.literal("agent.wake_set"),
    payload: z.discriminatedUnion("kind", [
      z.object({
        wakeId: z.string(),
        kind: z.literal("timer"),
        dueAt: z.string(),
        minutes: z.number().int().positive(),
        why: z.string(),
      }),
      z.object({
        wakeId: z.string(),
        kind: z.literal("command"),
        commandId: z.string(),
        onExit: z.boolean(),
        pattern: z.string().optional(),
      }),
    ]),
  }),
  /**
   * The agent was woken: a new turn starts in this conversation with `text` (what it is told).
   * `kind`: the command ended (`exit`: always when it failed), its lines matched (`lines`), a
   * timer ran out (`timer`), the command was cut by a restart (`restart`).
   */
  z.object({
    type: z.literal("agent.woken"),
    payload: z.object({
      kind: z.enum(["exit", "lines", "timer", "restart"]),
      wakeIds: z.array(z.string()),
      commandId: z.string().optional(),
      exitCode: z.number().int().nullable().optional(),
      failed: z.boolean().optional(),
      why: z.string().optional(),
      /** Several reasons merged into this one wake (a wake that waited for a running turn). */
      merged: z.number().int().optional(),
      text: z.string(),
    }),
  }),
  /** Wakes taken away: one (`wakeId`) or every one of the conversation. */
  z.object({
    type: z.literal("agent.wake_cancelled"),
    payload: z.object({
      wakeId: z.string().optional(),
      by: z.enum(["agent", "person", "task_closed", "archived"]),
      count: z.number().int().nonnegative(),
    }),
  }),
  /**
   * A wake dropped because the agent had already read the command's end in its own turn
   * (2026-12-11, `bash_output` answered after `command.ended`): a new turn would only make it say
   * the same again. Kept in the log, not shown in the conversation.
   */
  z.object({
    type: z.literal("agent.wake_skipped"),
    payload: z.object({
      why: z.literal("seen"),
      commandId: z.string(),
      wakeIds: z.array(z.string()),
    }),
  }),
  /** A wake that did not happen (a cap, a closed conversation): said, never silent. */
  z.object({
    type: z.literal("agent.wake_refused"),
    payload: z.object({
      reason: z.enum(["cap_hour", "cap_job", "cap_active", "closed"]),
      wakeId: z.string().optional(),
      text: z.string(),
    }),
  }),
  /** The person closed its tab: closed stays closed (reloads, other devices, restarts). */
  z.object({
    type: z.literal("subagent.closed"),
    payload: z.object({ childSessionId: z.string() }),
  }),
  z.object({
    type: z.literal("canvas.show"),
    payload: z.object({
      title: z.string(),
      target: z.discriminatedUnion("kind", [
        z.object({
          kind: z.literal("file"),
          scope: z.string(),
          path: z.string(),
          /** Where to open it (G36.4, a citation): a PDF's page, a text's line. */
          at: z
            .object({
              page: z.number().int().positive().optional(),
              line: z.number().int().positive().optional(),
            })
            .optional(),
        }),
        z.object({
          kind: z.literal("port"),
          agentId: z.string(),
          port: z.number().int(),
          path: z.string().optional(),
        }),
      ]),
    }),
  }),
  /**
   * An agent moved the person's canvas (G36.12): opened a tab, went to a page, a line or a time,
   * selected, zoomed, played or paused. The page follows it live; nothing is edited.
   */
  z.object({
    type: z.literal("canvas.act"),
    payload: z.object({ title: z.string(), target: CanvasTargetSchema, do: CanvasDo }),
  }),
  /**
   * The editor (G37.1): one revision of a file, by the person or an agent, in the file's own
   * stream (`docStreamId`). Applied in order, the stream rebuilds the file from its last snapshot.
   */
  z.object({ type: z.literal("doc.ops"), payload: DocOpsPayload }),
  /** The file changed on disk from outside the editor: the host starts again from it (G37.1). */
  z.object({ type: z.literal("doc.replaced"), payload: DocReplacedPayload }),
  /** An agent's edit kept as a proposal for the person (G37.1, the rule «come proposte»). */
  z.object({ type: z.literal("doc.proposed"), payload: DocProposedPayload }),
  z.object({ type: z.literal("doc.decided"), payload: DocDecidedPayload }),
  /**
   * A board ("tavola", G25.4, as in Officina): 1 to 8 HTML pages side by side for the person to
   * choose from or comment on. The pages are copied when it is published; what the person says
   * goes back to the agent as a message.
   */
  z.object({
    type: z.literal("variants.proposed"),
    payload: z.object({
      proposalId: z.string(),
      title: z.string(),
      description: z.string().optional(),
      variants: z.array(
        z.object({ title: z.string(), note: z.string().optional(), bytes: z.number().int() }),
      ),
    }),
  }),
  /** The person chose a variant (1-based) or commented on one, or on the whole board (null). */
  z.object({
    type: z.literal("variants.answered"),
    payload: z.object({
      proposalId: z.string(),
      variant: z.number().int().nullable(),
      choice: z.boolean(),
      comment: z.string().optional(),
    }),
  }),
  /**
   * A tool called by a program the agent ran (run_script, 2026-11-05): in the log and the page,
   * never in the model's history (the program's output is what the model read).
   */
  z.object({
    type: z.literal("script.call"),
    payload: z.object({
      name: z.string(),
      input: z.unknown(),
      ok: z.boolean(),
      output: z.string(),
    }),
  }),
  /** A file an agent sent to the person (G25.2): shown in the chat, and on Telegram there. */
  z.object({
    type: z.literal("file.sent"),
    payload: z.object({
      scope: z.string(),
      path: z.string(),
      name: z.string(),
      size: z.number().int(),
      mime: z.string(),
      caption: z.string().optional(),
    }),
  }),
  /**
   * Product cards an agent showed (G40.16, show_products): their data and their cached pictures'
   * references, drawn as a carousel; the model read only a summary in words.
   */
  z.object({ type: z.literal("products.shown"), payload: ProductsShownPayload }),
  /**
   * A search widget an agent showed (3.12.2, show_results): a gallery of pictures, trains or
   * flights, a route. The data is in the log, so it comes back on reload and in rebuildHistory.
   */
  z.object({ type: z.literal("found.shown"), payload: FoundWidget }),
  /** A compaction undone by the person: the whole history comes back (nothing was deleted). */
  z.object({
    type: z.literal("compaction.undone"),
    payload: z.object({ compactionSeq: z.number().int() }),
  }),
  z.object({ type: z.literal("agent.spawned"), payload: z.object({ agent: AgentSpec }) }),
  z.object({
    type: z.literal("agent.stopped"),
    payload: z.object({ agentId: z.string(), reason: z.string() }),
  }),
  /**
   * An agent left the team (p3.8.9): with everything below it (`with`), gone from every list,
   * its turns stopped and its open tasks closed; its log and conversations stay, readable, and
   * it can be restored (`agent.restored`). `by`: "person" or the agent that removed it. `was`:
   * the status it had, given back on restore.
   */
  z.object({
    type: z.literal("agent.removed"),
    payload: z.object({
      agentId: z.string(),
      reason: z.string(),
      by: z.string(),
      with: z.array(z.string()),
      was: z.enum(["active", "stopped"]),
    }),
  }),
  /**
   * A stopped agent working again (p3.8.9: stopping is a pause), with the agents below it that
   * were stopped; their open tasks go on.
   */
  z.object({
    type: z.literal("agent.resumed"),
    payload: z.object({ agentId: z.string(), by: z.string(), with: z.array(z.string()) }),
  }),
  /** A removed agent back in the team, with the agents removed together with it (p3.8.9). */
  z.object({
    type: z.literal("agent.restored"),
    payload: z.object({ agentId: z.string(), by: z.string(), with: z.array(z.string()) }),
  }),
  /**
   * An agent's mascot seed (G40.2): given once to the agents made before mascots ("migrated"), or
   * a new face the person asked for ("changed"). New agents carry theirs in `agent.spawned`.
   */
  z.object({
    type: z.literal("agent.mascot_changed"),
    payload: z.object({
      agentId: z.string(),
      seed: z.string(),
      reason: z.enum(["migrated", "changed"]),
    }),
  }),
  /**
   * A whole project archived (2026-11-09): nothing is deleted. The turns it interrupted, the
   * automations it paused (they come back as they were) and whether its sandbox was stopped.
   */
  z.object({
    type: z.literal("project.archived"),
    payload: z.object({
      projectId: z.string(),
      by: z.string(),
      interrupted: z.array(z.string()),
      paused: z.array(z.string()),
      sandboxes: z.array(z.string()),
    }),
  }),
  /** An archived project back as it was: the automations it had paused run again. */
  z.object({
    type: z.literal("project.restored"),
    payload: z.object({ projectId: z.string(), by: z.string(), resumed: z.array(z.string()) }),
  }),
  z.object({
    type: z.literal("task.opened"),
    payload: z.object({
      taskId: z.string(),
      title: z.string(),
      /** Handed to the backup model after this task was given up on (2026-11-05). */
      escalatedFrom: z.string().optional(),
    }),
  }),
  z.object({
    type: z.literal("task.verified"),
    payload: z.object({ taskId: z.string(), verifier: z.string(), passed: z.boolean() }),
  }),
  z.object({
    type: z.literal("task.closed"),
    payload: z.discriminatedUnion("outcome", [
      z.object({ taskId: z.string(), outcome: z.literal("verified") }),
      // A task may close without a verifier only by stating why it is not testable.
      z.object({
        taskId: z.string(),
        outcome: z.literal("not_testable"),
        justification: z.string().min(1),
      }),
      z.object({ taskId: z.string(), outcome: z.literal("abandoned"), reason: z.string() }),
    ]),
  }),
  z.object({
    type: z.literal("board.post"),
    payload: z.object({
      threadId: z.string(),
      postId: z.string(),
      kind: z.enum(["task", "result", "question", "decision", "blocker", "note"]),
      author: z.string(),
      body: z.string(),
    }),
  }),
  z.object({
    type: z.literal("board.status"),
    payload: z.object({
      threadId: z.string(),
      status: z.enum(["open", "resolved", "blocked"]),
      by: z.string(),
    }),
  }),
  /**
   * A rule of the person refused or stopped a turn (a stop in place holds every model call): the
   * rule's name and its reason in plain words, so the conversation says why nothing happened.
   */
  z.object({
    type: z.literal("rule.stopped"),
    payload: z.object({ ruleId: z.string().optional(), ruleName: z.string(), reason: z.string() }),
  }),
  /**
   * A turn that died with an error (2026-12-05): the person reads why in the conversation instead
   * of a silence. `why` says what is wrong with the model in words the page and the app draw
   * (`TurnFailureWhy`); `detail` is the provider's own message, short.
   */
  z.object({
    type: z.literal("turn.failed"),
    payload: z.object({
      provider: z.string(),
      model: z.string(),
      why: TurnFailureWhy,
      detail: z.string().max(400).optional(),
    }),
  }),
  /**
   * The model of a conversation did not answer and the person's backup (or default) model took the
   * turn (2026-12-05): one explicit line, never silent. The conversation stays on `to`.
   */
  z.object({
    type: z.literal("turn.fallback"),
    payload: z.object({
      from: z.object({ provider: z.string(), model: z.string() }),
      to: z.object({ provider: z.string(), model: z.string() }),
      why: TurnFailureWhy,
      /** Which setting gave it: the backup model, or the default model. */
      via: z.enum(["backup", "default"]),
    }),
  }),
  z.object({
    type: z.literal("budget.exceeded"),
    payload: z.object({
      scope: z.enum(["agent", "project", "global"]),
      limit: z.number(),
      used: z.number(),
    }),
  }),
  /**
   * God (or the supervisor) changed the platform (RD9): configuration takes effect at once and
   * keeps what it replaced; code goes through proposed → tested → promoted, or rolls back.
   */
  z.object({
    type: z.literal("platform.changed"),
    payload: z.object({
      changeId: z.string(),
      kind: z.enum(["config", "code"]),
      /** One line for people: what changed. */
      change: z.string(),
      stage: z.enum([
        "proposed",
        "tested",
        "failed",
        "promoted",
        "rolled_back",
        "discarded",
        "undone",
      ]),
      target: z.string().optional(),
      before: z.unknown().optional(),
      after: z.unknown().optional(),
      detail: z.string().optional(),
      by: z.string(),
    }),
  }),
  /** A change made by the human through the file explorer (agents' changes are tool calls). */
  z.object({
    type: z.literal("workspace.changed"),
    payload: z.object({
      scope: z.string(),
      action: z.enum(["write", "mkdir", "rename", "delete"]),
      path: z.string(),
      to: z.string().optional(),
      by: z.string(),
    }),
  }),
  /**
   * An artifact came in from a `.rgartifact` (3.5.9): it has not run yet. Its first opening shows
   * the source with «Run» until `artifact.run` names the same scope and path.
   */
  z.object({
    type: z.literal("artifact.imported"),
    payload: z.object({ scope: z.string(), path: z.string(), name: z.string(), by: z.string() }),
  }),
  /** The person chose «Run» on an imported artifact (3.5.9): from now on it opens as an app. */
  z.object({
    type: z.literal("artifact.run"),
    payload: z.object({ scope: z.string(), path: z.string(), by: z.string() }),
  }),
  /**
   * The person granted an artifact one capability it declared (3.6, G38.7): `ask` names the agent
   * that answers and the spending cap they chose. Rebuilt from the log; an import, a deletion or
   * a move of the file starts it again with nothing granted.
   */
  z.object({
    type: z.literal("artifact.granted"),
    payload: z.object({
      scope: z.string(),
      path: z.string(),
      capability: z.string(),
      agentId: z.string().optional(),
      capUsd: z.number().positive().optional(),
      by: z.string(),
    }),
  }),
  /** The person took a capability back (Settings › Artifacts). */
  z.object({
    type: z.literal("artifact.revoked"),
    payload: z.object({
      scope: z.string(),
      path: z.string(),
      capability: z.string(),
      by: z.string(),
    }),
  }),
  z.object({
    type: z.literal("terminal.opened"),
    payload: z.object({ terminalId: z.string(), scope: z.string(), by: z.string() }),
  }),
  z.object({
    type: z.literal("terminal.closed"),
    payload: z.object({ terminalId: z.string(), exitCode: z.number().int().nullable() }),
  }),
  z.object({
    type: z.literal("extension.proposed"),
    payload: z.object({
      proposalId: z.string(),
      kind: z.enum(["tool", "skill"]),
      name: z.string(),
      author: z.string(),
      status: z.enum(["failed", "pending", "installed"]),
      /** 3.9.7: a new version of an installed skill, and «what changed: why». */
      update: z.boolean().optional(),
      line: z.string().optional(),
    }),
  }),
  z.object({
    type: z.literal("extension.decided"),
    payload: z.object({
      proposalId: z.string(),
      decision: z.enum(["approve", "reject"]),
      by: z.string(),
    }),
  }),
  /** An installed tool or skill removed by the person (G38.3: a magic integration uninstalled). */
  z.object({
    type: z.literal("extension.removed"),
    payload: z.object({ kind: z.enum(["tool", "skill"]), name: z.string(), by: z.string() }),
  }),
  /**
   * A skill's new version (3.9.7): installed from a proposal (by the person's yes or by policy),
   * written or imported by the person, its state before the history began or after a change by
   * hand, or a return to an earlier version. The history only goes forward.
   */
  z.object({
    type: z.literal("extension.versioned"),
    payload: z.object({
      kind: z.literal("skill"),
      name: z.string(),
      scope: z.string(),
      version: z.number().int().positive(),
      how: z.enum(["baseline", "edited", "install", "update", "import", "rollback"]),
      author: z.string().nullable(),
      fromVersion: z.number().int().positive().optional(),
    }),
  }),
  /** An automation started (status `running`) or ended; `skipped` when the previous run was still going. */
  z.object({
    type: z.literal("automation.run"),
    payload: z.object({
      automationId: z.string(),
      name: z.string(),
      runId: z.string(),
      trigger: AutomationTrigger,
      status: AutomationRunStatus,
    }),
  }),
  // Group chats (G24.12): the room's own log, under the room's id as its session.
  z.object({
    type: z.literal("room.message"),
    payload: z.object({
      /** "human", an agent's id, "system" (the room's own notes) or "context" (an earlier chat). */
      from: z.string(),
      name: z.string(),
      text: z.string(),
      /** Pictures the person attached (G24.14c). */
      images: z.array(StoredImagePart).optional(),
    }),
  }),
  z.object({
    type: z.literal("room.member"),
    payload: z.object({
      agentId: z.string(),
      name: z.string(),
      change: z.enum(["added", "removed"]),
    }),
  }),
  /**
   * The shared memory about the person (G33.2): one entry added, edited or removed. The envelope's
   * session and agent say where it came from; `undoOf` is the change it takes back.
   */
  z.object({
    type: z.literal("memory.changed"),
    payload: z.object({
      memoryId: z.string(),
      action: z.enum(["added", "edited", "removed"]),
      /** The entry's text after the change (for `removed`, the text that went). */
      text: z.string(),
      /** The text before an edit. */
      before: z.string().optional(),
      /**
       * The fact's date (p3.17.0, «on»: an ISO day; `null` takes it away). Absent on an edit: the date
       * stays as it was. Older events have none, so the rebuild is the same as before.
       */
      on: MemoryDay.nullable().optional(),
      yearly: z.boolean().optional(),
      /** The date before an edit, so an undo can bring it back. */
      beforeOn: MemoryDay.nullable().optional(),
      beforeYearly: z.boolean().optional(),
      /** What the learner says it is about. */
      cat: MemoryCategory.optional(),
      /** "human", "auto" (learned from a conversation), "import" or the agent's id. */
      by: z.string(),
      undoOf: z.number().int().optional(),
      /** Part of a housekeeping pass (p3.17.1), not of a conversation. */
      tidy: z.boolean().optional(),
    }),
  }),
  /**
   * One housekeeping pass over the shared memory (p3.17.1) finished: how many facts it merged, dropped
   * and shortened (each one is a `memory.changed` with `tidy`), and the pairs of the person's own facts
   * that look alike (flagged for them, never touched). Its time says when the next pass is due.
   */
  z.object({
    type: z.literal("memory.tidied"),
    payload: z.object({
      merged: z.number().int(),
      removed: z.number().int(),
      shortened: z.number().int(),
      flagged: z.array(z.array(z.string())).optional(),
      by: z.string(),
    }),
  }),
  /**
   * A memory forgotten for good (G33.2): the text of its `memory.changed` events was erased; this
   * event keeps no text.
   */
  z.object({
    type: z.literal("memory.forgotten"),
    payload: z.object({ memoryId: z.string(), by: z.string() }),
  }),
  /** The shared memory learns by itself from the conversations, or not (G33.2). */
  z.object({
    type: z.literal("memory.settings"),
    payload: z.object({ auto: z.boolean(), by: z.string() }),
  }),
  /** The person's portrait (3.9.4): one trait learned, said again, corrected or taken away. */
  z.object({
    type: z.literal("portrait.trait"),
    payload: PortraitTraitPayload,
  }),
  /** The portrait on or off, and which agents read it (3.9.4). */
  z.object({
    type: z.literal("portrait.settings"),
    payload: z.object({
      on: z.boolean().optional(),
      agents: PortraitAgents.optional(),
      by: z.string(),
    }),
  }),
  /**
   * «Forget everything» (3.9.4): the text of every `portrait.trait` event was erased; this event
   * keeps no text, and the portrait starts again empty.
   */
  z.object({
    type: z.literal("portrait.forgotten"),
    payload: z.object({ by: z.string() }),
  }),
  /**
   * A conversation brought in from another assistant (G36.7, ChatGPT or Claude): the messages
   * after it are the original ones, in order; the conversation goes on from there.
   */
  /**
   * The first event of a conversation that goes on from another one (G36.23): its history is the
   * origin's events up to `throughSeq` (resolved with `sessionLog`), then its own. Nothing is
   * copied, so the prefix and its cache are the origin's, and the origin stays as it was.
   */
  z.object({
    type: z.literal("session.forked"),
    payload: z.object({
      fromSessionId: z.string(),
      throughSeq: z.number().int(),
      /** The origin's title when it was forked, for the link in the list. */
      fromTitle: z.string().optional(),
      /** "continue": «Continua da qui»; "edit": a message of the person's edited and sent again. */
      how: z.enum(["continue", "edit"]).optional(),
    }),
  }),
  /**
   * A side question «Intanto» (G36.24) and its answer: a separate request with the conversation's
   * prefix and no tools. Recorded for the history of asides and their cost; `rebuildHistory`
   * never reads it, so it never enters the conversation nor the memory.
   */
  z.object({
    type: z.literal("aside"),
    payload: z.object({
      id: z.string(),
      question: z.string(),
      answer: z.string(),
      provider: z.string(),
      model: z.string(),
      metrics: MessageMetrics.optional(),
      costUsd: z.number().nonnegative(),
      error: z.string().optional(),
    }),
  }),
  /** «Porta nella chat»: the aside became a normal message and its answer (G36.24). */
  z.object({
    type: z.literal("aside.promoted"),
    payload: z.object({ asideId: z.string() }),
  }),
  z.object({
    type: z.literal("session.imported"),
    payload: z.object({
      source: z.string(),
      title: z.string(),
      /** The other assistant's id of the conversation: imported twice is noticed. */
      originalId: z.string().optional(),
      createdAt: z.string().optional(),
      updatedAt: z.string().optional(),
      messages: z.number().int().nonnegative(),
      importId: z.string().optional(),
    }),
  }),
  /** A page of a collection's wiki written, changed, restored or removed (3.14.0). */
  z.object({ type: z.literal("knowledge.wiki_page"), payload: WikiPagePayload }),
  /** A wiki change waiting for the person's yes (3.14.0). */
  z.object({ type: z.literal("knowledge.wiki_proposal"), payload: WikiProposalPayload }),
  z.object({ type: z.literal("knowledge.wiki_decided"), payload: WikiDecidedPayload }),
  /** What a wiki lint found (3.14.0). */
  z.object({ type: z.literal("knowledge.wiki_report"), payload: WikiReportPayload }),
  /** One curator or lint run with its cost (3.14.0). */
  z.object({ type: z.literal("knowledge.wiki_run"), payload: WikiRunPayload }),
  /** The collection's WIKI.md (3.14.0). */
  z.object({ type: z.literal("knowledge.wiki_schema"), payload: WikiSchemaPayload }),
  /**
   * What happened to the knowledge (G36): collections and sources added or removed, an index
   * started, ready, swapped in or retired, the model changed. Never the vectors or the texts:
   * those are derived data, rebuilt from the sources.
   */
  z.object({
    type: z.literal("knowledge.changed"),
    payload: z.object({
      action: z.enum([
        "collection.created",
        "collection.changed",
        "collection.removed",
        "source.added",
        "source.removed",
        "index.started",
        "index.ready",
        "index.failed",
        "index.retired",
        "settings.changed",
        "access.changed",
        "vectors.restored",
      ]),
      collectionId: z.string().optional(),
      sourceId: z.string().optional(),
      indexId: z.number().int().optional(),
      /** Short facts for the record: a name, a model, counts. */
      detail: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
      /** "human" or an agent's id. */
      by: z.string(),
    }),
  }),
  /**
   * A turn waits for a free place (3.8.10): the person's limit of agents at work together was
   * reached. Written only when it really waits; what it carries is enough to start it again after
   * a restart (images are not kept: their count only). History never reads it.
   */
  z.object({
    type: z.literal("turn.queued"),
    payload: z.object({
      queueId: z.string(),
      text: z.string(),
      from: z.string().optional(),
      taskReport: z.boolean().optional(),
      via: z.enum(["artifact", "voice"]).optional(),
      quotes: z.array(MessageQuote).max(MAX_QUOTES).optional(),
      /** Images the message had: not kept in the log, said to the agent if it starts again. */
      images: z.number().int().optional(),
      /** Asked by a turn that waits for its answer (a sub-agent, ask_god…). */
      child: z.boolean().optional(),
    }),
  }),
  /** The waiting turn left the line: it started, the person took it back, or it was refused. */
  z.object({
    type: z.literal("turn.unqueued"),
    payload: z.object({
      queueId: z.string(),
      outcome: z.enum(["started", "withdrawn", "refused"]),
    }),
  }),
  /**
   * God's conversations by topic (3.12, `topics.ts`): a topic is one of God's sessions with its
   * own prefix. History never reads these: routing, summaries, archive and moves only add events.
   */
  z.object({ type: z.literal("topic.opened"), payload: TopicOpenedPayload }),
  /** Why the next `message.user` came to this topic; written before it. */
  z.object({ type: z.literal("topic.routed"), payload: TopicRoutedPayload }),
  z.object({ type: z.literal("topic.summarized"), payload: TopicSummarizedPayload }),
  z.object({ type: z.literal("topic.archived"), payload: TopicArchivedPayload }),
  z.object({ type: z.literal("topic.restored"), payload: TopicRestoredPayload }),
  /**
   * An exchange moved to another topic («Move»), in the topic it left: its model history does not
   * change; the next turn here carries a one-line note to leave it out.
   */
  z.object({ type: z.literal("message.moved"), payload: MessageMovedPayload }),
  /** A task handed over in a moved exchange: its report goes to the new topic. */
  z.object({ type: z.literal("task.redirected"), payload: TaskRedirectedPayload }),
  /**
   * God's rounds and advice (p3.16.0, `god-round.ts`): owner-level events, no session. A round says
   * what it saw, what it decided and why (silence has a reason too); an advice is a contact; an
   * answer says what the person pressed; `god.acted` is what God did by itself (or at a tap) to an
   * agent or a reminder, undoable when it makes sense. Never written into a topic.
   */
  z.object({ type: z.literal("god.round"), payload: GodRoundPayload }),
  z.object({ type: z.literal("god.advice"), payload: GodAdvicePayload }),
  z.object({ type: z.literal("god.advice_answered"), payload: GodAnsweredPayload }),
  z.object({ type: z.literal("god.acted"), payload: GodActedPayload }),
  z.object({ type: z.literal("god.reminder"), payload: GodReminderPayload }),
  // A goal the person set (p3.17.1, P.10): the log is where the goals are rebuilt from.
  z.object({ type: z.literal("goal.set"), payload: GoalSetPayload }),
  z.object({ type: z.literal("goal.updated"), payload: GoalUpdatedPayload }),
  z.object({ type: z.literal("goal.closed"), payload: GoalClosedPayload }),
  z.object({ type: z.literal("goal.checkin"), payload: GoalCheckinPayload }),
  z.object({
    type: z.literal("redaction"),
    payload: z.object({ targetSeq: z.number().int(), reason: z.string() }),
  }),
]);
export type EventBody = z.infer<typeof EventBody>;
export type EventType = EventBody["type"];

/**
 * Envelope common to every event in the append-only log.
 *
 * `hash` covers the envelope and `payloadHash`, not the payload itself: a payload can be
 * erased (e.g. a data-protection request) without breaking the chain, and the erasure is
 * itself recorded as a `redaction` event.
 */
export const EventEnvelope = z.object({
  id: z.string().min(1),
  seq: z.number().int().nonnegative(),
  ts: z.iso.datetime(),
  ownerId: z.string().min(1),
  projectId: z.string().min(1).nullable(),
  agentId: z.string().min(1).nullable(),
  sessionId: z.string().min(1).nullable(),
  payloadHash: Sha256Hex,
  prevHash: Sha256Hex.nullable(),
  hash: Sha256Hex,
  /** True when the payload has been erased; `payload` is then `null`. */
  erased: z.boolean().default(false),
});

export const Event = z.intersection(
  EventEnvelope,
  z.union([EventBody, z.object({ type: z.string(), payload: z.null() })]),
);
export type Event = z.infer<typeof Event>;
