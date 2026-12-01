// Pixel sprites (G41.11, 3.15.0): Pixelorama (MIT), downloaded once when needed (convert-programs.ts),
// and Aseprite when the person already has it (never downloaded: its EULA forbids it). Their command
// lines export what Rasgeth needs without a window:
//   - a spritesheet PNG: the preview the Canvas shows for a `.pxo`, `.aseprite` or `.ase` file
//     (kept in a cache under `<data>/cache/pixel`, keyed by the file's bytes);
//   - one PNG per frame: they stay ordinary pictures, editable in the picture editor, and are what
//     the `sprites` action of the `godot` tool packs into an atlas + `SpriteFrames`.
// The command lines and the file choice are pure functions (tested as tables); the programs run on
// the server's computer (the shared directory is the same one the sandbox sees). Pixelorama's CLI
// is Godot's (`--headless --quit -- <options> <file>`): whether it works in a container with no
// screen is tried by `pixelorama.docker.test.ts` (not run in the agents' Docker: it needs the build).

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { delimiter, join, posix, win32 } from "node:path";
import { LocalWorkspace, type Workspace } from "@redgiant/tools";
import { z } from "zod";
import { execRunner, type Programs, type Runner } from "./convert-programs.js";
import {
  type AnimationSpec,
  buildSprites,
  DEFAULT_FPS,
  type Direction,
  type PackOptions,
} from "./sprites.js";

/** The files Pixelorama and Aseprite make (by extension, lower case, no dot). */
export const PIXEL_EXTENSIONS = ["pxo", "aseprite", "ase"] as const;

export const isPixelFile = (path: string): boolean =>
  (PIXEL_EXTENSIONS as readonly string[]).includes(
    (path.split(/[\\/]/).pop() ?? path).split(".").slice(1).pop()?.toLowerCase() ?? "",
  );

export const extOf = (path: string) => (path.split(".").pop() ?? "").toLowerCase();
export const stemOf = (path: string) =>
  (path.replace(/\\/g, "/").split("/").pop() ?? path).replace(/\.[^.]*$/, "");

/** About how much Pixelorama weighs to download (the file of each system, 30-75 MB). */
export const PIXELORAMA_SIZE = "30-75 MB";

// ---------------------------------------------------------------- Command lines

/** Pixelorama's command line: Godot's options, then `--`, then its own, then the file. */
export const pixeloramaArgs = {
  /** What it prints for `--version` (a smoke test that also works headless). */
  version: () => ["--headless", "--quit", "--", "--version"],
  /** One PNG with every frame side by side. */
  sheet: (file: string, out: string, scale = 1) => [
    "--headless",
    "--quit",
    "--",
    "--export",
    "--spritesheet",
    ...(scale > 1 ? ["--scale", String(scale)] : []),
    "--output",
    out,
    file,
  ],
  /** One PNG per frame (`out` is the first name; Pixelorama numbers the files). */
  frames: (file: string, out: string) => [
    "--headless",
    "--quit",
    "--",
    "--export",
    "--output",
    out,
    file,
  ],
  /** The editor, on a file. */
  editor: (file: string) => [file],
};

/** Aseprite's batch mode (the person's own copy). */
export const asepriteArgs = {
  version: () => ["--version"],
  sheet: (file: string, out: string) => ["-b", file, "--sheet", out, "--sheet-type", "horizontal"],
  /** `{frame}` is Aseprite's own number. */
  frames: (file: string, outBase: string) => ["-b", file, "--save-as", `${outBase}_{frame}.png`],
  editor: (file: string) => [file],
};

/** Aseprite where it usually is (a Steam or itch install, a package): never downloaded. */
export function findAseprite(
  env: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
  exists: (p: string) => boolean = existsSync,
): string | undefined {
  const own = env.REDGIANT_ASEPRITE;
  if (own && exists(own)) return own;
  const win = platform === "win32";
  for (const d of (env.PATH ?? env.Path ?? "").split(delimiter)) {
    for (const n of win ? ["aseprite.exe"] : ["aseprite"]) {
      const p = d && join(d, n);
      if (p && exists(p)) return p;
    }
  }
  if (win) {
    const pf = [env.ProgramFiles ?? "C:\\Program Files", env["ProgramFiles(x86)"] ?? ""].filter(
      Boolean,
    );
    return [
      ...pf.map((r) => win32.join(r, "Aseprite", "Aseprite.exe")),
      ...pf.map((r) => win32.join(r, "Steam", "steamapps", "common", "Aseprite", "Aseprite.exe")),
    ].find((p) => exists(p));
  }
  if (platform === "darwin")
    return [
      "/Applications/Aseprite.app/Contents/MacOS/aseprite",
      `${env.HOME ?? ""}/Library/Application Support/Steam/steamapps/common/Aseprite/Aseprite.app/Contents/MacOS/aseprite`,
    ].find((p) => exists(p));
  return [
    "/usr/bin/aseprite",
    "/usr/local/bin/aseprite",
    `${env.HOME ?? ""}/.steam/steam/steamapps/common/Aseprite/aseprite`,
  ].find((p) => exists(p));
}

