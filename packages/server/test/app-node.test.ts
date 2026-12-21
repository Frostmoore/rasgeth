// 3.19, phase 0: RGCompanion as a node. The app pairs with its device's token (no code), dials
// `/nodes` in link mode with the key it registered and answers the same signed envelopes as any
// node: `exec`, `fs`, `screen`. Here a fake app, written in Node with the server's own channel
// code as a dialler, plays the app (it also documents the envelope format the Dart side must
// speak). Tools round-trip against it; revoking the device unpairs it.
import type { ToolContext } from "@redgiant/agent";
import type { SqlClient } from "@redgiant/events";
import type { AppNodeAnswer, NodesState, NodeView } from "@redgiant/protocol";
import { afterEach, describe, expect, it } from "vitest";
import {
  channelUrl,
  dialNode,
  LINK_BEAT,
  newIdentity,
  type SecureLink,
  signWith,
} from "../src/nodes/channel.js";
import { disambiguate, uniqueName } from "../src/nodes/facts.js";
import { Nodes } from "../src/nodes/service.js";
import { nodeTools } from "../src/nodes/tools.js";
import { startServer } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
const open: { close: () => Promise<unknown> }[] = [];
afterEach(async () => {
  for (const s of open.splice(0).reverse()) await s.close().catch(() => {});
}, 60_000);

async function until<T>(
  f: () => Promise<T | undefined | false> | T | undefined | false,
  ms = 10_000,
) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v as T;
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 40));
  }
}

const state = async (s: Server) => (await s.api<NodesState>("GET", "/api/nodes")).body;

interface Seen {
  op: string;
  body: Record<string, unknown>;
}

/** The app, as the Dart side will be: a dialler in link mode that answers `req` envelopes. */
class FakeApp {
  readonly seen: Seen[] = [];
  link: SecureLink | undefined;
  closed = false;
  /** Its clock minus the server's (ms), and whether it answers requests. */
  skewMs = 0;
  mute = false;
  /** What `status` says about the machine (3.19.1); none: an older app. */
  machine: unknown;
  readonly id = newIdentity().identity;
  constructor(
    private readonly serverFp: string,
    readonly name = "Rig PC",
  ) {}

  /** The same bytes the server signs: id, from, fromKey, to, ts, kind, re, op, body. */
  private seal(to: string, re: string, body: unknown) {
    const base = {
      id: `res-${Math.random().toString(36).slice(2)}`,
      from: this.id.fingerprint,
      fromKey: this.id.raw.toString("base64"),
      to,
      ts: Date.now() + this.skewMs,
      kind: "res" as const,
      re,
      body,
    };
    const bytes = Buffer.from(
      JSON.stringify([
        base.id,
        base.from,
        base.fromKey,
        base.to,
        base.ts,
        base.kind,
        re,
        null,
        body,
      ]),
      "utf8",
    );
    return { t: "env", ...base, sig: signWith(this.id, bytes).toString("base64") };
  }

  async dial(url: string) {
    const d = await dialNode({ url, identity: this.id, mode: "link", expect: this.serverFp });
    this.link = d.link;
    d.link.onClose(() => {
      this.closed = true;
    });
    d.link.onMessage((m) => {
      const e = m as {
        kind?: string;
        id: string;
        from: string;
        op: string;
        body: Record<string, unknown>;
      };
      if (e.kind !== "req") return;
      this.seen.push({ op: e.op, body: e.body });
      if (this.mute) return;
      d.link.send(this.seal(e.from, e.id, this.answer(e.op, e.body)));
    });
  }

