// G41.10 with the real Godot: the image barichello/godot-ci:4.7.2 (named here so the nightly image
// cleanup keeps it; Godot 4.7.2 and its export templates inside) on a tiny project made here:
// `check` finds a broken script with its file and line, a good project passes, `run` prints, and
// `preview` makes the web export (index.html, .wasm, .pck) the Canvas would show. Run with
// REDGIANT_DOCKER_TESTS=1 pnpm test:docker. The project folder must be one the Docker host sees
// (the agents' Docker: under /mnt/archive1): REDGIANT_DOCKER_TEST_DIR, default
// /mnt/archive1/officina-dati/rg-test/godot-docker. Nothing is pulled by this file's code.
import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type ExecOptions, type ExecResult, LocalWorkspace } from "@redgiant/tools";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pngOf } from "../src/convert-js.js";
import {
  checkProject,
  GODOT_TEST_IMAGE,
  type GodotRunOptions,
  previewProject,
  runProject,
} from "../src/godot.js";
import { buildSprites } from "../src/sprites.js";

const on = process.env.REDGIANT_DOCKER_TESTS === "1";
const base =
  process.env.REDGIANT_DOCKER_TEST_DIR ?? "/mnt/archive1/officina-dati/rg-test/godot-docker";

/** The workspace's programs run in the Godot image, the project folder mounted as /work. */
class GodotImageWorkspace extends LocalWorkspace {
  override execFile(_file: string, args: string[], o: ExecOptions): Promise<ExecResult> {
    return new Promise((done) => {
      execFile(
        "docker",
        [
          "run",
          "--rm",
          "-v",
          `${this.root}:/work`,
          "-w",
          "/work",
          GODOT_TEST_IMAGE,
          "godot",
          ...args,
        ],
        { timeout: o.timeoutMs, maxBuffer: 16 * 1024 * 1024 },
        (err, stdout, stderr) =>
          done({
            stdout: String(stdout),
            stderr: String(stderr),
            exitCode: err ? (typeof err.code === "number" ? err.code : null) : 0,
            timedOut: !!err && "killed" in err && err.killed === true,
          }),
      );
    });
  }
}

const PROJECT = `config_version=5

[application]

config/name="Tiny"
run/main_scene="res://main.tscn"
config/features=PackedStringArray("4.7")

[rendering]

renderer/rendering_method="gl_compatibility"
`;
const SCENE = `[gd_scene format=3]

[ext_resource type="Script" path="res://main.gd" id="1"]

[node name="Main" type="Node2D"]
script = ExtResource("1")
`;

