// The person's attached files are theirs, given to the agent to use (2026-12-14): inside the
// agent's own workspace `.attachments/<day>/…` the agent reads, edits, moves, copies and deletes
// them like any file of its workspace, and nothing asks for permission or is critical.
import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY, evaluate } from "../src/index.js";

const ROOT = "/work/app";
const F = ".attachments/2026-12-14/mxnrfews-WhatsApp Ptt 2026-12-14 at 15.23.36.ogg";
const A = `${ROOT}/${F}`;

const CALLS: [string, string, Record<string, unknown>][] = [
  ["read_file", "read_file", { path: F }],
  ["edit_file", "edit_file", { path: F, old: "a", new: "b" }],
  ["write_file", "write_file", { path: F, content: "x" }],
  ["bash ls", "bash", { command: `ls -l '${F}'` }],
  ["bash cat absolute", "bash", { command: `cat '${A}'` }],
  ["bash cp", "bash", { command: `cp '${F}' notes/voice.ogg` }],
  ["bash mv", "bash", { command: `mv '${F}' notes/voice.ogg` }],
  ["bash rm", "bash", { command: `rm '${F}'` }],
  ["bash ffmpeg", "bash", { command: `ffmpeg -i '${F}' out.wav` }],
];

describe("an agent's own attachments need no permission", () => {
  for (const [label, name, input] of CALLS)
    it(label, () => {
      const e = evaluate(
        "auto",
        { callId: "c", name, input },
        { ...DEFAULT_POLICY, roots: [ROOT], home: "/home/ann" },
      );
      expect(e.critical).toEqual([]);
      expect(e.decision).toBe("allow");
    });
});
