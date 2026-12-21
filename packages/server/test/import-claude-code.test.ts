// Claude Code's transcripts as conversations (plan_import_progetti.md, I.2): the pure parser.
import { createWriteStream } from "node:fs";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  parseTranscript,
  parseTranscriptFile,
  readTranscript,
  redactTranscript,
} from "../src/import-claude-code.js";
import { FAKE_KEY, SESSION_A, SESSION_B } from "./claude-code-samples.js";

describe("Claude Code transcript parser", () => {
  it("keeps the main chain: words, tool notes, no thinking, no sidechain, no meta", () => {
    const t = parseTranscript(SESSION_A, "aaa");
    expect(t.title).toBe("Fix the deploy script");
    expect(t.createdAt).toBe("2026-10-01T09:00:00.000Z");
    expect(t.updatedAt).toBe("2026-10-01T09:01:30.000Z");
    expect(t.model).toBe("claude-opus-4-1");
    expect(t.messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(t.messages[0]?.text).toBe("Fix deploy.sh please");
    const a = t.messages[1]?.text ?? "";
    expect(a).toContain("Let me look.");
    expect(a).toContain("[tool: Bash — cat deploy.sh]");
    expect(a).toMatch(/\[result: export KEY=/);
    expect(a).toContain("use the keychain instead");
    // Results are cut short.
    expect(a.length).toBeLessThan(700);
    const all = JSON.stringify(t);
    expect(all).not.toContain("musings");
    expect(all).not.toContain("SIDECHAIN");
    expect(all).not.toContain("META LINE");
    expect(all).not.toContain("ignore me");
    expect(t.messages[2]?.text).toContain("[image not brought]");
  });

  it("titles from the first words when there is no summary, and skips broken lines", () => {
    const t = parseTranscript(SESSION_B, "bbb");
    expect(t.title).toBe("How do I list the containers?");
    expect(t.messages).toHaveLength(2);
  });

  it("hides secrets in every text and in the title", () => {
    const t = redactTranscript(parseTranscript(SESSION_A, "aaa"));
    expect(JSON.stringify(t)).not.toContain(FAKE_KEY);
    expect(JSON.stringify(t)).toContain("[secret]");
    const withRedactor = redactTranscript(parseTranscript(SESSION_A, "aaa"), (s) =>
      s.replaceAll("deploy", "DEPLOY"),
    );
    expect(withRedactor.messages[0]?.text).toContain("DEPLOY");
  });
});

describe("Claude Code transcripts read as a stream (no size limit)", () => {
  const made: string[] = [];
  afterAll(async () => {
    for (const d of made) await rm(d, { recursive: true, force: true });
  });
  const tmp = async () => {
    const d = await mkdtemp(join(tmpdir(), "rg-transcript-"));
    made.push(d);
    return d;
  };
  const line = (o: object) => `${JSON.stringify(o)}\n`;

  it("reads a file like the string parser does", async () => {
    const dir = await tmp();
    for (const [name, text] of [
      ["aaa", SESSION_A],
      ["bbb", SESSION_B],
    ] as const) {
      await writeFile(join(dir, `${name}.jsonl`), text);
      const { more, ...streamed } = await parseTranscriptFile(join(dir, `${name}.jsonl`), name);
      expect(more).toBe(false);
      expect(streamed).toEqual(parseTranscript(text, name));
    }
  });

  it("stops early when a preview has enough messages", async () => {
    const dir = await tmp();
    await writeFile(join(dir, "aaa.jsonl"), SESSION_A);
    const t = await parseTranscriptFile(join(dir, "aaa.jsonl"), "aaa", 1);
    expect(t.more).toBe(true);
    expect(t.messages.length).toBe(2);
  });

  it("imports a transcript of about 60 MB without holding it in memory", async () => {
    const dir = await tmp();
    const file = join(dir, "huge.jsonl");
    const out = createWriteStream(file);
    const write = (s: string) =>
      out.write(s) ? Promise.resolve() : new Promise<void>((ok) => out.once("drain", ok));
    await write(line({ type: "ai-title", aiTitle: "A very long session" }));
    const filler = "z".repeat(100_000);
    let n = 0;
    for (let i = 0; i < 600; i++) {
      const at = new Date(Date.UTC(2026, 11, 1, 0, 0, i)).toISOString();
      await write(
        line({
          type: "user",
          timestamp: at,
          message: { role: "user", content: `question ${i}` },
        }),
      );
      await write(
        line({
          type: "assistant",
          timestamp: at,
          message: {
            role: "assistant",
            model: "claude-x",
            content: [{ type: "tool_use", name: "Read", input: { file_path: `/f${i}` } }],
          },
        }),
      );
      // A tool result of 100 KB: only a short note of it is kept.
      await write(
        line({
          type: "user",
          timestamp: at,
          message: {
            role: "user",
            content: [{ type: "tool_result", tool_use_id: "t", content: filler }],
          },
        }),
      );
      n++;
    }
    // One line of 5 MB, and a broken one.
    await write(
      line({
        type: "assistant",
        message: { role: "assistant", content: [{ type: "text", text: "w".repeat(5_000_000) }] },
      }),
    );
    await write("{not json\n");
    await new Promise<void>((ok) => out.end(ok));
    const size = (await stat(file)).size;
    expect(size).toBeGreaterThan(60_000_000);

    let peak = 0;
    const timer = setInterval(() => {
      peak = Math.max(peak, process.memoryUsage().rss);
    }, 10);
    const base = process.memoryUsage().rss;
    const t = await readTranscript(dir, { file: "huge.jsonl", size });
    clearInterval(timer);
    expect(t?.title).toBe("A very long session");
    expect(t?.messages.filter((m) => m.role === "user").length).toBe(n);
    const last = t?.messages.at(-1);
    expect(last?.role).toBe("assistant");
    // The long line is kept only up to what is brought in.
    expect(last?.text.length).toBeLessThanOrEqual(60_001 + 1000);
    // Memory is not proportional to the file (60 MB): well under what holding it would take.
    // Measured on Linux only: RSS on Windows and macOS is released lazily and says nothing here (3.19.2 CI).
    if (process.platform === "linux") expect(peak - base).toBeLessThan(120 * 1024 ** 2);
  }, 60_000);
});
