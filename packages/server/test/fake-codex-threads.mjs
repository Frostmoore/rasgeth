// A `codex app-server` in miniature for the MCP-while-open test (p3.20.7). As the real one, a
// thread's dynamic tools are those of `thread/start`. Its "model" answers every turn with the
// thread it runs in and the tools that thread has.
import { createInterface } from "node:readline";

const send = (m) => process.stdout.write(`${JSON.stringify(m)}\n`);
const threads = new Map();
let nextThread = 0;

const usage = (threadId) => ({
  method: "thread/tokenUsage/updated",
  params: {
    threadId,
    turnId: "tu",
    tokenUsage: {
      modelContextWindow: 400000,
      total: {},
      last: { totalTokens: 2, inputTokens: 1, cachedInputTokens: 0, outputTokens: 1 },
    },
  },
});

function runTurn(threadId, input) {
  const th = threads.get(threadId);
  const said = (input ?? []).map((i) => i.text ?? "").join("");
  send({
    method: "item/completed",
    params: {
      threadId,
      turnId: "tu",
      completedAtMs: 0,
      item: {
        type: "agentMessage",
        id: "msg",
        text: `thread=${threadId} mcp=${th.tools.includes("mcp__echo__shout")} caught=${said.includes("Earlier in this conversation") || said.includes("conversation so far")}`,
      },
    },
  });
  send(usage(threadId));
  send({ method: "turn/completed", params: { threadId, turn: { id: "tu", status: "completed" } } });
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id !== undefined && !m.method) return;
  switch (m.method) {
    case "initialize":
      return send({ id: m.id, result: { userAgent: "fake" } });
    case "thread/start": {
      const id = `th-${++nextThread}`;
      threads.set(id, { tools: (m.params.dynamicTools ?? []).map((t) => t.name) });
      return send({ id: m.id, result: { thread: { id } } });
    }
    case "thread/resume":
      return send({ id: m.id, result: { thread: { id: m.params.threadId } } });
    case "turn/start":
      send({ id: m.id, result: { turn: { id: "tu", status: "inProgress", items: [] } } });
      runTurn(m.params.threadId, m.params.input);
      return;
    case "turn/interrupt":
      return send({ id: m.id, result: {} });
    default:
      if (m.id !== undefined) send({ id: m.id, result: {} });
  }
});
