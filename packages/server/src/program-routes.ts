// The programs RedGiant finds or downloads for the agents, one generic pair of routes for the
// Connections page (2026-12-02), next to Godot's and Pixelorama's own:
//   GET  /api/programs               each program: id, name, found, version?, where?, size,
//                                    whether it can be downloaded on this system
//   POST /api/programs/:id/install   the program downloaded now, as a job with its bar
// Godot and Pixelorama keep their own routes (they also say what the editors need).

import type { Context, Hono } from "hono";
import { execRunner, PROGRAMS, type ProgramId, type Runner } from "./convert-programs.js";
import { BadRequestError, NotFoundError, type RedGiantCore } from "./core.js";

/** The programs shown as cards (Godot and Pixelorama have their own). */
export const CARD_PROGRAMS = ["blender", "libreoffice", "ffmpeg", "scribus"] as const;
export type CardProgram = (typeof CARD_PROGRAMS)[number];

/** How each one is asked for its version (Scribus needs a display for it: left out). */
const VERSION_ARGS: Partial<Record<CardProgram, string[]>> = {
  blender: ["--version"],
  libreoffice: ["--version"],
  ffmpeg: ["-version"],
};

export interface ProgramInfo {
  id: CardProgram;
  name: string;
  found: boolean;
  /** The version the program answered with, when it did. */
  version?: string;
  /** Where it was found on this computer. */
  where?: string;
  /** About how much it weighs to download, e.g. "275-410 MB". */
  size: string;
  canDownload: boolean;
}

/** The weight in the program's description: «about 275-410 MB (…)» gives «275-410 MB». */
export const sizeOf = (id: ProgramId): string =>
  PROGRAMS[id].size.match(/\d+(?:-\d+)?\s*[MG]B/)?.[0] ?? "";

// biome-ignore lint/suspicious/noExplicitAny: the app's own Env, kept private in app.ts
export function programRoutes<E extends { Variables: any }>(
  app: Hono<E>,
  core: RedGiantCore,
  owner: (c: Context<E>) => string,
  o: { run?: Runner } = {},
): void {
  const run = o.run ?? execRunner;
  const versions = new Map<string, string | undefined>();

  const info = async (id: CardProgram): Promise<ProgramInfo> => {
    const exe = core.programs.find(id);
    let version: string | undefined;
    const args = VERSION_ARGS[id];
    if (exe && args) {
      if (!versions.has(exe)) {
        const r = await run(exe, args, { timeoutMs: 20_000 }).catch(() => undefined);
        versions.set(exe, r?.exitCode === 0 ? r.stdout.match(/\d+\.\d+(\.\d+)?/)?.[0] : undefined);
      }
      version = versions.get(exe);
    }
    return {
      id,
      name: PROGRAMS[id].name,
      found: !!exe,
      ...(version && { version }),
      ...(exe && { where: exe }),
      size: sizeOf(id),
      canDownload: core.programs.canDownload(id),
    };
  };

  app.get("/api/programs", async (c) =>
    c.json(await Promise.all(CARD_PROGRAMS.map((id) => info(id))), 200),
  );

  app.post("/api/programs/:id/install", async (c) => {
    const id = c.req.param("id") as CardProgram;
    if (!(CARD_PROGRAMS as readonly string[]).includes(id))
      throw new NotFoundError(`Unknown program "${id}"`);
    if (!core.programs.find(id) && !core.programs.canDownload(id))
      throw new BadRequestError(`${PROGRAMS[id].name} cannot be downloaded on this computer`);
    const o2 = owner(c);
    const job = core.jobs.start(
      o2,
      `${id}_install`,
      ["tool_download", "tool_unpack"],
      async (h) => {
        if (!core.programs.find(id)) await core.programs.ensure(o2, id, h);
        h.skip("tool_download");
        h.skip("tool_unpack");
        versions.clear();
        return { installed: true };
      },
    );
    return c.json(job, 202);
  });
}
