import type { HistoryEntry } from "./rebuild.js";

/** What an engine that joins (or comes back to) a conversation gets of it, at most (p3.15.12). */
export const CATCH_UP_CHARS = 40_000;
const TEXT_CHARS = 4_000;
const CALL_CHARS = 200;
const RESULT_CHARS = 300;

export interface CatchUp {
  /** The block to put before the person's message. */
  text: string;
  /** Messages of the history it shows. */
  turns: number;
  chars: number;
  /** Older messages left out because they did not fit. */
  cut: number;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}...` : s);

/** One history entry as plain lines: the words, and each tool call and result in a short line. */
function lines(e: HistoryEntry): string[] {
  const out: string[] = [];
  if (e.message.role === "user") {
    for (const p of e.message.parts) {
      if (p.type === "text") out.push(`Person: ${clip(p.text, TEXT_CHARS)}`);
      else if (p.type === "image") out.push(`Person: [a picture${p.name ? `: ${p.name}` : ""}]`);
      else
        out.push(
          `Result${p.isError ? " (failed)" : ""}: ${clip(p.content.replace(/\s+/g, " "), RESULT_CHARS)}`,
        );
    }
  } else {
    for (const p of e.message.parts) {
      if (p.type === "text") out.push(`Assistant: ${clip(p.text, TEXT_CHARS)}`);
      else if (p.type === "tool_call")
        out.push(
          `Assistant called ${p.name}(${clip(JSON.stringify(p.input ?? null) ?? "", CALL_CHARS)})`,
        );
    }
  }
  return out;
}

/**
 * The conversation so far as plain text for an engine that has not read it (p3.15.12). Not in the
 * system prompt (the prefix stays stable): it goes before the person's message. Bounded: when it
 * does not fit the newest messages are kept and the cut is said. `fresh`: the engine has no
 * conversation of its own; otherwise it only misses what happened while it was away.
 */
export function catchUpBlock(
  entries: readonly HistoryEntry[],
  o: { fresh: boolean; cap?: number | undefined },
): CatchUp | undefined {
  const cap = o.cap ?? CATCH_UP_CHARS;
  const shown: string[][] = [];
  let used = 0;
  let cut = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    const l = lines(entries[i] as HistoryEntry);
    if (l.length === 0) continue;
    const size = l.reduce((n, x) => n + x.length + 1, 0);
    // The newest message always shows, however long: it is clipped by the per-part limits.
    if (shown.length > 0 && used + size > cap) {
      cut = entries.slice(0, i + 1).filter((x) => lines(x).length > 0).length;
      break;
    }
    shown.unshift(l);
    used += size;
  }
  if (shown.length === 0) return undefined;
  const head = o.fresh
    ? "[The conversation so far, before you joined: it happened with other assistants. It is shown as plain text, oldest first; go on from it, do not answer it again."
    : "[What happened in this conversation while you were away, as plain text, oldest first; go on from it, do not answer it again.";
  const note = cut > 0 ? ` ${cut} earlier message${cut === 1 ? " is" : "s are"} left out.` : "";
  const body = shown.map((l) => l.join("\n")).join("\n\n");
  const text = `${head}${note}]\n\n${body}\n\n[End of the conversation so far. The person's new message follows.]\n\n`;
  return { text, turns: shown.length, chars: text.length, cut };
}
