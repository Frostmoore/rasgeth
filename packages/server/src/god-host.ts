// How God's round touches the rest of the server (p3.16.0, `god-round.ts`): the raw lists of the
// person's day (read-only), one cheap model request, delivery, and the few small things God may do
// by itself. Kept out of the core's file; the core only builds it.
import { budgetKeys } from "@redgiant/hierarchy";
import {
  type GodAdvice,
  type GodNudge,
  isCriticalRequest,
  type ModelSpec,
  weeklyMargin,
} from "@redgiant/protocol";
import { complete, costUsd, type Pricing, streamWithFallback } from "@redgiant/providers";
import type { RedGiantCore } from "./core.js";
import type { GodInputs, RawAgent } from "./god-facts.js";
import { parseMailId } from "./god-mail.js";
import type { RoundHost, RoundModel } from "./god-round.js";

/**
 * The round's room for an answer (3.16.1): models that reason before answering (DeepSeek Flash,
 * whose reasoning cannot be switched off) spent the old 700 on reasoning and answered nothing.
 */
export const ROUND_MAX_TOKENS = 4000;
/**
 * Prices for a model the catalog does not price (3.16.1: DeepSeek Flash counted 0 $, so the daily
 * cap could never stop the round): on the safe side, USD per million tokens.
 */
export const UNPRICED: Pricing = { input: 2, output: 8, cacheRead: 0.5, cacheWrite: 2 };

const DAY = 86_400_000;

interface Row {
  agent_id: string | null;
  ts: string;
  payload: string | null;
}