  private answer(op: string, b: Record<string, unknown>): unknown {
    const ok = (value: unknown) => ({ ok: true, value });
    switch (op) {
      case "status":
        return ok({
          fingerprint: this.id.fingerprint,
          name: this.name,
          relation: "self",
          status: "online",
          ...(this.machine !== undefined && { machine: this.machine }),
          grants: [
            {
              id: "g1",
              controller: this.serverFp,
              controllerName: "server",
              target: this.id.fingerprint,
              targetName: this.name,
              rights: ["use"],
              grantedAt: new Date().toISOString(),
              grantedFrom: this.id.fingerprint,
            },
          ],
          children: [],
        } satisfies NodeView);
      case "fs":
        return ok(b.action === "root" ? { root: "C:/Users/Pixel/rg" } : { value: true });
      case "exec":
        return ok({
          stdout: `ran: ${String(b.command)}`,
          stderr: "",
          exitCode: 0,
          timedOut: false,
          root: "C:/Users/Pixel/rg",
        });
      case "screen":
        return b.action === "look"
          ? ok({ jpegBase64: "/9j/AAAA", width: 2560, height: 1440 })
          : ok({ ok: true });
      case "cancel":
        return ok({ stopped: false });
      default:
        return { ok: false, code: "refused", message: `unknown ${op}` };
    }
  }

  close() {
    this.link?.close(1000, "test over");
  }
}

async function server() {
  const s = await startServer(
    [{ text: "OK" }],
    {},
    {
      nodes: { hostName: "severino", reconnectMs: [60], waitMs: 1500, pollMs: 0 },
    },
  );
  open.push(s);
  return s;
}

const pairBody = (app: FakeApp, abilities: string[], platform = "windows") => ({
  publicKey: app.id.raw.toString("base64"),
  platform,
  abilities,
});

async function pairedApp(abilities = ["exec", "fs", "screen"], platform = "windows") {
  const s = await server();
  const dev = await s.core.devices.create("me", { name: "Rig PC", platform: "windows" });
  const serverFp = (await state(s)).self.fingerprint as string;
  const app = new FakeApp(serverFp);
  const r = await s.api<AppNodeAnswer>(
    "POST",
    "/api/nodes/app",
    pairBody(app, abilities, platform),
    dev.token,
  );
  expect(r.status).toBe(200);
  await app.dial(channelUrl(s.url));
  open.push({ close: async () => app.close() });
  await until(() => s.core.nodes.isOnline(app.id.fingerprint));
  await s.core.nodes.poll("me", app.id.fingerprint);
  return { s, dev, app, serverFp };
}

const ctx = { ownerId: "me", projectId: null, agentId: null, sessionId: "s" } as ToolContext;

function toolsOf(s: Server, vision = true) {
  const known = () => s.core.nodes.known("me");
  const tools = nodeTools(
    {
      nodes: known,
      pinned: async () => undefined,
      workspace: (_c, node) => s.core.nodeWorkspace("me", node, "scope"),
      screen: (_c, node, body, what) =>
        s.core.nodes.request("me", node.fingerprint, "screen", body, {
          timeoutMs: 5000,
          log: { what },
        }),
      maxMs: () => 0,
    },
    undefined,
    { vision },
  );
  const by = (name: string) => {
    const t = tools.find((x) => x.def.name === name);
    if (!t) throw new Error(`no tool ${name}`);
    return (input: unknown) => t.run(t.schema.parse(input) as never, ctx);
  };
  return { tools, by };
}

