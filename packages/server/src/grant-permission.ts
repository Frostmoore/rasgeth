// God grants on his own initiative (2026-12-03, «God ha tutto abilitato e decide se abilitarlo a un
// agente»): `grant_permission` {agent, kind, name, why, revoke?} gives an agent a key, a machine or
// a tool, or takes it back. God only (the core offers it to no other agent, and `can(…, "grant", …)`
// refuses the rest); every grant is an explicit `permission.granted` event with God as the actor
// and his reason, which the person reads in the conversation.
import type { Tool, ToolContext } from "@redgiant/agent";
import { z } from "zod";

/** What God may give on his own: an action is a yes for one conversation, so only an agent asks it. */
export const GRANT_KINDS = ["credential", "machine", "tool"] as const;

export interface GrantAsk {
  agent: string;
  kind: (typeof GRANT_KINDS)[number];
  name: string;
  why: string;
  revoke?: boolean | undefined;
}

export interface GrantPermissionHost {
  /** Applies and records the grant; returns a line for God, or throws with the reason it cannot. */
  apply(input: GrantAsk, ctx: ToolContext): Promise<string>;
}

const Input = z.object({
  agent: z.string().min(1).max(200),
  kind: z.enum(GRANT_KINDS),
  name: z.string().min(1).max(200),
  why: z.string().min(1).max(1000),
  revoke: z.boolean().optional(),
});

/** A host that is never used: for weighing the tool's definition (the tools page). */
export const GRANT_PERMISSION_DRY: GrantPermissionHost = { apply: async () => "" };

export function grantPermission(host: GrantPermissionHost): Tool {
  return {
    def: {
      name: "grant_permission",
      description:
        "Give an agent a key (credential), a machine (machine) or a tool (tool) it needs, or take it back with revoke. Name the agent, what and why in one line: the person reads it in the conversation. Give only what its work really needs; a tool reaches the agent's next conversations.",
      inputSchema: {
        type: "object",
        properties: {
          agent: { type: "string", description: "the agent's name or id" },
          kind: { type: "string", enum: [...GRANT_KINDS] },
          name: { type: "string", description: "the key's, machine's or tool's name" },
          why: { type: "string" },
          revoke: { type: "boolean", description: "take it back instead of giving it" },
        },
        required: ["agent", "kind", "name", "why"],
      },
    },
    schema: Input,
    async run(i: z.infer<typeof Input>, ctx: ToolContext) {
      try {
        return { content: await host.apply(i, ctx) };
      } catch (err) {
        return { content: `Not done: ${(err as Error).message}`, isError: true };
      }
    },
  } as Tool;
}
