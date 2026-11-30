// Claude Code's conversations (`~/.claude/projects/<slug>/*.jsonl`) as conversations of a project's
// orchestrator (plan_import_progetti.md, I.2). A transcript is one JSON object per line; what is kept is
// the main chain (no sidechains) of the person's words and the assistant's words. Tool calls and their
// results become short readable notes inside the assistant's message, thinking is dropped, pictures are
// said in a note. Every text passes the redactor before it can become an event.
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { hideSecrets } from "@redgiant/protocol";

/** A transcript above this size is left out, with the reason in the preview. */
export const MAX_TRANSCRIPT_BYTES = 40_000_000;
const TOOL_INPUT_MAX = 140;
const TOOL_RESULT_MAX = 300;
const TEXT_MAX = 60_000;

export interface ParsedMessage {
  role: "user" | "assistant";
  text: string;
  at?: string;
}

export interface ParsedTranscript {
  /** Claude Code's session id (the file's name). */
  originalId: string;
  title: string;
  createdAt?: string;
  updatedAt?: string;
  model?: string;
  messages: ParsedMessage[];
}

type Block = Record<string, unknown>;
type Line = Record<string, unknown>;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** The wrappers Claude Code puts around the person's words (reminders, slash-command echoes). */
function cleanUserText(text: string): string {
  return text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "")
    .replace(/<local-command-(stdout|stderr|caveat)>[\s\S]*?<\/local-command-\1>/g, "")
    .replace(/<command-(name|message|args)>([\s\S]*?)<\/command-\1>/g, (_m, k, v) =>
      k === "name" ? String(v).trim() : "",
    )
    .trim();
}

/** A tool call as a short phrase: the name and the first meaningful argument. */
function toolNote(b: Block): string {
  const name = typeof b.name === "string" ? b.name : "tool";
  const input = (b.input && typeof b.input === "object" ? b.input : {}) as Record<string, unknown>;
  const pick = ["command", "file_path", "path", "pattern", "url", "query", "description", "prompt"]
    .map((k) => input[k])
    .find((v) => typeof v === "string" && v.trim()) as string | undefined;
  const arg = pick ?? (Object.keys(input).length ? JSON.stringify(input) : "");
  return `[tool: ${name}${arg ? ` — ${clip(oneLine(arg), TOOL_INPUT_MAX)}` : ""}]`;
}

function resultText(b: Block): string {
  const c = b.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c))
    return c
      .map((x) => {
        const o = x as Block;
        if (o.type === "text" && typeof o.text === "string") return o.text;
        if (o.type === "image") return "[image]";
        return "";
      })
      .join(" ");
  return "";
}

const toolResultNote = (b: Block): string => {
  const t = oneLine(resultText(b));
  return `[${b.is_error ? "error" : "result"}${t ? `: ${clip(t, TOOL_RESULT_MAX)}` : ""}]`;
};

/** The transcript's lines (file order = the main chain), as the person would read the conversation. */
export function parseTranscript(raw: string, originalId: string): ParsedTranscript {
  const messages: ParsedMessage[] = [];
  let summary: string | undefined;
  let aiTitle: string | undefined;
  let model: string | undefined;
  let first: string | undefined;
  let last: string | undefined;
  for (const row of raw.split("\n")) {
    if (!row.trim()) continue;
    let l: Line;
    try {
      l = JSON.parse(row) as Line;
    } catch {
      continue;
    }
    if (l.type === "summary" && typeof l.summary === "string") summary ??= l.summary;
    else if (l.type === "ai-title" && typeof l.aiTitle === "string") aiTitle = l.aiTitle;
    if (
      (l.type !== "user" && l.type !== "assistant") ||
      l.isSidechain === true ||
      l.isMeta === true
    )
      continue;
    const m = l.message as { content?: unknown; model?: unknown } | undefined;
    if (!m) continue;
    const at =
      typeof l.timestamp === "string" && !Number.isNaN(Date.parse(l.timestamp))
        ? l.timestamp
        : undefined;
    if (at) {
      first ??= at;
      last = at;
    }
    const content: Block[] =
      typeof m.content === "string"
        ? [{ type: "text", text: m.content }]
        : Array.isArray(m.content)
          ? (m.content as Block[])
          : [];
    const words: string[] = [];
    const notes: string[] = [];
    for (const b of content) {
      if (b.type === "text" && typeof b.text === "string") {
        const t = l.type === "user" ? cleanUserText(b.text) : b.text.trim();
        if (t) words.push(t);
      } else if (b.type === "image") notes.push("[image not brought]");
      else if (b.type === "tool_use") notes.push(toolNote(b));
      else if (b.type === "tool_result") notes.push(toolResultNote(b));
      // thinking and redacted_thinking: dropped
    }
    // A tool result is not the person speaking.
    const asAssistant = l.type === "assistant" || words.length === 0;
    if (l.type === "assistant" && typeof m.model === "string" && m.model !== "<synthetic>")
      model = m.model;
    const parts = [...words, ...notes].join("\n");
    if (!parts) continue;
    // The assistant's lines come one block at a time: they join the message that is open.
    const prev = messages.at(-1);
    if (asAssistant && prev?.role === "assistant") prev.text += `\n${parts}`;
    else
      messages.push({ role: asAssistant ? "assistant" : "user", text: parts, ...(at && { at }) });
  }
  const firstUser = messages.find((x) => x.role === "user")?.text;
  const title = clip(oneLine(aiTitle ?? summary ?? firstUser ?? originalId), 120);
  return {
    originalId,
    title,
    ...(first && { createdAt: first }),
    ...(last && { updatedAt: last }),
    ...(model && { model }),
    messages,
  };
}

/** Secrets out of every text, with the keychain's own redactor first when there is one. */
export function redactTranscript(
  t: ParsedTranscript,
  redactText?: (s: string) => string,
): ParsedTranscript {
  const hide = (s: string) => hideSecrets(redactText ? redactText(s) : s).text;
  return {
    ...t,
    title: hide(t.title),
    messages: t.messages.map((m) => ({ ...m, text: hide(clip(m.text, TEXT_MAX)) })),
  };
}

export interface TranscriptFile {
  file: string;
  size: number;
}

/** The transcripts of a project's Claude Code folder, with their sizes. */
export async function listTranscripts(claudeDir: string): Promise<TranscriptFile[]> {
  const out: TranscriptFile[] = [];
  for (const f of await readdir(claudeDir).catch(() => [] as string[]))
    if (f.endsWith(".jsonl"))
      out.push({
        file: f,
        size: (await stat(join(claudeDir, f)).catch(() => undefined))?.size ?? 0,
      });
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

/** One transcript read and parsed (undefined when it is above the cap or has no words). */
export async function readTranscript(
  claudeDir: string,
  f: TranscriptFile,
): Promise<ParsedTranscript | undefined> {
  if (f.size > MAX_TRANSCRIPT_BYTES) return undefined;
  const raw = await readFile(join(claudeDir, f.file), "utf8").catch(() => undefined);
  if (!raw) return undefined;
  const t = parseTranscript(raw, f.file.replace(/\.jsonl$/, ""));
  return t.messages.length ? t : undefined;
}