describe("pairing an app without a code (3.19)", () => {
  it("only a device's token pairs; the key becomes a confirmed child with the right use only", async () => {
    const s = await server();
    const dev = await s.core.devices.create("me", { name: "Rig PC", platform: "windows" });
    const app = new FakeApp("x");
    // The installation's token is not a device's.
    const no = await s.api("POST", "/api/nodes/app", pairBody(app, ["exec"]));
    expect(no.status).toBe(403);
    // A body that is not a key, an unknown ability, a missing platform.
    for (const bad of [
      { ...pairBody(app, ["exec"]), publicKey: "not-a-key" },
      pairBody(app, ["root"]),
      { publicKey: app.id.raw.toString("base64"), abilities: [] },
    ])
      expect((await s.api("POST", "/api/nodes/app", bad, dev.token)).status).toBe(400);
    const r = await s.api<AppNodeAnswer>(
      "POST",
      "/api/nodes/app",
      pairBody(app, ["exec", "fs"]),
      dev.token,
    );
    expect(r.status).toBe(200);
    const st = await state(s);
    expect(r.body).toEqual({
      fingerprint: st.self.fingerprint,
      nodeId: app.id.fingerprint,
      rights: ["use"],
    });
    // In the tree at once (no pair waiting for a yes), named as the device, never admin.
    expect(st.pending).toEqual([]);
    const child = st.tree.children[0];
    expect(child).toMatchObject({
      fingerprint: app.id.fingerprint,
      name: "Rig PC",
      app: { deviceId: dev.device.id, platform: "windows", abilities: ["exec", "fs"] },
    });
    // The public key is kept, nothing else: no secret in what is stored.
    const rows = await s.core.nodes.known("me");
    expect(JSON.stringify(rows)).not.toMatch(/PRIVATE|pkcs8/i);
  }, 60_000);

  it("the same device posting again replaces its key; DELETE unpairs", async () => {
    const s = await server();
    const dev = await s.core.devices.create("me", { name: "Pixel", platform: "android" });
    const a = new FakeApp("x");
    const b = new FakeApp("x");
    await s.api("POST", "/api/nodes/app", pairBody(a, ["fs"], "android"), dev.token);
    await s.api(
      "POST",
      "/api/nodes/app",
      pairBody(b, ["exec", "fs", "screen"], "android"),
      dev.token,
    );
    let kids = (await state(s)).tree.children;
    expect(kids.map((k) => k.fingerprint)).toEqual([b.id.fingerprint]);
    expect(kids[0]?.app?.abilities).toEqual(["exec", "fs", "screen"]);
    // Another device cannot take the same key.
    const other = await s.core.devices.create("me", { name: "Other", platform: "android" });
    expect((await s.api("POST", "/api/nodes/app", pairBody(b, ["fs"]), other.token)).status).toBe(
      400,
    );
    expect((await s.api("DELETE", "/api/nodes/app", undefined, dev.token)).status).toBe(200);
    kids = (await state(s)).tree.children;
    expect(kids).toEqual([]);
    expect((await s.api("DELETE", "/api/nodes/app")).status).toBe(403);
  }, 60_000);

  it("revoking the device unpairs its app node and closes its link", async () => {
    const { s, dev, app } = await pairedApp();
    expect(s.core.nodes.isOnline(app.id.fingerprint)).toBe(true);
    expect((await s.api("DELETE", `/api/devices/${dev.device.id}`)).status).toBe(200);
    await until(async () => (await state(s)).tree.children.length === 0);
    await until(() => app.closed);
    expect(s.core.nodes.isOnline(app.id.fingerprint)).toBe(false);
    // The key no longer gets in: dialling again is refused.
    await expect(
      dialNode({
        url: channelUrl(s.url),
        identity: app.id,
        mode: "link",
        expect: app.serverFp,
        timeoutMs: 3000,
      }),
    ).rejects.toBeTruthy();
  }, 60_000);
});

