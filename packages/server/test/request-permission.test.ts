// An agent that may not do something asks with request_permission and the person grants it from
// the request (2026-12-03): a key, a machine, a tool or one action. A yes applies the grant; a no, an
// error or the time running out changes nothing.
import type { ToolContext } from "@redgiant/agent";
import type { MachineView, PermissionRequestInfo } from "@redgiant/protocol";
import type { CompletionRequest, FakeTurn } from "@redgiant/providers";
import { afterEach, describe, expect, it } from "vitest";
import { requestPermission } from "../src/request-permission.js";
import { keepKitDefaults, startServer } from "./helpers.js";

keepKitDefaults();

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
afterEach(async () => {
  await s?.close();
  s = undefined;
});

const resultOf = (r: CompletionRequest | undefined) =>
  r?.messages
    .at(-1)
    ?.parts.flatMap((p) => (p.type === "tool_result" ? [p.content] : []))
    .join("") ?? "";

/** The model asks once, as the first message says; later steps just answer. */
function asks(input: Record<string, string>): (req: CompletionRequest) => FakeTurn {
  return (req) => {
    const last = req.messages.at(-1);
    if (last?.parts.some((p) => p.type === "tool_result")) return { text: "done" };
    const said = last?.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("") ?? "";
    return said.startsWith("ask now")
      ? { toolCalls: [{ name: "request_permission", input }] }
      : { text: "ok" };
  };
}

async function god(server: Server) {
  const id = (
    await server.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
      mode: "manual",
    })
  ).body.id;
  const sid = (await server.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: id }))
    .body.sessionId;
  return { id, sid };
}

/** The person answers every request_permission from the page. */
function answer(server: Server, decision: "allow" | "deny") {
  const seen: PermissionRequestInfo[] = [];
  server.core.approvals.on("request", (owner, info) => {
    if (info.tool !== "request_permission") return;
    seen.push(info);
    server.core.approvals.decide(owner, info.requestId, decision, undefined);
  });
  return seen;
}

const KEYED = {
  name: "gitea_token",
  service: "Gitea",
  value: "tok-gitea-1234567890abcdef",
  hosts: ["gitea.example.com"],
  ask: "never",
};

describe("request_permission: the tool", () => {
  const ctx = { sessionId: "s1" } as ToolContext;
  const input = { kind: "credential", name: "k", why: "to push" } as const;
  const host = (ask: () => Promise<{ allow: boolean; reason?: string }>) => {
    const granted: string[] = [];
    return {
      granted,
      tool: requestPermission({
        ask,
        grant: async (i) => (granted.push(i.name), "granted"),
      }),
    };
  };

  it("grants only on a yes", async () => {
    const yes = host(async () => ({ allow: true }));
    expect(await yes.tool.run(input, ctx)).toEqual({ content: "granted" });
    expect(yes.granted).toEqual(["k"]);
  });

  it("a no, a failure or the time running out grants nothing", async () => {
    for (const ask of [
      async () => ({ allow: false, reason: "not now" }),
      async () => ({ allow: false }),
      async () => {
        throw new Error("the channel went away");
      },
    ]) {
      const h = host(ask);
      const r = (await h.tool.run(input, ctx)) as { content: string };
      expect(r.content).toMatch(/did not allow credential "k"/);
      expect(h.granted).toEqual([]);
    }
  });

  it("says when a yes could not be applied", async () => {
    const tool = requestPermission({
      ask: async () => ({ allow: true }),
      grant: async () => {
        throw new Error("There is no credential");
      },
    });
    expect(await tool.run(input, ctx)).toMatchObject({ isError: true });
  });
});

