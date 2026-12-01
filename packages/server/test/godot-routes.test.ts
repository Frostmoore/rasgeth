// Godot's routes (G41.10): the status and the project's info (the version it asks for), «Prova il
// gioco» as a job (the templates only with a yes), the install job, «Apri in Godot» only where there
// is a screen. The program is a small shell script that answers like Godot would; nothing downloads.

import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BadRequestError, NotFoundError } from "../src/core.js";
import { GodotTemplates } from "../src/godot.js";
import { godotRoutes, hasScreen } from "../src/godot-routes.js";
import { Jobs } from "../src/jobs.js";
import { writeFakeProgram } from "./fake-program.js";

let root: string;
let exe: string;
let projectDir: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "rg-godot-routes-"));
  projectDir = join(root, "ws");
  await mkdir(join(projectDir, "game"), { recursive: true });
  await writeFile(
    join(projectDir, "game", "project.godot"),
    'config_version=5\n\n[application]\n\nconfig/name="Pong"\nrun/main_scene="res://main.tscn"\nconfig/features=PackedStringArray("4.3")\n',
  );
  await mkdir(join(root, "bin"), { recursive: true });
  exe = join(root, "bin", "Godot_v4.7.2-stable_linux.x86_64");
  // `--version` answers; an export writes its output file (the last argument).
  await writeFakeProgram(
    exe,
    [
      'const fs = require("node:fs"), path = require("node:path");',
      "const a = process.argv.slice(2);",
      'if (a.join(" ").includes("--version")) { console.log("4.7.2.stable.official.abc"); process.exit(0); }',
      // The output path is relative to the project folder (--path), as Godot reads it.
      'const i = a.indexOf("--path"); const p = i >= 0 ? a[i + 1] : ".";',
      "const out = path.resolve(p, a[a.length - 1]); fs.mkdirSync(path.dirname(out), { recursive: true });",
      'fs.writeFileSync(out, "<html>game</html>\\n"); fs.writeFileSync(path.join(path.dirname(out), "index.wasm"), "wasm\\n");',
      "",
    ].join("\n"),
  );
  await writeFile(join(root, "bin", "._sc_"), "");
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function setup(o: { found?: boolean; templates?: boolean; display?: boolean } = {}) {
  const launched: [string, string[]][] = [];
  const ensured: string[] = [];
  const jobs = new Jobs();
  let found = o.found ?? true;
  const dir = join(root, "bin", "editor_data", "export_templates", "4.7.2.stable");
  const core = {
    jobs,
    programs: {
      find: () => (found ? exe : undefined),
      canDownload: () => true,
      ensure: async () => {
        ensured.push("godot");
        found = true;
        return exe;
      },
    },
    godotTemplates: new GodotTemplates({ jobs }),
    projects: { get: async () => ({ path: projectDir }) },
    assertWritable: () => {},
    store: { append: async () => {} },
    editor: { flush: async () => {} },
  };
  // Templates "downloaded" by a fake: their version.txt appears.
  core.godotTemplates.ensureTemplates = async () => {
    ensured.push("templates");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "version.txt"), "4.7.2.stable");
  };
  if (o.templates) {
    return mk(core, launched, ensured, dir, o).then(async (a) => {
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "version.txt"), "4.7.2.stable");
      return a;
    });
  }
  return mk(core, launched, ensured, dir, o);
}