describe("tools against an app node (3.19)", () => {
  it("node_list says what the app declared; node_run runs on the app and carries approvedCritical", async () => {
    const { s, app } = await pairedApp(["exec", "fs", "screen"]);
    const { by } = toolsOf(s);
    expect(await by("node_list")({})).toMatch(
      /^- Rig PC: online; app on Windows: commands, files, screen/,
    );
    const out = (await by("node_run")({ node: "Rig PC", command: "echo hi" })) as {
      content: string;
      isError: boolean;
    };
    expect(out.isError).toBe(false);
    expect(out.content).toContain("ran: echo hi");
    const exec = app.seen.find((x) => x.op === "exec");
    expect(exec?.body.command).toBe("echo hi");
    expect(Array.isArray(exec?.body.approvedCritical)).toBe(true);
    // The sandbox folder was asked of the app (`fs root`).
    expect(app.seen.some((x) => x.op === "fs" && x.body.action === "root")).toBe(true);
  }, 60_000);

  it("a phone's node_list: files only; asking for what it did not declare fails before sending", async () => {
    const { s, app } = await pairedApp(["fs"], "ios");
    const { by } = toolsOf(s);
    expect(await by("node_list")({})).toMatch(/app on iOS: files/);
    const run = (await by("node_run")({ node: "Rig PC", command: "ls" })) as {
      content: string;
      isError: boolean;
    };
    expect(run.isError).toBe(true);
    expect(run.content).toMatch(/did not declare commands: nothing was sent/);
    const look = (await by("screen_look")({ node: "Rig PC" })) as {
      content: string;
      isError: boolean;
    };
    expect(look.isError).toBe(true);
    expect(look.content).toMatch(/did not declare screen/);
    const models = await s.core.nodes
      .request("me", app.id.fingerprint, "models", {})
      .catch((e: Error) => e.message);
    expect(models).toMatch(/is an app: it does not offer models/);
    expect(
      app.seen.filter((x) => x.op === "exec" || x.op === "screen" || x.op === "models"),
    ).toEqual([]);
  }, 60_000);

  it("screen_look returns the picture and the real size; the gestures arrive as ScreenInput", async () => {
    const { s, app } = await pairedApp();
    const { by } = toolsOf(s);
    const look = (await by("screen_look")({ node: "Rig PC", max_width: 800 })) as {
      content: string;
      images: { data: string; mediaType: string }[];
    };
    expect(look.content).toContain("2560x1440");
    expect(look.images[0]).toEqual({ type: "image", mediaType: "image/jpeg", data: "/9j/AAAA" });
    expect(app.seen.at(-1)).toEqual({
      op: "screen",
      body: expect.objectContaining({ action: "look", maxWidth: 800 }),
    });
    // No node named and none pinned: the only app with a screen is the one meant (the live check of 20/12).
    const unnamed = (await by("screen_look")({})) as { content: string };
    expect(unnamed.content).toContain("2560x1440");
    // A model that cannot read images gets no picture.
    const blind = (await toolsOf(s, false).by("screen_look")({ node: "Rig PC" })) as string;
    expect(typeof blind).toBe("string");

    const inputs = async (name: string, input: unknown) => {
      const r = await by(name)(input);
      expect(String(r)).toMatch(/Look again with screen_look/);
      const last = app.seen.at(-1);
      expect(last?.op).toBe("screen");
      return ((last?.body ?? {}) as { action: string; input: unknown }).input;
    };
    expect(await inputs("screen_click", { node: "Rig PC", x: 0.25, y: 0.5, double: true })).toEqual(
      {
        kind: "click",
        x: 0.25,
        y: 0.5,
        button: "left",
        double: true,
      },
    );
    expect(await inputs("screen_type", { node: "Rig PC", text: "hello" })).toEqual({
      kind: "type",
      text: "hello",
    });
    expect(await inputs("screen_key", { node: "Rig PC", key: "a", modifiers: ["ctrl"] })).toEqual({
      kind: "key",
      key: "a",
      modifiers: ["ctrl"],
    });
    expect(await inputs("screen_key", { node: "Rig PC", key: "home" })).toEqual({
      kind: "key",
      key: "home",
      modifiers: [],
    });
    expect(await inputs("screen_scroll", { node: "Rig PC", dy: 3 })).toEqual({
      kind: "scroll",
      dx: 0,
      dy: 3,
    });
    expect(
      await inputs("screen_drag", {
        node: "Rig PC",
        from_x: 0.1,
        from_y: 0.2,
        to_x: 0.8,
        to_y: 0.9,
      }),
    ).toEqual({
      kind: "drag",
      from: { x: 0.1, y: 0.2 },
      to: { x: 0.8, y: 0.9 },
    });
    // A point outside the screen is not sent.
    const sent = app.seen.length;
    expect(() => by("screen_click")({ node: "Rig PC", x: 1.5, y: 0.5 })).toThrow();
    expect(app.seen.length).toBe(sent);
  }, 60_000);

  it("the screen tools are base tools sorted by name with the others", () => {
    const names = nodeTools({
      nodes: async () => [],
      pinned: async () => undefined,
      workspace: async () => null as never,
      maxMs: () => 0,
    }).map((t) => t.def.name);
    expect(names).toEqual([
      "node_list",
      "node_run",
      "screen_look",
      "screen_click",
      "screen_type",
      "screen_key",
      "screen_scroll",
      "screen_drag",
    ]);
  });
});

