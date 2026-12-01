// Sprite sheets for Godot (G41.11, 3.15.0): from the frames of an animation (PNG files) to one atlas
// PNG, a JSON in the style of Aseprite's `json-array`, and a `SpriteFrames` resource (`.tres`,
// format 3) an `AnimatedSprite2D` plays as it is, with no plugin in Godot. Everything here is a
// pure function (bytes in, bytes and text out): the `sprites` action of the `godot` tool reads and
// writes the files, the tests check the packing and the `.tres` as tables, and the Docker test
// (`godot.docker.test.ts`) loads the `.tres` in the real Godot.
//
// PNG reading and writing is the repository's own (`fast-png`, through convert-js.ts): no new
// dependency.

import { pngOf, type Rgba, rgbaOf } from "./convert-js.js";

export interface SpriteFrame {
  /** The frame's name (its file name without the folder), kept in the JSON. */
  name: string;
  width: number;
  height: number;
  /** RGBA, 8 bits per channel. */
  data: Uint8Array;
}

export type Direction = "forward" | "reverse" | "pingpong";

export interface AnimationSpec {
  name: string;
  /** Index of the first frame (0-based, in the order the frames were given) and of the last. */
  from: number;
  to: number;
  fps?: number;
  loop?: boolean;
  direction?: Direction;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PackOptions {
  /** A grid with this many cells per row (all cells as big as the biggest frame). */
  columns?: number;
  /** Empty pixels between frames (default 0: pixel art wants none, with nearest filtering). */
  padding?: number;
  /** The widest the atlas may be when frames are packed by rows (default 2048). */
  maxWidth?: number;
}

export interface Atlas {
  width: number;
  height: number;
  data: Uint8Array;
  rects: Rect[];
}

export const MAX_ATLAS_SIDE = 16384;
export const DEFAULT_FPS = 12;

const fail = (m: string): never => {
  throw new Error(m);
};

/** Where each frame goes, and how big the atlas is. Frames keep the order they were given. */
export function layoutFrames(
  sizes: { width: number; height: number }[],
  o: PackOptions = {},
): { width: number; height: number; rects: Rect[] } {
  if (sizes.length === 0) return fail("There are no frames to pack");
  const pad = Math.max(0, Math.floor(o.padding ?? 0));
  const rects: Rect[] = [];
  let width = 0;
  let height = 0;
  if (o.columns !== undefined) {
    const cols = Math.max(1, Math.min(Math.floor(o.columns), sizes.length));
    const cw = Math.max(...sizes.map((s) => s.width));
    const ch = Math.max(...sizes.map((s) => s.height));
    sizes.forEach((s, i) => {
      rects.push({
        x: (i % cols) * (cw + pad),
        y: Math.floor(i / cols) * (ch + pad),
        w: s.width,
        h: s.height,
      });
    });
    width = cols * cw + (cols - 1) * pad;
    const rows = Math.ceil(sizes.length / cols);
    height = rows * ch + (rows - 1) * pad;
  } else {
    // Rows ("shelves"): left to right until the next frame would pass maxWidth, then a new row
    // as tall as its tallest frame.
    const maxW = Math.max(o.maxWidth ?? 2048, Math.max(...sizes.map((s) => s.width)));
    let x = 0;
    let y = 0;
    let rowH = 0;
    for (const s of sizes) {
      if (x > 0 && x + s.width > maxW) {
        x = 0;
        y += rowH + pad;
        rowH = 0;
      }
      rects.push({ x, y, w: s.width, h: s.height });
      width = Math.max(width, x + s.width);
      rowH = Math.max(rowH, s.height);
      x += s.width + pad;
    }
    height = y + rowH;
  }
  if (width > MAX_ATLAS_SIDE || height > MAX_ATLAS_SIDE)
    return fail(`The atlas would be ${width}x${height}: too big (the limit is ${MAX_ATLAS_SIDE})`);
  return { width, height, rects };
}

/** The atlas picture: every frame copied to its place, the rest transparent. */
export function packAtlas(frames: SpriteFrame[], o: PackOptions = {}): Atlas {
  for (const f of frames) {
    if (f.width < 1 || f.height < 1 || f.data.length !== f.width * f.height * 4)
      fail(`The frame ${f.name} is not a valid RGBA picture`);
  }
  const { width, height, rects } = layoutFrames(frames, o);
  const data = new Uint8Array(width * height * 4);
  frames.forEach((f, i) => {
    const r = rects[i] as Rect;
    for (let row = 0; row < f.height; row++) {
      const from = row * f.width * 4;
      data.set(f.data.subarray(from, from + f.width * 4), ((r.y + row) * width + r.x) * 4);
    }
  });
  return { width, height, data, rects };
}

// ---------------------------------------------------------------- Names

/**
 * Frames and animations from file names: `walk_0.png`, `walk_1.png`, `idle-01.png`… are grouped by
 * what comes before the number (`walk`, `idle`) and ordered by the number. Files with no number
 * are one frame each, in the order given, in an animation called `default`. Returns the files in the
 * new order and the animations over them.
 */
export function groupFrames(files: string[]): {
  files: string[];
  animations: { name: string; from: number; to: number }[];
} {
  const parsed = files.map((f, order) => {
    const base = f.replace(/\\/g, "/").split("/").pop() ?? f;
    const stem = base.replace(/\.[^.]*$/, "");
    const m = stem.match(/^(.*?)[\s_.-]?(\d+)$/);
    return { file: f, order, name: m ? (m[1] as string) : "", n: m ? Number(m[2]) : undefined };
  });
  const groups: { name: string; items: typeof parsed }[] = [];
  for (const p of parsed) {
    const key = p.n === undefined ? "" : p.name;
    let g = groups.find((x) => x.name === key);
    if (!g) {
      g = { name: key, items: [] };
      groups.push(g);
    }
    g.items.push(p);
  }
  // Without a number the file order stands; with one, the number.
  for (const g of groups)
    g.items.sort((a, b) =>
      a.n !== undefined && b.n !== undefined && a.n !== b.n ? a.n - b.n : a.order - b.order,
    );
  const out: string[] = [];
  const animations: { name: string; from: number; to: number }[] = [];
  const used = new Set<string>();
  for (const g of groups) {
    let name = g.name.trim() || "default";
    for (let k = 2; used.has(name); k++) name = `${g.name.trim() || "default"}_${k}`;
    used.add(name);
    animations.push({ name, from: out.length, to: out.length + g.items.length - 1 });
    for (const it of g.items) out.push(it.file);
  }
  return { files: out, animations };
}

// ---------------------------------------------------------------- The frames of an animation

/** The frame indexes an animation plays, in order (reverse and ping-pong expanded). */
export function playOrder(a: Pick<AnimationSpec, "from" | "to" | "direction">): number[] {
  const up: number[] = [];
  for (let i = a.from; i <= a.to; i++) up.push(i);
  if (a.direction === "reverse") return up.reverse();
  if (a.direction === "pingpong" && up.length > 2) return [...up, ...up.slice(1, -1).reverse()];
  return up;
}

/** Checks the animations against the number of frames; the error says what is wrong. */
export function checkAnimations(animations: AnimationSpec[], count: number): void {
  if (animations.length === 0) fail("There is no animation");
  const seen = new Set<string>();
  for (const a of animations) {
    if (!a.name.trim()) fail("An animation has no name");
    if (seen.has(a.name)) fail(`Two animations are called "${a.name}"`);
    seen.add(a.name);
    if (!Number.isInteger(a.from) || !Number.isInteger(a.to) || a.from < 0 || a.to < a.from)
      fail(`The animation "${a.name}" has a wrong range (${a.from}-${a.to})`);
    if (a.to >= count)
      fail(`The animation "${a.name}" goes up to frame ${a.to} but there are ${count} frames`);
    if (a.fps !== undefined && !(a.fps > 0 && a.fps <= 240))
      fail(`The animation "${a.name}" has a wrong fps (${a.fps})`);
  }
}

// ---------------------------------------------------------------- JSON (Aseprite's json-array)

/** A frame's duration in milliseconds at the given fps. */
const msOf = (fps: number) => Math.max(1, Math.round(1000 / fps));

export interface AtlasJson {
  frames: {
    filename: string;
    frame: Rect;
    rotated: false;
    trimmed: false;
    spriteSourceSize: Rect;
    sourceSize: { w: number; h: number };
    duration: number;
  }[];
  meta: {
    app: string;
    version: string;
    image: string;
    format: "RGBA8888";
    size: { w: number; h: number };
    scale: "1";
    frameTags: { name: string; from: number; to: number; direction: Direction }[];
  };
}

/** The atlas's JSON in the style of Aseprite's `--format json-array` (frames and `frameTags`). */
export function atlasJson(o: {
  names: string[];
  rects: Rect[];
  size: { w: number; h: number };
  image: string;
  animations: AnimationSpec[];
  app?: string;
}): AtlasJson {
  // A frame lasts as long as the first animation that holds it says; the rest as the default.
  const fpsOf = (i: number) =>
    o.animations.find((a) => i >= a.from && i <= a.to)?.fps ?? DEFAULT_FPS;
  return {
    frames: o.rects.map((r, i) => ({
      filename: o.names[i] as string,
      frame: { ...r },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: r.w, h: r.h },
      sourceSize: { w: r.w, h: r.h },
      duration: msOf(fpsOf(i)),
    })),
    meta: {
      app: o.app ?? "Rasgeth",
      version: "1.0",
      image: o.image,
      format: "RGBA8888",
      size: o.size,
      scale: "1",
      frameTags: o.animations.map((a) => ({
        name: a.name,
        from: a.from,
        to: a.to,
        direction: a.direction ?? "forward",
      })),
    },
  };
}

