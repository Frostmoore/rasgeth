// An agent that may not do something asks with request_permission and GOD decides (2026-12-03): a
// key, a machine, a tool or one action. A yes applies the grant; a no, an error or the time running
// out changes nothing. What is truly dangerous, and what God cannot tell, goes to the person.
import type { ToolContext } from "@redgiant/agent";
import type { AgentRecord } from "@redgiant/hierarchy";
import type { Event, MachineView, PermissionRequestInfo } from "@redgiant/protocol";
import type { CompletionRequest, FakeTurn } from "@redgiant/providers";
import { afterEach, describe, expect, it } from "vitest";
import { permissionIsCritical, requestPermission } from "../src/request-permission.js";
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

/** A worker (an assistant) under God: the one that asks. */
async function worker(server: Server, godId: string) {
  const id = (
    await server.api<{ id: string }>("POST", "/api/agents", {
      kind: "assistant",
      parentId: godId,
      name: "Helper",
      role: "Does errands.",
    })
  ).body.id;
  const sid = (await server.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: id }))
    .body.sessionId;
  return { id, sid };
}

const eventsOf = async (server: Server, sid: string) =>
  (await server.api<Event[]>("GET", `/api/sessions/${sid}/events`)).body;

const NOT_ALLOWED = { allAgents: false, god: false, agents: [], tools: [], automations: [] };

describe("permissionIsCritical: what only the person decides (a table)", () => {
  const rows: [
    string,
    "credential" | "machine" | "tool" | "action",
    string,
    string | undefined,
    boolean,
  ][] = [
    ["an ordinary key", "credential", "gitea_token", "api", false],
    ["a bank key is a real payment", "credential", "revolut_api", "bank", true],
    ["a machine", "machine", "web", undefined, false],
    ["an ordinary tool", "tool", "fetch", undefined, false],
    ["the protections' tool", "tool", "platform_policy", undefined, true],
    ["a plain action", "action", "write_file", undefined, false],
    ["wiping the system", "action", "rm -rf /etc", undefined, true],
    ["a payment in words", "action", "pay the invoice", undefined, true],
    ["a secret leaving", "action", "send the password by email", undefined, true],
  ];
  for (const [label, kind, name, category, want] of rows)
    it(`${label}: ${want ? "the person" : "God"}`, () => {
      expect(permissionIsCritical({ kind, name, why: "x" }, category ? { category } : {})).toBe(
        want,
      );
    });
});