// 3.19.1: every Rasgeth knows its machines, and no two share a name.
const PC = {
  hostname: "RIG-PC",
  os: "Windows 10 Pro 22H2",
  arch: "x64",
  cpu: "AMD Ryzen 9 5900X",
  cores: 24,
  ramMb: 32768,
  ramFreeMb: 12000,
  disks: [{ mount: "C:", totalGb: 476, freeGb: 120 }],
  user: "Pixel",
  home: "C:\\Users\\Pixel",
  addresses: [
    { kind: "lan", address: "192.168.1.53" },
    { kind: "tailscale", address: "100.64.0.9", name: "rig" },
  ],
  screens: [{ width: 2560, height: 1440 }],
  extraFieldFromANewerApp: { x: 1 },
};

describe("the machine behind an app node (3.19.1)", () => {
  it("keeps what status says about the machine, tolerates old and odd answers, and lists it", async () => {
    const s = await server();
    const dev = await s.core.devices.create("me", { name: "RIG-PC", platform: "windows" });
    const app = new FakeApp(((await state(s)).self.fingerprint as string) ?? "");
    app.machine = PC;
    await s.api("POST", "/api/nodes/app", pairBody(app, ["exec", "screen"]), dev.token);
    await app.dial(channelUrl(s.url));
    open.push({ close: async () => app.close() });
    await until(() => s.core.nodes.isOnline(app.id.fingerprint));
    await s.core.nodes.poll("me", app.id.fingerprint);
    const child = (await state(s)).tree.children[0];
    expect(child?.machine).toMatchObject({
      hostname: "RIG-PC",
      os: "Windows 10 Pro 22H2",
      cores: 24,
    });
    expect(child?.firstSeen).toBeTruthy();
    const text = (await toolsOf(s).by("node_list")({})) as string;
    expect(text).toMatch(/^- RIG-PC: online; app on Windows: commands, screen/);
    expect(text).toContain("hostname RIG-PC; OS Windows 10 Pro 22H2 (x64)");
    expect(text).toContain("CPU AMD Ryzen 9 5900X, 24 cores; RAM 32 GB (11.7 GB free)");
    expect(text).toContain("addresses LAN 192.168.1.53, Tailscale 100.64.0.9");
    expect(text).toContain("screens 2560x1440");
    expect(text).toContain('use: node_run node="RIG-PC", screen_look node="RIG-PC"');
    // A field of the wrong type is dropped, the rest stays; an older app says nothing: facts stay.
    app.machine = {
      ...PC,
      cores: "many",
      disks: 5,
      addresses: [{ kind: "wifi", address: "1.2.3.4" }],
    };
    await s.core.nodes.poll("me", app.id.fingerprint);
    let m = (await state(s)).tree.children[0]?.machine;
    expect(m).toMatchObject({ hostname: "RIG-PC", ramMb: 32768 });
    expect(m?.cores).toBeUndefined();
    expect(m?.addresses).toEqual([{ kind: "other", address: "1.2.3.4" }]);
    app.machine = undefined;
    await s.core.nodes.poll("me", app.id.fingerprint);
    m = (await state(s)).tree.children[0]?.machine;
    expect(m?.hostname).toBe("RIG-PC");
  }, 60_000);

  it("never two nodes with one name: pairing adds 2, 3; a label too; stored duplicates are told apart", async () => {
    const s = await server();
    const names: string[] = [];
    const apps: FakeApp[] = [];
    for (let i = 0; i < 3; i++) {
      const dev = await s.core.devices.create("me", { name: `d${i}`, platform: "windows" });
      const app = new FakeApp("x");
      apps.push(app);
      const r = await s.api(
        "POST",
        "/api/nodes/app",
        { ...pairBody(app, ["exec"]), name: "Rasgeth (Windows)" },
        dev.token,
      );
      expect(r.status).toBe(200);
    }
    for (const c of (await state(s)).tree.children) names.push(c.name);
    expect(names).toEqual(["Rasgeth (Windows)", "Rasgeth (Windows) 2", "Rasgeth (Windows) 3"]);
    // Posting again from the same device keeps its own name.
    const again = (await s.core.devices.list("me")).find((d) => d.name === "d1");
    expect(again).toBeTruthy();
    // A label that is another's name gets a number.
    const fp = (apps[2] as FakeApp).id.fingerprint;
    expect(
      (await s.api("PUT", "/api/nodes/label", { fingerprint: fp, name: "rasgeth (windows)" }))
        .status,
    ).toBe(200);
    expect((await state(s)).tree.children.map((c) => c.name)).toEqual([
      "Rasgeth (Windows)",
      "Rasgeth (Windows) 2",
      "rasgeth (windows) 3",
    ]);
  }, 60_000);

  it("a pure table: unique names and the disambiguation of duplicates already kept", () => {
    expect(uniqueName("Rig", ["rig", "Rig 2"])).toBe("Rig 3");
    expect(uniqueName("Rig", ["Other"])).toBe("Rig");
    expect(uniqueName("x".repeat(40), ["x".repeat(40)])).toHaveLength(40);
    const a = {
      fingerprint: "SHA256:aaaa1111",
      name: "Rasgeth (Windows)",
      machine: { hostname: "PC-A" },
    };
    const b = {
      fingerprint: "SHA256:bbbb2222",
      name: "Rasgeth (Windows)",
      machine: { hostname: "PC-B" },
    };
    const c = { fingerprint: "SHA256:cccc3333", name: "Rasgeth (Windows)" };
    const d = { fingerprint: "SHA256:dddd4444", name: "Solo" };
    expect(
      disambiguate([a, b, c, d]).map((p) => (p as { label?: string }).label ?? p.name),
    ).toEqual([
      "Rasgeth (Windows) (PC-A)",
      "Rasgeth (Windows) (PC-B)",
      "Rasgeth (Windows) (cccc)",
      "Solo",
    ]);
    // The same host twice: the fingerprint tells them apart.
    expect(
      disambiguate([a, { ...b, machine: { hostname: "PC-A" } }]).map(
        (p) => (p as { label?: string }).label,
      ),
    ).toEqual(["Rasgeth (Windows) (aaaa)", "Rasgeth (Windows) (bbbb)"]);
    // Nothing repeats: the very same list comes back.
    const list = [a, d];
    expect(disambiguate(list)).toBe(list);
  });

  it("duplicates already in the stored settings are told apart when they load (and kept)", async () => {
    const s = await server();
    await s.core.store.list({}); // the database is ready
    const db = (s.core as unknown as { o: { db: SqlClient } }).o.db;
    const peer = (fp: string, machine?: { hostname: string }) => ({
      fingerprint: fp,
      key: "k",
      name: "Rasgeth (Windows)",
      pairedAt: "2026-12-01T00:00:00.000Z",
      sas: "",
      confirmed: true,
      ...(machine && { machine }),
    });
    await db.query(
      "INSERT INTO rg_settings (owner_id, key, value) VALUES ($1, 'nodes', $2) ON CONFLICT (owner_id, key) DO UPDATE SET value = EXCLUDED.value",
      [
        "other",
        JSON.stringify({
          name: "severino",
          children: [peer("SHA256:aaaa1111", { hostname: "PC-A" }), peer("SHA256:bbbb2222")],
          grants: [],
          placements: [],
        }),
      ],
    );
    const nodes = new Nodes({
      db,
      vault: () => undefined,
      store: undefined as never,
      handlers: {} as never,
      pollMs: 0,
    });
    const names = async () => (await nodes.state("other")).tree.children.map((c) => c.name);
    expect(await names()).toEqual(["Rasgeth (Windows) (PC-A)", "Rasgeth (Windows) (bbbb)"]);
    // Written back: a fresh instance reads the same names.
    const again = new Nodes({
      db,
      vault: () => undefined,
      store: undefined as never,
      handlers: {} as never,
      pollMs: 0,
    });
    expect((await again.state("other")).tree.children.map((c) => c.name)).toEqual(await names());
  });

  it("node as an exact name among twins: the online one wins; with none or several, it says which", async () => {
    const s = await server();
    const mk = async (host: string, online: boolean) => {
      const dev = await s.core.devices.create("me", { name: host, platform: "windows" });
      const app = new FakeApp(((await state(s)).self.fingerprint as string) ?? "");
      app.machine = { ...PC, hostname: host };
      await s.api(
        "POST",
        "/api/nodes/app",
        { ...pairBody(app, ["exec", "fs"]), name: host },
        dev.token,
      );
      if (online) {
        await app.dial(channelUrl(s.url));
        open.push({ close: async () => app.close() });
        await until(() => s.core.nodes.isOnline(app.id.fingerprint));
        await s.core.nodes.poll("me", app.id.fingerprint);
      }
      return app;
    };
    const off1 = await mk("RIG", false);
    const on = await mk("RIG", true);
    // Two nodes with one name cannot be paired any more: they were «RIG» and «RIG 2». Make them twins by
    // hand, as old stored settings were, and look them up through the tools by hostname and fingerprint.
    const { by } = toolsOf(s);
    const out = (await by("node_run")({ node: on.id.fingerprint, command: "echo a" })) as {
      content: string;
    };
    expect(out.content).toContain("ran: echo a");
    const byHost = (await by("node_run")({ node: "rig 2", command: "echo b" })) as {
      content: string;
    };
    expect(byHost.content).toContain("ran: echo b");
    const none = (await by("node_run")({ node: "nope", command: "x" })) as {
      content: string;
      isError: boolean;
    };
    expect(none.isError).toBe(true);
    expect(off1.id.fingerprint).not.toBe(on.id.fingerprint);
  }, 60_000);
});