export type PixelEditor = "pixelorama" | "aseprite";
export interface PixelProgram {
  kind: PixelEditor;
  exe: string;
}

/**
 * Which program reads a file: a `.pxo` only Pixelorama; an Aseprite file Aseprite when the person
 * has it (its own format, its own CLI), else Pixelorama (which imports it).
 */
export function chooseEditor(file: string, aseprite: boolean): PixelEditor {
  return extOf(file) !== "pxo" && aseprite ? "aseprite" : "pixelorama";
}

/** The numbers inside a file name, for ordering `x_2.png` before `x_10.png`. */
export const naturalOrder = (a: string, b: string) =>
  a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });

// ---------------------------------------------------------------- Running them

export interface PixelRun {
  run?: Runner | undefined;
  signal?: AbortSignal | undefined;
  timeoutMs?: number;
}

/** The PNGs in a folder, in natural order (absolute paths). */
async function pngsIn(dir: string): Promise<string[]> {
  return (await readdir(dir).catch(() => [] as string[]))
    .filter((n) => n.toLowerCase().endsWith(".png"))
    .sort(naturalOrder)
    .map((n) => join(dir, n));
}

const tail = (s: string, n = 300) => (s.length > n ? `…${s.slice(-n)}` : s);

/**
 * Runs the export into `outDir`, emptied of PNGs first, and gives the PNGs it made. What counts is the
 * pictures, not the exit code: Pixelorama 1.2.4 writes the export and then crashes while quitting after
 * opening a `.pxo` (seen 2026-12-01: SIGSEGV on Linux, 0xC0000005 on Windows, the sheet already right).
 * No picture is an error, with the program's own words when it failed.
 */
async function runTool(
  p: PixelProgram,
  args: string[],
  outDir: string,
  o: PixelRun,
): Promise<string[]> {
  for (const old of await pngsIn(outDir)) await rm(old, { force: true });
  const r = await (o.run ?? execRunner)(p.exe, args, {
    cwd: outDir,
    timeoutMs: o.timeoutMs ?? 120_000,
    signal: o.signal,
  });
  const made = await pngsIn(outDir);
  if (made.length === 0 && r.exitCode !== 0)
    throw new Error(
      `${p.kind === "pixelorama" ? "Pixelorama" : "Aseprite"} could not export the file (${r.exitCode}): ${tail(`${r.stdout}\n${r.stderr}`.trim()) || "no message"}`,
    );
  if (made.length === 0) throw new Error("The program made no picture");
  return made;
}

/** One spritesheet PNG of the file, made in `outDir` (absolute path of the PNG). */
export async function exportSheet(
  p: PixelProgram,
  file: string,
  outDir: string,
  o: PixelRun & { scale?: number } = {},
): Promise<string> {
  await mkdir(outDir, { recursive: true });
  const out = join(outDir, "sheet.png");
  const found = await runTool(
    p,
    p.kind === "pixelorama"
      ? pixeloramaArgs.sheet(file, out, o.scale ?? 1)
      : asepriteArgs.sheet(file, out),
    outDir,
    o,
  );
  if (existsSync(out)) return out;
  // The program named it its own way: the only PNG there is the sheet.
  await rename(found[0] as string, out);
  return out;
}

/** One PNG per frame, made in `outDir` (absolute paths, in frame order). */
export async function exportFrames(
  p: PixelProgram,
  file: string,
  outDir: string,
  o: PixelRun = {},
): Promise<string[]> {
  await mkdir(outDir, { recursive: true });
  const base = stemOf(file);
  return runTool(
    p,
    p.kind === "pixelorama"
      ? pixeloramaArgs.frames(file, join(outDir, `${base}.png`))
      : asepriteArgs.frames(file, join(outDir, base)),
    outDir,
    o,
  );
}

// ---------------------------------------------------------------- The preview's cache

