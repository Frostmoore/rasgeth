// Claude Code's conversations (`~/.claude/projects/<slug>/*.jsonl`) as conversations of a project's
// orchestrator (plan_import_progetti.md, I.2). A transcript is one JSON object per line; what is kept is
// the main chain (no sidechains) of the person's words and the assistant's words. Tool calls and their
// results become short readable notes inside the assistant's message, thinking is dropped, pictures are
// said in a note. Every text passes the redactor before it can become an event.
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { hideSecrets } from "@redgiant/protocol";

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

/**
 * Builds a transcript line by line, so a file of any size can be read as a stream: only what is kept (the
 * main chain's words, short tool notes, the title) is held, never the file. A message's text stops growing
 * past what `redactTranscript` keeps anyway.
 */
class TranscriptBuilder {
  readonly messages: ParsedMessage[] = [];
  private summary: string | undefined;
  private aiTitle: string | undefined;
  private model: string | undefined;
  private first: string | undefined;
  private last: string | undefined;

  push(row: string): void {
    if (!row.trim()) return;
    let l: Line;
    try {
      l = JSON.parse(row) as Line;
    } catch {
      return;
    }
    if (l.type === "summary" && typeof l.summary === "string") this.summary ??= l.summary;
    else if (l.type === "ai-title" && typeof l.aiTitle === "string") this.aiTitle = l.aiTitle;
    if (
      (l.type !== "user" && l.type !== "assistant") ||
      l.isSidechain === true ||
      l.isMeta === true
    )
      return;
    const m = l.message as { content?: unknown; model?: unknown } | undefined;
    if (!m) return;
    const at =
      typeof l.timestamp === "string" && !Number.isNaN(Date.parse(l.timestamp))
        ? l.timestamp
        : undefined;
    if (at) {
      this.first ??= at;
      this.last = at;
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
      this.model = m.model;
    const parts = [...words, ...notes].join("\n");
    if (!parts) return;
    // The assistant's lines come one block at a time: they join the message that is open.
    const prev = this.messages.at(-1);
    if (asAssistant && prev?.role === "assistant") {
      if (prev.text.length <= TEXT_MAX) prev.text = `${prev.text}\n${parts}`.slice(0, TEXT_MAX + 1);
    } else
      this.messages.push({
        role: asAssistant ? "assistant" : "user",
        text: parts.slice(0, TEXT_MAX + 1),
        ...(at && { at }),
      });
  }

  finish(originalId: string): ParsedTranscript {
    const firstUser = this.messages.find((x) => x.role === "user")?.text;
    const title = clip(oneLine(this.aiTitle ?? this.summary ?? firstUser ?? originalId), 120);
    return {
      originalId,
      title,
      ...(this.first && { createdAt: this.first }),
      ...(this.last && { updatedAt: this.last }),
      ...(this.model && { model: this.model }),
      messages: this.messages,
    };
  }
}

/** The transcript's lines (file order = the main chain), as the person would read the conversation. */
export function parseTranscript(raw: string, originalId: string): ParsedTranscript {
  const b = new TranscriptBuilder();
  for (const row of raw.split("\n")) b.push(row);
  return b.finish(originalId);
}

/**
 * A transcript file read as a stream of lines (any size: only the kept words are held in memory, and a very
 * long line is just one more line). With `maxMessages` it stops reading once more than that many messages
 * exist (a preview) and says so in `more`.
 */
export async function parseTranscriptFile(
  path: string,
  originalId: string,
  maxMessages?: number,
): Promise<ParsedTranscript & { more: boolean }> {
  const b = new TranscriptBuilder();
  const stream = createReadStream(path, { encoding: "utf8", highWaterMark: 1 << 20 });
  const rl = createInterface({ input: stream, crlfDelay: Number.POSITIVE_INFINITY });
  let more = false;
  try {
    for await (const row of rl) {
      b.push(row);
      if (maxMessages !== undefined && b.messages.length > maxMessages) {
        more = true;
        break;
      }
    }
  } finally {
    rl.close();
    stream.destroy();
  }
  return { ...b.finish(originalId), more };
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

/** One transcript read as a stream and parsed (undefined when it has no words). */
export async function readTranscript(
  claudeDir: string,
  f: TranscriptFile,
): Promise<ParsedTranscript | undefined> {
  const t = await parseTranscriptFile(
    join(claudeDir, f.file),
    f.file.replace(/\.jsonl$/, ""),
  ).catch(() => undefined);
  if (!t?.messages.length) return undefined;
  const { more: _more, ...parsed } = t;
  return parsed;
}