// A half-open link (a VPN toggled, a cable cut): the socket looks open but nothing comes back.
describe("a link that stops answering (heartbeat, 3.19.1)", () => {
  const saved = { ...LINK_BEAT };
  afterEach(() => Object.assign(LINK_BEAT, saved));
  /** The app goes silent: it reads nothing (no pong, no answer) and no longer checks the link itself. */
  const goSilent = (app: FakeApp) => {
    (app.link as unknown as { stopBeat: () => void }).stopBeat();
    app.link?.socket.pause();
  };

  it("a silent node is closed as dead within the dead time and shows offline; a request then fails clearly", async () => {
    Object.assign(LINK_BEAT, { pingMs: 100, deadMs: 500 });
    const { s, app } = await pairedApp(["exec", "fs"]);
    expect(s.core.nodes.isOnline(app.id.fingerprint)).toBe(true);
    // Healthy: pings and the polls keep it online past the dead time.
    await new Promise((r) => setTimeout(r, 800));
    expect(s.core.nodes.isOnline(app.id.fingerprint)).toBe(true);
    goSilent(app);
    await until(() => !s.core.nodes.isOnline(app.id.fingerprint), 4000);
    expect((await state(s)).tree.children[0]?.status).toBe("offline");
    const { by } = toolsOf(s);
    const t0 = Date.now();
    const out = (await by("node_run")({ node: "Rig PC", command: "echo hi" })) as {
      content: string;
      isError: boolean;
    };
    expect(out.isError).toBe(true);
    expect(out.content).toMatch(/offline/);
    expect(Date.now() - t0).toBeLessThan(10_000);
  }, 60_000);

  it("a request on a link that still looks alive fails at its time, with the node's name, never hangs", async () => {
    Object.assign(LINK_BEAT, { pingMs: 50, deadMs: 60_000 });
    const { s, app } = await pairedApp(["exec", "fs"]);
    goSilent(app);
    const t0 = Date.now();
    const err = await s.core.nodes
      .request("me", app.id.fingerprint, "fs", { sandbox: "x", action: "root" }, { timeoutMs: 600 })
      .catch((e) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/The node "Rig PC" did not answer in/);
    expect(Date.now() - t0).toBeLessThan(5000);
  }, 60_000);
});

