// Sprite sheets for Godot (G41.11): the packing, the names, the JSON in Aseprite's json-array style
// and the SpriteFrames `.tres` as tables. Pure functions: no file, no Godot. The real Godot loading
// the `.tres` is in godot.docker.test.ts.

import { describe, expect, it } from "vitest";
import { pngOf, rgbaOf } from "../src/convert-js.js";
import {
  type AnimationSpec,
  atlasJson,
  buildSprites,
  checkAnimations,
  groupFrames,
  layoutFrames,
  packAtlas,
  playOrder,
  spriteFramesTres,
} from "../src/sprites.js";

/** A frame of one colour (RGBA). */
const solid = (name: string, w: number, h: number, c: [number, number, number, number]) => {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set(c, i * 4);
  return { name, width: w, height: h, data };
};
const png = (w: number, h: number, c: [number, number, number, number]) =>
  pngOf(solid("x", w, h, c));

describe("where the frames go", () => {
  const sq = (n: number, s = 16) => Array.from({ length: n }, () => ({ width: s, height: s }));
  it("lays frames out as a table", () => {
    const table: [string, ReturnType<typeof sq>, Parameters<typeof layoutFrames>[1], unknown][] = [
      ["one frame", sq(1), {}, { width: 16, height: 16, at: [[0, 0]] }],
      [
        "a row until maxWidth",
        sq(4),
        { maxWidth: 48 },
        {
          width: 48,
          height: 32,
          at: [
            [0, 0],
            [16, 0],
            [32, 0],
            [0, 16],
          ],
        },
      ],
      [
        "a grid of 2 columns",
        sq(3),
        { columns: 2 },
        {
          width: 32,
          height: 32,
          at: [
            [0, 0],
            [16, 0],
            [0, 16],
          ],
        },
      ],
      [
        "padding between cells",
        sq(4),
        { columns: 2, padding: 2 },
        {
          width: 34,
          height: 34,
          at: [
            [0, 0],
            [18, 0],
            [0, 18],
            [18, 18],
          ],
        },
      ],
      [
        "more columns than frames",
        sq(2),
        { columns: 9 },
        {
          width: 32,
          height: 16,
          at: [
            [0, 0],
            [16, 0],
          ],
        },
      ],
      [
        "different sizes by rows, the row as tall as its tallest",
        [
          { width: 10, height: 20 },
          { width: 30, height: 8 },
          { width: 25, height: 12 },
        ],
        { maxWidth: 40 },
        {
          width: 40,
          height: 32,
          at: [
            [0, 0],
            [10, 0],
            [0, 20],
          ],
        },
      ],
      [
        "a frame wider than maxWidth still fits",
        [{ width: 100, height: 4 }],
        { maxWidth: 50 },
        { width: 100, height: 4, at: [[0, 0]] },
      ],
    ];
    for (const [what, sizes, o, want] of table) {
      const r = layoutFrames(sizes, o);
      const w = want as { width: number; height: number; at: number[][] };
      expect({ w: r.width, h: r.height, at: r.rects.map((x) => [x.x, x.y]) }, what).toEqual({
        w: w.width,
        h: w.height,
        at: w.at,
      });
    }
  });

  it("refuses nothing to pack and a sheet too big", () => {
    expect(() => layoutFrames([])).toThrow(/no frames/);
    expect(() => layoutFrames([{ width: 20000, height: 4 }])).toThrow(/too big/);
  });

  it("copies every frame's pixels to its place and leaves the rest transparent", () => {
    const a = packAtlas([solid("a", 2, 2, [255, 0, 0, 255]), solid("b", 2, 1, [0, 255, 0, 255])], {
      columns: 2,
      padding: 1,
    });
    expect([a.width, a.height]).toEqual([5, 2]);
    const px = (x: number, y: number) => [
      ...a.data.slice((y * a.width + x) * 4, (y * a.width + x) * 4 + 4),
    ];
    expect(px(0, 0)).toEqual([255, 0, 0, 255]);
    expect(px(1, 1)).toEqual([255, 0, 0, 255]);
    expect(px(2, 0)).toEqual([0, 0, 0, 0]);
    expect(px(3, 0)).toEqual([0, 255, 0, 255]);
    expect(px(4, 0)).toEqual([0, 255, 0, 255]);
    expect(px(3, 1)).toEqual([0, 0, 0, 0]);
  });

  it("refuses a frame whose bytes are not its size", () => {
    expect(() =>
      packAtlas([{ name: "bad", width: 2, height: 2, data: new Uint8Array(3) }]),
    ).toThrow(/bad/);
  });
});

