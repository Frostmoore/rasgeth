// Two small synthetic Claude Code transcripts (`~/.claude/projects/<slug>/<session>.jsonl`), written for
// the tests: a sidechain, tool calls and results, thinking, a summary line, a picture and a fake key.
export const FAKE_KEY = "sk-ant-api03-FAKEKEY1234567890abcdefghij";

const row = (o: Record<string, unknown>) => JSON.stringify(o);
const msg = (
  type: "user" | "assistant",
  at: string,
  content: unknown,
  extra: Record<string, unknown> = {},
) =>
  row({
    type,
    isSidechain: false,
    timestamp: at,
    message: { role: type, content, ...(type === "assistant" && { model: "claude-opus-4-1" }) },
    ...extra,
  });

/** First session: a summary, thinking, a tool call and its result, a picture, a sidechain, a key. */
export const SESSION_A = [
  row({ type: "summary", summary: "Fix the deploy script", leafUuid: "x" }),
  msg("user", "2026-10-01T09:00:00.000Z", [
    { type: "text", text: "<system-reminder>ignore me</system-reminder>Fix deploy.sh please" },
  ]),
  msg("assistant", "2026-10-01T09:00:05.000Z", [
    { type: "thinking", thinking: "secret musings about the plan" },
  ]),
  msg("assistant", "2026-10-01T09:00:06.000Z", [{ type: "text", text: "Let me look." }]),
  msg("assistant", "2026-10-01T09:00:07.000Z", [
    { type: "tool_use", id: "t1", name: "Bash", input: { command: "cat deploy.sh" } },
  ]),
  msg("user", "2026-10-01T09:00:08.000Z", [
    {
      type: "tool_result",
      tool_use_id: "t1",
      content: `export KEY=${FAKE_KEY}\n${"x".repeat(900)}`,
    },
  ]),
  row({
    type: "assistant",
    isSidechain: true,
    timestamp: "2026-10-01T09:00:09.000Z",
    message: { role: "assistant", content: [{ type: "text", text: "SIDECHAIN WORDS" }] },
  }),
  msg("assistant", "2026-10-01T09:00:10.000Z", [
    { type: "text", text: "The script exports a key; use the keychain instead." },
  ]),
  msg("user", "2026-10-01T09:01:00.000Z", [
    { type: "text", text: "Here is the error screenshot" },
    { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } },
  ]),
  msg("user", "2026-10-01T09:01:01.000Z", [{ type: "text", text: "META LINE" }], { isMeta: true }),
  msg("assistant", "2026-10-01T09:01:30.000Z", [
    { type: "text", text: `Done. Key was ${FAKE_KEY}.` },
  ]),
].join("\n");

/** Second session: no summary, a plain exchange; its title is the first words of the person. */
export const SESSION_B = [
  msg("user", "2026-10-05T18:00:00.000Z", "How do I list the containers?"),
  msg("assistant", "2026-10-05T18:00:03.000Z", [{ type: "text", text: "Use `docker ps`." }]),
  "not json at all",
].join("\n");
