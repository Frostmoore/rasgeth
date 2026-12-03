// An agent that may not do something asks (2026-12-03, decision «God può usare tutto; chi non può
// chiede il permesso con un pulsante»): `request_permission` {kind, name, why} is in every agent's
// hands. It raises a normal request to the person (the page, the app, the phone's notification,
// every linked chat: the same path as `request_tool`), with «Allow» / «Deny»; a yes grants what was
// asked from there, a no, an error or the time running out changes nothing:
//  - credential: the agent joins the key's `allow` (the key still goes only to its hosts, through
//    the proxy: the agent never sees the value);
//  - machine: the agent joins the machine's `access`;
//  - tool: as `request_tool` does, the tool joins the running session through its explicit event;
//  - action: a one-off yes for the conversation, for the tool the action names.
import type { Tool, ToolContext } from "@redgiant/agent";
import { PERMISSION_KINDS, type PermissionKind } from "@redgiant/protocol";
import { z } from "zod";

/** How long the person has to answer before it counts as a no. */
export const REQUEST_PERMISSION_TIMEOUT_MS = 15 * 60_000;

/** A line for every agent's instructions: the way out of «I may not», instead of waiting for words. */
export const PERMISSION_SECTION =
  "## When something is not allowed to you\nIf a key, a machine, a tool or an action is not allowed to you, do not write «if the person gives me…» in your answer: call request_permission (kind credential, machine, tool or action; the name; why the work needs it). The person gets a button on every device they use and allows it from there; on a yes it is yours from your next step, on a no carry on without it or say plainly what you cannot do.";

export interface PermissionAsk {
  kind: PermissionKind;
  name: string;
  why: string;
}

export interface RequestPermissionHost {
  /** Asks the person; resolves to a no on error, timeout or abort. */
  ask(input: PermissionAsk, ctx: ToolContext): Promise<{ allow: boolean; reason?: string }>;
  /** Applies a yes: what the agent now has, in a line for it (throws when it cannot be given). */
  grant(input: PermissionAsk, ctx: ToolContext): Promise<string>;
  /**
   * A tool is asked for as `request_tool` does (its own card and its own explicit event in the
   * session): the result, or undefined when this conversation has nothing to switch on.
   */
  delegateTool?(
    input: PermissionAsk,
    ctx: ToolContext,
  ): Promise<{ content: string; isError?: boolean } | undefined>;
}

const Input = z.object({
  kind: z.enum(PERMISSION_KINDS),
  name: z.string().min(1).max(200),
  why: z.string().min(1).max(1000),
});

/** A host that is never asked: for weighing the tool's definition (the tools page). */
export const REQUEST_PERMISSION_DRY: RequestPermissionHost = {
  ask: async () => ({ allow: false }),
  grant: async () => "",
};

export function requestPermission(host: RequestPermissionHost): Tool {
  return {
    def: {
      name: "request_permission",
      description:
        "Ask the person for something you may not do yet: use a key (credential), use a machine (machine), switch on a tool (tool) or do one action (action). Name it and say why the work needs it. They answer with a button; on a yes it is yours from your next step. Use this instead of writing «if the person gives me…».",
      inputSchema: {
        type: "object",
        properties: {
          kind: { type: "string", enum: [...PERMISSION_KINDS] },
          name: {
            type: "string",
            description: "the key's, machine's or tool's name, or the action in a few words",
          },
          why: { type: "string" },
        },
        required: ["kind", "name", "why"],
      },
    },
    schema: Input,
    async run(i: z.infer<typeof Input>, ctx: ToolContext) {
      if (i.kind === "tool" && host.delegateTool) {
        const done = await host.delegateTool(i, ctx);
        if (done) return done;
        return {
          content: `"${i.name}" is not a tool you can switch on: every tool you can have is already on.`,
          isError: true,
        };
      }
      let answer: { allow: boolean; reason?: string };
      try {
        answer = await host.ask(i, ctx);
      } catch {
        answer = { allow: false };
      }
      // A failure, a timeout or a no never grants anything.
      if (!answer.allow)
        return {
          content: `The person did not allow ${i.kind} "${i.name}"${answer.reason ? `: ${answer.reason}` : ""}. Carry on without it, or say plainly what you cannot do without it.`,
        };
      try {
        return { content: await host.grant(i, ctx) };
      } catch (err) {
        return {
          content: `The person allowed it, but it could not be given: ${(err as Error).message}`,
          isError: true,
        };
      }
    },
  } as Tool;
}