// ---------------------------------------------------------------- SpriteFrames (.tres)

/** A string for a `.tres`: quoted, with the backslash and the quote escaped. */
const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** A number as Godot writes a float (always with a decimal point). */
const fl = (n: number) => (Number.isInteger(n) ? `${n}.0` : String(n));

/**
 * The `SpriteFrames` resource (Godot 4, format 3): one `AtlasTexture` per frame an animation uses,
 * cut out of the atlas, and the animations in the order given. `atlasPath` is the atlas's
 * `res://` path (relative to the folder with project.godot). A frame lasts one unit; the speed is
 * the animation's fps.
 */
export function spriteFramesTres(o: {
  atlasPath: string;
  rects: Rect[];
  animations: AnimationSpec[];
}): string {
  checkAnimations(o.animations, o.rects.length);
  const orders = o.animations.map((a) => playOrder(a));
  const used = [...new Set(orders.flat())].sort((a, b) => a - b);
  const loadSteps = 1 + 1 + used.length;
  const out: string[] = [];
  out.push(`[gd_resource type="SpriteFrames" load_steps=${loadSteps} format=3]`, "");
  out.push(`[ext_resource type="Texture2D" path=${q(o.atlasPath)} id="1_atlas"]`, "");
  for (const i of used) {
    const r = o.rects[i] as Rect;
    out.push(
      `[sub_resource type="AtlasTexture" id="AtlasTexture_${i}"]`,
      `atlas = ExtResource("1_atlas")`,
      `region = Rect2(${r.x}, ${r.y}, ${r.w}, ${r.h})`,
      "",
    );
  }
  const anims = o.animations.map((a, k) => {
    const frames = (orders[k] as number[])
      .map((i) => `{\n"duration": 1.0,\n"texture": SubResource("AtlasTexture_${i}")\n}`)
      .join(", ");
    return `{\n"frames": [${frames}],\n"loop": ${a.loop === false ? "false" : "true"},\n"name": &${q(a.name)},\n"speed": ${fl(a.fps ?? DEFAULT_FPS)}\n}`;
  });
  out.push("[resource]", `animations = [${anims.join(", ")}]`, "");
  return out.join("\n");
}

