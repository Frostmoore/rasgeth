// Claude Code from any place, conversation by conversation (p3.14.2, I.6): sources (this computer, a folder,
// an uploaded archive), the explorer's lists and previews, the apply with a selection and undo.
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  truncate,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type {
  ClaudeConversationInfo,
  ClaudeOpened,
  ImportPreview,
  ImportRecord,
  Job,
} from "@redgiant/protocol";
import { zipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import { DiskFullError, diskReserve } from "../src/files.js";
import { routeForRemote } from "../src/git-hosts.js";
import { Importer } from "../src/import.js";
import { saveUpload, sweepImportTmp } from "../src/import-archive.js";
import { claudeSlug } from "../src/import-projects.js";
import { LocalEmbedServers } from "../src/knowledge/local-embed.js";
import { KnowledgeService } from "../src/knowledge/service.js";
import { FAKE_KEY, SESSION_A, SESSION_B } from "./claude-code-samples.js";
import { startServer, TOKEN } from "./helpers.js";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0)) await c();
});

const temp = async (prefix = "rg-explorer-") => {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
};

async function put(root: string, files: Record<string, string>) {
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(join(root, rel, ".."), { recursive: true });
    await writeFile(join(root, rel), text);
  }
}

const AWAY = "/nonexistent-disk/ana/old-shop";
const awayLine = JSON.stringify({
  type: "user",
  cwd: AWAY,
  timestamp: "2026-09-01T10:00:00.000Z",
  message: { role: "user", content: "Where did the shop go?" },
});

/** A fake home: a project that is on this computer (two conversations), one that is not (one + memory). */
async function fakeHome(): Promise<{ home: string; site: string }> {
  const home = await temp();
  const site = join(home, "code", "site");
  await put(home, {
    "code/site/CLAUDE.md": "# Site\nTests: npm test.\n",
    [`.claude/projects/${claudeSlug(site)}/aaa.jsonl`]: SESSION_A,
    [`.claude/projects/${claudeSlug(site)}/bbb.jsonl`]: SESSION_B,
    [`.claude/projects/${claudeSlug(AWAY)}/ddd.jsonl`]: `${awayLine}\n`,
    [`.claude/projects/${claudeSlug(AWAY)}/memory/MEMORY.md`]: "The shop sold teapots.\n",
    ".claude.json": JSON.stringify({ projects: { [site]: {} }, oauthAccount: { secret: "x" } }),
  });
  return { home, site };
}

// ---- archives ----------------------------------------------------------------------------------

const enc = (s: string) => new TextEncoder().encode(s);

function tarEntry(name: string, body: Buffer, type = "0", link = ""): Buffer {
  const h = Buffer.alloc(512);
  h.write(name, 0, "utf8");
  h.write("0000644\0", 100);
  h.write("0000000\0", 108);
  h.write("0000000\0", 116);
  h.write(`${body.length.toString(8).padStart(11, "0")}\0`, 124);
  h.write("00000000000\0", 136);
  h.write("        ", 148);
  h.write(type, 156);
  h.write(link, 157);
  h.write("ustar\0", 257);
  h.write("00", 263);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
  const pad = Buffer.alloc((512 - (body.length % 512)) % 512);
  return Buffer.concat([h, body, pad]);
}
const tarGz = (entries: [string, string, string?, string?][]) =>
  gzipSync(
    Buffer.concat([
      ...entries.map(([n, b, t, l]) => tarEntry(n, Buffer.from(b), t, l)),
      Buffer.alloc(1024),
    ]),
  );

/** A project of another computer: its folder is not here. */
const FAR_SITE = "/nonexistent-disk/ana/site";
const HOME_FILES = (site: string) => ({
  [`h/.claude/projects/${claudeSlug(site)}/aaa.jsonl`]: SESSION_A,
  [`h/.claude/projects/${claudeSlug(site)}/bbb.jsonl`]: SESSION_B,
  [`h/.claude/projects/${claudeSlug(site)}/memory/MEMORY.md`]: "Site notes.\n",
  "h/.claude.json": JSON.stringify({ projects: { [site]: {} } }),
  "h/.claude/.credentials.json": '{"token":"never"}',
  "h/.claude/image.png": "binary",
});

async function importerOn() {
  const s = await startServer(() => ({ text: "ok" }));
  cleanup.push(s.close);
  const god = await s.api("POST", "/api/agents", { kind: "god", parentId: null, name: "God" });
  expect(god.status).toBe(201);
  const importer = new Importer(s.core, { dir: join(s.dir, "imports") });
  return { s, importer };
}

