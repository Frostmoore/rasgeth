import { randomUUID } from "node:crypto";
import type { PermissionDecision, ToolCallInfo } from "@redgiant/agent";
import type { EventStore } from "@redgiant/events";
import type { CriticalDetail, PermissionMode } from "@redgiant/protocol";
import {
  CriticalGrants,
  NAMEABLE_ACTIONS,
  namedByPerson,
  type PersonWords,
  type ProjectName,
} from "./critical-choice.js";
import { ALWAYS_HUMAN, evaluate, type PolicySettings, workKind } from "./policy.js";
import { type AgentNode, approvalChain, type Resolve } from "./scopes.js";

export interface ApprovalRequest {
  requestId: string;
  requester: AgentNode;
  call: ToolCallInfo;
  reasons: string[];
  danger: string[];
  /** What a truly dangerous call does (G36.17b, p3.5.4), for the person's red card. */
  critical?: CriticalDetail[];
  /** The conversation that asked (2026-11-05: "allow for this conversation"). */
  sessionId?: string;
}

/**
 * A request decided without the person (G36.17): by the classifier they chose, or because their
 * time ran out. Only an explicit classifier's yes allows; a failure or a timeout is a no.
 */
export interface UnattendedAnswer {
  decision: "allow" | "deny";
  by: "classifier" | "timeout";
  reason: string;
}

/** The person's answer: yes, no, or no with words the agent reads (2026-11-05). */
export type HumanAnswer = "allow" | "deny" | { deny: string } | UnattendedAnswer;

/** Whether an answer is a yes (the person's, or their classifier's explicit one). */
export function allows(answer: HumanAnswer): boolean {
  if (answer === "allow") return true;
  return (
    typeof answer === "object" &&
    "by" in answer &&
    answer.by === "classifier" &&
    answer.decision === "allow"
  );
}

export type AgentAnswer = "allow" | "deny" | "escalate";

export interface PermissionBrokerOptions {
  /**
   * What the person wrote themself in this conversation (never an agent's, a tool's, a webhook's or
   * a chat's), and the projects the server knows: read only when a call deletes something the person
   * can name (`namedByPerson`). A failure to read is a no: the request is asked.
   */
  personWords?: (
    agent: AgentNode,
    sessionId: string,
  ) => Promise<{ words: PersonWords[]; projects: ProjectName[] }>;
  store: EventStore;
  resolve: Resolve;
  /** Settings and mode of an agent (from the registry and the user's configuration). */
  settingsFor: (agent: AgentNode) => PolicySettings;
  modeFor: (agent: AgentNode) => PermissionMode;
  /** Asks a parent agent (normally by letting its model decide). */
  askAgent: (approver: AgentNode, request: ApprovalRequest) => Promise<AgentAnswer>;
  /** Asks the human (web UI, or Telegram via Demi-God); resolves when they answer. */
  askHuman: (request: ApprovalRequest, signal: AbortSignal) => Promise<HumanAnswer>;
  /**
   * Where the person's answer to a request came from ("web", "telegram"…, "timeout"), taken
   * once after `askHuman` (p3.5.4): `permission.resolved` records it.
   */
  answeredVia?: (requestId: string) => string | undefined;
  /** «Always allow for this job» (3.9.8): whether the person's yes was that one, taken once. */
  answeredScope?: (requestId: string) => "work" | undefined;
}

/**
 * Turns policy decisions into answers. A request that needs approval goes to the parent;
 * each parent may allow, deny or pass it up, and the human is the last step. Dangers the
 * user reserved for themself skip the agents entirely. Everything is logged.
 */
export class PermissionBroker {
  constructor(private readonly o: PermissionBrokerOptions) {}

