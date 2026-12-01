// Pixel sprites for the page and the app (G41.11, 3.15.0): what the Canvas needs to show a `.pxo`,
// `.aseprite` or `.ase` file and to work with it.
//   GET  /api/pixel/status                  {pixelorama:{wanted,found,version?,canDownload,size}, aseprite, display}
//   POST /api/pixel/install                 Pixelorama downloaded now, as a job with its bar
//   GET  /api/pixel/preview?scope&path      the file's spritesheet as a PNG (made by the program's CLI,
//                                           cached on the server by the file's bytes)
//   POST /api/pixel/frames {scope,path}     one PNG per frame into `<name>-frames/` beside the file
//   POST /api/pixel/atlas {scope,path}      the frames packed for Godot: atlas PNG + JSON + .tres
//   POST /api/pixel/open {scope,path}       «Apri in Pixelorama»: the editor, where there is a screen

import { readFile, rm } from "node:fs/promises";
import { posix } from "node:path";
import { LocalWorkspace } from "@redgiant/tools";
import type { Context, Hono } from "hono";
import {
  detached,
  execRunner,
  type Launcher,
  PIXELORAMA_VERSION,
  pixeloramaVersion,
  type Runner,
} from "./convert-programs.js";
import { rootOf } from "./convert-routes.js";
import { BadRequestError, NotFoundError, type RedGiantCore } from "./core.js";
import { hasScreen } from "./godot-routes.js";
import {
  asepriteArgs,
  cachedSheet,
  chooseEditor,
  exportFrames,
  extOf,
  findAseprite,
  isPixelFile,
  PIXELORAMA_SIZE,
  type PixelProgram,
  pixeloramaArgs,
  runSprites,
  stemOf,
} from "./pixelorama.js";

export interface PixelStatus {
  pixelorama: {
    wanted: string;
    pinned: string;
    found: boolean;
    version?: string;
    canDownload: boolean;
    size: string;
  };
  /** The person's own Aseprite was found (never downloaded). */
  aseprite: boolean;
  display: boolean;
}