const upload = async (importer: Importer, data: Uint8Array) =>
  (await saveUpload(importer.tmpDir, new Response(data).body, data.length)).id;

async function finish(s: Awaited<ReturnType<typeof startServer>>, job: Job): Promise<ImportRecord> {
  for (;;) {
    const j = s.core.jobs.get("me", job.id);
    if (j && j.state !== "running") {
      if (j.state !== "done") throw new Error(JSON.stringify(j.error));
      return j.result as ImportRecord;
    }
    await new Promise((ok) => setTimeout(ok, 20));
  }
}

const tmpEntries = async (importer: Importer) =>
  (await readdir(importer.tmpDir).catch(() => [] as string[])).filter((n) =>
    n.startsWith("import-"),
  );

describe("Claude Code's folders (I.6)", () => {
  it("tells a home folder, a .claude folder and a projects folder apart", async () => {
    const { importer } = await importerOn();
    const { home, site } = await fakeHome();
    const home1 = await importer.openClaude("me", { kind: "folder", path: home });
    expect(home1.shape).toBe("home");
    expect(home1.source).toBe("folder");
    // The same files as a `.claude` folder and as a bare `projects` folder.
    const claude = join(home, ".claude");
    const c1 = await importer.openClaude("me", { kind: "folder", path: claude });
    expect(c1.shape).toBe("claude");
    const projects = join(home, ".claude", "projects");
    const c2 = await importer.openClaude("me", { kind: "folder", path: projects });
    expect(c2.shape).toBe("projects");
    expect(home1.projects.map((p) => p.name).sort()).toEqual(["old-shop", "site"]);
    // Without `.claude.json` a project's folder is known from its transcripts' cwd (else it is named by its id).
    for (const o of [c1, c2]) {
      expect(o.projects).toHaveLength(2);
      expect(o.projects.map((p) => p.name)).toContain("old-shop");
    }
    // `.claude.json` is read only for the paths of its projects: the other keys stay unread.
    expect(JSON.stringify(home1)).not.toContain("oauthAccount");
    const siteInfo = home1.projects.find((p) => p.name === "site");
    expect(siteInfo).toMatchObject({
      id: claudeSlug(site),
      path: site,
      onThisComputer: true,
      conversations: 2,
    });
    const empty = await temp();
    await expect(importer.openClaude("me", { kind: "folder", path: empty })).rejects.toThrow(
      /No Claude Code files/,
    );
    await expect(
      importer.openClaude("me", { kind: "folder", path: "relative/dir" }),
    ).rejects.toThrow(/full path/);
    await expect(
      importer.openClaude("me", { kind: "folder", path: join(empty, "nope") }),
    ).rejects.toThrow(/not a folder/);
  });

  it("refuses Rasgeth's own folders, and shows a project whose folder is elsewhere", async () => {
    const { s, importer } = await importerOn();
    // The data folder, and a folder inside it (a keychain, a database), even if it looks like Claude Code's.
    await put(s.dir, { "keychain/.claude.json": "{}", "postgres/projects/x/a.jsonl": "{}" });
    for (const path of [s.dir, join(s.dir, "keychain"), join(s.dir, "postgres", "projects")])
      await expect(importer.openClaude("me", { kind: "folder", path })).rejects.toThrow(/own data/);
    // A link out of a folder into the data folder is refused too.
    const outside = await temp();
    const { symlink } = await import("node:fs/promises");
    await mkdir(join(outside, ".claude"), { recursive: true });
    await symlink(join(s.dir, "postgres", "projects"), join(outside, ".claude", "projects"));
    await expect(importer.openClaude("me", { kind: "folder", path: outside })).rejects.toThrow(
      /keeps for itself/,
    );

    const { home } = await fakeHome();
    const o = await importer.openClaude("me", { kind: "folder", path: home });
    const away = o.projects.find((p) => p.name === "old-shop");
    expect(away).toMatchObject({ path: AWAY, onThisComputer: false, conversations: 1, memory: 1 });
  });
});

