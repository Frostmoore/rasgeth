// An agent that may not do something asks (2026-12-03, decisions «God può usare tutto; chi non può
// chiede il permesso» and «God ha tutto abilitato e decide se abilitarlo a un agente»):
// `request_permission` {kind, name, why} is in every agent's hands. The request goes to GOD, who
// answers with his judgement of whether the work really needs it (the approval path of the parent
// agents, with God as the approver). Only what is truly dangerous (`permissionIsCritical`: real
// payments, secrets leaving, system files, permanent deletions, the protections) still goes to
// the person, on every channel, as before. A yes grants what was asked from there; a no, an
// error or the time running out changes nothing:
//  - credential: the agent joins the key's `allow` (the key still goes only to its hosts, through
//    the proxy: the agent never sees the value);
//  - machine: the agent joins the machine's `access`;
//  - tool: the tool joins the running session through its explicit event;
//  - action: a yes for the whole job (the task, or the turn when there is none), for the tool the
//    action names.
// God also grants (and takes back) on his own with `grant_permission`.
import type { Tool, ToolContext } from "@redgiant/agent";
import { criticalOf } from "@redgiant/hierarchy";
import { PERMISSION_KINDS, type PermissionKind } from "@redgiant/protocol";
import { z } from "zod";

/** How long the person has to answer before it counts as a no. */
export const REQUEST_PERMISSION_TIMEOUT_MS = 15 * 60_000;
/** How long God has to answer an agent's request before it counts as a no. */
export const REQUEST_PERMISSION_GOD_TIMEOUT_MS = 3 * 60_000;

/** A line for every agent's instructions: the way out of «I may not», instead of waiting for words. */
export const PERMISSION_SECTION =
  "## When something is not allowed to you\nIf a key, a machine, a tool or an action is not allowed to you, do not write «if the person gives me…» in your answer: call request_permission (kind credential, machine, tool or action; the name; why the work needs it). God decides whether your work needs it (only what is truly dangerous goes to the person); on a yes it is yours from your next step, on a no carry on without it or say plainly what you cannot do.";

export interface PermissionAsk {
  kind: PermissionKind;
  name: string;
  why: string;
}

/** Who decided a request. */
export type PermissionDecider = "god" | "person";

const PAYMENT_WORDS =
  /\b(pay|pays|paying|payment|payments|purchase|buy|wire|bonifico|paga|pagamento)\b/i;
const SECRET_OUT =
  /\b(send|share|post|publish|upload|email|leak|paste)\b.*\b(key|keys|secret|secrets|password|passwords|token|tokens)\b/i;

/**
 * Whether what is asked is truly dangerous (`criticalOf` / `criticalLevel`, the same rules as a
 * tool call: system files, permanent deletions, secrets leaving, real payments, the protections):
 * then the person decides, never God alone. A key of the bank category is a real payment. Pure.
 */
export function permissionIsCritical(i: PermissionAsk, o: { category?: string } = {}): boolean {
  if (i.kind === "credential") return o.category === "bank";
  if (i.kind === "machine") return false;
  const call = (name: string, input: Record<string, unknown>) =>
    criticalOf({ callId: "permission", name, input }).length > 0;
  if (call(i.name, {})) return true;
  if (i.kind === "tool") return false;
  return call("bash", { command: i.name }) || PAYMENT_WORDS.test(i.name) || SECRET_OUT.test(i.name);
}

export interface RequestPermissionHost {
  /**
   * Asks whoever decides (God, or the person when it is truly dangerous): resolves to a no on
   * error, timeout or abort. `by` says who answered.
   */
  ask(
    input: PermissionAsk,
    ctx: ToolContext,
  ): Promise<{ allow: boolean; reason?: string; by?: PermissionDecider }>;
  /** Applies a yes: what the agent now has, in a line for it (throws when it cannot be given). */
  grant(input: PermissionAsk, ctx: ToolContext, by?: PermissionDecider): Promise<string>;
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
        "Ask for something you may not do yet: use a key (credential), use a machine (machine), switch on a tool (tool) or do one action (action). Name it and say why the work needs it. God decides whether your work needs it (what is truly dangerous goes to the person); on a yes it is yours from your next step. Use this instead of writing «if the person gives me…».",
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
      let answer: { allow: boolean; reason?: string; by?: PermissionDecider };
      try {
        answer = await host.ask(i, ctx);
      } catch {
        answer = { allow: false };
      }
      // A failure, a timeout or a no never grants anything.
      if (!answer.allow)
        return {
          content: `${answer.by === "person" ? "The person" : "God"} did not allow ${i.kind} "${i.name}"${answer.reason ? `: ${answer.reason}` : ""}. Carry on without it, or say plainly what you cannot do without it.`,
        };
      try {
        return { content: await host.grant(i, ctx, answer.by) };
      } catch (err) {
        return {
          content: `${answer.by === "person" ? "The person" : "God"} allowed it, but it could not be given: ${(err as Error).message}`,
          isError: true,
        };
      }
    },
  } as Tool;
}