describe("names", () => {
  it("groups frames by what comes before the number and orders them by it", () => {
    const table: [string, string[], string[], { name: string; from: number; to: number }[]][] = [
      [
        "numbers in order",
        ["walk_2.png", "walk_0.png", "walk_1.png"],
        ["walk_0.png", "walk_1.png", "walk_2.png"],
        [{ name: "walk", from: 0, to: 2 }],
      ],
      [
        "two animations, first seen first",
        ["idle_0.png", "run_0.png", "idle_1.png", "run_1.png"],
        ["idle_0.png", "idle_1.png", "run_0.png", "run_1.png"],
        [
          { name: "idle", from: 0, to: 1 },
          { name: "run", from: 2, to: 3 },
        ],
      ],
      [
        "numeric, not alphabetic (10 after 2)",
        ["a-10.png", "a-2.png", "a-1.png"],
        ["a-1.png", "a-2.png", "a-10.png"],
        [{ name: "a", from: 0, to: 2 }],
      ],
      [
        "no numbers: the order given, one default",
        ["x.png", "y.png"],
        ["x.png", "y.png"],
        [{ name: "default", from: 0, to: 1 }],
      ],
      [
        "folders do not matter",
        ["art/hero 02.png", "art/hero 01.png"],
        ["art/hero 01.png", "art/hero 02.png"],
        [{ name: "hero", from: 0, to: 1 }],
      ],
      [
        "a bare number is the default",
        ["1.png", "2.png"],
        ["1.png", "2.png"],
        [{ name: "default", from: 0, to: 1 }],
      ],
    ];
    for (const [what, files, order, anims] of table) {
      const g = groupFrames(files);
      expect(g.files, what).toEqual(order);
      expect(g.animations, what).toEqual(anims);
    }
  });
});

describe("the animations", () => {
  it("plays frames forward, reversed and ping-pong", () => {
    const table: [Pick<AnimationSpec, "from" | "to" | "direction">, number[]][] = [
      [{ from: 2, to: 4 }, [2, 3, 4]],
      [{ from: 2, to: 4, direction: "reverse" }, [4, 3, 2]],
      [{ from: 0, to: 3, direction: "pingpong" }, [0, 1, 2, 3, 2, 1]],
      [{ from: 0, to: 1, direction: "pingpong" }, [0, 1]],
      [{ from: 5, to: 5 }, [5]],
    ];
    for (const [a, want] of table) expect(playOrder(a), JSON.stringify(a)).toEqual(want);
  });

  it("checks names, ranges and speed against the frames", () => {
    const bad: [AnimationSpec[], RegExp][] = [
      [[], /no animation/],
      [[{ name: " ", from: 0, to: 0 }], /no name/],
      [
        [
          { name: "a", from: 0, to: 0 },
          { name: "a", from: 0, to: 0 },
        ],
        /Two animations/,
      ],
      [[{ name: "a", from: 2, to: 1 }], /wrong range/],
      [[{ name: "a", from: 0, to: 3 }], /goes up to frame 3 but there are 3 frames/],
      [[{ name: "a", from: 0, to: 1, fps: 0 }], /wrong fps/],
    ];
    for (const [a, re] of bad) expect(() => checkAnimations(a, 3)).toThrow(re);
    expect(() => checkAnimations([{ name: "a", from: 0, to: 2, fps: 8 }], 3)).not.toThrow();
  });
});

