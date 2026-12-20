// 3.19, phase 0: RGCompanion as a node. The app pairs with its device's token (no code), dials
// `/nodes` in link mode with the key it registered and answers the same signed envelopes as any
// node: `exec`, `fs`, `screen`. Here a fake app, written in Node with the server's own channel
// code as a dialler, plays the app (it also documents the envelope format the Dart side must
// speak). Tools round-trip against it; revoking the device unpairs it.
import type { ToolContext } from "@redgiant/agent";
import type { AppNodeAnswer, NodesState, NodeView } from "@redgiant/protocol";
import { afterEach, describe, expect, it } from "vitest";
import {
  channelUrl,
  dialNode,
  newIdentity,
  type SecureLink,
  signWith,
} from "../src/nodes/channel.js";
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
      ts: Date.now(),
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
