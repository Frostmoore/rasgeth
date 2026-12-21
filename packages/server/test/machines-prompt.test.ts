// 3.19.1: every agent knows its machines from the start. The «Machines» section of the system prompt is built
// from the stored facts when a conversation begins, is byte-identical for the same facts, never changes inside
// a conversation, and leaves out what changes by the minute (that is node_list's). The machines kit is on from
// the start; the guide to Rasgeth is a built-in skill in the index.
import { hostname } from "node:os";
import type { AppMachine, NodesState } from "@redgiant/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { newIdentity } from "../src/nodes/channel.js";
import {
  describeFacts,
  factsOfHere,
  factsOfNode,
  factsOfSsh,
  machinesSection,
} from "../src/nodes/facts.js";
import { keepKitDefaults, startServer } from "./helpers.js";

keepKitDefaults();
type Server = Awaited<ReturnType<typeof startServer>>;
const open: Server[] = [];
afterEach(async () => {
  for (const s of open.splice(0)) await s.close().catch(() => {});
}, 60_000);

const startOf = async (s: Server, agentId: string) => {
  const sid = (await s.api<{ sessionId: string }>("POST", "/api/sessions", { agentId })).body
    .sessionId;
  await (await s.core.send("me", sid, "hello")).done;
  const started = (await s.core.store.list({ sessionId: sid, types: ["session.started"] }))[0];
  return {
    sid,
    system: (started?.payload as { system?: string } | undefined)?.system ?? "",
    toolsOff: (started?.payload as { toolsOff?: string[] } | undefined)?.toolsOff ?? [],
  };
};

const PC: AppMachine = {
  hostname: "RIG-PC",
  os: "Windows 10 Pro 22H2",
  cpu: "Ryzen 9",
  cores: 24,
  ramMb: 32768,
  ramFreeMb: 100,
  disks: [{ mount: "C:", totalGb: 476, freeGb: 1 }],
  addresses: [{ kind: "tailscale", address: "100.64.0.9" }],
};

describe("the Machines section is fixed per conversation (3.19.1)", () => {
  it("is in every new conversation, identical for the same facts; a change reaches only new ones", async () => {
    const s = await startServer([{ text: "OK" }, { text: "OK" }, { text: "OK" }, { text: "OK" }]);
    open.push(s);
    const made = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    expect(made.status).toBe(201);
    const god = { id: made.body.id };
    const a = await startOf(s, god.id);
    const b = await startOf(s, god.id);
    expect(a.system).toContain("## Machines");
    expect(a.system).toContain(`hostname ${hostname()}`);
    expect(a.system).toContain("This machine (where you run");
    expect(b.system).toBe(a.system);
    // The guide to Rasgeth is in the skills index; the machines tools are on from the start.
    expect(a.system).toMatch(/- rasgeth-guide: Where things are in Rasgeth/);
    for (const t of ["node_list", "node_run", "screen_look", "ssh_run"])
      expect(a.toolsOff, t).not.toContain(t);
    // The person pairs an app: new conversations know it, the ones that began before keep theirs.
    const dev = await s.core.devices.create("me", { name: "Rig PC", platform: "windows" });
    const id = newIdentity().identity;
    const r = await s.api(
      "POST",
      "/api/nodes/app",
      { publicKey: id.raw.toString("base64"), platform: "windows", abilities: ["exec", "screen"] },
      dev.token,
    );
    expect(r.status).toBe(200);
    const c = await startOf(s, god.id);
    expect(c.system).not.toBe(a.system);
    expect(c.system).toContain('- "Rig PC" (app on Windows)');
    expect(c.system).toContain('node_run node="Rig PC"');
    expect(c.system).toContain("screen_look");
    // Conversation A goes on with the system it began with (the log's, never rebuilt).
    await (await s.core.send("me", a.sid, "again")).done;
    const starts = await s.core.store.list({ sessionId: a.sid, types: ["session.started"] });
    expect(starts).toHaveLength(1);
    const state = (await s.api<NodesState>("GET", "/api/nodes")).body;
    expect(state.tree.machine?.hostname).toBe(hostname());
  }, 120_000);
});

describe("the facts and their words (3.19.1)", () => {
  const app = factsOfNode({
    name: "Rig PC",
    fingerprint: "SHA256:abcd",
    online: false,
    view: {
      fingerprint: "SHA256:abcd",
      name: "Rig PC",
      relation: "child",
      status: "offline",
      lastSeen: "2026-12-21T10:03:00.000Z",
      machine: PC,
      app: { deviceId: "d", platform: "windows", abilities: ["exec", "fs", "screen"] },
      grants: [],
      children: [],
    },
  });
  const ssh = factsOfSsh({
    id: "m1",
    name: "nas",
    host: "192.168.1.20",
    port: 22,
    user: "root",
    auth: "key",
    folder: "/srv",
    access: { everyone: true, agents: [], projects: [] },
    createdAt: "",
    updatedAt: "",
  } as never);
  const here = factsOfHere("severino", { ...PC, hostname: "severino", os: "Linux 6.8" });

  it("the prompt section has no live values and does not depend on online or last seen", () => {
    const one = machinesSection(here, [app, ssh]);
    const live = machinesSection(here, [
      {
        ...app,
        online: true,
        lastSeen: "2030-01-01T00:00:00.000Z",
        machine: { ...PC, ramFreeMb: 5, disks: [{ mount: "C:", totalGb: 476, freeGb: 400 }] },
      },
      ssh,
    ]);
    expect(live).toBe(one);
    expect(one).not.toMatch(/\bfree\)|last seen:|battery/i);
    expect(one).toContain(
      'This machine (where you run, "severino"): hostname severino; OS Linux 6.8',
    );
    expect(one).toContain('- "Rig PC" (app on Windows): hostname RIG-PC; OS Windows 10 Pro 22H2');
    expect(one).toContain("addresses Tailscale 100.64.0.9");
    expect(one).toContain("can: commands, files, the screen");
    expect(one).toContain('- "nas" (SSH machine): root@192.168.1.20; working folder /srv');
    expect(one).toContain('Use: ssh_run machine="nas"');
    expect(machinesSection(undefined, [])).toBe("");
  });

  it("node_list's block carries the live values and first line kept", () => {
    const text = describeFacts(app, "- Rig PC: offline; app on Windows: commands, files, screen");
    expect(text).toContain("RAM 32 GB (100 MB free)");
    expect(text).toContain("C: 476 GB (1 free)");
    expect(text.split("\n")[0]).toBe("- Rig PC: offline; app on Windows: commands, files, screen");
  });
});
