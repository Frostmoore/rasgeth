// The 3D model's Blender script for real (G41.8): a triangle far from the origin, scaled and
// moved, comes out with its largest side at one metre, its base on the floor and its centre on
// the axis, as a valid GLB, with a thumbnail. Run with REDGIANT_DOCKER_TESTS=1 pnpm test:docker and
// REDGIANT_BLENDER set to a Blender executable (4.x or newer).
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { BLENDER_MODEL_SCRIPT, tidyGlb } from "../src/model-generation.js";
import { miniGlb } from "./glb.js";

const blender = process.env.REDGIANT_BLENDER ?? "";
const on = process.env.REDGIANT_DOCKER_TESTS === "1" && !!blender && existsSync(blender);
const dir = on ? mkdtempSync(join(tmpdir(), "rg-blender-")) : "";
afterAll(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(!on)("model tidy in Blender", () => {
  it("applies transforms, brings the model to a metre with its origin at the base, exports a GLB and a thumbnail", () => {
    writeFileSync(
      join(dir, "in.glb"),
      miniGlb([0, 0, 0], [2, 4, 1], { translation: [10, 5, 3], scale: [3, 3, 3] }),
    );
    writeFileSync(join(dir, "run.py"), BLENDER_MODEL_SCRIPT);
    execFileSync(
      blender,
      [
        "-b",
        "--factory-startup",
        "-noaudio",
        "-P",
        join(dir, "run.py"),
        "--",
        join(dir, "in.glb"),
        join(dir, "out.glb"),
        join(dir, "thumb.png"),
        "1",
      ],
      { timeout: 300_000, stdio: "pipe" },
    );
    const { box } = tidyGlb(readFileSync(join(dir, "out.glb")));
    const [x0, y0, z0, x1, y1, z1] = box;
    expect(Math.max(x1 - x0, y1 - y0, z1 - z0)).toBeCloseTo(1, 3);
    expect(y0).toBeCloseTo(0, 3);
    expect((x0 + x1) / 2).toBeCloseTo(0, 3);
    expect((z0 + z1) / 2).toBeCloseTo(0, 3);
    expect(existsSync(join(dir, "thumb.png"))).toBe(true);
  });
});
