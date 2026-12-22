import type { ImagePart } from "@redgiant/protocol";
import type { ToolDef } from "@redgiant/providers";
import type { z } from "zod";

export interface ToolContext {
  ownerId: string;
  projectId: string | null;
  agentId: string | null;
  sessionId: string;
  signal?: AbortSignal | undefined;
  /** The model's call being run (sub-agents link their tab to it). */
  callId?: string | undefined;
}

export type ToolOutput =
  | string
  | {
      content: string;
      isError?: boolean;
      /** Pictures for the model (a screenshot): they follow the results in the same message. */
      images?: ImagePart[];
      /**
       * Deferred tools this result surfaces by name (3.9.4, request_tool): recorded with the
       * result; providers load their definitions from here on.
       */
      refs?: string[];
    };

export interface Tool<I = unknown> {
  def: ToolDef;
  /** Validates the model's arguments before `run`; invalid input never reaches the tool. */
  schema?: z.ZodType<I>;
  run(input: I, ctx: ToolContext): Promise<ToolOutput>;
  /**
   * A tool whose input holds secrets (`keychain_save`): what the log, the history sent back to the
   * model, the permission request and the hooks may see. The call is recorded redacted from the
   * moment the model answers; only `run` gets the real values. Must never throw.
   */
  redact?(input: unknown): unknown;
}

/** Tools sorted by name: the tool list is part of the cached prompt prefix and must not move. */
export function canonicalTools(tools: Tool[]): Tool[] {
  const seen = new Set<string>();
  for (const t of tools) {
    if (seen.has(t.def.name)) throw new Error(`Duplicate tool name "${t.def.name}"`);
    seen.add(t.def.name);
  }
  return [...tools].sort((a, b) =>
    a.def.name < b.def.name ? -1 : a.def.name > b.def.name ? 1 : 0,
  );
}
