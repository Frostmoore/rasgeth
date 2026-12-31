// 3.20.10: importing into a project that exists, adopting a folder already in the workspaces, Claude Code
// transcripts picked as they are, and a plain .tar.
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ImportRecord, Job } from "@redgiant/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { Importer } from "../src/import.js";
import { claudeSlug } from "../src/import-projects.js";
import { SESSION_A, SESSION_B } from "./claude-code-samples.js";
import { startServer } from "./helpers.js";
import { claudeZip } from "./import-samples.js";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0)) await c();
});

type S = Awaited<ReturnType<typeof startServer>>;

async function boot() {
  const s = await startServer(() => ({ text: "ok" }));
  cleanup.push(s.close);
  const god = await s.api("POST", "/api/agents", { kind: "god", parentId: null, name: "God" });
  expect(god.status).toBe(201);
  const importer = new Importer(s.core, { dir: join(s.dir, "imports") });
  return { s, importer };
}

async function finish(s: S, job: Job): Promise<ImportRecord> {
  for (;;) {
    const j = s.core.jobs.get("me", job.id);
    if (j && j.state !== "running") {
      if (j.state !== "done") throw new Error(JSON.stringify(j.error));
      return j.result as ImportRecord;
    }
    await new Promise((ok) => setTimeout(ok, 20));
  }
}

/** A Knowledge stand-in that keeps collections and their sources in memory (files go to a real folder). */
function fakeKnowledge(root: string) {
  const cols: { id: string; name: string; scope: unknown }[] = [];
  const srcs = new Map<string, unknown[]>();
  return {
    cols,
    srcs,
    collections: async () => cols,
    createCollection: async (_o: string, input: { name: string; scope: unknown }) => {
      const c = { id: `kc_${cols.length + 1}`, ...input };
      cols.push(c);
      return c;
    },
    importedNotesDir: (id: string) => join(root, id),
    sources: async (_o: string, id: string) => srcs.get(id) ?? [],
    addSource: async (_o: string, id: string, spec: unknown) => {
      srcs.set(id, [spec]);
    },
    rescan: async () => {},
  };
}

/** A Claude Code home with one project «site» (its folder, notes and two conversations). */
async function homeWithSite() {
  const home = await mkdtemp(join(tmpdir(), "rg-import-exist-"));
  cleanup.push(() => rm(home, { recursive: true, force: true }));
  const site = join(home, "code", "site");
  await mkdir(join(site, "memory"), { recursive: true });
  await writeFile(join(site, "CLAUDE.md"), "# Site\nTests: npm test.\n");
  await writeFile(join(site, "index.html"), "<p>from the other computer</p>");
  await writeFile(join(site, "keep.txt"), "THEIRS");
  await writeFile(join(site, "memory", "roadmap.md"), "# Roadmap\n- one\n");
  const dir = join(home, ".claude", "projects", claudeSlug(site));
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "aaa.jsonl"), SESSION_A);
  await writeFile(join(dir, "bbb.jsonl"), SESSION_B);
  await writeFile(join(home, ".claude.json"), JSON.stringify({ projects: { [site]: {} } }));
  return home;
}

const orchestratorOf = (s: S, projectId: string) =>
  s.core.registry.list({ ownerId: "me", projectId }).find((a) => a.kind === "orchestrator");