describe.skipIf(!on)("Godot 4.7.2 in barichello/godot-ci", () => {
  let dir: string;
  let o: GodotRunOptions;

  beforeAll(async () => {
    await mkdir(base, { recursive: true });
    dir = await mkdtemp(join(base, "proj-"));
    await writeFile(join(dir, "project.godot"), PROJECT);
    await writeFile(join(dir, "main.tscn"), SCENE);
    await writeFile(
      join(dir, "main.gd"),
      'extends Node2D\n\nfunc _ready() -> void:\n\tprint("tiny game ready")\n\tget_tree().quit()\n',
    );
    o = { ws: new GodotImageWorkspace(dir), program: "godot", project: ".", timeoutMs: 240_000 };
  }, 60_000);

  afterAll(async () => {
    // The container wrote as root: its files are removed by the same image.
    if (dir)
      try {
        execFileSync("docker", [
          "run",
          "--rm",
          "-v",
          `${dir}:/work`,
          GODOT_TEST_IMAGE,
          "sh",
          "-c",
          "rm -rf /work/* /work/.godot",
        ]);
      } catch {}
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }, 60_000);

  it("version: the image's Godot is the pinned 4.7.2", async () => {
    const r = await o.ws.execFile("godot", ["--version"], { timeoutMs: 60_000 });
    expect(r.stdout).toMatch(/^4\.7\.2\.stable/);
  }, 90_000);

  it("check: a good project has no errors", async () => {
    const r = await checkProject(o);
    expect(r.checked).toBe(1);
    expect(r.messages.filter((m) => m.kind === "error")).toEqual([]);
  }, 300_000);

  it("check: a script with a mistake is reported with its file and line", async () => {
    await writeFile(join(dir, "broken.gd"), "extends Node\n\nfunc f():\n\tvar a := speeed + 1\n");
    const r = await checkProject(o, "broken.gd");
    const errors = r.messages.filter((m) => m.kind === "error");
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toMatchObject({ file: "broken.gd" });
    expect(errors.map((m) => m.message).join("\n")).toMatch(/speeed/);
    await rm(join(dir, "broken.gd"));
  }, 300_000);

  it("run: the game starts headless and prints", async () => {
    const r = await runProject(o, { frames: 30 });
    expect(r.output).toContain("tiny game ready");
    expect(r.exitCode).toBe(0);
  }, 300_000);

  it("sprites: the SpriteFrames .tres made here loads in Godot and plays its animations (G41.11)", async () => {
    // Three 4x4 frames per animation, a different colour each; the atlas is a 12x8 picture.
    const frame = (name: string, c: number) => {
      const data = new Uint8Array(4 * 4 * 4);
      for (let i = 0; i < 16; i++) data.set([c, 255 - c, 128, 255], i * 4);
      return { name, png: pngOf({ width: 4, height: 4, data }) };
    };
    const r = buildSprites({
      frames: [
        frame("idle_0.png", 10),
        frame("idle_1.png", 60),
        frame("idle_2.png", 110),
        frame("hit_0.png", 160),
        frame("hit_1.png", 210),
        frame("hit_2.png", 250),
      ],
      animations: [
        { name: "idle", from: 0, to: 2, fps: 8 },
        { name: "hit", from: 3, to: 5, fps: 12, loop: false, direction: "pingpong" },
      ],
      image: "hero.png",
      atlasPath: "res://sprites/hero.png",
      pack: { columns: 3 },
    });
    expect([r.width, r.height]).toEqual([12, 8]);
    await mkdir(join(dir, "sprites"), { recursive: true });
    await writeFile(join(dir, "sprites/hero.png"), r.png);
    await writeFile(join(dir, "sprites/hero.tres"), r.tres);
    await writeFile(
      join(dir, "check_sprites.gd"),
      [
        "extends SceneTree",
        "",
        "func _init() -> void:",
        '\tvar sf: SpriteFrames = load("res://sprites/hero.tres")',
        "\tif sf == null:",
        '\t\tprint("SPRITES load failed")',
        "\t\tquit(1)",
        "\t\treturn",
        "\tfor n in sf.get_animation_names():",
        "\t\tvar tex: AtlasTexture = sf.get_frame_texture(n, 0)",
        '\t\tprint("SPRITES %s frames=%d speed=%s loop=%s region=%s atlas=%s" % [n, sf.get_frame_count(n), sf.get_animation_speed(n), sf.get_animation_loop(n), tex.region, tex.atlas.get_size()])',
        "\tquit(0)",
        "",
      ].join("\n"),
    );
    const imp = await o.ws.execFile("godot", ["--headless", "--path", ".", "--import"], {
      timeoutMs: 240_000,
    });
    expect(imp.exitCode, `${imp.stdout}${imp.stderr}`.slice(-800)).toBe(0);
    const run = await o.ws.execFile(
      "godot",
      ["--headless", "--path", ".", "--script", "res://check_sprites.gd"],
      { timeoutMs: 240_000 },
    );
    const out = `${run.stdout}${run.stderr}`;
    expect(out, out.slice(-1500)).not.toContain("load failed");
    // Godot prints floats with a point (8.0, (4.0, 4.0)); the animations come in name order.
    expect(out).toMatch(
      /SPRITES idle frames=3 speed=8\.0 loop=true region=\[P: \(0(\.0)?, 0(\.0)?\), S: \(4(\.0)?, 4(\.0)?\)\] atlas=\(12(\.0)?, 8(\.0)?\)/,
    );
    // Ping-pong of three frames plays four, from the second row of the atlas.
    expect(out).toMatch(
      /SPRITES hit frames=4 speed=12\.0 loop=false region=\[P: \(0(\.0)?, 4(\.0)?\), S: \(4(\.0)?, 4(\.0)?\)\] atlas=\(12(\.0)?, 8(\.0)?\)/,
    );
    expect(run.exitCode).toBe(0);
  }, 600_000);

  it("preview: a single-thread web export with its page, wasm and pack", async () => {
    const r = await previewProject(o);
    expect(r.ok, r.export.output.slice(-1500)).toBe(true);
    expect(r.threads).toBe(false);
    const files = await readdir(join(dir, "build/web"));
    expect(files).toEqual(
      expect.arrayContaining(["index.html", "index.wasm", "index.pck", "index.js"]),
    );
    expect(existsSync(join(dir, "export_presets.cfg"))).toBe(true);
  }, 600_000);
});
