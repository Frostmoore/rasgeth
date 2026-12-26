// p3.20.7, the person's case on 24/12: Canva was connected (Settings) while a conversation was
// open on the ChatGPT subscription, and the agent kept saying «Canva is not among my tools»: Codex
// takes its tools only when its own conversation starts. Now a server connected for the person
// reaches every open conversation of theirs at once, as an explicit `session.tools_added` (by
// "mcp", like request_tool's: the prefix is rebuilt once), a resumed conversation has the same
// tools from its log, an engine that fixed its tools starts a new conversation with the history,
// and request_tool takes a connected server's name.
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Event } from "@redgiant/protocol";
import type { CompletionRequest, FakeTurn } from "@redgiant/providers";
import { FakeProvider, ProviderRegistry } from "@redgiant/providers";
import { ChatgptSubscriptionProvider } from "@redgiant/subscriptions";
import { afterEach, describe, expect, it } from "vitest";
import { keepKitDefaults, startServer } from "./helpers.js";

keepKitDefaults();

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
const stops: (() => void)[] = [];
afterEach(async () => {
  for (const f of stops.splice(0)) f();
  await s?.close();
  s = undefined;
});

const here = import.meta.dirname;
const ECHO = {
  name: "echo",
  projectId: null,
  transport: {
    type: "stdio",
    command: process.execPath,
    args: [join(here, "../../extensions/test/mcp-server.mjs")],
  },
};
const names = (r: CompletionRequest | undefined) => (r?.tools ?? []).map((t) => t.name);

async function god(server: Server) {
  const id = (
    await server.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    })
  ).body.id;
  const sid = (await server.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: id }))
    .body.sessionId;
  return { id, sid };
}

async function log(server: Server, sid: string) {
  return (await server.core.store.list({ sessionId: sid })) as Event[];
}