const json = (s: string | null): Record<string, unknown> => {
  try {
    return s ? (JSON.parse(s) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/** The raw lists of the person's day. Each source that fails is simply missing. */
export async function godInputs(
  core: RedGiantCore,
  ownerId: string,
  now: number,
  mailSince = now - DAY,
): Promise<GodInputs> {
  const since = new Date(now - DAY).toISOString();
  const agents = core.registry
    .list({ ownerId, activeOnly: false })
    .filter((a) => a.kind === "orchestrator" && a.status !== "removed" && !a.archived);
  const last = agents.length
    ? await core.db
        .query<{ agent_id: string; ts: string }>(
          "SELECT agent_id, max(ts) AS ts FROM rg_events WHERE owner_id = $1 AND agent_id = ANY($2) GROUP BY agent_id",
          [ownerId, agents.map((a) => a.id)],
        )
        .catch(() => [])
    : [];
  const lastAt = new Map(last.map((r) => [r.agent_id, Date.parse(r.ts)]));
  const rawAgents: RawAgent[] = [];
  for (const a of agents) {
    const project = a.projectId
      ? await core.projects.get(ownerId, a.projectId).catch(() => undefined)
      : undefined;
    rawAgents.push({
      id: a.id,
      name: a.name,
      kind: a.kind,
      status: a.status === "stopped" ? "stopped" : "active",
      projectId: a.projectId,
      projectName: project?.name,
      openTasks: core.tasks.stillOpen(a.id).length,
      lastActivityAt: lastAt.get(a.id) ?? null,
    });
  }
  const failed = await core.db
    .query<Row>(
      "SELECT agent_id, ts, payload FROM rg_events WHERE owner_id = $1 AND type = 'turn.failed' AND ts > $2 ORDER BY seq DESC LIMIT 10",
      [ownerId, since],
    )
    .catch(() => []);
  const failedTurns = failed.map((r) => ({
    agentName: (r.agent_id && core.registry.get(r.agent_id)?.name) || "an agent",
    at: Date.parse(r.ts),
    why: String(json(r.payload).why ?? "error"),
  }));
  const done = await core.db
    .query<{ agent_id: string | null; ts: string; title: string | null }>(
      `SELECT c.agent_id, c.ts, o.payload::jsonb->>'title' AS title
         FROM rg_events c JOIN rg_events o
           ON o.type = 'task.opened' AND o.payload::jsonb->>'taskId' = c.payload::jsonb->>'taskId'
        WHERE c.owner_id = $1 AND c.type = 'task.closed' AND c.ts > $2
          AND c.payload::jsonb->>'outcome' <> 'abandoned'
        ORDER BY c.seq DESC LIMIT 12`,
      [ownerId, since],
    )
    .catch(() => []);
  const doneTasks = done.flatMap((r) =>
    r.title
      ? [
          {
            title: r.title,
            agentName: (r.agent_id && core.registry.get(r.agent_id)?.name) || "an agent",
            at: Date.parse(r.ts),
          },
        ]
      : [],
  );
  const runs = await core.db
    .query<{ id: string; automation_id: string; name: string; started_at: string | Date }>(
      `SELECT r.id, r.automation_id, a.name, r.started_at FROM rg_automation_runs r
         JOIN rg_automations a ON a.id = r.automation_id
        WHERE r.owner_id = $1 AND r.status IN ('failed', 'timeout') AND r.started_at > $2
        ORDER BY r.started_at DESC LIMIT 10`,
      [ownerId, since],
    )
    .catch(() => []);
  const requests = [
    ...core.approvals.list(ownerId).map((r) => ({
      id: r.requestId,
      kind: "approval" as const,
      what: `${r.tool}${r.reasons[0] ? `: ${r.reasons[0]}` : ""}`,
      agentName: r.agentName,
      critical: isCriticalRequest(r),
    })),
    ...core.questions.list(ownerId).map((r) => ({
      id: r.requestId,
      kind: "question" as const,
      what: r.questions[0]?.question ?? "a question",
      agentName: r.agentName,
    })),
  ];
  // Today's events, when a calendar is connected and open to the agents.
  let calendar: GodInputs["calendar"] = null;
  try {
    if ((await core.calendars.list(ownerId)).some((c) => c.agents === true)) {
      const day = new Date(now);
      const from = new Date(
        Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() - 1),
      );
      const to = new Date(from.getTime() + 3 * DAY);
      const { events } = await core.calendars.events(ownerId, from, to);
      calendar = events.map((e) => ({
        uid: e.uid,
        summary: e.summary,
        start: e.start,
        allDay: e.allDay,
      }));
    }
  } catch {
    calendar = null;
  }
  // Unread mail since the last round, sorted later; its words are data (P.9).
  const mail = await core.mail.unreadHeads(ownerId, 15, new Date(mailSince)).catch(() => null);
  const margins = (await core.limits().catch(() => []))
    .flatMap((p) => p.windows.filter((w) => w.id === "7d").map((w) => weeklyMargin(w, now)))
    .filter((m): m is number => m !== null);
  const update = core.updates?.status();
  return {
    topics: (await core.topics.list(ownerId)).topics,
    agents: rawAgents,
    failedTurns,
    requests,
    failedRuns: runs.map((r) => ({
      runId: r.id,
      automationId: r.automation_id,
      name: r.name,
      at: new Date(r.started_at).getTime(),
    })),
    doneTasks,
    calendar,
    mail,
    margin: margins.length ? Math.min(...margins) : null,
    update: update?.state === "available" ? update.latest : null,
    reminders: [],
  };
}

/** The round's host, built by the core. */
export function godRoundHost(core: RedGiantCore): RoundHost {
  const human = (ownerId: string) => ({ type: "human" as const, ownerId });
  return {
    db: core.db,
    godName: (ownerId) => core.topics.god(ownerId)?.name,
    language: (ownerId) => core.language(ownerId),
    quiet: async (ownerId) => (await core.push.noticeSettings(ownerId)).quiet,
    inputs: (ownerId, now, since) => godInputs(core, ownerId, now, since),
    memory: (ownerId) => core.sharedMemory.entries(ownerId),
    mail: {
      view: (ownerId, mailId) => core.mail.view(ownerId, mailId),
      samples: (ownerId, mailId) =>
        core.mail.styleSamples(ownerId, parseMailId(mailId)?.box ?? "", 3),
      draft: async (ownerId, mailId, body) => ({
        mailId,
        ...(await core.mail.draftReply(ownerId, mailId, body)),
      }),
      updateDraft: async (ownerId, d, body) => ({
        mailId: d.mailId,
        ...(await core.mail.updateDraft(
          ownerId,
          parseMailId(d.mailId)?.box ?? "",
          d.draftId,
          body,
        )),
      }),
      sendDraft: (ownerId, d) =>
        core.mail.sendDraft(ownerId, parseMailId(d.mailId)?.box ?? "", d.draftId),
      archive: (ownerId, mailId) => core.mail.archive(ownerId, mailId),
      moveTo: (ownerId, mailId, folder) => core.mail.moveMail(ownerId, mailId, folder),
      folders: (ownerId, mailId) => core.mail.folderChoices(ownerId, mailId),
      unarchive: (ownerId, a) => core.mail.unarchive(ownerId, a),
      promoRead: async (ownerId, since) => core.mail.readHeads(ownerId, new Date(since)),
    },
    models: async () => {
      const out: RoundModel[] = [];
      for (const m of await core.models()) {
        if (!core.providers.has(m.provider)) continue;
        const price = core.providers.get(m.provider).modelInfo(m.model).pricing?.output;
        out.push({
          provider: m.provider,
          model: m.model,
          price,
          subscription: m.provider.endsWith("-subscription"),
        });
      }
      return out;
    },
    ask: async (ownerId, model: ModelSpec, req) => {
      const c = await complete(
        streamWithFallback(core.providers, model, {
          system: req.system,
          tools: [],
          messages: [{ role: "user", parts: [{ type: "text", text: req.prompt }] }],
          maxTokens: ROUND_MAX_TOKENS,
        }),
      );
      const usd = costUsd(
        c.usage,
        core.providers.get(c.provider).modelInfo(c.model).pricing ?? UNPRICED,
      );
      const god = core.topics.god(ownerId);
      if (god)
        await core.budget
          .record(budgetKeys(god, core.registry.resolve), c.usage, usd, {
            ownerId,
            projectId: null,
            agentId: god.id,
          })
          .catch(() => {});
      return {
        text: c.message.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(""),
        usd,
        model: `${c.provider}/${c.model}`,
      };
    },
    marginRuleHolds: (ownerId, now) => core.rules.wouldStop(ownerId, now).catch(() => false),
    deliver: (ownerId, advice: GodAdvice, godName, o) => {
      const nudge: GodNudge = {
        id: `advice-${advice.id}`,
        kind: advice.actions.some((a) => a.kind === "open_topic" && a.target)
          ? "waiting"
          : "greeting",
        topicId: advice.actions.find((a) => a.kind === "open_topic" && a.target)?.target ?? null,
        text: `${advice.title}: ${advice.text}`,
        at: advice.at,
        adviceId: advice.id,
        ...(o?.explicit && { explicit: true }),
        ...(advice.kind === "personal" && {
          contact: "personal" as const,
          from: "satellite" as const,
        }),
      };
      core.announce(ownerId, nudge, godName);
      core.tellOwner(ownerId, { type: "god.advice", advice });
      return ["page", "push"];
    },
    goals: godGoalsHost(core),
    doIt: async (ownerId, o) => {
      // An ordinary turn of God in a topic of its own: the approvals and rules are the core's.
      const r = await core.topics.send(
        ownerId,
        { text: o.text, newTopic: true, title: o.title.slice(0, 60) },
        { watch: true },
      );
      const done = r.done.then(async (res) => {
        const last = (
          await core.store.list({ sessionId: r.sessionId, types: ["message.assistant"] })
        ).at(-1);
        const said =
          last?.type === "message.assistant" && last.payload
            ? last.payload.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("")
            : "";
        const tail = said.trim().split("\n").filter(Boolean).slice(-3).join(" ");
        return {
          ok: (res as { stopReason?: string }).stopReason === "end_turn",
          summary: tail.slice(0, 400),
        };
      });
      return { topicId: r.sessionId, done };
    },
    satellite: { talk: (ownerId, o) => core.talkWithSatellite(ownerId, o) },
    changed: (ownerId, advice) => core.tellOwner(ownerId, { type: "god.advice", advice }),
    log: async (ownerId, body) => {
      await core.store.append({ ownerId, body });
    },
    remindOrchestrator: async (ownerId, agentId, text) => {
      const task = core.tasks.stillOpen(agentId)[0];
      if (!task) throw new Error("no open task to remind it of");
      const { done } = await core.send(ownerId, task.sessionId, text, {
        from: "redgiant",
        queue: true,
      });
      done.catch(() => {});
    },
    resumeOrchestrator: async (ownerId, agentId) => {
      const a = core.registry.get(agentId);
      if (a?.ownerId !== ownerId) throw new Error("no such agent");
      if (a.status === "stopped") await core.resumeAgent(human(ownerId), agentId, "person");
    },
    stopOrchestrator: async (ownerId, agentId, reason) => {
      await core.stopAgent(human(ownerId), agentId, reason);
    },
    fallback: (ownerId, at) => core.nudges.tick(ownerId, at),
  };
}

/** What goals read from the server: their events, the work they link, the names of their links. */
function godGoalsHost(core: RedGiantCore): NonNullable<RoundHost["goals"]> {
  return {
    events: async (ownerId) => {
      const rows = await core.db.query<{ type: string; payload: string | null; ts: string }>(
        "SELECT type, payload, ts FROM rg_events WHERE owner_id = $1 AND type LIKE 'goal.%' ORDER BY seq",
        [ownerId],
      );
      return rows.map((r) => ({ type: r.type, payload: json(r.payload), ts: Date.parse(r.ts) }));
    },
    work: async (ownerId, links) => {
      const taskSessions = links.tasks.flatMap((id) => {
        const t = core.tasks.get(id);
        return t?.ownerId === ownerId ? [t.sessionId] : [];
      });
      const sessions = [...new Set([...links.topics, ...taskSessions])];
      const since = new Date(Date.now() - 180 * DAY).toISOString();
      const rows = await core.db
        .query<{ outcome: string | null }>(
          `SELECT c.payload::jsonb->>'outcome' AS outcome
             FROM rg_events o LEFT JOIN rg_events c
               ON c.type = 'task.closed' AND c.payload::jsonb->>'taskId' = o.payload::jsonb->>'taskId'
            WHERE o.owner_id = $1 AND o.type = 'task.opened' AND o.ts > $5
              AND (o.session_id = ANY($2::text[]) OR o.payload::jsonb->'from'->>'sessionId' = ANY($2::text[])
                   OR o.project_id = ANY($3::text[]) OR o.payload::jsonb->>'taskId' = ANY($4::text[]))`,
          [ownerId, sessions, links.projects, links.tasks, since],
        )
        .catch(() => []);
      const last = await core.db
        .query<{ ts: string | null }>(
          "SELECT max(ts) AS ts FROM rg_events WHERE owner_id = $1 AND (session_id = ANY($2::text[]) OR project_id = ANY($3::text[]))",
          [ownerId, sessions, links.projects],
        )
        .catch(() => []);
      const at = last[0]?.ts ? Date.parse(last[0].ts) : Number.NaN;
      return {
        linked: links.topics.length + links.projects.length + links.tasks.length,
        // Given up tasks count for neither side.
        closed: rows.filter((r) => r.outcome && r.outcome !== "abandoned").length,
        open: rows.filter((r) => !r.outcome).length,
        lastActivityAt: Number.isNaN(at) ? null : at,
      };
    },
    resolve: async (ownerId, links) => {
      const unknown: string[] = [];
      const topicRows = [
        ...(await core.topics.list(ownerId)).topics,
        ...(await core.topics.list(ownerId, { archived: true })).topics,
      ];
      const topics = links.topics.flatMap((id) => {
        const t = topicRows.find((x) => x.id === id);
        if (!t) unknown.push(id);
        return t ? [{ id, label: t.title ?? id }] : [];
      });
      const projects: { id: string; label: string }[] = [];
      for (const id of links.projects) {
        const p = await core.projects.get(ownerId, id).catch(() => undefined);
        if (p) projects.push({ id, label: p.name });
        else unknown.push(id);
      }
      const tasks = links.tasks.flatMap((id) => {
        const t = core.tasks.get(id);
        if (t?.ownerId !== ownerId) unknown.push(id);
        return t?.ownerId === ownerId ? [{ id, label: t.title }] : [];
      });
      return { known: { topics, projects, tasks }, unknown };
    },
  };
}
