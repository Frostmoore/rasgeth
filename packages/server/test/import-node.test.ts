// Claude Code's conversations from another machine paired as a node (I.6, the last source): the node packs
// only transcripts, notes and `.claude.json` of its own home (never a key, never a link) for a machine that
// manages it, in pieces; this side opens the copy as an archive. Two real servers in this process.
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type ClaudeNodeChoice,
  claudeNodes,
  type ImportRecord,
  type Job,
  type NodesState,
  type PairCode,
  type PendingPair,
} from "@redgiant/protocol";
import { HostSandboxProvider, type SandboxProvider } from "@redgiant/sandbox";
import { afterEach, describe, expect, it } from "vitest";
import { Importer } from "../src/import.js";
import { claudeSlug } from "../src/import-projects.js";
import { LocalEmbedServers } from "../src/knowledge/local-embed.js";
import { KnowledgeService } from "../src/knowledge/service.js";
import { SESSION_A, SESSION_B } from "./claude-code-samples.js";
import { startServer } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0).reverse()) await c().catch(() => {});
}, 60_000);

async function until<T>(f: () => Promise<T | undefined | false> | T | undefined | false) {
  const end = Date.now() + 10_000;
  for (;;) {
    const v = await f();
    if (v) return v as T;
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 40));
  }
}

const container: SandboxProvider = {
  kind: "docker",
  create: (spec) => new HostSandboxProvider().create(spec),
};

/** The node's fake home: two conversations, a project away with Claude's notes, a link and a key. */
async function nodeHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), "rg-nodehome-"));
  cleanup.push(() => rm(home, { recursive: true, force: true }));
  const site = "/nonexistent-disk/ana/site";
  const shop = "/nonexistent-disk/ana/old-shop";
  const put = async (rel: string, text: string) => {
    await mkdir(join(home, rel, ".."), { recursive: true });
    await writeFile(join(home, rel), text);
  };
  await put(`.claude/projects/${claudeSlug(site)}/aaa.jsonl`, SESSION_A);
  await put(`.claude/projects/${claudeSlug(site)}/bbb.jsonl`, SESSION_B);
  await put(`.claude/projects/${claudeSlug(shop)}/memory/MEMORY.md`, "The shop sold teapots.\n");
  const where = JSON.stringify({
    type: "user",
    cwd: shop,
    timestamp: "2026-09-01T10:00:00.000Z",
    message: { role: "user", content: "Where did the shop go?" },
  });
  await put(`.claude/projects/${claudeSlug(shop)}/ccc.jsonl`, `${where}\n`);
  // A name over 100 bytes travels as a pax header.
  await put(`.claude/projects/${"-long".repeat(30)}/ddd.jsonl`, SESSION_B);
  // The real file also holds MCP servers with their keys and the account: only the project paths travel.
  await put(
    ".claude.json",
    JSON.stringify({
      projects: { [site]: { mcpServers: { db: { env: { DB_PASSWORD: "SECRETKEYDATA" } } } } },
      mcpServers: { gh: { env: { GITHUB_TOKEN: "SECRETKEYDATA" } } },
      oauthAccount: { emailAddress: "SECRETKEYDATA" },
    }),
  );
  await put(".claude/.credentials.json", '{"token":"SECRETKEYDATA"}');
  await put(".ssh/id_ed25519", "SECRETKEYDATA");
  await put(".claude/projects/notes.txt", "SECRETKEYDATA");
  await symlink(
    join(home, ".ssh", "id_ed25519"),
    join(home, ".claude", "projects", claudeSlug(site), "stolen.jsonl"),
  );
  return home;
}

async function machine(name: string, home?: string, extra?: Parameters<typeof startServer>[5]) {
  const s = await startServer(
    () => ({ text: "OK" }),
    {},
    {
      nodes: { hostName: name, reconnectMs: [60], waitMs: 1500, pollMs: 0 },
      sandbox: container,
      ...(home && { nodeHome: home }),
    },
    undefined,
    undefined,
    extra,
  );
  cleanup.push(s.close);
  return s;
}

const state = async (s: Server) => (await s.api<NodesState>("GET", "/api/nodes")).body;

async function pairUp(principal: Server, node: Server, rights: ("use" | "admin")[]) {
  const code = (await principal.api<PairCode>("POST", "/api/nodes/code")).body;
  await node.api<PendingPair>("POST", "/api/nodes/pair", {
    address: principal.url,
    code: code.code,
  });
  const p = await state(principal);
  const n = await state(node);
  await principal.api("POST", "/api/nodes/confirm", {
    fingerprint: (p.pending[0] as PendingPair).fingerprint,
    name: "desktop",
  });
  await node.api("POST", "/api/nodes/confirm", {
    fingerprint: (n.pending[0] as PendingPair).fingerprint,
    rights,
  });
  const fp = n.self.fingerprint as string;
  await until(() => principal.core.nodes.isOnline(fp));
  await principal.core.nodes.poll("me", fp);
  return fp;
}

async function finish(s: Server, job: Job): Promise<ImportRecord> {
  for (;;) {
    const j = s.core.jobs.get("me", job.id);
    if (j && j.state !== "running") {
      if (j.state !== "done") throw new Error(JSON.stringify(j.error));
      return j.result as ImportRecord;
    }
    await new Promise((ok) => setTimeout(ok, 20));
  }
}

const files = async (dir: string): Promise<string[]> => {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (e.isDirectory()) out.push(...(await files(join(dir, e.name))));
    else out.push(join(dir, e.name));
  }
  return out;
};