/** Waits (real time, a stdio server starting) until the log has a tools_added by the server. */
async function joined(server: Server, sid: string, count = 1) {
  for (let i = 0; i < 200; i++) {
    const added = (await log(server, sid)).filter(
      (e) => e.type === "session.tools_added" && e.payload?.by === "mcp",
    );
    if (added.length >= count) return added;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("the MCP tools never joined the conversation");
}

describe("an MCP server connected while a conversation is open (p3.20.7)", () => {
  it("reaches it at once: an explicit event, the next request carries the tools, a rebuild keeps them", async () => {
    s = await startServer(() => ({ text: "ok" }), { contextWindow: 65_536 });
    const { id, sid } = await god(s);
    await (await s.core.send("me", sid, "hi")).done;
    const before = names(s.provider.requests.at(-1));
    expect(before).not.toContain("mcp__echo__shout");

    expect((await s.api("PUT", "/api/extensions/mcp", ECHO)).status).toBe(200);
    const [added] = await joined(s, sid);
    expect(added?.payload).toMatchObject({
      tools: ["mcp__echo__shout"],
      entry: "echo",
      scope: "session",
      by: "mcp",
    });

    await (await s.core.send("me", sid, "again")).done;
    const after = s.provider.requests.at(-1);
    // At the end of the list: the prefix is rebuilt once, nothing before it moved.
    expect(names(after)).toEqual([...before, "mcp__echo__shout"]);
    expect(s.provider.requests.at(-1)?.system).toBe(s.provider.requests[0]?.system);
    // Said once, whatever polls the status afterwards.
    await s.api("GET", "/api/extensions/mcp/status");
    await (await s.core.send("me", sid, "third")).done;
    expect((await joined(s, sid, 1)).length).toBe(1);

    // Rebuilt from the log, as after a restart: the same tools in the same order.
    s.core.agentModelChanged(id);
    await (await s.core.send("me", sid, "after a restart")).done;
    expect(names(s.provider.requests.at(-1))).toEqual(names(after));

    // A new conversation has it from the start, as before.
    const fresh = (await s.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: id }))
      .body.sessionId;
    await (await s.core.send("me", fresh, "hello")).done;
    expect(names(s.provider.requests.at(-1))).toContain("mcp__echo__shout");
    expect((await log(s, fresh)).filter((e) => e.type === "session.tools_added")).toHaveLength(0);
  }, 60_000);

  it("reaches only the conversations of the person who connected it", async () => {
    s = await startServer(() => ({ text: "ok" }), { contextWindow: 65_536 });
    const { sid } = await god(s);
    await (await s.core.send("me", sid, "hi")).done;
    // Another person's server: nothing of this one's conversations is touched.
    expect(await s.core.mcpReach("someone-else", "echo")).toBe(0);
    expect((await log(s, sid)).filter((e) => e.type === "session.tools_added")).toHaveLength(0);
  }, 30_000);

  it("lets request_tool name a connected server a conversation does not have", async () => {
    let step = 0;
    const script = (req: CompletionRequest): FakeTurn => {
      const last = req.messages.at(-1);
      const fromTool = last?.parts.some((p) => p.type === "tool_result");
      if (!fromTool && step++ === 0)
        return { toolCalls: [{ name: "request_tool", input: { tool: "echo", why: "to shout" } }] };
      return { text: "done" };
    };
    s = await startServer(script, { contextWindow: 65_536 });
    const { id, sid } = await god(s);
    await s.api("PUT", `/api/agents/${id}/tools`, { tools: { fetch: "off" } });
    // Saved without telling the open conversations (as a server that failed then came back).
    await (s.core as unknown as { o: { db: { query: Function } } }).o.db.query(
      "INSERT INTO rg_mcp_servers (owner_id, name, project_id, transport) VALUES ($1, $2, $3, $4)",
      ["me", ECHO.name, null, JSON.stringify(ECHO.transport)],
    );
    await (await s.core.send("me", sid, "shout something")).done;
    const reqs = s.provider.requests;
    expect(names(reqs[0])).toContain("request_tool");
    expect(names(reqs[0])).not.toContain("mcp__echo__shout");
    const out = (await log(s, sid)).filter((e) => e.type === "tool.result");
    expect(JSON.stringify(out.map((e) => e.payload))).toContain("echo is on");
    expect(names(reqs[1])).toContain("mcp__echo__shout");
    const added = (await log(s, sid)).filter((e) => e.type === "session.tools_added");
    expect(added).toHaveLength(1);
    expect(added[0]?.payload).toMatchObject({ tools: ["mcp__echo__shout"], entry: "echo" });
  }, 60_000);

  it("makes the ChatGPT subscription start a new conversation of its own, with the history", async () => {
    const home = await mkdtemp(join(tmpdir(), "rg-mcp-live-"));
    const engine = new ChatgptSubscriptionProvider({
      home,
      cwd: join(home, "work"),
      command: { file: process.execPath, args: [join(here, "fake-codex-threads.mjs")] },
      nativeWebSearch: false,
    });
    stops.push(() => engine.stop());
    s = await startServer(
      () => ({ text: "unused" }),
      {},
      {
        providers: new ProviderRegistry()
          .register(new FakeProvider(() => ({ text: "fake" })))
          .register(engine as never),
        defaultModel: { provider: "chatgpt-subscription", model: "gpt-x" },
      },
    );
    const { sid } = await god(s);
    const text = async () =>
      (await log(s as Server, sid))
        .flatMap((e) =>
          e.type === "message.assistant" && e.payload
            ? [e.payload.parts.map((p) => (p.type === "text" ? p.text : "")).join("")]
            : [],
        )
        .at(-1);
    await (await s.core.send("me", sid, "hi")).done;
    expect(await text()).toBe("thread=th-1 mcp=false caught=false");
    // Same thread while nothing changed.
    await (await s.core.send("me", sid, "still here")).done;
    expect(await text()).toBe("thread=th-1 mcp=false caught=false");

    await s.api("PUT", "/api/extensions/mcp", ECHO);
    await joined(s, sid);
    await (await s.core.send("me", sid, "now shout")).done;
    // A new thread, declared with the MCP tool, told what happened before.
    expect(await text()).toBe("thread=th-2 mcp=true caught=true");
    const events = await log(s, sid);
    expect(events.filter((e) => e.type === "engine.session").map((e) => e.payload)).toEqual([
      { engine: "chatgpt-subscription", id: "th-1" },
      { engine: "chatgpt-subscription", id: "th-2" },
    ]);
    // And it stays on that thread afterwards.
    await (await s.core.send("me", sid, "once more")).done;
    expect(await text()).toBe("thread=th-2 mcp=true caught=false");
  }, 90_000);
});
