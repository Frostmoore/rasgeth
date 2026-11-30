// Claude Code's transcripts as conversations (plan_import_progetti.md, I.2): the pure parser.
import { describe, expect, it } from "vitest";
import { parseTranscript, redactTranscript } from "../src/import-claude-code.js";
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