// biome-ignore lint/suspicious/noExplicitAny: the app's own Env, kept private in app.ts
export function pixelRoutes<E extends { Variables: any }>(
  app: Hono<E>,
  core: RedGiantCore,
  owner: (c: Context<E>) => string,
  o: {
    launch?: Launcher;
    run?: Runner;
    display?: () => boolean;
    aseprite?: () => string | undefined;
  } = {},
): void {
  const launch = o.launch ?? detached;
  const run = o.run ?? execRunner;
  const display = o.display ?? (() => hasScreen());
  const aseprite = o.aseprite ?? (() => findAseprite());
  const versions = new Map<string, string | undefined>();

  const status = async (): Promise<PixelStatus> => {
    const exe = core.programs.find("pixelorama");
    let version: string | undefined;
    if (exe) {
      if (!versions.has(exe)) {
        const r = await run(exe, pixeloramaArgs.version(), { timeoutMs: 20_000 });
        versions.set(exe, r.exitCode === 0 ? r.stdout.match(/\d+\.\d+(\.\d+)?/)?.[0] : undefined);
      }
      version = versions.get(exe);
    }
    return {
      pixelorama: {
        wanted: pixeloramaVersion(),
        pinned: PIXELORAMA_VERSION,
        found: !!exe,
        ...(version && { version }),
        canDownload: core.programs.canDownload("pixelorama"),
        size: PIXELORAMA_SIZE,
      },
      aseprite: !!aseprite(),
      display: display(),
    };
  };

  /** The file's path, checked: a pixel file that is there. Returns its folder's root and bytes. */
  const fileOf = async (ownerId: string, scope: string | undefined, path: string | undefined) => {
    if (!scope || !path) throw new BadRequestError("Give scope and path");
    if (!isPixelFile(path)) throw new BadRequestError("Give a .pxo, .aseprite or .ase file");
    const root = await rootOf(core, ownerId, scope);
    const ws = new LocalWorkspace(root);
    if (!(await ws.isFile(path))) throw new NotFoundError(`${path} is not there`);
    return { root, ws, abs: await ws.resolve(path) };
  };

  /** The program that reads this file here, or an answer in plain words. */
  const programOf = (path: string): PixelProgram => {
    const ase = aseprite();
    if (chooseEditor(path, !!ase) === "aseprite" && ase) return { kind: "aseprite", exe: ase };
    const exe = core.programs.find("pixelorama");
    if (!exe) throw new NotFoundError("Pixelorama is not on this computer yet: download it first");
    return { kind: "pixelorama", exe };
  };

  app.get("/api/pixel/status", async (c) => c.json(await status(), 200));

  app.post("/api/pixel/install", async (c) => {
    const o2 = owner(c);
    const job = core.jobs.start(
      o2,
      "pixelorama_install",
      ["tool_download", "tool_unpack"],
      async (h) => {
        if (!core.programs.find("pixelorama")) await core.programs.ensure(o2, "pixelorama", h);
        h.skip("tool_download");
        h.skip("tool_unpack");
        versions.clear();
        return { installed: true };
      },
    );
    return c.json(job, 202);
  });

  app.get("/api/pixel/preview", async (c) => {
    const f = await fileOf(owner(c), c.req.query("scope"), c.req.query("path"));
    const path = c.req.query("path") as string;
    const program = programOf(path);
    const bytes = await readFile(f.abs);
    const png = await cachedSheet({
      dataDir: core.dataDir,
      bytes,
      ext: extOf(path),
      program,
      run,
      signal: c.req.raw.signal,
    }).catch((err) => {
      throw new BadRequestError((err as Error).message);
    });
    return c.body(new Uint8Array(await readFile(png)), 200, {
      "content-type": "image/png",
      "cache-control": "private, max-age=60",
    });
  });

  /** The frames of a file as PNG files beside it; returns their paths. */
  const framesOf = async (ownerId: string, scope: string, path: string) => {
    core.assertWritable(ownerId, scope);
    const f = await fileOf(ownerId, scope, path);
    const program = programOf(path);
    const dir = posix.dirname(path);
    const folder = `${dir === "." ? "" : `${dir}/`}${stemOf(path)}-frames`;
    const absDir = await f.ws.resolve(folder);
    await rm(absDir, { recursive: true, force: true });
    const files = await exportFrames(program, f.abs, absDir, { run }).catch((err) => {
      throw new BadRequestError((err as Error).message);
    });
    return {
      folder,
      files: files.map((p) => `${folder}/${posix.basename(p.replace(/\\/g, "/"))}`),
    };
  };

  app.post("/api/pixel/frames", async (c) => {
    const b = await c.req
      .json<{ scope?: string; path?: string }>()
      .catch(() => ({}) as { scope?: string; path?: string });
    if (!b.scope || !b.path) throw new BadRequestError("Give scope and path");
    const r = await framesOf(owner(c), b.scope, b.path);
    await core.store.append({
      ownerId: owner(c),
      projectId: b.scope.startsWith("project:") ? b.scope.slice(8) : null,
      body: {
        type: "workspace.changed",
        payload: { scope: b.scope, action: "write", path: r.folder, by: "human" },
      },
    });
    return c.json(r, 200);
  });

  app.post("/api/pixel/atlas", async (c) => {
    const o2 = owner(c);
    const b = await c.req
      .json<{ scope?: string; path?: string }>()
      .catch(() => ({}) as { scope?: string; path?: string });
    if (!b.scope || !b.path) throw new BadRequestError("Give scope and path");
    core.assertWritable(o2, b.scope);
    const f = await fileOf(o2, b.scope, b.path);
    // The Godot project the file sits in (the nearest folder up with a project.godot).
    let project: string | undefined;
    for (let d = posix.dirname(b.path); ; d = posix.dirname(d)) {
      if (await f.ws.isFile(d === "." ? "project.godot" : `${d}/project.godot`)) {
        project = d;
        break;
      }
      if (d === "." || d === "/") break;
    }
    // The page's «atlas» uses the program that is already here (the person downloads it first).
    const programs = { ensure: async () => programOf(b.path as string).exe };
    const dir = posix.dirname(b.path);
    const made = await runSprites(
      f.ws,
      { source: b.path, out: dir === "." ? "sprites" : `${dir}/sprites` },
      {
        programs,
        ownerId: o2,
        run,
        aseprite,
        project,
      },
    ).catch((err) => {
      throw new BadRequestError((err as Error).message);
    });
    return c.json(made, 200);
  });

  app.post("/api/pixel/open", async (c) => {
    const b = await c.req
      .json<{ scope?: string; path?: string }>()
      .catch(() => ({}) as { scope?: string; path?: string });
    if (!display()) throw new BadRequestError("This computer has no screen to open the editor on");
    if (b.scope) core.assertWritable(owner(c), b.scope);
    const f = await fileOf(owner(c), b.scope, b.path);
    const p = programOf(b.path as string);
    await core.editor.flush();
    launch(p.exe, (p.kind === "aseprite" ? asepriteArgs : pixeloramaArgs).editor(f.abs));
    return c.json({ opened: true, program: p.kind }, 200);
  });
}