const inFlight = new Map<string, Promise<string>>();

/**
 * The spritesheet PNG of a file's bytes, from the cache (`<data>/cache/pixel/<hash>.png`) or made
 * now. The key is the bytes and the program that read them, so a changed file is made again and
 * an unchanged one never is. One run at a time per key.
 */
export function cachedSheet(o: {
  dataDir: string;
  bytes: Uint8Array;
  ext: string;
  program: PixelProgram;
  run?: Runner | undefined;
  signal?: AbortSignal | undefined;
}): Promise<string> {
  const key = createHash("sha256")
    .update(o.program.kind)
    .update("\0")
    .update(o.ext)
    .update("\0")
    .update(o.bytes)
    .digest("hex")
    .slice(0, 32);
  const cache = join(o.dataDir, "cache", "pixel");
  const png = join(cache, `${key}.png`);
  if (existsSync(png)) return Promise.resolve(png);
  const running = inFlight.get(key);
  if (running) return running;
  const p = (async () => {
    const work = join(cache, `${key}.work`);
    await rm(work, { recursive: true, force: true });
    await mkdir(work, { recursive: true });
    try {
      const input = join(work, `in.${o.ext}`);
      await writeFile(input, o.bytes);
      const sheet = await exportSheet(o.program, input, join(work, "out"), {
        run: o.run,
        signal: o.signal,
      });
      await rename(sheet, png);
      return png;
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  return p;
}

// ---------------------------------------------------------------- The `sprites` action

const num = (min: number, max: number) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : v),
    z.number().min(min).max(max),
  );
const flag = z.preprocess((v) => (v === "true" ? true : v === "false" ? false : v), z.boolean());

export const SpriteAnimationInput = z.object({
  name: z.string().min(1),
  from: num(0, 100_000).optional(),
  to: num(0, 100_000).optional(),
  fps: num(0.1, 240).optional(),
  loop: flag.optional(),
  direction: z.enum(["forward", "reverse", "pingpong"]).optional(),
});

export const SpritesInput = z.object({
  files: z.array(z.string().min(1)).min(1).max(2000).optional(),
  folder: z.string().min(1).optional(),
  source: z.string().min(1).optional(),
  animations: z.array(SpriteAnimationInput).max(200).optional(),
  fps: num(0.1, 240).optional(),
  loop: flag.optional(),
  columns: num(1, 1000).optional(),
  padding: num(0, 64).optional(),
  name: z.string().min(1).optional(),
  out: z.string().min(1).optional(),
});
export type SpritesInput = z.infer<typeof SpritesInput>;

export interface SpritesDeps {
  programs: Pick<Programs, "ensure">;
  ownerId: string;
  run?: Runner | undefined;
  signal?: AbortSignal | undefined;
  /** Where Aseprite is (tests: a fake). */
  aseprite?: () => string | undefined;
  /** The folder with project.godot, relative to the workspace (undefined: none). */
  project?: string | undefined;
}

const safeName = (s: string) =>
  s.replace(/[^\p{L}\p{N}_.-]+/gu, "_").replace(/^[._-]+/, "") || "sprites";

/** The program for a file: Aseprite if the person has it, else Pixelorama (downloaded if needed). */
export async function programFor(
  file: string,
  d: Pick<SpritesDeps, "programs" | "ownerId" | "aseprite">,
): Promise<PixelProgram> {
  const ase = (d.aseprite ?? (() => findAseprite()))();
  if (chooseEditor(file, !!ase) === "aseprite" && ase) return { kind: "aseprite", exe: ase };
  return { kind: "pixelorama", exe: await d.programs.ensure(d.ownerId, "pixelorama") };
}

/**
 * Frames to an atlas for Godot: the PNG files (or a folder of them, or the frames of a `.pxo` /
 * Aseprite file exported on the way), packed into `<out>/<name>.png` with its `.json` and the
 * `SpriteFrames` `.tres`. Returns the files made and the answer's text.
 */
export interface SpritesResult {
  text: string;
  png: string;
  json: string;
  tres: string;
  width: number;
  height: number;
  frameCount: number;
  animations: string[];
  /** The folder of exported frames, when the source was a pixel file. */
  framesDir?: string;
}

export async function runSprites(
  ws: Workspace,
  i: SpritesInput,
  d: SpritesDeps,
): Promise<SpritesResult> {
  if (ws.readOnly) throw new Error("This workspace is read-only.");
  const given = [i.files ? 1 : 0, i.folder ? 1 : 0, i.source ? 1 : 0].reduce((a, b) => a + b, 0);
  if (given !== 1) throw new Error("Give exactly one of files, folder or source.");
  const local = new LocalWorkspace(ws.root);
  const base = safeName(
    i.name ?? (i.source ? stemOf(i.source) : i.folder ? posix.basename(i.folder) : "sprites"),
  );
  const outDir = (i.out ?? (d.project && d.project !== "." ? `${d.project}/sprites` : "sprites"))
    .replace(/\\/g, "/")
    .replace(/\/+$/, "");
  await local.resolve(outDir);

  let rels: string[];
  let exported = "";
  let framesDir: string | undefined;
  if (i.source) {
    if (!isPixelFile(i.source)) throw new Error("source must be a .pxo, .aseprite or .ase file");
    if (!(await ws.isFile(i.source))) throw new Error(`${i.source} is not there`);
    const program = await programFor(i.source, d);
    framesDir = `${outDir}/${base}-frames`;
    const abs = await local.resolve(framesDir);
    await rm(abs, { recursive: true, force: true });
    const files = await exportFrames(program, await local.resolve(i.source), abs, d);
    rels = files.map((f) => `${framesDir}/${posix.basename(f.replace(/\\/g, "/"))}`);
    exported = ` The frames of ${i.source} (${files.length}) are in ${framesDir}/ as ordinary PNG files.`;
  } else if (i.folder) {
    rels = (await ws.glob("*.png", i.folder))
      .filter((f) => posix.dirname(f) === posix.normalize(i.folder as string).replace(/\/$/, ""))
      .sort(naturalOrder);
    if (rels.length === 0) throw new Error(`There are no PNG files in ${i.folder}`);
  } else rels = i.files as string[];

  const frames = [];
  for (const rel of rels) {
    if (!(await ws.isFile(rel))) throw new Error(`${rel} is not there`);
    frames.push({ name: posix.basename(rel), png: await readFile(await local.resolve(rel)) });
  }
  const animations: AnimationSpec[] | undefined = i.animations?.map((a) => ({
    name: a.name,
    from: a.from ?? 0,
    to: a.to ?? frames.length - 1,
    ...(a.fps !== undefined && { fps: a.fps }),
    ...(a.loop !== undefined && { loop: a.loop }),
    ...(a.direction && { direction: a.direction as Direction }),
  }));
  const project = d.project && d.project !== "." ? d.project : undefined;
  const png = `${outDir}/${base}.png`;
  // res:// is relative to the folder with project.godot; without one, to the workspace.
  const resPath =
    project && (png === project || png.startsWith(`${project}/`))
      ? png.slice(project.length + 1)
      : png;
  const pack: PackOptions = {
    ...(i.columns && { columns: i.columns }),
    ...(i.padding !== undefined && { padding: i.padding }),
  };
  const r = buildSprites({
    frames,
    ...(animations && { animations }),
    ...(i.fps !== undefined && { fps: i.fps }),
    ...(i.loop !== undefined && { loop: i.loop }),
    image: `${base}.png`,
    atlasPath: `res://${resPath}`,
    pack,
  });
  await mkdir(await local.resolve(outDir), { recursive: true });
  await writeFile(await local.resolve(png), r.png);
  await writeFile(
    await local.resolve(`${outDir}/${base}.json`),
    `${JSON.stringify(r.json, null, 2)}\n`,
  );
  await writeFile(await local.resolve(`${outDir}/${base}.tres`), r.tres);
  const list = r.animations
    .map(
      (a) =>
        `${a.name} (frames ${a.from}-${a.to}, ${a.fps ?? DEFAULT_FPS} fps${a.loop === false ? ", no loop" : ""})`,
    )
    .join("; ");
  const text = `Atlas ${png} (${r.width}x${r.height}, ${r.frameCount} frames), ${outDir}/${base}.json and ${outDir}/${base}.tres (SpriteFrames: res://${resPath.replace(/\.png$/, ".tres")}). Animations: ${list}. In Godot: an AnimatedSprite2D with sprite_frames set to the .tres, then play("${r.animations[0]?.name ?? "default"}").${exported}`;
  return {
    text,
    png,
    json: `${outDir}/${base}.json`,
    tres: `${outDir}/${base}.tres`,
    width: r.width,
    height: r.height,
    frameCount: r.frameCount,
    animations: r.animations.map((a) => a.name),
    ...(framesDir && { framesDir }),
  };
}