describe("import into an existing project (3.20.10)", () => {
  it("says what would happen, puts conversations in its orchestrator and notes in its Knowledge, never overwrites files", async () => {
    const { s } = await boot();
    const kb = fakeKnowledge(join(s.dir, "kb"));
    // biome-ignore lint/suspicious/noExplicitAny: a stand-in for the Knowledge service
    s.core.knowledge = kb as any;
    const made = await s.api<{ id: string; path: string }>("POST", "/api/projects", {
      name: "site",
    });
    expect(made.status).toBe(201);
    await writeFile(join(made.body.path, "keep.txt"), "MINE");
    const home = await homeWithSite();
    const imp = new Importer(s.core, { dir: join(s.dir, "imports"), home: () => home });

    const pv = await imp.scan("me", { claudeProjects: true });
    const item = pv.items.find((i) => i.kind === "project" && i.name === "site");
    expect(item?.exists).toBe("taken");
    expect(item?.project?.existing).toEqual({
      id: "site",
      name: "site",
      orchestrator: false,
      folder: "has-files",
    });
    const rec = await finish(
      s,
      imp.apply("me", {
        id: pv.id,
        choices: [
          { id: item?.id ?? "", on: true, mode: "copy", conversations: true, intoProject: "site" },
        ],
      }),
    );
    expect(rec.done[0]).toMatchObject({ ok: true, ref: "site" });
    expect(rec.done[0]?.note).toContain("its folder has files, none copied");
    // No «site-2», files untouched.
    expect((await s.core.projects.list("me")).map((p) => p.id)).toEqual(["site"]);
    expect(await readFile(join(made.body.path, "keep.txt"), "utf8")).toBe("MINE");
    expect(await stat(join(made.body.path, "index.html")).catch(() => null)).toBeNull();
    // The orchestrator was made, holds the instructions and the two conversations.
    const o = orchestratorOf(s, "site");
    expect(o).toBeTruthy();
    expect((await s.core.promptOf(o as NonNullable<typeof o>)).text).toContain("Tests: npm test.");
    const rows = await s.core.db.query<{ agent_id: string }>(
      "SELECT agent_id FROM rg_sessions WHERE project_id = 'site'",
    );
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.agent_id === o?.id)).toBe(true);
    // Its notes went to the project's Knowledge.
    expect(kb.cols).toHaveLength(1);
    expect(kb.cols[0]).toMatchObject({ scope: { kind: "project", projectId: "site" } });
    expect(await readFile(join(s.dir, "kb", "kc_1", "roadmap.md"), "utf8")).toContain("- one");

    // Undo: the conversations go, the project (not made here) stays.
    await imp.undo("me", rec.id);
    expect(
      await s.core.db.query("SELECT id FROM rg_sessions WHERE project_id = 'site'"),
    ).toHaveLength(0);
    expect((await s.core.projects.get("me", "site"))?.archivedAt).toBeFalsy();
  });

  it("fills an empty folder, and without the choice a taken name still becomes name 2", async () => {
    const { s } = await boot();
    const made = await s.api<{ id: string; path: string }>("POST", "/api/projects", {
      name: "site",
    });
    const home = await homeWithSite();
    const imp = new Importer(s.core, { dir: join(s.dir, "imports"), home: () => home });
    const scan = async () => {
      const pv = await imp.scan("me", { claudeProjects: true });
      return { pv, item: pv.items.find((i) => i.kind === "project" && i.name === "site") };
    };
    // Nothing chosen: today's behaviour.
    let { pv, item } = await scan();
    const first = await finish(
      s,
      imp.apply("me", { id: pv.id, choices: [{ id: item?.id ?? "", on: true, mode: "copy" }] }),
    );
    expect(first.done[0]?.ref).toBe("site-2");
    // Into the empty (repository only) folder of «site».
    ({ pv, item } = await scan());
    expect(item?.project?.existing?.folder).toBe("empty");
    const rec = await finish(
      s,
      imp.apply("me", {
        id: pv.id,
        choices: [{ id: item?.id ?? "", on: true, mode: "copy", intoProject: "site" }],
      }),
    );
    expect(rec.done[0]?.note).toContain("put in its empty folder");
    expect(await readFile(join(made.body.path, "index.html"), "utf8")).toContain("other computer");
  });

  it("puts chat conversations and memories into a project's orchestrator and Knowledge", async () => {
    const { s, importer } = await boot();
    const kb = fakeKnowledge(join(s.dir, "kb"));
    // biome-ignore lint/suspicious/noExplicitAny: a stand-in for the Knowledge service
    s.core.knowledge = kb as any;
    await s.api("POST", "/api/projects", { name: "copywright" });
    const up = await importer.newUpload();
    await importer.addFile(up, "data.zip", new Response(claudeZip()).body);
    const pv = await importer.previewUpload("me", up);
    const choices = pv.items
      .filter((i) => i.kind === "conversation" || i.kind === "memory")
      .map((i) => ({ id: i.id, on: true, intoProject: "copywright" }));
    expect(choices.length).toBeGreaterThan(1);
    const rec = await finish(s, importer.apply("me", { id: pv.id, choices }));
    expect(rec.done.every((d) => d.ok)).toBe(true);
    const o = orchestratorOf(s, "copywright");
    const rows = await s.core.db.query<{ agent_id: string }>(
      "SELECT agent_id FROM rg_sessions WHERE project_id = 'copywright'",
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.agent_id === o?.id)).toBe(true);
    // Memories: in the project's notes, not in the shared memory.
    expect(await s.core.sharedMemory.entries("me")).toHaveLength(0);
    const notes = await readdir(join(s.dir, "kb", "kc_1"));
    expect(notes).toHaveLength(1);
    expect(await readFile(join(s.dir, "kb", "kc_1", notes[0] ?? ""), "utf8")).toMatch(/^- /m);
  });
});

