// Godot's routes (G41.10, 3.15.0): what the page and the app need to play a game in the Canvas.
//   GET  /api/godot/status                   {wanted, found, version?, canDownload, templates, display}
//   GET  /api/godot/info?scope&path          the same, and what `project.godot` asks (version advice)
//   POST /api/godot/install                  Godot downloaded now, as a job with its bar
//   POST /api/godot/preview {scope,path,templates?}
//                                            «Prova il gioco»: the web export into `build/web` as a job;
//                                            its result `{path}` is the page the Canvas opens. The
//                                            export templates (1.3 GB) come only with `templates: true`
//                                            (the page asks the person first)
//   POST /api/godot/open {scope,path}        «Apri in Godot»: the editor, where there is a screen

import { posix } from "node:path";
import { LocalWorkspace } from "@redgiant/tools";
import type { Context, Hono } from "hono";
import {
  detached,
  execRunner,
  GODOT_VERSION,
  godotVersion,
  type Launcher,
  PROGRAMS,
  type Runner,
} from "./convert-programs.js";
import { rootOf } from "./convert-routes.js";
import { BadRequestError, NotFoundError, type RedGiantCore } from "./core.js";
import {
  godotArgs,
  inProject,
  parseGodotVersion,
  previewProject,
  projectName,
  projectVersion,
  TEMPLATE_STEPS,
  TEMPLATES_SIZE,
  templatesReady,
  versionAdvice,
} from "./godot.js";
import { JobFailure } from "./jobs.js";

/** Whether this computer has a screen the editor can open on (a server in a rack has none). */
export const hasScreen = (platform = process.platform, env: NodeJS.ProcessEnv = process.env) =>
  platform === "win32" || platform === "darwin" || !!env.DISPLAY || !!env.WAYLAND_DISPLAY;

export interface GodotStatus {
  /** The version Rasgeth runs (REDGIANT_GODOT_VERSION, else the pinned one). */
  wanted: string;
  pinned: string;
  found: boolean;
  /** The version of the program found, when it answered. */
  version?: string;
  canDownload: boolean;
  /** About how much Godot weighs to download. */
  size: string;
  templates: boolean;
  templatesSize: string;
  display: boolean;
}