describe("request_permission: God decides what an agent asks", () => {
  /** God's answer to the next request, and what he was asked. */
  function godSays(answer: "allow" | "deny" | "escalate" | "throw" | "hang") {
    const asked: string[] = [];
    return {
      asked,
      askAgent: async (
        approver: AgentRecord,
        req: { call: { name: string }; requester: { name: string } },
      ) => {
        asked.push(`${approver.kind}:${req.requester.name}:${req.call.name}`);
        if (answer === "throw") throw new Error("the model failed");
        if (answer === "hang") return new Promise<never>(() => {});
        return answer;
      },
    };
  }

  it("a key: God allows, the agent joins its allow, the person sees it in the log and is not asked", async () => {
    const g = godSays("allow");
    s = await startServer(
      asks({ kind: "credential", name: "gitea_token", why: "to push the fix" }),
      {},
      { askAgent: g.askAgent },
    );
    const god0 = await god(s);
    const w = await worker(s, god0.id);
    await s.core.vault.put("me", { ...KEYED, allow: NOT_ALLOWED });
    const seen = answer(s, "deny");
    await (await s.core.send("me", w.sid, "ask now")).done;
    expect(seen).toHaveLength(0);
    expect(g.asked).toEqual(["god:Helper:request_permission"]);
    const e = (await s.core.vault.view("me")).entries.find((x) => x.name === "gitea_token");
    expect(e?.allow.agents).toEqual([w.id]);
    expect(resultOf(s.provider.requests.at(-1))).toContain("God allowed you to use the key");
    const events = await eventsOf(s, w.sid);
    const granted = events.find((x) => x.type === "permission.granted");
    expect(granted?.payload).toMatchObject({
      by: god0.id,
      byName: "God",
      agentId: w.id,
      agentName: "Helper",
      kind: "credential",
      name: "gitea_token",
      why: "to push the fix",
      action: "granted",
      via: "request",
    });
    expect(events.filter((x) => x.type === "permission.requested")[0]?.payload).toMatchObject({
      askedTo: god0.id,
    });
    expect(events.find((x) => x.type === "permission.resolved")?.payload).toMatchObject({
      decision: "allow",
      by: god0.id,
    });
    // The value never travelled in the request or the result.
    expect(JSON.stringify(events) + resultOf(s.provider.requests.at(-1))).not.toContain(
      KEYED.value,
    );
  });

  it("God's no, a failure and God's silence are a no; nothing is granted", async () => {
    for (const how of ["deny", "throw", "hang"] as const) {
      const g = godSays(how);
      s = await startServer(
        asks({ kind: "credential", name: "gitea_token", why: "to push" }),
        {},
        { askAgent: g.askAgent },
      );
      s.core.requestPermissionGodTimeoutMs = 50;
      const god0 = await god(s);
      const w = await worker(s, god0.id);
      await s.core.vault.put("me", { ...KEYED, allow: NOT_ALLOWED });
      const seen = answer(s, "allow");
      await (await s.core.send("me", w.sid, "ask now")).done;
      const e = (await s.core.vault.view("me")).entries.find((x) => x.name === "gitea_token");
      expect(e?.allow.agents, how).toEqual([]);
      expect(seen, how).toHaveLength(0);
      expect(resultOf(s.provider.requests.at(-1)), how).toContain("God did not allow");
      expect(
        (await eventsOf(s, w.sid)).some((x) => x.type === "permission.granted"),
        how,
      ).toBe(false);
      await s.close();
      s = undefined;
    }
  });

  it("when God cannot tell (escalate) the person is asked, and their yes grants", async () => {
    const g = godSays("escalate");
    s = await startServer(
      asks({ kind: "credential", name: "gitea_token", why: "to push" }),
      {},
      { askAgent: g.askAgent },
    );
    const god0 = await god(s);
    const w = await worker(s, god0.id);
    await s.core.vault.put("me", { ...KEYED, allow: NOT_ALLOWED });
    const seen = answer(s, "allow");
    await (await s.core.send("me", w.sid, "ask now")).done;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      agentName: "Helper",
      input: { kind: "credential", name: "gitea_token" },
    });
    const e = (await s.core.vault.view("me")).entries.find((x) => x.name === "gitea_token");
    expect(e?.allow.agents).toEqual([w.id]);
    expect(resultOf(s.provider.requests.at(-1))).toContain("The person allowed you");
  });

  it("what is truly dangerous goes to the person, God is not asked", async () => {
    const g = godSays("allow");
    s = await startServer(
      asks({ kind: "credential", name: "gitea_token", why: "to pay" }),
      {},
      { askAgent: g.askAgent },
    );
    const god0 = await god(s);
    const w = await worker(s, god0.id);
    await s.core.vault.put("me", { ...KEYED, category: "bank", allow: NOT_ALLOWED });
    const seen = answer(s, "deny");
    await (await s.core.send("me", w.sid, "ask now")).done;
    expect(g.asked).toEqual([]);
    expect(seen).toHaveLength(1);
    const e = (await s.core.vault.view("me")).entries.find((x) => x.name === "gitea_token");
    expect(e?.allow.agents).toEqual([]);
    expect(resultOf(s.provider.requests.at(-1))).toContain("The person did not allow");
  });

  it("an action that is truly dangerous goes to the person", async () => {
    const g = godSays("allow");
    s = await startServer(
      asks({ kind: "action", name: "rm -rf /etc", why: "tidy" }),
      {},
      { askAgent: g.askAgent },
    );
    const god0 = await god(s);
    const w = await worker(s, god0.id);
    const seen = answer(s, "deny");
    await (await s.core.send("me", w.sid, "ask now")).done;
    expect(g.asked).toEqual([]);
    expect(seen).toHaveLength(1);
  });

  it("God asking for a key or a machine already has it: nobody is asked", async () => {
    const g = godSays("deny");
    s = await startServer(
      asks({ kind: "credential", name: "gitea_token", why: "x" }),
      {},
      { askAgent: g.askAgent },
    );
    const god0 = await god(s);
    await s.core.vault.put("me", { ...KEYED, allow: NOT_ALLOWED });
    const seen = answer(s, "deny");
    await (await s.core.send("me", god0.sid, "ask now")).done;
    expect(seen).toHaveLength(0);
    expect(g.asked).toEqual([]);
    expect(resultOf(s.provider.requests.at(-1))).toContain("is yours already");
  });

  it("a key that does not exist: the yes says it cannot be given", async () => {
    const g = godSays("allow");
    s = await startServer(
      asks({ kind: "credential", name: "nope", why: "x" }),
      {},
      { askAgent: g.askAgent },
    );
    const god0 = await god(s);
    const w = await worker(s, god0.id);
    await (await s.core.send("me", w.sid, "ask now")).done;
    expect(resultOf(s.provider.requests.at(-1))).toMatch(/could not be given/);
  });

  it("a machine: the agent joins its access on God's yes", async () => {
    const g = godSays("allow");
    s = await startServer(
      asks({ kind: "machine", name: "web", why: "to deploy" }),
      {},
      { askAgent: g.askAgent },
    );
    const god0 = await god(s);
    const w = await worker(s, god0.id);
    const add = await s.api<MachineView>("POST", "/api/settings/machines", {
      name: "web",
      host: "web.example.test",
      user: "deploy",
      access: { everyone: false, agents: [], projects: [] },
    });
    expect(add.status).toBe(201);
    await (await s.core.send("me", w.sid, "ask now")).done;
    const m = await s.core.machines.get("me", "web");
    expect(m.access.agents).toEqual([w.id]);
    expect(resultOf(s.provider.requests.at(-1))).toContain('use the machine "web"');
  });

  it("a tool: God's yes switches it on in the session (by God), nobody else is asked", async () => {
    const g = godSays("allow");
    s = await startServer(
      asks({ kind: "tool", name: "fetch", why: "to read the page" }),
      {},
      { askAgent: g.askAgent },
    );
    const god0 = await god(s);
    const w = await worker(s, god0.id);
    await s.api("PUT", `/api/agents/${w.id}/tools`, { tools: { fetch: "off" } });
    // A conversation that starts after the person switched it off.
    const sid = (await s.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: w.id }))
      .body.sessionId;
    const seen = answer(s, "deny");
    await (await s.core.send("me", sid, "ask now")).done;
    expect(seen).toHaveLength(0);
    const added = (await eventsOf(s, sid)).filter((e) => e.type === "session.tools_added");
    expect(added).toHaveLength(1);
    expect(added[0]?.payload).toMatchObject({ by: "god" });
    expect(resultOf(s.provider.requests.at(-1))).toContain("fetch is on");
  });

  it("an action: God's yes lets that tool pass for the job", async () => {
    const g = godSays("allow");
    s = await startServer(
      asks({ kind: "action", name: "write_file", why: "to save the notes" }),
      {},
      { askAgent: g.askAgent },
    );
    const god0 = await god(s);
    const w = await worker(s, god0.id);
    const node = s.core.registry.get(w.id);
    const call = { callId: "c1", name: "write_file", input: { path: "a.txt", content: "x" } };
    await (await s.core.send("me", w.sid, "ask now")).done;
    expect(await s.core.broker.check(node as never, call, w.sid)).toEqual({ allow: true });
    expect(resultOf(s.provider.requests.at(-1))).toContain("for this job");
  });
});