describe("the explorer (I.6)", () => {
  it("lists conversations cheaply, keeps what it learned, and says what is already in", async () => {
    const { importer } = await importerOn();
    const { home, site } = await fakeHome();
    const dir = join(home, ".claude", "projects", claudeSlug(site));
    // A very big transcript: listed from its ends, never parsed whole (and never refused).
    await writeFile(join(dir, "big.jsonl"), SESSION_B);
    await truncate(join(dir, "big.jsonl"), 41_000_000);
    // A date to the second, so it can be put back exactly.
    await utimes(join(dir, "bbb.jsonl"), 1_760_000_000, 1_760_000_000);
    const o = await importer.openClaude("me", { kind: "folder", path: home });
    expect(o.projects.find((p) => p.id === claudeSlug(site))).toMatchObject({
      conversations: 3,
    });
    const list = await importer.claudeConversationList("me", o.id, claudeSlug(site));
    expect(list.map((c) => c.id).sort()).toEqual(["aaa", "bbb", "big"]);
    const a = list.find((c) => c.id === "aaa") as ClaudeConversationInfo;
    expect(a).toMatchObject({
      title: "Fix the deploy script",
      firstAt: "2026-10-01T09:00:00.000Z",
      userMessages: 2,
      approximate: false,
      imported: false,
      size: SESSION_A.length,
    });
    expect(a.assistantMessages).toBeGreaterThan(0);
    const b = list.find((c) => c.id === "bbb") as ClaudeConversationInfo;
    expect(b).toMatchObject({
      title: "How do I list the containers?",
      userMessages: 1,
      assistantMessages: 1,
      lastAt: "2026-10-05T18:00:03.000Z",
    });
    const big = list.find((c) => c.id === "big") as ClaudeConversationInfo;
    expect(big).toMatchObject({ approximate: true, size: 41_000_000 });
    // Newest first.
    expect(list[0]?.id).toBe("bbb");

    // The cache: a file changed without changing its size and date is not read again.
    const path = join(dir, "bbb.jsonl");
    const before = await stat(path);
    expect(before.mtimeMs).toBe(1_760_000_000_000);
    await writeFile(path, SESSION_B.replace("How do I", "Why do I"));
    await utimes(path, before.atime, before.mtime);
    const again = await importer.claudeConversationList("me", o.id, claudeSlug(site));
    expect(again.find((c) => c.id === "bbb")?.title).toBe("How do I list the containers?");
    // A real change (new size) is read.
    await writeFile(path, `${SESSION_B}\n`);
    const changed = await importer.claudeConversationList("me", o.id, claudeSlug(site));
    expect(changed.find((c) => c.id === "bbb")?.size).toBe(SESSION_B.length + 1);

    // Ids are one file name, never a path.
    await expect(importer.claudeConversationList("me", o.id, "../x")).rejects.toThrow(
      /No such project/,
    );
    await expect(
      importer.claudeConversationPreview("me", o.id, claudeSlug(site), "../../bbb"),
    ).rejects.toThrow(/No such conversation/);
    // Only its owner reaches it.
    await expect(importer.claudeConversationList("you", o.id, claudeSlug(site))).rejects.toThrow(
      /expired/,
    );
  });

  it("previews the first messages with secrets hidden", async () => {
    const { importer } = await importerOn();
    const { home, site } = await fakeHome();
    const o = await importer.openClaude("me", { kind: "folder", path: home });
    const pv = await importer.claudeConversationPreview("me", o.id, claudeSlug(site), "aaa", 50);
    expect(pv.title).toBe("Fix the deploy script");
    const text = pv.messages.map((m) => m.text).join("\n");
    expect(text).toContain("Fix deploy.sh please");
    expect(text).not.toContain(FAKE_KEY);
    expect(text).not.toContain("FAKEKEY1234567890");
    const short = await importer.claudeConversationPreview("me", o.id, claudeSlug(site), "aaa", 1);
    expect(short.messages).toHaveLength(1);
    expect(short.truncated).toBe(true);
  });

  it("brings only the conversations chosen, however big, and takes them back", async () => {
    const { s, importer } = await importerOn();
    const { home, site } = await fakeHome();
    const dir = join(home, ".claude", "projects", claudeSlug(site));
    await writeFile(join(dir, "big.jsonl"), SESSION_B);
    await truncate(join(dir, "big.jsonl"), 41_000_000);
    const o = await importer.openClaude("me", { kind: "folder", path: home });
    const pv = await importer.scanOpened("me", o.id);
    const item = pv.items.find((i) => i.kind === "project" && i.name === "site");
    const away = pv.items.find((i) => i.kind === "project" && i.name === "old-shop");
    expect(item?.project?.claudeId).toBe(claudeSlug(site));
    // The folder that is not here: only as an empty project with its conversations and notes.
    expect(away?.project?.modes).toEqual(["empty"]);
    expect(away?.on).toBe(false);
    expect(away?.notes.map((n) => n.code)).toContain("missing-folder");

    const rec = await finish(
      s,
      importer.apply("me", {
        id: pv.id,
        choices: [
          { id: item?.id ?? "", on: true, mode: "copy", conversationIds: ["aaa", "big"] },
          { id: away?.id ?? "", on: true, mode: "empty", conversationIds: ["ddd"] },
        ],
      }),
    );
    expect(rec.done.map((d) => d.error)).toEqual([undefined, undefined]);
    expect(rec.done[0]?.note).toBe("2 conversations");
    const rows = async (id: string) =>
      (
        await s.core.db.query<{ title: string }>(
          "SELECT title FROM rg_sessions WHERE project_id = $1",
          [id],
        )
      ).map((r) => r.title);
    expect(await rows(rec.done[0]?.ref ?? "")).toEqual(
      expect.arrayContaining(["Fix the deploy script"]),
    );
    expect(await rows(rec.done[1]?.ref ?? "")).toEqual(["Where did the shop go?"]);
    const empty = await s.core.projects.get("me", rec.done[1]?.ref ?? "");
    expect(await stat(empty?.path ?? "").then((x) => x.isDirectory())).toBe(true);
    // Brought before: the explorer says so.
    const o2 = await importer.openClaude("me", { kind: "folder", path: home });
    const list = await importer.claudeConversationList("me", o2.id, claudeSlug(site));
    expect(list.map((c) => [c.id, c.imported])).toEqual(
      expect.arrayContaining([
        ["aaa", true],
        ["bbb", false],
      ]),
    );

    await importer.undo("me", rec.id);
    expect(await rows(rec.done[0]?.ref ?? "")).toEqual([]);
    expect(await s.core.importedOriginals("me")).not.toContain("claude-code:aaa");

    // 3.14.3 (the trial on Coder): undone, the project stays archived with its folder; importing again makes
    // «site 2» instead of failing on the name.
    const o3 = await importer.openClaude("me", { kind: "folder", path: home });
    const pv3 = await importer.scanOpened("me", o3.id);
    const again = pv3.items.find((i) => i.kind === "project" && i.name === "site");
    const rec3 = await finish(
      s,
      importer.apply("me", {
        id: pv3.id,
        choices: [{ id: again?.id ?? "", on: true, mode: "copy", conversationIds: ["aaa"] }],
      }),
    );
    expect(rec3.done[0]?.error).toBeUndefined();
    expect(rec3.done[0]?.ref).not.toBe(rec.done[0]?.ref);
    expect((await s.core.projects.get("me", rec3.done[0]?.ref ?? ""))?.name).toBe("site 2");
    expect(await rows(rec3.done[0]?.ref ?? "")).toEqual(
      expect.arrayContaining(["Fix the deploy script"]),
    );
  });

  it("puts Claude's memory of a project in its Knowledge, with the imports inside Rasgeth's data (Docker)", async () => {
    // On Coder (2026-11-30) the notes were copied under <data>/imports and the Knowledge refused that folder
    // (Rasgeth's own data): Claude's memory never reached the Knowledge. They go in the collection's own folder now.
    let k: KnowledgeService | undefined;
    const s = await startServer(
      () => ({ text: "ok" }),
      undefined,
      {},
      undefined,
      undefined,
      async (core, sdir) => {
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
      },
    );
    cleanup.push(async () => {
      await k?.stop();
      await s.close();
    });
    await s.api("POST", "/api/agents", { kind: "god", parentId: null, name: "God" });
    const importer = new Importer(s.core, { dir: join(s.dir, "imports") });
    const { home } = await fakeHome();
    const o = await importer.openClaude("me", { kind: "folder", path: home });
    const pv = await importer.scanOpened("me", o.id);
    const away = pv.items.find((i) => i.kind === "project" && i.name === "old-shop");
    const rec = await finish(
      s,
      importer.apply("me", {
        id: pv.id,
        choices: [{ id: away?.id ?? "", on: true, mode: "empty", conversationIds: [] }],
      }),
    );
    expect(rec.done[0]?.error).toBeUndefined();
    expect(rec.done[0]?.note ?? "").not.toContain("Knowledge:");
    const cols = await (k as KnowledgeService).collections("me");
    const col = cols.find((c) => c.name === "old-shop (Claude Code)");
    expect(col).toBeDefined();
    const dir = (k as KnowledgeService).importedNotesDir(col?.id ?? "");
    expect(await readFile(join(dir, "MEMORY.md"), "utf8")).toBe("The shop sold teapots.\n");
    const sources = await (k as KnowledgeService).sources("me", col?.id ?? "");
    expect(sources.some((x) => x.spec.kind === "folder" && x.state !== "failed")).toBe(true);
  });

  it("points an imported repository's origin at the egress credential route (copy)", async () => {
    // git never runs with credentials here (nothing is pushed); HOME is left alone: on macOS /usr/bin/git goes
    // through xcrun, which hung with an empty HOME and held the other imports in this file (3.19.2 CI).
    const saved = { ...process.env };
    process.env.GIT_CONFIG_GLOBAL = "/dev/null";
    process.env.GIT_CONFIG_SYSTEM = "/dev/null";
    try {
      const s = await startServer(() => ({ text: "ok" }));
      cleanup.push(s.close);
      await s.api("POST", "/api/agents", { kind: "god", parentId: null, name: "God" });
      const importer = new Importer(s.core, {
        dir: join(s.dir, "imports"),
        routeOrigin: (r) => routeForRemote(r, { github: { token: "t" } }, "http://egress:3128"),
      });
      const { home, site } = await fakeHome();
      await put(site, {
        ".git/HEAD": "ref: refs/heads/main\n",
        ".git/config":
          '[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = https://github.com/Frostmoore/GSVmove.git\n',
      });
      await mkdir(join(site, ".git", "objects"), { recursive: true });
      await mkdir(join(site, ".git", "refs"), { recursive: true });
      const o = await importer.openClaude("me", { kind: "folder", path: home });
      const pv = await importer.scanOpened("me", o.id);
      const item = pv.items.find((i) => i.name === "site");
      const rec = await finish(
        s,
        importer.apply("me", {
          id: pv.id,
          choices: [{ id: item?.id ?? "", on: true, mode: "copy" }],
        }),
      );
      const made = await s.core.projects.get("me", rec.done[0]?.ref ?? "");
      const cfg = await readFile(join(made?.path ?? "", ".git", "config"), "utf8");
      expect(cfg).toContain("url = http://egress:3128/route/github/Frostmoore/GSVmove.git");
      expect(cfg).not.toContain("https://github.com");
    } finally {
      for (const k of ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM"])
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
    }
  });

  it("brings nothing of the conversations unless they are chosen", async () => {
    const { s, importer } = await importerOn();
    const { home } = await fakeHome();
    const o = await importer.openClaude("me", { kind: "folder", path: home });
    const pv = await importer.scanOpened("me", o.id);
    const item = pv.items.find((i) => i.name === "site");
    const rec = await finish(
      s,
      importer.apply("me", {
        id: pv.id,
        choices: [{ id: item?.id ?? "", on: true, mode: "copy" }],
      }),
    );
    expect(rec.done[0]?.note ?? "").not.toContain("conversations");
    expect(await s.core.importedOriginals("me")).toEqual(new Set());
  });
});

describe("an uploaded archive (I.6)", () => {
  it("opens a zip and a tar.gz, keeps only what is read, and deletes the folder after apply", async () => {
    for (const kind of ["zip", "tar", "plain-tar"] as const) {
      const { s, importer } = await importerOn();
      const site = FAR_SITE;
      const files = HOME_FILES(site);
      const data =
        kind === "zip"
          ? zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, enc(v)])))
          : kind === "tar"
            ? tarGz(Object.entries(files).map(([k, v]) => [k, v]))
            : gunzipSync(tarGz(Object.entries(files).map(([k, v]) => [k, v])));
      const id = await upload(importer, data);
      expect(await tmpEntries(importer)).toEqual([`import-${id}`]);
      const o: ClaudeOpened = await importer.openClaude("me", { kind: "archive", uploadId: id });
      expect(o.shape).toBe("home");
      expect(o.projects.map((p) => [p.name, p.conversations, p.memory])).toEqual([["site", 2, 1]]);
      // Only transcripts, notes and .claude.json were kept: not the credentials nor the picture.
      const kept: string[] = [];
      const walk = async (d: string) => {
        for (const e of await readdir(d, { withFileTypes: true })) {
          if (e.isDirectory()) await walk(join(d, e.name));
          else kept.push(e.name);
        }
      };
      await walk(join(importer.tmpDir, `import-${id}`));
      expect(kept.sort()).toEqual([".claude.json", "MEMORY.md", "aaa.jsonl", "bbb.jsonl"]);

      const list = await importer.claudeConversationList("me", o.id, claudeSlug(site));
      expect(list.map((c) => c.id).sort()).toEqual(["aaa", "bbb"]);
      const pv = await importer.scanOpened("me", o.id);
      const item = pv.items.find((i) => i.name === "site");
      expect(item?.project?.modes).toEqual(["empty"]);
      const rec = await finish(
        s,
        importer.apply("me", {
          id: pv.id,
          choices: [{ id: item?.id ?? "", on: true, mode: "empty", conversationIds: ["bbb"] }],
        }),
      );
      expect(rec.done[0]).toMatchObject({
        ok: true,
        note: expect.stringContaining("1 conversations"),
      });
      // The temporary folder is gone after apply.
      expect(await tmpEntries(importer)).toEqual([]);
      await s.close();
      cleanup.length = 0;
    }
  });

  it("deletes the folder when the person gives up, and sweeps leftovers older than a day", async () => {
    const { importer } = await importerOn();
    const site = FAR_SITE;
    const zip = zipSync(
      Object.fromEntries(Object.entries(HOME_FILES(site)).map(([k, v]) => [k, enc(v)])),
    );
    const id = await upload(importer, zip);
    const o = await importer.openClaude("me", { kind: "archive", uploadId: id });
    expect(await tmpEntries(importer)).toHaveLength(1);
    await importer.closeClaude("me", o.id);
    expect(await tmpEntries(importer)).toEqual([]);
    // Also through the preview that was read from it.
    const id2 = await upload(importer, zip);
    const o2 = await importer.openClaude("me", { kind: "archive", uploadId: id2 });
    const pv = await importer.scanOpened("me", o2.id);
    await importer.discard("me", pv.id);
    expect(await tmpEntries(importer)).toEqual([]);
    await expect(importer.claudeConversationList("me", o2.id, "x")).rejects.toThrow(/expired/);
    // An upload nobody opened: swept once it is a day old, not before.
    const id3 = await upload(importer, zip);
    expect(await sweepImportTmp(importer.tmpDir)).toBe(0);
    const old = new Date(Date.now() - 2 * 24 * 3600_000);
    await utimes(join(importer.tmpDir, `import-${id3}`), old, old);
    expect(await sweepImportTmp(importer.tmpDir)).toBe(1);
    expect(await tmpEntries(importer)).toEqual([]);
    // An upload id is only an upload id.
    await expect(
      importer.openClaude("me", { kind: "archive", uploadId: "../etc" }),
    ).rejects.toThrow(/No such upload/);
  });

  it("refuses paths that leave the folder, links, and archives over the caps", async () => {
    const { importer } = await importerOn();
    const bad = async (data: Uint8Array) => {
      const id = await upload(importer, data);
      return importer.openClaude("me", { kind: "archive", uploadId: id });
    };
    const good = { "p/.claude/projects/-a-b/x.jsonl": enc(awayLine) };
    await expect(bad(zipSync({ ...good, "../evil.jsonl": enc("x") }))).rejects.toThrow(
      /unsafe path/,
    );
    await expect(bad(zipSync({ ...good, "/etc/evil.md": enc("x") }))).rejects.toThrow(
      /unsafe path/,
    );
    await expect(
      bad(
        tarGz([
          ["p/.claude/projects/-a-b/x.jsonl", awayLine],
          ["../evil.md", "x"],
        ]),
      ),
    ).rejects.toThrow(/unsafe path/);
    // The whole archive is refused: nothing of it stays.
    expect(await tmpEntries(importer)).toEqual([]);
    expect(await stat(join(importer.tmpDir, "evil.jsonl")).catch(() => null)).toBeNull();

    // A link is never extracted (a zip link: unix mode 0120777 in the attributes; a tar link: type 2).
    const symZip = zipSync({
      ...good,
      "p/.claude/projects/-a-b/link.jsonl": [
        enc("/etc/passwd"),
        { os: 3, attrs: (0o120777 << 16) >>> 0 },
      ],
    });
    const o1 = await bad(symZip);
    expect(o1.refused).toEqual(["p/.claude/projects/-a-b/link.jsonl"]);
    expect(o1.projects[0]?.conversations).toBe(1);
    const o2 = await bad(
      tarGz([
        ["p/.claude/projects/-a-b/x.jsonl", awayLine],
        ["p/.claude/projects/-a-b/link.jsonl", "", "2", "/etc/passwd"],
      ]),
    );
    expect(o2.refused).toEqual(["p/.claude/projects/-a-b/link.jsonl"]);
    expect(o2.projects[0]?.conversations).toBe(1);

    // Not an archive, no Claude Code files, and the number of files.
    await expect(bad(enc("just text"))).rejects.toThrow(/zip, a .tar.gz or a .tar/);
    await expect(bad(zipSync({ "readme.md": enc("hi") }))).rejects.toThrow(/No Claude Code files/);
    const { s } = await importerOn();
    const tight = new Importer(s.core, {
      dir: join(s.dir, "imports"),
      archiveLimits: { files: 2 },
    });
    const many = zipSync({
      "p/.claude/projects/-a-b/1.jsonl": enc("{}"),
      "p/.claude/projects/-a-b/2.jsonl": enc("{}"),
      "p/.claude/projects/-a-b/3.jsonl": enc("{}"),
    });
    await expect(
      tight.openClaude("me", { kind: "archive", uploadId: await upload(tight, many) }),
    ).rejects.toThrow(/too many files/);
    expect(await tmpEntries(tight)).toEqual([]);
    // No size cap: a file of any size comes out while the disk has room.
    const fat = zipSync({ "p/.claude/projects/-a-b/1.jsonl": enc("x".repeat(100_000)) });
    const roomy = new Importer(s.core, { dir: join(s.dir, "imports") });
    await expect(
      roomy.openClaude("me", { kind: "archive", uploadId: await upload(roomy, fat) }),
    ).resolves.toBeDefined();
  });

  it("streams picked files and zips to disk, stopping on a full disk and cleaning up", async () => {
    const { s } = await importerOn();
    const total = 100 * 1024 ** 3;
    const disk = async () => ({ free: diskReserve(total) + 1000, total });
    const roomy = new Importer(s.core, { dir: join(s.dir, "imports") });
    const tight = new Importer(s.core, {
      dir: join(s.dir, "imports"),
      archiveLimits: { files: 100, disk },
    });
    const stream = (data: Uint8Array) => new Response(data).body;
    const idA = await roomy.newUpload();
    // A big picked file and a zip with a big entry: no size cap.
    expect(await roomy.addFile(idA, "a/CLAUDE.md", stream(enc("x".repeat(3_000_000))))).toBe(1);
    expect(await roomy.addFile(idA, "a/skip.bin", stream(enc("no")))).toBe(0);
    const zip = zipSync({ "CLAUDE.md": enc("y".repeat(2_000_000)), "pic.png": enc("p") });
    expect(await roomy.addFile(idA, "export.zip", stream(zip))).toBe(1);
    expect((await stat(join(s.dir, "imports", idA, "a", "CLAUDE.md"))).size).toBe(3_000_000);
    expect((await stat(join(s.dir, "imports", idA, "export", "CLAUDE.md"))).size).toBe(2_000_000);
    expect(await readdir(join(s.dir, "imports", idA))).not.toContain(
      expect.stringMatching(/part$/),
    );
    // A full disk: refused up front from the declared length, stopped midway otherwise, nothing left.
    const idB = await tight.newUpload();
    await expect(
      tight.addFile(idB, "CLAUDE.md", stream(enc("x".repeat(100))), 5000),
    ).rejects.toThrow(DiskFullError);
    await expect(tight.addFile(idB, "CLAUDE.md", stream(enc("x".repeat(5000))))).rejects.toThrow(
      DiskFullError,
    );
    await expect(
      tight.addFile(idB, "e.zip", stream(zipSync({ "CLAUDE.md": enc("y".repeat(50_000)) }))),
    ).rejects.toThrow(DiskFullError);
    const left: string[] = [];
    const walk = async (d: string) => {
      for (const e of await readdir(d, { withFileTypes: true }))
        e.isDirectory() ? await walk(join(d, e.name)) : left.push(e.name);
    };
    await walk(join(s.dir, "imports", idB));
    expect(left).toEqual([]);
    // Paths that leave the folder are still refused.
    await expect(roomy.addFile(idA, "../x.md", stream(enc("x")))).rejects.toThrow(/Bad file name/);
  });

  it("stops an archive that would eat the disk's reserve, and cleans up", async () => {
    const { s } = await importerOn();
    // A fake disk with 1000 bytes of room above the reserve.
    const total = 100 * 1024 ** 3;
    const disk = async () => ({ free: diskReserve(total) + 1000, total });
    const small = new Importer(s.core, {
      dir: join(s.dir, "imports"),
      archiveLimits: { files: 100, disk },
    });
    const bigZip = zipSync({ "p/.claude/projects/-a-b/1.jsonl": enc("x".repeat(100_000)) });
    await expect(
      small.openClaude("me", { kind: "archive", uploadId: await upload(small, bigZip) }),
    ).rejects.toThrow(DiskFullError);
    const bigTar = tarGz([["p/.claude/projects/-a-b/1.jsonl", "x".repeat(100_000)]]);
    await expect(
      small.openClaude("me", { kind: "archive", uploadId: await upload(small, bigTar) }),
    ).rejects.toThrow(DiskFullError);
    // Two files that fit one by one but not together: the second stops it.
    const two = zipSync({
      "p/.claude/projects/-a-b/1.jsonl": enc("x".repeat(600)),
      "p/.claude/projects/-a-b/2.jsonl": enc("y".repeat(600)),
    });
    await expect(
      small.openClaude("me", { kind: "archive", uploadId: await upload(small, two) }),
    ).rejects.toThrow(DiskFullError);
    // Nothing is left of any of them.
    expect(await tmpEntries(small)).toEqual([]);
    // The upload: refused up front when its declared size does not fit, stopped midway otherwise.
    const limits = { files: 1, disk };
    await expect(
      saveUpload(small.tmpDir, new Response(enc("x".repeat(100))).body, 5000, limits),
    ).rejects.toThrow(DiskFullError);
    await expect(
      saveUpload(small.tmpDir, new Response(enc("x".repeat(5000))).body, undefined, limits),
    ).rejects.toThrow(DiskFullError);
    expect(await tmpEntries(small)).toEqual([]);
    const ok = await saveUpload(small.tmpDir, new Response(enc("x".repeat(100))).body, 100, limits);
    expect(ok.bytes).toBe(100);
  });
});