describe("Claude Code from another machine (I.6)", () => {
  it("brings the conversations and notes of a node that this machine manages, and nothing else", async () => {
    const home = await nodeHome();
    let k: KnowledgeService | undefined;
    const principal = await machine("mini", undefined, async (core, sdir) => {
      k = new KnowledgeService({
        db: core.db,
        store: core.store,
        jobs: core.jobs,
        dataDir: sdir,
        local: new LocalEmbedServers({ dataDir: join(sdir, "models"), jobs: core.jobs }),
        keyedFetch: () => async () => new Response("{}"),
        scopeRoot: (o, scope) => core.scopeFolder(o, scope),
        places: (o) => core.knowledgePlaces(o),
        manual: true,
      });
      await k.start();
      core.knowledge = k;
      return {};
    });
    cleanup.push(async () => k?.stop());
    const desktop = await machine("desktop", home);
    const fp = await pairUp(principal, desktop, ["use", "admin"]);
    await principal.api("POST", "/api/agents", { kind: "god", parentId: null, name: "God" });

    // The explorer lists it as a choice.
    const choices: ClaudeNodeChoice[] = claudeNodes(await state(principal));
    expect(choices).toEqual([{ fingerprint: fp, name: "desktop", ok: true }]);

    const importer = new Importer(principal.core, { dir: join(principal.dir, "imports") });
    const o = await importer.openClaude("me", { kind: "node", node: fp });
    expect(o.source).toBe("node");
    expect(o.label).toBe("desktop");
    expect(o.projects.map((p) => p.name).filter((n) => !n.startsWith("-long"))).toHaveLength(2);
    expect(o.projects.some((p) => p.id === "-long".repeat(30))).toBe(true);
    expect(o.projects.map((p) => p.name)).toEqual(expect.arrayContaining(["site"]));
    // The link was refused (named), and nothing but transcripts and notes travelled.
    expect(o.refused.some((r) => r.endsWith("stolen.jsonl"))).toBe(true);
    const there = await files(importer.tmpDir);
    expect(there.every((f) => /\.(jsonl|md)$|\.claude\.json$/.test(f))).toBe(true);
    for (const f of there) expect(await readFile(f, "utf8")).not.toContain("SECRETKEYDATA");
    expect(there.some((f) => f.endsWith("stolen.jsonl"))).toBe(false);

    const site = o.projects.find((p) => p.name === "site");
    const list = await importer.claudeConversationList("me", o.id, site?.id ?? "");
    expect(list.length).toBe(2);
    expect(
      (await importer.claudeConversationPreview("me", o.id, site?.id ?? "", list[0]?.id ?? ""))
        .messages.length,
    ).toBeGreaterThan(0);

    // Import one conversation and the notes of the other project, as with an archive.
    const pv = await importer.scanOpened("me", o.id);
    const shop = pv.items.find((i) => i.kind === "project" && i.name === "old-shop");
    const rec = await finish(
      principal,
      importer.apply("me", {
        id: pv.id,
        choices: [{ id: shop?.id ?? "", on: true, mode: "empty", conversationIds: [] }],
      }),
    );
    expect(rec.done[0]?.error).toBeUndefined();
    const col = (await (k as KnowledgeService).collections("me")).find(
      (c) => c.name === "old-shop (Claude Code)",
    );
    expect(col).toBeDefined();
    const notes = (k as KnowledgeService).importedNotesDir(col?.id ?? "");
    expect(await readFile(join(notes, "MEMORY.md"), "utf8")).toBe("The shop sold teapots.\n");
    // The temporary folders are gone, and the node's copy too.
    expect((await readdir(importer.tmpDir)).filter((n) => n.startsWith("import-"))).toEqual([]);
    expect(await files(join(desktop.dir, "nodes", "claude"))).toEqual([]);
  }, 90_000);

  it("a node that only lends («use») refuses, and one that is offline says so", async () => {
    const home = await nodeHome();
    const principal = await machine("mini");
    const desktop = await machine("desktop", home);
    const fp = await pairUp(principal, desktop, ["use"]);
    const importer = new Importer(principal.core, { dir: join(principal.dir, "imports") });
    expect(claudeNodes(await state(principal))).toEqual([
      { fingerprint: fp, name: "desktop", ok: false, reason: "no-admin" },
    ]);
    const refused = await importer.openClaude("me", { kind: "node", node: fp }).catch((e) => e);
    expect(refused.message).toMatch(/refused.*may not read the Claude Code conversations/);
    expect(await readdir(importer.tmpDir).catch(() => [])).toEqual([]);
    // Logged on both sides, never with content.
    const logged = async (s: Server) =>
      (await s.core.store.list({ types: ["node.action"] })).map((e) => JSON.stringify(e.payload));
    expect((await logged(desktop)).some((l) => l.includes('"kind":"claude"'))).toBe(true);
    expect((await logged(desktop)).join("")).not.toContain("SECRETKEYDATA");

    await desktop.close();
    await until(() => !principal.core.nodes.isOnline(fp));
    expect(claudeNodes(await state(principal))[0]?.reason).toBe("offline");
    const gone = await importer.openClaude("me", { kind: "node", node: fp }).catch((e) => e);
    expect(gone.message).toMatch(/offline: nothing was sent/);
    const unknown = await importer
      .openClaude("me", { kind: "node", node: "SHA256:nobodyhere0000" })
      .catch((e) => e);
    expect(unknown.message).toMatch(/not paired/);
  }, 90_000);
});