describe("God has everything: keys, machines and tools", () => {
  it("God's tool set keeps every tool the person switched off for every agent", async () => {
    s = await startServer(asks({ kind: "tool", name: "fetch", why: "x" }));
    const { id, sid } = await god(s);
    await s.core.toolChoices.set("me", { off: ["fetch"], agents: {}, kits: { team: "off" } });
    const sid2 = (await s.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: id })).body
      .sessionId;
    await (await s.core.send("me", sid2, "hello")).done;
    const names = (s.provider.requests[0]?.tools ?? []).map((t) => t.name);
    expect(names).toContain("fetch");
    expect(names).toContain("create_agent");
    expect(sid).toBeTruthy();
  });

  it("a switch-off aimed at God himself still applies", async () => {
    s = await startServer(asks({ kind: "tool", name: "fetch", why: "x" }));
    const { id } = await god(s);
    await s.api("PUT", `/api/agents/${id}/tools`, { tools: { fetch: "off" } });
    const sid2 = (await s.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: id })).body
      .sessionId;
    await (await s.core.send("me", sid2, "hello")).done;
    expect((s.provider.requests[0]?.tools ?? []).map((t) => t.name)).not.toContain("fetch");
  });
});

describe("grant_permission: God gives on his own initiative", () => {
  const grantCall =
    (extra: Record<string, unknown> = {}) =>
    (req: CompletionRequest): FakeTurn => {
      const last = req.messages.at(-1);
      if (last?.parts.some((p) => p.type === "tool_result")) return { text: "done" };
      const said = last?.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("") ?? "";
      return said.startsWith("grant now")
        ? {
            toolCalls: [
              {
                name: "grant_permission",
                input: {
                  agent: "Helper",
                  kind: "credential",
                  name: "gitea_token",
                  why: "it pushes the fix",
                  ...extra,
                },
              },
            ],
          }
        : { text: "ok" };
    };

  it("gives a key, writes the event with God as the actor and the reason, and takes it back", async () => {
    s = await startServer(grantCall());
    const god0 = await god(s);
    const w = await worker(s, god0.id);
    await s.core.vault.put("me", { ...KEYED, allow: NOT_ALLOWED });
    const seen = answer(s, "deny");
    await (await s.core.send("me", god0.sid, "grant now")).done;
    // Nobody is asked: God's own decision.
    expect(seen).toHaveLength(0);
    let e = (await s.core.vault.view("me")).entries.find((x) => x.name === "gitea_token");
    expect(e?.allow.agents).toEqual([w.id]);
    const granted = (await eventsOf(s, god0.sid)).find((x) => x.type === "permission.granted");
    expect(granted).toMatchObject({ agentId: god0.id });
    expect(granted?.payload).toMatchObject({
      by: god0.id,
      byName: "God",
      agentId: w.id,
      agentName: "Helper",
      kind: "credential",
      name: "gitea_token",
      why: "it pushes the fix",
      action: "granted",
      via: "initiative",
    });
    await s.close();
    // Taking it back.
    s = await startServer(grantCall({ revoke: true }));
    const g2 = await god(s);
    const w2 = await worker(s, g2.id);
    await s.core.vault.put("me", { ...KEYED, allow: { ...NOT_ALLOWED, agents: [w2.id] } });
    await (await s.core.send("me", g2.sid, "grant now")).done;
    e = (await s.core.vault.view("me")).entries.find((x) => x.name === "gitea_token");
    expect(e?.allow.agents).toEqual([]);
    expect(
      (await eventsOf(s, g2.sid)).find((x) => x.type === "permission.granted")?.payload,
    ).toMatchObject({
      action: "revoked",
    });
  });

  it("a machine and a tool; an unknown agent or key is refused", async () => {
    s = await startServer(grantCall({ kind: "tool", name: "fetch" }));
    const god0 = await god(s);
    const w = await worker(s, god0.id);
    await s.api("PUT", `/api/agents/${w.id}/tools`, { tools: { fetch: "off" } });
    await (await s.core.send("me", god0.sid, "grant now")).done;
    const choice = await s.core.toolChoices.get("me");
    expect(choice.agents[w.id]?.fetch).toBe("on");
    await s.close();
    s = await startServer(grantCall({ agent: "Nobody" }));
    const g2 = await god(s);
    await worker(s, g2.id);
    await (await s.core.send("me", g2.sid, "grant now")).done;
    expect(resultOf(s.provider.requests.at(-1))).toContain('There is no agent "Nobody"');
    expect((await eventsOf(s, g2.sid)).some((x) => x.type === "permission.granted")).toBe(false);
  });

  it("only God has the tool", async () => {
    s = await startServer(asks({ kind: "tool", name: "fetch", why: "x" }));
    const god0 = await god(s);
    const w = await worker(s, god0.id);
    await (await s.core.send("me", god0.sid, "hello")).done;
    expect((s.provider.requests.at(-1)?.tools ?? []).map((t) => t.name)).toContain(
      "grant_permission",
    );
    await (await s.core.send("me", w.sid, "hello")).done;
    expect((s.provider.requests.at(-1)?.tools ?? []).map((t) => t.name)).not.toContain(
      "grant_permission",
    );
  });
});

