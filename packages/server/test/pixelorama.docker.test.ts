// G41.11 with the real Pixelorama's command line: a `.pxo` file is exported to a spritesheet and to
// one PNG per frame with `--headless --quit -- --export ...`. NOT run by the agents' Docker (it needs
// the Pixelorama build, a download of 30-75 MB and no image of it is pulled here): run it on a machine
// that has it, with
//   REDGIANT_DOCKER_TESTS=1 REDGIANT_PIXELORAMA=/path/to/Pixelorama.x86_64 \
//   REDGIANT_PIXELORAMA_FILE=/path/to/a.pxo pnpm test:docker
// (REDGIANT_PIXELORAMA_FILE is any `.pxo` with two or more frames). Pixelorama is a Godot export: the
// program itself is started on the host, in the container's place, because its Godot runtime needs
// libraries (GL, fonts, audio) a bare image has not; if headless does not hold in a container, the
// export happens on the server's computer, which is what the page and the tool do (they start it
// with the server's runner, not in the sandbox). Nothing is pulled or downloaded by this file.
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rgbaOf } from "../src/convert-js.js";
import { execRunner } from "../src/convert-programs.js";
import { exportFrames, exportSheet, pixeloramaArgs } from "../src/pixelorama.js";
import { buildSprites } from "../src/sprites.js";

const on = process.env.REDGIANT_DOCKER_TESTS === "1";
const exe = process.env.REDGIANT_PIXELORAMA;
const sample = process.env.REDGIANT_PIXELORAMA_FILE;
const ready = on && !!exe && existsSync(exe) && !!sample && existsSync(sample);

describe.skipIf(!ready)("Pixelorama's command line", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "rg-pixelorama-"));
    await copyFile(sample as string, join(dir, "in.pxo"));
  });
  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });
  const program = () => ({ kind: "pixelorama" as const, exe: exe as string });

  it("--version answers headless", async () => {
    const r = await execRunner(exe as string, pixeloramaArgs.version(), { timeoutMs: 60_000 });
    expect(r.exitCode, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/\d+\.\d+/);
  }, 90_000);

  it("exports the spritesheet as one PNG", async () => {
    const sheet = await exportSheet(program(), join(dir, "in.pxo"), join(dir, "sheet"), {
      timeoutMs: 120_000,
    });
    const img = rgbaOf(await readFile(sheet));
    expect(img.width).toBeGreaterThan(0);
  }, 150_000);

  it("exports one PNG per frame, and they pack into an atlas for Godot", async () => {
    const files = await exportFrames(program(), join(dir, "in.pxo"), join(dir, "frames"), {
      timeoutMs: 120_000,
    });
    expect(files.length).toBeGreaterThanOrEqual(2);
    expect((await readdir(join(dir, "frames"))).every((n) => n.endsWith(".png"))).toBe(true);
    const r = buildSprites({
      frames: await Promise.all(
        files.map(async (f) => ({ name: f.split("/").pop() as string, png: await readFile(f) })),
      ),
      image: "a.png",
      atlasPath: "res://a.png",
    });
    expect(r.frameCount).toBe(files.length);
  }, 150_000);
});