  /**
   * What the person confirmed in this job (2026-12-03): one yes to a dangerous target passes every
   * action on that same target until `endJob`; another target asks again.
   */
  readonly grants = new CriticalGrants();
  /** What each agent paid today (for the caps of its exception), by agent and day. */
  private readonly spent = new Map<string, number>();
  private dayKey(agentId: string, day = new Date().toISOString().slice(0, 10)) {
    return `${agentId}\u0000${day}`;
  }
  /**
   * The day's totals come back from the log after a restart (2026-12-03): every payment that went
   * through is a `payment.spent` event, so a cap per day does not start again at zero.
   */
  async restoreSpent(): Promise<void> {
    for (const e of await this.o.store.list({ types: ["payment.spent"] })) {
      if (e.type !== "payment.spent" || !e.agentId || !e.payload) continue;
      const k = this.dayKey(e.agentId, new Date(e.ts).toISOString().slice(0, 10));
      this.spent.set(k, (this.spent.get(k) ?? 0) + e.payload.amount);
    }
  }
  /** What the agent paid today. */
  spentToday(agentId: string): number {
    return this.spent.get(this.dayKey(agentId)) ?? 0;
  }
  /** The job ended (the turn or the task): the person's confirmations end with it. */
  endJob(sessionId: string): void {
    this.grants.end(sessionId);
    this.created.delete(sessionId);
  }
  /**
   * What the agent made itself in this conversation (absolute folders and files it created with
   * `mkdir` or `write_file`): deleting them is ordinary work, never asked.
   */
  private readonly created = new Map<string, string[]>();
  private noteCreated(sessionId: string | undefined, call: ToolCallInfo) {
    if (!sessionId) return;
    const input = (call.input ?? {}) as Record<string, unknown>;
    const found: string[] = [];
    if (call.name === "write_file" && typeof input.path === "string") found.push(input.path);
    if (call.name === "bash" && typeof input.command === "string")
      for (const m of input.command.matchAll(/(?:^|[;&|]\s*)mkdir\s+(?:-\S+\s+)*([^\s;&|]+)/g))
        found.push((m[1] ?? "").replace(/^["']|["']$/g, ""));
    const abs = found.filter((p) => p.startsWith("/") && p.length > 1);
    if (abs.length === 0) return;
    this.created.set(sessionId, [...(this.created.get(sessionId) ?? []), ...abs].slice(-200));
  }

  /** `sessionId` ties the request events to the conversation that raised them. */
  async check(
    agent: AgentNode,
    call: ToolCallInfo,
    sessionId?: string,
    o: {
      /**
       * The agent itself asked before acting (G38.6: an external ACP agent's permission request):
       * the rules alone never make it a yes; someone decides (a parent, the person, their
       * classifier). A rule's no still stands.
       */
      ask?: boolean;
      /** Why it asks, when `ask` comes from somewhere else than the agent (a person's rule). */
      askReason?: string;
      /** Only the person (or their classifier) answers, never a parent agent (a person's rule). */
      personOnly?: boolean;
      /** Stops waiting (the turn was cancelled): a no. */
      signal?: AbortSignal;
    } = {},
  ): Promise<PermissionDecision> {
    const paid: { payment?: { amount?: number } } = {};
    const decision = await this.checkCall(agent, call, sessionId, o, paid);
    if (decision.allow) this.noteCreated(sessionId, call);
    // A payment that goes through counts for the agent's day.
    if (decision.allow && paid.payment?.amount) {
      const k = this.dayKey(agent.id);
      this.spent.set(k, (this.spent.get(k) ?? 0) + paid.payment.amount);
      await this.log(agent, sessionId, {
        type: "payment.spent",
        payload: { amount: paid.payment.amount },
      }).catch(() => {});
    }
    return decision;
  }

  /** The person's own words and the projects, as the function that says what they named. */
  private async namedLookup(
    agent: AgentNode,
    sessionId: string,
  ): Promise<((d: CriticalDetail) => string | undefined) | undefined> {
    try {
      const { words, projects } = await (
        this.o.personWords as NonNullable<PermissionBrokerOptions["personWords"]>
      )(agent, sessionId);
      const now = Date.now();
      return (d) => {
        const r = namedByPerson(d, words, projects, now);
        return r ? `nominato dalla persona: «${r.quote}» (${r.matched})` : undefined;
      };
    } catch {
      // Never allow on a failure: the request is asked as before.
      return undefined;
    }
  }

  private async checkCall(
    agent: AgentNode,
    call: ToolCallInfo,
    sessionId: string | undefined,
    o: Parameters<PermissionBroker["check"]>[3] & object,
    paid: { payment?: { amount?: number } },
  ): Promise<PermissionDecision> {
    const base = this.o.settingsFor(agent);
    const settings: PolicySettings = sessionId
      ? {
          ...base,
          critical: {
            ...base.critical,
            granted: (d) => this.grants.has(sessionId, d),
            created: () => this.created.get(sessionId) ?? [],
          },
        }
      : base;
    let evaluated = evaluate(this.o.modeFor(agent), call, settings);
    // A deletion the person named themself in their own recent words asks no second question.
    if (
      sessionId &&
      this.o.personWords &&
      evaluated.decision === "ask" &&
      evaluated.criticalDetail?.some((d) =>
        (NAMEABLE_ACTIONS as readonly string[]).includes(d.action),
      )
    ) {
      const named = await this.namedLookup(agent, sessionId);
      if (named) {
        const again = evaluate(this.o.modeFor(agent), call, {
          ...settings,
          critical: { ...settings.critical, named },
        });
        if (again.named?.length) {
          evaluated = again;
          await this.log(agent, sessionId, {
            type: "permission.resolved",
            payload: {
              requestId: randomUUID(),
              decision: "allow",
              by: "person-named",
              reason: again.named.join("; "),
            },
          }).catch(() => {});
        }
      }
    }
    if (evaluated.payment) paid.payment = evaluated.payment;
    const ev =
      o.ask && evaluated.decision === "allow"
        ? {
            ...evaluated,
            decision: "ask" as const,
            reasons: [o.askReason ?? "the agent asks before doing this"],
          }
        : evaluated;
    if (ev.decision === "allow") return { allow: true };
    // The person confirmed this dangerous target earlier in the job: no other question about it.
    if (ev.decision === "ask" && ev.granted) return { allow: true };
    if (o.signal?.aborted) return { allow: false, reason: "the turn was stopped" };
    // Allowed for this conversation by the person, unless it is a danger only they approve or a
    // truly dangerous one (G36.17b: asked every time).
    if (
      ev.decision === "ask" &&
      sessionId &&
      this.sessionAllows.get(sessionId)?.has(call.name) &&
      ev.critical.length === 0 &&
      !ev.danger.some((d) => settings.humanOnly.includes(d) || ALWAYS_HUMAN.includes(d))
    )
      return { allow: true };
    if (ev.decision === "deny") return { allow: false, reason: ev.reasons.join("; ") };
    // «Always allow for this job» (3.9.8): the same kind of call on the same machine, allowed by
    // the person earlier in this conversation (recorded then). Never a truly dangerous one.
    const kind =
      sessionId && ev.critical.length === 0 && !ev.danger.some((d) => ALWAYS_HUMAN.includes(d))
        ? workKind(call, ev.danger, settings.danger, { roots: settings.roots })
        : undefined;
    if (ev.decision === "ask" && kind && sessionId) {
      await this.loadWork(sessionId);
      if (this.workAllows.get(sessionId)?.has(kind)) return { allow: true };
    }

    const request: ApprovalRequest = {
      requestId: randomUUID(),
      requester: agent,
      call,
      reasons: ev.reasons,
      danger: ev.danger,
      ...(ev.criticalDetail?.length && { critical: ev.criticalDetail }),
      ...(sessionId && { sessionId }),
    };
    // Parent agents never decide a danger the person kept for themself, nor a truly dangerous one.
    const humanOnly =
      o.personOnly === true ||
      ev.critical.length > 0 ||
      ev.danger.some((d) => settings.humanOnly.includes(d) || ALWAYS_HUMAN.includes(d));
    for (const approver of approvalChain(agent, this.o.resolve)) {
      if (approver && (humanOnly || !settings.approverKinds.includes(approver.kind))) continue;
      await this.log(agent, sessionId, {
        type: "permission.requested",
        payload: {
          requestId: request.requestId,
          callId: call.callId,
          reason: ev.reasons.join("; "),
          askedTo: approver?.id ?? "human",
        },
      });
      const answer = approver
        ? await this.o.askAgent(approver, request).catch(() => "escalate" as const)
        : await this.human(request, settings, o.signal);
      // Where the person answered (p3.5.4): the page, a chat, or their time running out.
      const via = approver ? undefined : this.o.answeredVia?.(request.requestId);
      if (typeof answer === "object" && "by" in answer) {
        const yes = allows(answer);
        await this.log(agent, sessionId, {
          type: "permission.resolved",
          payload: {
            requestId: request.requestId,
            decision: yes ? "allow" : "deny",
            by: answer.by,
            ...(via && { via }),
          },
        });
        if (yes) return { allow: true };
        return {
          allow: false,
          reason:
            answer.by === "classifier"
              ? `denied by the person's classifier (they are not taking requests now): ${answer.reason}`
              : `nobody answered in time: ${answer.reason}`,
        };
      }
      const said = typeof answer === "object" ? answer.deny : undefined;
      const forWork =
        !approver &&
        answer === "allow" &&
        this.o.answeredScope?.(request.requestId) === "work" &&
        kind !== undefined &&
        ev.danger.length > 0;
      await this.log(agent, sessionId, {
        type: "permission.resolved",
        payload: {
          requestId: request.requestId,
          decision: typeof answer === "object" ? "deny" : answer,
          by: approver?.id ?? "human",
          ...(via && { via }),
          ...(forWork && { scope: "work" as const, kind }),
        },
      });
      if (forWork && sessionId && kind) {
        const set = this.workAllows.get(sessionId) ?? new Set<string>();
        set.add(kind);
        this.workAllows.set(sessionId, set);
      }
      if (said !== undefined)
        return { allow: false, reason: `denied by the person, who said: ${said}` };
      if (answer === "allow") {
        // The person's own yes to a truly dangerous call: the tool may check it was given.
        if (!approver && ev.critical.length > 0) {
          this.rememberYes(sessionId, call.callId, ev.critical);
          // One confirmation per job: the same target passes until the job ends.
          if (sessionId && ev.criticalDetail) this.grants.grant(sessionId, ev.criticalDetail);
        }
        return { allow: true };
      }
      if (answer === "deny")
        return { allow: false, reason: `denied by ${approver?.name ?? "the user"}` };
    }
    return { allow: false, reason: "nobody approved the request" };
  }

  /**
   * The person's own yes to truly dangerous calls (G36.17b), by conversation and call: a tool that
   * must never act without it (a PDF's redaction, G37.8) checks it once before acting, so no other
   * path (a rule, a mode, a classifier, a script) can make it act.
   */
  private readonly personYes = new Map<string, readonly string[]>();
  private rememberYes(sessionId: string | undefined, callId: string, critical: readonly string[]) {
    this.personYes.set(`${sessionId ?? ""}\u0000${callId}`, critical);
    // Yeses a tool never came to take are dropped, the oldest first.
    while (this.personYes.size > 1000) {
      const first = this.personYes.keys().next().value;
      if (first === undefined) break;
      this.personYes.delete(first);
    }
  }
  /** Whether the person said yes to this call as truly dangerous of kind `id`; taken once. */
  personApproved(sessionId: string | undefined, callId: string | undefined, id: string): boolean {
    if (!callId) return false;
    const key = `${sessionId ?? ""}\u0000${callId}`;
    const yes = this.personYes.get(key)?.includes(id) === true;
    if (yes) this.personYes.delete(key);
    return yes;
  }

  /** Kinds of calls the person allowed for the rest of a conversation's work (3.9.8). */
  private readonly workAllows = new Map<string, Set<string>>();
  /**
   * The grants read back from the log once per conversation (3.9.8): after a restart the
   * person's «for this job» still holds, as its `permission.resolved` events say.
   */
  private readonly workLoaded = new Map<string, Promise<void>>();
  private loadWork(sessionId: string): Promise<void> {
    let loading = this.workLoaded.get(sessionId);
    if (!loading) {
      loading = this.o.store
        .list({ sessionId, types: ["permission.resolved"] })
        .then((events) => {
          for (const e of events) {
            if (e.type !== "permission.resolved" || !e.payload) continue;
            const { scope, kind, decision } = e.payload;
            if (scope !== "work" || !kind || decision !== "allow") continue;
            const set = this.workAllows.get(sessionId) ?? new Set<string>();
            set.add(kind);
            this.workAllows.set(sessionId, set);
          }
        })
        .catch(() => {
          // Unread now: the person is asked again, and the next request tries once more.
          this.workLoaded.delete(sessionId);
        });
      this.workLoaded.set(sessionId, loading);
    }
    return loading;
  }

  /** Tools the person allowed for one conversation (never past a human-only danger). */
  private readonly sessionAllows = new Map<string, Set<string>>();
  allowForSession(sessionId: string, tool: string): void {
    const set = this.sessionAllows.get(sessionId) ?? new Set<string>();
    set.add(tool);
    this.sessionAllows.set(sessionId, set);
  }

  private async human(
    request: ApprovalRequest,
    s: PolicySettings,
    signal?: AbortSignal,
  ): Promise<HumanAnswer> {
    const controller = new AbortController();
    signal?.addEventListener("abort", () => controller.abort(), { once: true });
    // A channel that fails or is cancelled counts as a refusal, never as an approval.
    const asked = this.o.askHuman(request, controller.signal).catch(() => "deny" as const);
    if (s.askTimeoutMs === undefined) return asked;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<"deny">((ok) => {
      timer = setTimeout(() => {
        controller.abort();
        ok("deny");
      }, s.askTimeoutMs);
    });
    try {
      return await Promise.race([asked, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private log(
    agent: AgentNode,
    sessionId: string | undefined,
    body: Parameters<EventStore["append"]>[0]["body"],
  ) {
    return this.o.store.append({
      ownerId: agent.ownerId,
      projectId: agent.projectId,
      agentId: agent.id,
      sessionId: sessionId ?? null,
      body,
    });
  }
}