describe("the JSON, in Aseprite's json-array style", () => {
  it("has the frames, their durations and the tags", () => {
    const j = atlasJson({
      names: ["a_0.png", "a_1.png", "b_0.png"],
      rects: [
        { x: 0, y: 0, w: 8, h: 8 },
        { x: 8, y: 0, w: 8, h: 8 },
        { x: 16, y: 0, w: 8, h: 8 },
      ],
      size: { w: 24, h: 8 },
      image: "hero.png",
      animations: [
        { name: "a", from: 0, to: 1, fps: 10 },
        { name: "b", from: 2, to: 2, fps: 4, direction: "reverse" },
      ],
    });
    expect(Array.isArray(j.frames)).toBe(true);
    expect(j.frames.map((f) => [f.filename, f.frame.x, f.duration])).toEqual([
      ["a_0.png", 0, 100],
      ["a_1.png", 8, 100],
      ["b_0.png", 16, 250],
    ]);
    expect(j.frames[0]).toMatchObject({
      rotated: false,
      trimmed: false,
      sourceSize: { w: 8, h: 8 },
      spriteSourceSize: { x: 0, y: 0, w: 8, h: 8 },
    });
    expect(j.meta).toMatchObject({
      image: "hero.png",
      format: "RGBA8888",
      size: { w: 24, h: 8 },
      scale: "1",
    });
    expect(j.meta.frameTags).toEqual([
      { name: "a", from: 0, to: 1, direction: "forward" },
      { name: "b", from: 2, to: 2, direction: "reverse" },
    ]);
  });
});

describe("the SpriteFrames .tres", () => {
  const rects = [0, 1, 2].map((i) => ({ x: i * 16, y: 0, w: 16, h: 16 }));
  it("writes the exact resource Godot 4 reads", () => {
    const tres = spriteFramesTres({
      atlasPath: "res://art/hero.png",
      rects,
      animations: [
        { name: "idle", from: 0, to: 1, fps: 8, loop: true },
        { name: "hit", from: 2, to: 2, fps: 12.5, loop: false },
      ],
    });
    expect(tres).toBe(`[gd_resource type="SpriteFrames" load_steps=5 format=3]

[ext_resource type="Texture2D" path="res://art/hero.png" id="1_atlas"]

[sub_resource type="AtlasTexture" id="AtlasTexture_0"]
atlas = ExtResource("1_atlas")
region = Rect2(0, 0, 16, 16)

[sub_resource type="AtlasTexture" id="AtlasTexture_1"]
atlas = ExtResource("1_atlas")
region = Rect2(16, 0, 16, 16)

[sub_resource type="AtlasTexture" id="AtlasTexture_2"]
atlas = ExtResource("1_atlas")
region = Rect2(32, 0, 16, 16)

[resource]
animations = [{
"frames": [{
"duration": 1.0,
"texture": SubResource("AtlasTexture_0")
}, {
"duration": 1.0,
"texture": SubResource("AtlasTexture_1")
}],
"loop": true,
"name": &"idle",
"speed": 8.0
}, {
"frames": [{
"duration": 1.0,
"texture": SubResource("AtlasTexture_2")
}],
"loop": false,
"name": &"hit",
"speed": 12.5
}]
`);
  });

  it("only cuts the frames an animation uses, and plays ping-pong and reverse in order", () => {
    const tres = spriteFramesTres({
      atlasPath: "res://a.png",
      rects,
      animations: [{ name: "p", from: 0, to: 2, direction: "pingpong" }],
    });
    expect(tres).toContain("load_steps=5");
    const order = [...tres.matchAll(/SubResource\("AtlasTexture_(\d)"\)/g)].map((m) =>
      Number(m[1]),
    );
    expect(order).toEqual([0, 1, 2, 1]);
    const only = spriteFramesTres({
      atlasPath: "res://a.png",
      rects,
      animations: [{ name: "x", from: 1, to: 1 }],
    });
    expect(only).not.toContain("AtlasTexture_0");
    expect(only).toContain("load_steps=3");
  });

  it("escapes quotes and backslashes in names and paths, and refuses a wrong range", () => {
    const tres = spriteFramesTres({
      atlasPath: 'res://a"b.png',
      rects,
      animations: [{ name: 'a"b\\c', from: 0, to: 0 }],
    });
    expect(tres).toContain('path="res://a\\"b.png"');
    expect(tres).toContain('"name": &"a\\"b\\\\c"');
    expect(() =>
      spriteFramesTres({
        atlasPath: "res://a.png",
        rects,
        animations: [{ name: "z", from: 0, to: 9 }],
      }),
    ).toThrow(/up to frame 9/);
  });
});