describe("request_permission: every agent has it, and is told to use it", () => {
  it("is in the tools and the instructions of an agent, and God's instructions say how to grant", async () => {
    s = await startServer(asks({ kind: "tool", name: "fetch", why: "x" }));
    const { sid } = await god(s);
    await (await s.core.send("me", sid, "hello")).done;
    const req = s.provider.requests[0];
    expect((req?.tools ?? []).map((t) => t.name)).toContain("request_permission");
    expect(req?.system).toContain("call request_permission");
    expect(req?.system).toContain("God decides");
    expect(req?.system).toContain("## Granting to your agents");
  });
});

describe("a grant lasts for the whole task", () => {
  it("a turn that ends with a task open keeps the person's confirmations; closing the task ends them", async () => {
    s = await startServer(asks({ kind: "tool", name: "fetch", why: "x" }));
    const god0 = await god(s);
    const w = await worker(s, god0.id);
    const node = s.core.registry.get(w.id) as AgentRecord;
    const detail = { id: "critical-delete", action: "disk-format", target: "/dev/sdb" } as never;
    s.core.broker.grants.grant(w.sid, [detail]);
    const task = await s.core.tasks.open(node, w.sid, "format the disk");
    await (await s.core.send("me", w.sid, "hello")).done;
    expect(s.core.broker.grants.has(w.sid, detail)).toBe(true);
    await s.core.tasks.close(task, {
      outcome: "not_testable",
      justification: "nothing to test in this case",
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(s.core.broker.grants.has(w.sid, detail)).toBe(false);
  });
});