describe("a Claude Code transcript as it is (3.20.10)", () => {
  it("is read as a conversation and goes to an orchestrator", async () => {
    const { s, importer } = await boot();
    await s.api("POST", "/api/projects", { name: "copywright" });
    const up = await importer.newUpload();
    await importer.addFile(up, "folder/aaa.jsonl", new Response(SESSION_A).body);
    await importer.addFile(up, "folder/notes.png", new Response("x").body);
    const pv = await importer.previewUpload("me", up);
    expect(pv.items).toHaveLength(1);
    expect(pv.items[0]).toMatchObject({ kind: "conversation", source: "claude-code" });
    const rec = await finish(
      s,
      importer.apply("me", {
        id: pv.id,
        choices: [{ id: pv.items[0]?.id ?? "", on: true, intoProject: "copywright" }],
      }),
    );
    expect(rec.done[0]?.ok).toBe(true);
    expect(await s.core.importedOriginals("me")).toEqual(new Set(["claude-code:aaa"]));
    const o = orchestratorOf(s, "copywright");
    const [row] = await s.core.db.query<{ agent_id: string }>(
      "SELECT agent_id FROM rg_sessions WHERE project_id = 'copywright'",
    );
    expect(row?.agent_id).toBe(o?.id);
    // Brought before: shown as «same» the next time.
    const up2 = await importer.newUpload();
    await importer.addFile(up2, "aaa.jsonl", new Response(SESSION_A).body);
    expect((await importer.previewUpload("me", up2)).items[0]?.exists).toBe("same");
  });
});

describe("a folder already inside the workspaces (3.20.10)", () => {
  it("can be adopted; another project's folder, the data folder and a way out cannot", async () => {
    const { s } = await boot();
    const ws = join(s.core.workspacesRoot, "me");
    await mkdir(join(ws, "copywright", "app"), { recursive: true });
    await writeFile(join(ws, "copywright", "CLAUDE.md"), "# Copy\n");
    await mkdir(join(ws, "other"), { recursive: true });
    const ok = await s.api<{ id: string; path: string }>("POST", "/api/projects", {
      name: "copywright",
      path: join(ws, "copywright"),
    });
    expect(ok.status).toBe(201);
    // Windows: the temp folder may be a short name (RUNNER~1); the project keeps the real path.
    expect(await realpath(ok.body.path)).toBe(await realpath(join(ws, "copywright")));
    const bad = async (folder: string) =>
      (await s.api<{ error: string }>("POST", "/api/projects", { name: "zzz", path: folder }))
        .status;
    // Inside another project's folder.
    expect(await bad(join(ws, "copywright", "app"))).toBe(400);
    // The data folder's own places, the workspaces folder, the owner's root, another owner's folder.
    await mkdir(join(s.core.backupsDir), { recursive: true });
    expect(await bad(s.core.backupsDir)).toBe(400);
    expect(await bad(s.core.workspacesRoot)).toBe(400);
    expect(await bad(ws)).toBe(400);
    await mkdir(join(s.core.workspacesRoot, "someone", "p"), { recursive: true });
    expect(await bad(join(s.core.workspacesRoot, "someone", "p"))).toBe(400);
    // A way out with «..».
    expect(await bad(join(ws, "other", "..", "..", "..", "backups"))).toBe(400);
    expect(await bad(`${ws}/other/../../../backups`)).toBe(400);
    // The one that is fine still is.
    expect(await bad(join(ws, "other"))).toBe(201);
  });

  it("is listed by a scan of the workspaces folder and adopted by the import", async () => {
    const { s, importer } = await boot();
    const ws = join(s.core.workspacesRoot, "me");
    await mkdir(join(ws, "copywright"), { recursive: true });
    await writeFile(join(ws, "copywright", "CLAUDE.md"), "# Copy\nHello.\n");
    await mkdir(join(ws, "held"), { recursive: true });
    await s.api("POST", "/api/projects", { name: "held", path: join(ws, "held") });
    const pv = await importer.scan("me", { folder: ws });
    const names = pv.items.filter((i) => i.kind === "project").map((i) => i.name);
    expect(names).toEqual(["copywright"]);
    const item = pv.items.find((i) => i.kind === "project");
    expect(item?.project?.modes).toEqual(["adopt"]);
    const rec = await finish(
      s,
      importer.apply("me", { id: pv.id, choices: [{ id: item?.id ?? "", on: true }] }),
    );
    expect(rec.done[0]).toMatchObject({ ok: true, ref: "copywright" });
    const adopted = (await s.core.projects.get("me", "copywright"))?.path ?? "";
    expect(await realpath(adopted)).toBe(await realpath(join(ws, "copywright")));
    expect(orchestratorOf(s, "copywright")).toBeTruthy();
  });

  it("opens Claude Code files there as a folder source, but never the data folder's own", async () => {
    const { s, importer } = await boot();
    const home = join(s.core.workspacesRoot, "me", "copywright", "h");
    const dir = join(home, ".claude", "projects", "-x-y");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "aaa.jsonl"), SESSION_A);
    const o = await importer.openClaude("me", { kind: "folder", path: home });
    expect(o.projects).toHaveLength(1);
    await expect(
      importer.openClaude("me", { kind: "folder", path: join(s.core.workspacesRoot, "..") }),
    ).rejects.toThrow(/own data/);
    await mkdir(join(s.core.backupsDir, ".claude", "projects"), { recursive: true });
    await expect(
      importer.openClaude("me", { kind: "folder", path: s.core.backupsDir }),
    ).rejects.toThrow(/own data/);
  });
});