describe("buildSprites: PNG frames in, atlas PNG + JSON + .tres out", () => {
  it("groups by name, packs, and the atlas holds the pixels", () => {
    const r = buildSprites({
      frames: [
        { name: "run_1.png", png: png(4, 4, [0, 0, 255, 255]) },
        { name: "idle_0.png", png: png(4, 4, [255, 0, 0, 255]) },
        { name: "run_0.png", png: png(4, 4, [0, 255, 0, 255]) },
      ],
      fps: 6,
      image: "hero.png",
      atlasPath: "res://hero.png",
      pack: { columns: 3 },
    });
    expect([r.width, r.height, r.frameCount]).toEqual([12, 4, 3]);
    // run first (first seen), its frames in number order, then idle.
    expect(r.animations.map((a) => [a.name, a.from, a.to, a.fps, a.loop])).toEqual([
      ["run", 0, 1, 6, true],
      ["idle", 2, 2, 6, true],
    ]);
    expect(r.json.frames.map((f) => f.filename)).toEqual(["run_0.png", "run_1.png", "idle_0.png"]);
    const back = rgbaOf(r.png);
    expect([back.width, back.height]).toEqual([12, 4]);
    expect([...back.data.slice(0, 4)]).toEqual([0, 255, 0, 255]);
    expect([...back.data.slice(4 * 4, 4 * 4 + 4)]).toEqual([0, 0, 255, 255]);
    expect([...back.data.slice(8 * 4, 8 * 4 + 4)]).toEqual([255, 0, 0, 255]);
    expect(r.tres).toContain('"name": &"idle"');
    expect(r.tres).toContain('"speed": 6.0');
  });

  it("takes given animations over the order of the files, with their own speed and loop", () => {
    const frames = ["a", "b", "c"].map((n) => ({
      name: `${n}.png`,
      png: png(2, 2, [1, 2, 3, 255]),
    }));
    const r = buildSprites({
      frames,
      animations: [
        { name: "all", from: 0, to: 2, fps: 3, loop: false },
        { name: "tail", from: 1, to: 2 },
      ],
      loop: true,
      image: "s.png",
      atlasPath: "res://s.png",
    });
    expect(r.animations.map((a) => [a.name, a.fps, a.loop])).toEqual([
      ["all", 3, false],
      ["tail", 12, true],
    ]);
    expect(r.tres).toContain('"loop": false');
  });

  it("says which file is not a PNG, and which range is wrong", () => {
    expect(() =>
      buildSprites({
        frames: [{ name: "x.png", png: new Uint8Array([1, 2, 3]) }],
        image: "s.png",
        atlasPath: "res://s.png",
      }),
    ).toThrow(/x\.png is not a PNG/);
    expect(() => buildSprites({ frames: [], image: "s.png", atlasPath: "res://s.png" })).toThrow(
      /no frames/,
    );
    expect(() =>
      buildSprites({
        frames: [{ name: "a.png", png: png(1, 1, [0, 0, 0, 255]) }],
        animations: [{ name: "a", from: 0, to: 4 }],
        image: "s.png",
        atlasPath: "res://s.png",
      }),
    ).toThrow(/up to frame 4/);
  });
});