async function mk(
  core: object,
  launched: [string, string[]][],
  ensured: string[],
  dir: string,
  o: { display?: boolean },
) {
  const app = new Hono();
  app.onError((err, c) =>
    err instanceof BadRequestError
      ? c.json({ error: err.message }, 400)
      : err instanceof NotFoundError
        ? c.json({ error: err.message }, 404)
        : c.json({ error: String(err) }, 500),
  );
  godotRoutes(app as never, core as never, () => "me", {
    launch: (f, a) => launched.push([f, a]),
    display: () => o.display ?? false,
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await app.request(path, {
      method,
      ...(body !== undefined && {
        body: JSON.stringify(body),
        headers: { "content-type": "application/json" },
      }),
    });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  const jobOf = async (id: string) => {
    for (let i = 0; i < 200; i++) {
      const j = (core as { jobs: Jobs }).jobs.get("me", id);
      if (j && j.state !== "running") return j;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("the job did not end");
  };
  return { call, launched, ensured, dir, jobOf };
}

describe("godot routes", () => {
  it("says what is on this computer: version, templates, a screen", async () => {
    const a = await setup({ display: true });
    const r = await a.call("GET", "/api/godot/status");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      wanted: "4.7.2",
      pinned: "4.7.2",
      found: true,
      version: "4.7.2",
      canDownload: true,
      size: "78-170 MB",
      templates: false,
      templatesSize: "1.3 GB",
      display: true,
    });
    const none = await (await setup({ found: false })).call("GET", "/api/godot/status");
    expect(none.body.found).toBe(false);
    expect(none.body.version).toBeUndefined();
    expect(hasScreen("win32", {})).toBe(true);
    expect(hasScreen("darwin", {})).toBe(true);
    expect(hasScreen("linux", {})).toBe(false);
    expect(hasScreen("linux", { DISPLAY: ":0" })).toBe(true);
  });

  it("reads what project.godot asks for", async () => {
    const a = await setup();
    const r = await a.call("GET", "/api/godot/info?scope=project:p&path=game/project.godot");
    expect(r.body).toMatchObject({ name: "Pong", projectVersion: "4.3" });
    expect(String(r.body.advice)).toMatch(/made with Godot 4\.3; this is Godot 4\.7\.2/);
    expect((await a.call("GET", "/api/godot/info?scope=project:p&path=game/main.gd")).status).toBe(
      400,
    );
  });

  it("preview: no job without the person's yes to the templates", async () => {
    const a = await setup();
    const r = await a.call("POST", "/api/godot/preview", {
      scope: "project:p",
      path: "game/project.godot",
    });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ needs: "templates", size: "1.3 GB" });
    expect(a.ensured).toEqual([]);
    expect(existsSync(join(projectDir, "game", "build"))).toBe(false);
  });

  it("preview: with the yes, templates then the web export; the job's result is the page to open", async () => {
    const a = await setup();
    const r = await a.call("POST", "/api/godot/preview", {
      scope: "project:p",
      path: "game/project.godot",
      templates: true,
    });
    expect(r.status).toBe(202);
    const job = await a.jobOf(String(r.body.id));
    expect(job.state).toBe("done");
    expect(job.result).toEqual({ path: "game/build/web/index.html", threads: false });
    expect(a.ensured).toEqual(["templates"]);
    expect(await readFile(join(projectDir, "game/build/web/index.html"), "utf8")).toContain("game");
    // The Web preset was written (single thread) in the project.
    expect(await readFile(join(projectDir, "game/export_presets.cfg"), "utf8")).toContain(
      "variant/thread_support=false",
    );
    expect(job.steps.map((s) => s.id)).toEqual([
      "tool_download",
      "tool_unpack",
      "godot_templates_download",
      "godot_templates_unpack",
      "godot_export",
    ]);
  });

  it("preview: with the templates already there it starts at once, without asking", async () => {
    const a = await setup({ templates: true });
    const r = await a.call("POST", "/api/godot/preview", {
      scope: "project:p",
      path: "game/project.godot",
    });
    expect(r.status).toBe(202);
    expect((await a.jobOf(String(r.body.id))).state).toBe("done");
    expect(a.ensured).toEqual([]);
  });

  it("preview: a failed export fails the job with Godot's words", async () => {
    await writeFakeProgram(
      exe,
      'console.log("ERROR: No export template found at the expected path: web_nothreads_debug.zip"); process.exit(1);',
    );
    const a = await setup({ templates: true });
    const r = await a.call("POST", "/api/godot/preview", {
      scope: "project:p",
      path: "game/project.godot",
    });
    const job = await a.jobOf(String(r.body.id));
    expect(job.state).toBe("failed");
    expect(job.error?.message).toContain("No export template found");
  });

  it("preview and open want a project.godot", async () => {
    const a = await setup({ display: true });
    for (const route of ["preview", "open"])
      expect(
        (await a.call("POST", `/api/godot/${route}`, { scope: "project:p", path: "game/main.gd" }))
          .status,
      ).toBe(400);
  });

  it("install: Godot downloaded as a job, once", async () => {
    const a = await setup({ found: false });
    const r = await a.call("POST", "/api/godot/install", {});
    expect(r.status).toBe(202);
    expect((await a.jobOf(String(r.body.id))).state).toBe("done");
    expect(a.ensured).toEqual(["godot"]);
    // Found now: a second install downloads nothing.
    const again = await a.call("POST", "/api/godot/install", {});
    await a.jobOf(String(again.body.id));
    expect(a.ensured).toEqual(["godot"]);
  });

  it("open: the editor on the project, only where there is a screen", async () => {
    const a = await setup({ display: true });
    const r = await a.call("POST", "/api/godot/open", {
      scope: "project:p",
      path: "game/project.godot",
    });
    expect(r.status).toBe(200);
    expect(a.launched).toEqual([[exe, ["--editor", "--path", join(projectDir, "game")]]]);
    const headless = await setup({ display: false });
    expect(
      (
        await headless.call("POST", "/api/godot/open", {
          scope: "project:p",
          path: "game/project.godot",
        })
      ).status,
    ).toBe(400);
    expect(headless.launched).toEqual([]);
    const missing = await setup({ display: true, found: false });
    expect(
      (
        await missing.call("POST", "/api/godot/open", {
          scope: "project:p",
          path: "game/project.godot",
        })
      ).status,
    ).toBe(404);
  });
});