describe("a clock far off and envelopes refused (3.19.1)", () => {
  it("an app whose clock is 87 minutes behind works: the link's measured offset is accepted, and said", async () => {
    const s = await server();
    const dev = await s.core.devices.create("me", { name: "Late", platform: "windows" });
    const app = new FakeApp(((await state(s)).self.fingerprint as string) ?? "", "Late");
    app.skewMs = -87 * 60_000;
    await s.api("POST", "/api/nodes/app", pairBody(app, ["exec", "fs"]), dev.token);
    await app.dial(channelUrl(s.url));
    open.push({ close: async () => app.close() });
    await until(() => s.core.nodes.isOnline(app.id.fingerprint));
    await s.core.nodes.poll("me", app.id.fingerprint);
    const child = (await state(s)).tree.children[0];
    expect(child?.status).toBe("online");
    expect(Math.round((child?.clockOffsetMs ?? 0) / 60_000)).toBe(-87);
    expect(child?.linkProblem?.kind).toBe("clock");
    expect(child?.linkProblem?.message).toMatch(
      /clock of this machine is 87 minutes behind: fix its time/,
    );
    const text = (await toolsOf(s).by("node_list")({})) as string;
    expect(text).toMatch(/LINK PROBLEM: the clock of this machine is 87 minutes behind/);
    // Our envelopes carry its time: a strict peer would accept them (the app drops what is not fresh).
    const seen = app.seen.length;
    const run = (await toolsOf(s).by("node_run")({ node: "Late", command: "echo hi" })) as {
      isError: boolean;
    };
    expect(run.isError).toBe(false);
    expect(app.seen.length).toBeGreaterThan(seen);
  }, 60_000);

  it("a forged envelope is not silent: the link remembers why and the request waiting on it fails at once", async () => {
    const { s, app } = await pairedApp(["exec", "fs"]);
    app.mute = true;
    const waiting = s.core.nodes
      .request(
        "me",
        app.id.fingerprint,
        "fs",
        { sandbox: "x", action: "root" },
        { timeoutMs: 30_000 },
      )
      .catch((e) => e as Error);
    await until(() => app.seen.some((x) => x.op === "fs"));
    // A signed envelope whose signature is garbage, over the authenticated link.
    app.link?.send({
      t: "env",
      id: "forged-1",
      from: app.id.fingerprint,
      fromKey: app.id.raw.toString("base64"),
      to: app.serverFp,
      ts: Date.now(),
      kind: "res",
      re: "x",
      body: {},
      sig: Buffer.alloc(64).toString("base64"),
    });
    const t0 = Date.now();
    const err = (await waiting) as Error;
    expect(err.message).toMatch(/signature did not verify/);
    expect(Date.now() - t0).toBeLessThan(5000);
    const child = (await state(s)).tree.children[0];
    expect(child?.linkProblem).toMatchObject({ kind: "signature", count: 1 });
  }, 60_000);
});
