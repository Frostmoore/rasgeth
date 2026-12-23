import { z } from "zod";
import { AgentConnectionInput } from "./connections.js";

/** Position of an agent in the hierarchy (see plan §5.2). */
export const AgentKind = z.enum([
  "god",
  "demigod",
  "orchestrator",
  "agent",
  "subagent",
  /** Read-only observer of a project, outside the chain of command (RD30). */
  "inspector",
  /** A personal agent under God, outside the projects (G24.11): a narrow job, its own services. */
  "assistant",
]);
export type AgentKind = z.infer<typeof AgentKind>;

/** Provider-independent reasoning effort; each provider adapter maps it to its own knobs. */
export const Effort = z.enum(["low", "medium", "high", "max"]);
export type Effort = z.infer<typeof Effort>;

export interface ModelSpec {
  provider: string;
  model: string;
  version?: string | undefined;
  effort?: Effort | undefined;
  fallback?: ModelSpec | undefined;
}

/** Model selection for an agent. Missing fields are inherited from the parent agent. */
export const ModelSpec: z.ZodType<ModelSpec> = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  version: z.string().min(1).optional(),
  effort: Effort.optional(),
  get fallback() {
    return ModelSpec.optional();
  },
});

/** Permission mode of an agent; decides who must approve an action, never which tools exist. */
export const PermissionMode = z.enum(["manual", "auto", "plan", "readonly"]);
export type PermissionMode = z.infer<typeof PermissionMode>;

export const AgentSpec = z.object({
  id: z.string().min(1),
  kind: AgentKind,
  parentId: z.string().min(1).nullable(),
  projectId: z.string().min(1).nullable(),
  persistent: z.boolean(),
  name: z.string().min(1),
  role: z.string().optional(),
  systemPrompt: z.string().optional(),
  model: ModelSpec.optional(),
  mode: PermissionMode.optional(),
  /**
   * How its conversations are summarised (G24.14): past `at` of the window after a turn, keeping
   * `keep` of it word for word. Defaults when absent.
   */
  compaction: z
    .object({
      at: z.number().min(0.3).max(0.95).optional(),
      keep: z.number().min(0).max(0.5).optional(),
    })
    .optional(),
  /** The skills it uses, by name (G24.14c); all of them when absent. */
  skills: z.array(z.string().min(1)).optional(),
  /** The subproject it works in (G24.13), inside its project. */
  subprojectId: z.string().min(1).optional(),
  /**
   * What it is connected to (3.12.3), any number: mailboxes, chats, calendars and MCP servers.
   * Old agents' MCP names read as `mcp` references.
   */
  connections: z.array(AgentConnectionInput).optional(),
  /** Other projects it is assigned to (2026-11-03): it sits under their orchestrators too. */
  projects: z.array(z.string().min(1)).optional(),
  /**
   * Its mascot's seed (G40.2): fixed when it is made (its first name, or `name#1`, `name#2`… when
   * that face is taken) and kept when it is renamed; only «Change mascot» gives a new one.
   */
  mascotSeed: z.string().min(1).optional(),
});
export type AgentSpec = z.infer<typeof AgentSpec>;

/**
 * How many agents a project may have besides its orchestrator (decision «Limite di sotto-agenti
 * per progetto», 2026-11-18): the person's choice for each project, from 0 (the orchestrator
 * alone) to `PROJECT_AGENTS_MAX`; a project that never chose has `PROJECT_AGENTS_DEFAULT`. What
 * counts is `countsTowardAgentLimit` in `@redgiant/hierarchy`.
 */
export const PROJECT_AGENTS_DEFAULT = 3;
export const PROJECT_AGENTS_MAX = 10;
export const ProjectMaxAgents = z.number().int().min(0).max(PROJECT_AGENTS_MAX);

/**
 * How the Team page orders the agents (p3.20.2), the person's choice kept on the server so the page
 * and the app agree: "recent" (last use first) or "mine" (their own order, `teamManual` by agent id;
 * agents not in it go at the end, by last use).
 */
export const TeamOrderPref = z.object({
  teamOrder: z.enum(["recent", "mine"]),
  teamManual: z.array(z.string().min(1)).max(500),
});
export type TeamOrderPref = z.infer<typeof TeamOrderPref>;