// biome-ignore lint/suspicious/noExplicitAny: the app's own Env, kept private in app.ts
export function godotRoutes<E extends { Variables: any }>(
  app: Hono<E>,
  core: RedGiantCore,
  owner: (c: Context<E>) => string,
  o: { launch?: Launcher; run?: Runner; display?: () => boolean } = {},
): void {
  const launch = o.launch ?? detached;
  const run = o.run ?? execRunner;
  const display = o.display ?? (() => hasScreen());
  const versions = new Map<string, string | undefined>();

  const status = async (): Promise<GodotStatus> => {
    const exe = core.programs.find("godot");
    let version: string | undefined;
    if (exe) {
      if (!versions.has(exe)) {
        const r = await run(exe, godotArgs.version(), { timeoutMs: 20_000 });
        versions.set(exe, r.exitCode === 0 ? parseGodotVersion(r.stdout)?.version : undefined);
      }
      version = versions.get(exe);
    }
    return {
      wanted: godotVersion(),
      pinned: GODOT_VERSION,
      found: !!exe,
      ...(version && { version }),
      canDownload: core.programs.canDownload("godot"),
      size: PROGRAMS.godot.size.split(" (")[0] ?? "",
      templates: exe ? templatesReady(exe, godotVersion()) : false,
      templatesSize: TEMPLATES_SIZE,
      display: display(),
    };
  };

  /** The project's folder (relative) from the path of its project.godot. */
  const projectDir = (path: string | undefined) => {
    if (!path || posix.basename(path) !== "project.godot")
      throw new BadRequestError("Give the path of a project.godot");
    return posix.dirname(path);
  };

  app.get("/api/godot/status", async (c) => c.json(await status(), 200));

  app.get("/api/godot/info", async (c) => {
    const root = await rootOf(core, owner(c), c.req.query("scope") ?? "");
    const path = c.req.query("path");
    projectDir(path);
    const text = await new LocalWorkspace(root).readText(path as string).catch(() => "");
    const st = await status();
    const asked = projectVersion(text);
    const advice = versionAdvice(asked, st.version ?? st.wanted);
    return c.json(
      {
        ...st,
        ...(projectName(text) && { name: projectName(text) }),
        ...(asked && { projectVersion: asked }),
        ...(advice && { advice }),
      },
      200,
    );
  });

  app.post("/api/godot/install", async (c) => {
    const o2 = owner(c);
    const job = core.jobs.start(
      o2,
      "godot_install",
      ["tool_download", "tool_unpack"],
      async (h) => {
        if (!core.programs.find("godot")) await core.programs.ensure(o2, "godot", h);
        h.skip("tool_download");
        h.skip("tool_unpack");
        versions.clear();
        return { installed: true };
      },
    );
    return c.json(job, 202);
  });

  app.post("/api/godot/preview", async (c) => {
    const o2 = owner(c);
    const b = await c.req
      .json<{ scope?: string; path?: string; templates?: boolean }>()
      .catch(() => ({}) as { scope?: string; path?: string; templates?: boolean });
    if (!b.scope) throw new BadRequestError("Give scope and path");
    const dir = projectDir(b.path);
    core.assertWritable(o2, b.scope);
    const root = await rootOf(core, o2, b.scope);
    const ws = new LocalWorkspace(root);
    if (!(await ws.isFile(b.path as string))) throw new NotFoundError(`${b.path} is not there`);
    const known = core.programs.find("godot");
    // The templates are a big download: only with the person's yes (the page asks first).
    if ((!known || !templatesReady(known, godotVersion())) && b.templates !== true)
      return c.json({ needs: "templates", size: TEMPLATES_SIZE }, 200);
    const job = core.jobs.start(
      o2,
      "godot_preview",
      ["tool_download", "tool_unpack", ...TEMPLATE_STEPS, "godot_export"],
      async (h) => {
        const exe = known ?? (await core.programs.ensure(o2, "godot", h));
        h.skip("tool_download");
        h.skip("tool_unpack");
        if (!templatesReady(exe, godotVersion()))
          await core.godotTemplates.ensureTemplates(o2, exe, h);
        for (const s of TEMPLATE_STEPS) h.skip(s);
        h.step("godot_export");
        const r = await previewProject({ ws, program: exe, project: dir, signal: h.signal });
        if (!r.ok) {
          const why = r.export.messages
            .filter((m) => m.kind === "error")
            .slice(0, 5)
            .map((m) => m.message)
            .join("; ");
          throw new JobFailure(
            "godot_export",
            `The web export failed: ${why || r.export.output.slice(-300) || "no message"}`,
          );
        }
        await core.store.append({
          ownerId: o2,
          projectId: b.scope?.startsWith("project:") ? b.scope.slice(8) : null,
          body: {
            type: "workspace.changed",
            payload: { scope: b.scope as string, action: "write", path: r.path, by: "human" },
          },
        });
        return { path: r.path, threads: r.threads };
      },
      { name: posix.basename(dir) === "." ? "project.godot" : posix.basename(dir) },
    );
    return c.json(job, 202);
  });

  app.post("/api/godot/open", async (c) => {
    const o2 = owner(c);
    const b = await c.req
      .json<{ scope?: string; path?: string }>()
      .catch(() => ({}) as { scope?: string; path?: string });
    if (!b.scope) throw new BadRequestError("Give scope and path");
    const dir = projectDir(b.path);
    if (!display()) throw new BadRequestError("This computer has no screen to open Godot on");
    core.assertWritable(o2, b.scope);
    const exe = core.programs.find("godot");
    if (!exe) throw new NotFoundError("Godot is not on this computer yet: download it first");
    // What the editor holds is written first.
    await core.editor.flush();
    const root = await rootOf(core, o2, b.scope);
    const abs = await new LocalWorkspace(root).resolve(inProject(dir, ""));
    launch(exe, godotArgs.editor(abs));
    return c.json({ opened: true }, 200);
  });
}