// ---------------------------------------------------------------- The whole job

export interface SpritesInput {
  /** The PNG files' bytes with their names, in the order wanted. */
  frames: { name: string; png: Uint8Array }[];
  /** Missing: grouped from the names (`groupFrames`), all with the same fps and loop. */
  animations?: AnimationSpec[];
  fps?: number;
  loop?: boolean;
  /** The atlas's file name (`hero.png`) and its `res://` path in the `.tres`. */
  image: string;
  atlasPath: string;
  pack?: PackOptions;
}

export interface SpritesOutput {
  png: Uint8Array;
  json: AtlasJson;
  tres: string;
  width: number;
  height: number;
  animations: AnimationSpec[];
  frameCount: number;
}

/** PNG frames to atlas PNG + JSON + `SpriteFrames` (pure: no file is read or written). */
export function buildSprites(i: SpritesInput): SpritesOutput {
  if (i.frames.length === 0) return fail("There are no frames");
  let frames = i.frames;
  let animations: AnimationSpec[];
  if (i.animations && i.animations.length > 0) animations = i.animations;
  else {
    const g = groupFrames(frames.map((f) => f.name));
    const byName = new Map(frames.map((f) => [f.name, f]));
    frames = g.files.map((n) => byName.get(n) as (typeof frames)[number]);
    animations = g.animations;
  }
  animations = animations.map((a) => ({
    ...a,
    fps: a.fps ?? i.fps ?? DEFAULT_FPS,
    loop: a.loop ?? i.loop ?? true,
  }));
  const decoded: SpriteFrame[] = frames.map((f) => {
    let img: Rgba;
    try {
      img = rgbaOf(f.png);
    } catch (err) {
      return fail(`${f.name} is not a PNG picture: ${(err as Error).message}`);
    }
    return { name: f.name, width: img.width, height: img.height, data: img.data as Uint8Array };
  });
  checkAnimations(animations, decoded.length);
  const atlas = packAtlas(decoded, i.pack);
  return {
    png: pngOf({ width: atlas.width, height: atlas.height, data: atlas.data }),
    json: atlasJson({
      names: decoded.map((f) => f.name),
      rects: atlas.rects,
      size: { w: atlas.width, h: atlas.height },
      image: i.image,
      animations,
    }),
    tres: spriteFramesTres({ atlasPath: i.atlasPath, rects: atlas.rects, animations }),
    width: atlas.width,
    height: atlas.height,
    animations,
    frameCount: decoded.length,
  };
}