describe("the routes (I.6)", () => {
  it("upload, open, list, preview, scan, give up", async () => {
    const s = await startServer(() => ({ text: "ok" }));
    cleanup.push(s.close);
    const site = FAR_SITE;
    const zip = zipSync(
      Object.fromEntries(Object.entries(HOME_FILES(site)).map(([k, v]) => [k, enc(v)])),
    );
    const auth = { authorization: `Bearer ${TOKEN}` };
    const up = await fetch(`${s.url}/api/import/claude/archive`, {
      method: "PUT",
      headers: auth,
      body: zip,
    });
    expect(up.status).toBe(200);
    const { uploadId, bytes } = (await up.json()) as { uploadId: string; bytes: number };
    expect(bytes).toBe(zip.length);

    expect(
      (await s.api("POST", "/api/import/claude/open", { source: { kind: "folder" } })).status,
    ).toBe(400);
    const open = await s.api<ClaudeOpened>("POST", "/api/import/claude/open", {
      source: { kind: "archive", uploadId },
    });
    expect(open.status).toBe(200);
    expect(open.body.shape).toBe("home");
    const base = `/api/import/claude/${open.body.id}/projects/${claudeSlug(site)}/conversations`;
    const list = await s.api<ClaudeConversationInfo[]>("GET", base);
    expect(list.body.map((c) => c.id).sort()).toEqual(["aaa", "bbb"]);
    const pv = await s.api<{ messages: unknown[] }>("GET", `${base}/aaa/preview?limit=2`);
    expect(pv.body.messages).toHaveLength(2);
    const scan = await s.api<ImportPreview>("POST", `/api/import/claude/${open.body.id}/scan`);
    expect(scan.body.items.map((i) => i.name)).toContain("site");
    expect(
      (
        await fetch(`${s.url}/api/import/preview/${scan.body.id}`, {
          method: "DELETE",
          headers: auth,
        })
      ).status,
    ).toBe(204);
    // Given up: the source went with it.
    expect((await s.api("GET", base)).status).toBe(400);
    expect(await readdir(join(s.dir, "tmp")).catch(() => [])).toEqual([]);
    // Without the token nothing is reachable.
    const anon = await fetch(`${s.url}/api/import/claude/open`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source: { kind: "home" } }),
    });
    expect(anon.status).toBe(401);
  });
});