describe("request_permission: the grants", () => {
  it("a key: the agent joins its allow on a yes, the person sees what and why", async () => {
    s = await startServer(
      asks({ kind: "credential", name: "gitea_token", why: "to push the fix" }),
    );
    const { id, sid } = await god(s);
    await s.core.vault.put("me", {
      ...KEYED,
      allow: { allAgents: false, god: false, agents: [], tools: [], automations: [] },
    });
    const seen = answer(s, "allow");
    await (await s.core.send("me", sid, "ask now")).done;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      agentName: "God",
      input: { kind: "credential", name: "gitea_token", why: "to push the fix" },
    });
    const e = (await s.core.vault.view("me")).entries.find((x) => x.name === "gitea_token");
    expect(e?.allow.agents).toEqual([id]);
    expect(resultOf(s.provider.requests.at(-1))).toContain("allowed you to use the key");
    // The value never travelled in the request or the result.
    expect(JSON.stringify(seen) + resultOf(s.provider.requests.at(-1))).not.toContain(KEYED.value);
  });

  it("a no changes nothing", async () => {
    s = await startServer(asks({ kind: "credential", name: "gitea_token", why: "to push" }));
    const { sid } = await god(s);
    await s.core.vault.put("me", {
      ...KEYED,
      allow: { allAgents: false, god: false, agents: [], tools: [], automations: [] },
    });
    answer(s, "deny");
    await (await s.core.send("me", sid, "ask now")).done;
    const e = (await s.core.vault.view("me")).entries.find((x) => x.name === "gitea_token");
    expect(e?.allow.agents).toEqual([]);
    expect(resultOf(s.provider.requests.at(-1))).toContain("did not allow");
  });

  it("a key that does not exist: the yes says it cannot be given", async () => {
    s = await startServer(asks({ kind: "credential", name: "nope", why: "x" }));
    const { sid } = await god(s);
    answer(s, "allow");
    await (await s.core.send("me", sid, "ask now")).done;
    expect(resultOf(s.provider.requests.at(-1))).toMatch(/could not be given/);
  });

  it("a machine: the agent joins its access on a yes", async () => {
    s = await startServer(asks({ kind: "machine", name: "web", why: "to deploy" }));
    const { id, sid } = await god(s);
    const add = await s.api<MachineView>("POST", "/api/settings/machines", {
      name: "web",
      host: "web.example.test",
      user: "deploy",
      access: { everyone: false, agents: [], projects: [] },
    });
    expect(add.status).toBe(201);
    answer(s, "allow");
    await (await s.core.send("me", sid, "ask now")).done;
    const m = await s.core.machines.get("me", "web");
    expect(m.access.agents).toEqual([id]);
    expect(resultOf(s.provider.requests.at(-1))).toContain('use the machine "web"');
  });

  it("a tool: asked as request_tool does, and it joins the session", async () => {
    s = await startServer(asks({ kind: "tool", name: "fetch", why: "to read the page" }));
    const { id } = await god(s);
    await s.api("PUT", `/api/agents/${id}/tools`, { tools: { fetch: "off" } });
    // A conversation that starts after the person switched it off.
    const sid = (await s.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: id })).body
      .sessionId;
    const server = s;
    server.core.approvals.on("request", (owner, info) => {
      if (info.tool === "request_tool")
        server.core.approvals.decide(owner, info.requestId, "allow", undefined);
    });
    await (await s.core.send("me", sid, "ask now")).done;
    const events = (await s.api<{ type: string }[]>("GET", `/api/sessions/${sid}/events`)).body;
    expect(events.filter((e) => e.type === "session.tools_added")).toHaveLength(1);
    expect(resultOf(s.provider.requests.at(-1))).toContain("fetch is on");
  });

  it("an action: a yes lets that tool pass in this conversation", async () => {
    s = await startServer(asks({ kind: "action", name: "write_file", why: "to save the notes" }));
    const { id, sid } = await god(s);
    const node = s.core.registry.get(id);
    const call = { callId: "c1", name: "write_file", input: { path: "a.txt", content: "x" } };
    answer(s, "allow");
    await (await s.core.send("me", sid, "ask now")).done;
    expect(await s.core.broker.check(node as never, call, sid)).toEqual({ allow: true });
    expect(resultOf(s.provider.requests.at(-1))).toContain("for this conversation");
  });
});

describe("request_permission: every agent has it, and is told to use it", () => {
  it("is in the tools and the instructions of an agent", async () => {
    s = await startServer(asks({ kind: "tool", name: "fetch", why: "x" }));
    const { sid } = await god(s);
    await (await s.core.send("me", sid, "hello")).done;
    const req = s.provider.requests[0];
    expect((req?.tools ?? []).map((t) => t.name)).toContain("request_permission");
    expect(req?.system).toContain("call request_permission");
  });
});
