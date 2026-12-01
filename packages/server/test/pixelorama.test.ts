// Pixel sprites (G41.11, 3.15.0): Pixelorama's pins and download (a fake server, a wrong checksum
// refused), its command lines, Aseprite found but never downloaded, the preview cache, the
// `sprites` action of the `godot` tool and the routes: all with a fake program that writes PNGs.
// No download and no real Pixelorama here: that one is in pixelorama.docker.test.ts.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalWorkspace } from "@redgiant/tools";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { pngOf } from "../src/convert-js.js";
import {
  downloadProgram,
  findProgram,
  PIXELORAMA_VERSION,
  Programs,
  pixeloramaAsset,
  pixeloramaVersion,
  type Runner,
} from "../src/convert-programs.js";
import { BadRequestError, NotFoundError } from "../src/core.js";
import { godotTool } from "../src/godot.js";
import { JobFailure, Jobs } from "../src/jobs.js";
import { pixelRoutes } from "../src/pixel-routes.js";
import {
  asepriteArgs,
  cachedSheet,
  chooseEditor,
  exportFrames,
  exportSheet,
  findAseprite,
  isPixelFile,
  naturalOrder,
  pixeloramaArgs,
} from "../src/pixelorama.js";
import { writeFakeProgram } from "./fake-program.js";

const ctx = { ownerId: "me", projectId: null, agentId: "a", sessionId: "s" } as never;
const text = (r: unknown) => (typeof r === "string" ? r : (r as { content: string }).content);
const isErr = (r: unknown) =>
  typeof r !== "string" && (r as { isError?: boolean }).isError === true;
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const pin = (b: Uint8Array) => () => ({ sha256: sha256(b), size: b.length });

/** Runs a real (fake) program, as the server's runner does. */
const realRun: Runner = async (f, a, o) => {
  try {
    return {
      stdout: execFileSync(f, a, { cwd: o.cwd, stdio: ["ignore", "pipe", "pipe"] }).toString(),
      stderr: "",
      exitCode: 0,
    };
  } catch (e) {
    const err = e as { status?: number; stderr?: Buffer };
    return { stdout: "", stderr: String(err.stderr ?? e), exitCode: err.status ?? 1 };
  }
};

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "rg-pixel-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** A 4x4 picture of one colour, as base64 PNG. */
const solid = (c: [number, number, number, number]) => {
  const data = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < 16; i++) data.set(c, i * 4);
  return Buffer.from(pngOf({ width: 4, height: 4, data })).toString("base64");
};
const COLORS: [number, number, number, number][] = [
  [255, 0, 0, 255],
  [0, 255, 0, 255],
  [0, 0, 255, 255],
];

/**
 * A fake Pixelorama: a Node script that reads the same arguments. `--version` prints a version;
 * `--spritesheet` writes one PNG at `--output`; else it writes `<stem>_<n>.png` for 3 frames.
 */
async function fakeProgram(dir: string, name = "Pixelorama.x86_64"): Promise<string> {
  await mkdir(dir, { recursive: true });
  const exe = join(dir, name);
  const png = COLORS.map((c) => solid(c));
  await writeFakeProgram(
    exe,
    `const fs = require("node:fs");
const a = process.argv.slice(2);
const png = ${JSON.stringify(png)};
if (a.includes("--version")) { console.log("Pixelorama v1.2.4"); process.exit(0); }
if (!a.includes("--headless") || !a.includes("--quit")) { console.error("needs --headless --quit"); process.exit(3); }
const out = a[a.indexOf("--output") + 1];
const file = a[a.length - 1];
if (!fs.existsSync(file)) { console.error("no such file " + file); process.exit(2); }
if (a.includes("--spritesheet")) fs.writeFileSync(out, Buffer.from(png[0], "base64"));
else {
  const stem = out.replace(/\\.png$/, "");
  png.forEach((p, i) => fs.writeFileSync(stem + "_" + (i + 1) + ".png", Buffer.from(p, "base64")));
}
`,
  );
  return exe;
}

describe("what Pixelorama is, and what to download", () => {
  it("pins v1.2.4 with the sha256 and size GitHub publishes for each asset", () => {
    expect(PIXELORAMA_VERSION).toBe("1.2.4");
    const table: [string, string, string, string, string, number][] = [
      [
        "linux",
        "x64",
        "Pixelorama-Linux-64bit.tar.gz",
        "692473e44fe90ea02de49048343d6b3cb86749b7beb166286dbc3a308c568e0b",
        "targz",
        32360991,
      ],
      [
        "linux",
        "arm64",
        "Pixelorama-Linux-ARM64.tar.gz",
        "277a22a3a9058e29f35f507b6cd6fe9b7929180ff06f5d18b3aaa4826ae9350b",
        "targz",
        31535567,
      ],
      [
        "win32",
        "x64",
        "Pixelorama-Windows-64bit.zip",
        "8ce63c264338b88fd36527f8edb3b7f6bba614d92451efc406ef7ce45b41da85",
        "zip",
        41983957,
      ],
      [
        "win32",
        "ia32",
        "Pixelorama-Windows-32bit.zip",
        "1a771a222515a71804837b586de05469c8ad40866c563e99f152bd0bdc036c47",
        "zip",
        43567998,
      ],
      [
        "darwin",
        "arm64",
        "Pixelorama-Mac.dmg",
        "aef909572cb008174e758fbc36998823363e44d9eaffa974b156d4284c549ce7",
        "dmg",
        72186942,
      ],
      [
        "darwin",
        "x64",
        "Pixelorama-Mac.dmg",
        "aef909572cb008174e758fbc36998823363e44d9eaffa974b156d4284c549ce7",
        "dmg",
        72186942,
      ],
    ];
    for (const [platform, arch, file, sha, kind, size] of table) {
      expect(pixeloramaAsset(platform, arch), `${platform} ${arch}`).toMatchObject({
        url: `https://github.com/Orama-Interactive/Pixelorama/releases/download/v1.2.4/${file}`,
        kind,
        sha256: sha,
        size,
      });
    }
    expect(pixeloramaAsset("freebsd", "x64")).toBeUndefined();
    expect(pixeloramaAsset("linux", "ppc64")).toBeUndefined();
  });

  it("another version has no hash to trust: no download", () => {
    expect(pixeloramaAsset("linux", "x64", "1.0.0")).toBeUndefined();
    expect(pixeloramaVersion({ REDGIANT_PIXELORAMA_VERSION: "1.1.9" })).toBe("1.1.9");
    expect(pixeloramaVersion({ REDGIANT_PIXELORAMA_VERSION: "latest; rm" })).toBe("1.2.4");
    expect(pixeloramaVersion({})).toBe("1.2.4");
  });

  it("is a downloadable program, Aseprite is not one", () => {
    const programs = new Programs({ jobs: new Jobs(), dataDir: root, find: () => undefined });
    expect(programs.canDownload("pixelorama")).toBe(true);
    expect(programs.canDownload("ghostscript")).toBe(false);
  });
});

describe("downloading Pixelorama", () => {
  const unpackRun =
    (names: string[], calls: { file: string; args: string[] }[] = []): Runner =>
    async (file, args) => {
      calls.push({ file, args });
      const dir = args[
        (args.includes("-d") ? args.indexOf("-d") : args.indexOf("-C")) + 1
      ] as string;
      await mkdir(dir, { recursive: true });
      for (const n of names) await writeFile(join(dir, n), "#!pixelorama");
      return { stdout: "", stderr: "", exitCode: 0 };
    };
  const dl = (
    data: string,
    o: { platform: string; arch?: string; bytes: Uint8Array; run: Runner },
    progress: (d: number, t: number | null) => void = () => {},
  ) =>
    downloadProgram("pixelorama", data, progress, new AbortController().signal, () => {}, {
      fetch: (async () => new Response(o.bytes)) as never,
      run: o.run,
      platform: o.platform,
      arch: o.arch ?? "x64",
      pinned: pin(o.bytes),
    });

  it("Linux: the tar.gz is unpacked with tar, the program is found and made executable", async () => {
    const bytes = new Uint8Array(100).fill(1);
    const calls: { file: string; args: string[] }[] = [];
    const data = join(root, "data");
    const exe = await dl(data, {
      platform: "linux",
      bytes,
      run: unpackRun(["Pixelorama.x86_64", "Pixelorama.pck"], calls),
    });
    expect(exe).toBe(join(data, "tools/pixelorama/Pixelorama.x86_64"));
    expect(calls[0]).toEqual({
      file: "tar",
      args: [
        "-xzf",
        join(data, "tools/pixelorama/package.tar.gz"),
        "-C",
        join(data, "tools/pixelorama"),
      ],
    });
    // Windows has no execute bit.
    if (process.platform !== "win32") expect((await stat(exe)).mode & 0o111).not.toBe(0);
    expect(existsSync(join(data, "tools/pixelorama/package.tar.gz"))).toBe(false);
    expect(findProgram("pixelorama", data, { PATH: "" }, "linux")).toBe(exe);
  });

  it("Windows: the zip, the console build when there is one; macOS: the .app", async () => {
    const bytes = new Uint8Array(60).fill(4);
    const both = await dl(join(root, "w"), {
      platform: "win32",
      bytes,
      run: unpackRun(["Pixelorama.exe", "Pixelorama.console.exe"]),
    });
    expect(both).toMatch(/Pixelorama\.console\.exe$/);
    const one = await dl(join(root, "w2"), {
      platform: "win32",
      bytes,
      run: unpackRun(["Pixelorama.exe"]),
    });
    expect(one).toMatch(/Pixelorama\.exe$/);
    const mac = await dl(join(root, "m"), {
      platform: "darwin",
      arch: "arm64",
      bytes,
      run: async (file, args) => {
        if (file === "ditto") {
          await mkdir(join(args[1] as string, "Contents/MacOS"), { recursive: true });
          await writeFile(join(args[1] as string, "Contents/MacOS/Pixelorama"), "");
        }
        return { stdout: "", stderr: "", exitCode: 0 };
      },
    });
    expect(mac).toBe(join(root, "m/tools/pixelorama/Pixelorama.app/Contents/MacOS/Pixelorama"));
  });

  it("refuses a file whose sha256 is not the pinned one, and keeps nothing", async () => {
    const good = new Uint8Array(100).fill(1);
    const bad = new Uint8Array(100).fill(2);
    const run: Runner = async () => {
      throw new Error("a file that does not match must never be unpacked");
    };
    for (const platform of ["linux", "win32", "darwin"]) {
      const data = join(root, `d-${platform}`);
      const err = await downloadProgram(
        "pixelorama",
        data,
        () => {},
        new AbortController().signal,
        () => {},
        {
          fetch: (async () => new Response(bad)) as never,
          run,
          platform,
          arch: "x64",
          pinned: pin(good),
        },
      ).catch((e: unknown) => e);
      expect(err, platform).toBeInstanceOf(JobFailure);
      expect((err as JobFailure).code).toBe("pixelorama_download");
      expect((err as Error).message).toMatch(/does not match/);
      expect((err as Error).message).toContain(sha256(good));
      expect(await readdir(join(data, "tools/pixelorama"))).toEqual([]);
    }
    // With the real pin any fake bytes are refused too.
    const real = await downloadProgram(
      "pixelorama",
      join(root, "real"),
      () => {},
      new AbortController().signal,
      () => {},
      { fetch: (async () => new Response(good)) as never, run, platform: "linux", arch: "x64" },
    ).catch((e: unknown) => e);
    expect((real as Error).message).toMatch(/does not match/);
  });

  it("reports the bar and stops when cancelled", async () => {
    const bytes = new Uint8Array(1000).fill(7);
    const seen: [number, number | null][] = [];
    await dl(
      join(root, "bar"),
      { platform: "linux", bytes, run: unpackRun(["Pixelorama.x86_64"]) },
      (d, t) => seen.push([d, t]),
    );
    expect(seen.at(-1)?.[0]).toBe(1000);
    const ctl = new AbortController();
    ctl.abort();
    const err = await downloadProgram(
      "pixelorama",
      join(root, "cancel"),
      () => {},
      ctl.signal,
      () => {},
      {
        fetch: (async () => new Response(bytes)) as never,
        run: unpackRun([]),
        platform: "linux",
        arch: "x64",
        pinned: pin(bytes),
      },
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(existsSync(join(root, "cancel/tools/pixelorama/Pixelorama.x86_64"))).toBe(false);
  });
});

describe("command lines and finding the programs", () => {
  it("builds Pixelorama's and Aseprite's arguments", () => {
    const head = ["--headless", "--quit", "--"];
    expect(pixeloramaArgs.version()).toEqual([...head, "--version"]);
    expect(pixeloramaArgs.sheet("a.pxo", "/o/s.png")).toEqual([
      ...head,
      "--export",
      "--spritesheet",
      "--output",
      "/o/s.png",
      "a.pxo",
    ]);
    expect(pixeloramaArgs.sheet("a.pxo", "/o/s.png", 4)).toEqual([
      ...head,
      "--export",
      "--spritesheet",
      "--scale",
      "4",
      "--output",
      "/o/s.png",
      "a.pxo",
    ]);
    expect(pixeloramaArgs.frames("a.pxo", "/o/a.png")).toEqual([
      ...head,
      "--export",
      "--output",
      "/o/a.png",
      "a.pxo",
    ]);
    expect(pixeloramaArgs.editor("/w/a.pxo")).toEqual(["/w/a.pxo"]);
    expect(asepriteArgs.sheet("a.aseprite", "s.png")).toEqual([
      "-b",
      "a.aseprite",
      "--sheet",
      "s.png",
      "--sheet-type",
      "horizontal",
    ]);
    expect(asepriteArgs.frames("a.ase", "/o/a")).toEqual([
      "-b",
      "a.ase",
      "--save-as",
      "/o/a_{frame}.png",
    ]);
  });

  it("knows the files and which program reads them", () => {
    const table: [string, boolean][] = [
      ["hero.pxo", true],
      ["a/b/Hero.ASEPRITE", true],
      ["x.ase", true],
      ["x.png", false],
      ["pxo", false],
      ["x.pxo.bak", false],
    ];
    for (const [f, yes] of table) expect(isPixelFile(f), f).toBe(yes);
    expect(chooseEditor("a.pxo", true)).toBe("pixelorama");
    expect(chooseEditor("a.aseprite", true)).toBe("aseprite");
    expect(chooseEditor("a.ase", false)).toBe("pixelorama");
  });

  it("finds Aseprite where people have it, and nowhere else", () => {
    const has =
      (...ps: string[]) =>
      (p: string) =>
        ps.includes(p);
    const table: [NodeJS.ProcessEnv, string, string[], string | undefined][] = [
      [
        { PATH: "/opt/x:/usr/local/bin" },
        "linux",
        ["/usr/local/bin/aseprite"],
        "/usr/local/bin/aseprite",
      ],
      [{ PATH: "", REDGIANT_ASEPRITE: "/mine/ase" }, "linux", ["/mine/ase"], "/mine/ase"],
      [
        { PATH: "", HOME: "/h" },
        "linux",
        ["/h/.steam/steam/steamapps/common/Aseprite/aseprite"],
        "/h/.steam/steam/steamapps/common/Aseprite/aseprite",
      ],
      [
        { PATH: "", ProgramFiles: "C:\\Program Files" },
        "win32",
        ["C:\\Program Files\\Steam\\steamapps\\common\\Aseprite\\Aseprite.exe"],
        "C:\\Program Files\\Steam\\steamapps\\common\\Aseprite\\Aseprite.exe",
      ],
      [
        { PATH: "" },
        "darwin",
        ["/Applications/Aseprite.app/Contents/MacOS/aseprite"],
        "/Applications/Aseprite.app/Contents/MacOS/aseprite",
      ],
      [{ PATH: "" }, "linux", [], undefined],
    ];
    for (const [env, platform, there, want] of table)
      expect(findAseprite(env, platform, has(...there)), `${platform} ${JSON.stringify(env)}`).toBe(
        want,
      );
  });

  it("orders frame files by their numbers", () => {
    expect(["a_10.png", "a_2.png", "a_1.png"].sort(naturalOrder)).toEqual([
      "a_1.png",
      "a_2.png",
      "a_10.png",
    ]);
  });
});

describe("exporting with the program", () => {
  it("makes a spritesheet and the frames, and says why when the program fails", async () => {
    const exe = await fakeProgram(join(root, "bin"));
    await writeFile(join(root, "hero.pxo"), "pxo");
    const p = { kind: "pixelorama" as const, exe };
    const sheet = await exportSheet(p, join(root, "hero.pxo"), join(root, "o1"), { run: realRun });
    expect((await readFile(sheet)).subarray(1, 4).toString()).toBe("PNG");
    const frames = await exportFrames(p, join(root, "hero.pxo"), join(root, "o2"), {
      run: realRun,
    });
    expect(frames.map((f) => f.split(/[\\/]/).pop())).toEqual([
      "hero_1.png",
      "hero_2.png",
      "hero_3.png",
    ]);
    const err = await exportSheet(p, join(root, "nope.pxo"), join(root, "o3"), {
      run: realRun,
    }).catch((e: unknown) => e);
    expect((err as Error).message).toMatch(
      /Pixelorama could not export the file \(2\).*no such file/,
    );
  });
});

describe("a program that crashes while quitting", () => {
  // Pixelorama 1.2.4, 2026-12-01: after opening a .pxo it writes the export, then crashes on quit
  // (SIGSEGV on Linux, 0xC0000005 = -1073741819 on Windows). The pictures are what count.
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const crashing =
    (write: boolean): Runner =>
    async (_file, args) => {
      const out = args[args.indexOf("--output") + 1] as string;
      if (write) await writeFile(out, png);
      return { stdout: "", stderr: "Segmentation fault (core dumped)", exitCode: -1073741819 };
    };
  const p = { kind: "pixelorama" as const, exe: "Pixelorama.exe" };

  it("keeps the export the program wrote before crashing", async () => {
    await writeFile(join(root, "anim.pxo"), "pxo");
    const sheet = await exportSheet(p, join(root, "anim.pxo"), join(root, "c1"), {
      run: crashing(true),
    });
    expect((await readFile(sheet)).subarray(1, 4).toString()).toBe("PNG");
  });

  it("is still an error when it wrote nothing, and an old picture is not taken for a new one", async () => {
    await mkdir(join(root, "c2"), { recursive: true });
    await writeFile(join(root, "c2", "sheet.png"), png);
    const err = await exportSheet(p, join(root, "anim.pxo"), join(root, "c2"), {
      run: crashing(false),
    }).catch((e: unknown) => e);
    expect((err as Error).message).toMatch(/Pixelorama could not export the file \(-1073741819\)/);
  });
});

describe("the preview's cache", () => {
  it("makes the sheet once for the same bytes, again for other bytes", async () => {
    let runs = 0;
    const exe = await fakeProgram(join(root, "bin"));
    const run: Runner = (f, a, o) => {
      runs++;
      return realRun(f, a, o);
    };
    const a = {
      dataDir: join(root, "data"),
      ext: "pxo",
      program: { kind: "pixelorama" as const, exe },
      run,
    };
    const p1 = await cachedSheet({ ...a, bytes: new Uint8Array([1, 2, 3]) });
    const p2 = await cachedSheet({ ...a, bytes: new Uint8Array([1, 2, 3]) });
    expect(p2).toBe(p1);
    expect(runs).toBe(1);
    expect(p1.startsWith(join(root, "data", "cache", "pixel"))).toBe(true);
    const p3 = await cachedSheet({ ...a, bytes: new Uint8Array([1, 2, 4]) });
    expect(p3).not.toBe(p1);
    expect(runs).toBe(2);
    // Two at once for new bytes: one run.
    const [x, y] = await Promise.all([
      cachedSheet({ ...a, bytes: new Uint8Array([9]) }),
      cachedSheet({ ...a, bytes: new Uint8Array([9]) }),
    ]);
    expect(x).toBe(y);
    expect(runs).toBe(3);
    // Nothing is left beside the cache's files.
    expect((await readdir(join(root, "data/cache/pixel"))).every((n) => n.endsWith(".png"))).toBe(
      true,
    );
  });
});

describe("the sprites action of the godot tool", () => {
  let ws: LocalWorkspace;
  let asked: string[];
  const deps = (o: { aseprite?: () => string | undefined } = {}) => ({
    programs: {
      ensure: async (_o: string, id: string) => {
        asked.push(id);
        if (id !== "pixelorama") throw new Error("Godot must not be needed for sprites");
        return join(root, "bin", "Pixelorama.x86_64");
      },
    } as unknown as Programs,
    dataDir: join(root, "data"),
    templates: { ready: () => false, ensureTemplates: async () => {} } as never,
    confirm: async () => true,
    run: realRun,
    ...o,
  });
  const tool = (o: { aseprite?: () => string | undefined } = {}) => godotTool(ws, deps(o));
  const frame = async (rel: string, c: [number, number, number, number]) => {
    await mkdir(join(ws.root, rel, ".."), { recursive: true });
    await writeFile(join(ws.root, rel), Buffer.from(solid(c), "base64"));
  };

  beforeEach(async () => {
    ws = new LocalWorkspace(join(root, "ws"));
    await mkdir(ws.root, { recursive: true });
    asked = [];
    await fakeProgram(join(root, "bin"));
    await writeFile(
      join(ws.root, "project.godot"),
      'config_version=5\n\n[application]\n\nconfig/name="Hero"\n',
    );
  });

  it("is a sixth action, and needs no Godot", async () => {
    const a = (tool().def.inputSchema as { properties: { action: { enum: string[] } } }).properties
      .action;
    expect(a.enum).toContain("sprites");
    await frame("art/walk_0.png", COLORS[0] as never);
    await frame("art/walk_1.png", COLORS[1] as never);
    const r = await tool().run({ action: "sprites", folder: "art" } as never, ctx);
    expect(isErr(r), text(r)).toBe(false);
    expect(asked).toEqual([]);
  });

  it("packs a folder into the atlas, the JSON and a .tres whose path is relative to project.godot", async () => {
    await frame("art/idle_0.png", COLORS[0] as never);
    await frame("art/walk_1.png", COLORS[2] as never);
    await frame("art/walk_0.png", COLORS[1] as never);
    // The schema reads numbers a model wrote as strings.
    const t = tool();
    const input = (t.schema as { parse(v: unknown): unknown }).parse({
      action: "sprites",
      folder: "art",
      name: "hero",
      fps: "8",
      columns: "3",
    });
    const r = await t.run(input as never, ctx);
    expect(isErr(r), text(r)).toBe(false);
    expect(text(r)).toContain("sprites/hero.png (12x4, 3 frames)");
    const tres = await readFile(join(ws.root, "sprites/hero.tres"), "utf8");
    expect(tres).toContain('path="res://sprites/hero.png"');
    expect(tres).toContain('"name": &"idle"');
    expect(tres).toContain('"speed": 8.0');
    const json = JSON.parse(await readFile(join(ws.root, "sprites/hero.json"), "utf8"));
    expect(json.frames.map((f: { filename: string }) => f.filename)).toEqual([
      "idle_0.png",
      "walk_0.png",
      "walk_1.png",
    ]);
    expect(json.meta.frameTags.map((t: { name: string }) => t.name)).toEqual(["idle", "walk"]);
    expect((await readFile(join(ws.root, "sprites/hero.png"))).subarray(1, 4).toString()).toBe(
      "PNG",
    );
  });

  it("takes a project in a subfolder: res:// starts at its project.godot", async () => {
    await rm(join(ws.root, "project.godot"));
    await mkdir(join(ws.root, "game"), { recursive: true });
    await writeFile(join(ws.root, "game/project.godot"), "config_version=5\n");
    await frame("game/art/a_0.png", COLORS[0] as never);
    await frame("game/art/a_1.png", COLORS[1] as never);
    const r = await tool().run(
      { action: "sprites", folder: "game/art", path: "game", name: "a" } as never,
      ctx,
    );
    expect(isErr(r), text(r)).toBe(false);
    expect(await readFile(join(ws.root, "game/sprites/a.tres"), "utf8")).toContain(
      'path="res://sprites/a.png"',
    );
  });

  it("takes files with given animations, direction, loop and out", async () => {
    await frame("f1.png", COLORS[0] as never);
    await frame("f2.png", COLORS[1] as never);
    await frame("f3.png", COLORS[2] as never);
    const r = await tool().run(
      {
        action: "sprites",
        files: ["f1.png", "f2.png", "f3.png"],
        animations: [{ name: "boom", from: 0, to: 2, fps: 20, loop: false, direction: "pingpong" }],
        out: "assets/fx",
        name: "boom",
      } as never,
      ctx,
    );
    expect(isErr(r), text(r)).toBe(false);
    const tres = await readFile(join(ws.root, "assets/fx/boom.tres"), "utf8");
    expect(tres).toContain('"loop": false');
    expect(tres).toContain('"speed": 20.0');
    expect([...tres.matchAll(/SubResource\("AtlasTexture_(\d)"\)/g)].map((m) => m[1])).toEqual([
      "0",
      "1",
      "2",
      "1",
    ]);
  });

  it("exports the frames of a .pxo first (Pixelorama is downloaded if needed) and keeps them as PNG files", async () => {
    await writeFile(join(ws.root, "hero.pxo"), "pxo");
    const r = await tool().run({ action: "sprites", source: "hero.pxo" } as never, ctx);
    expect(isErr(r), text(r)).toBe(false);
    expect(asked).toEqual(["pixelorama"]);
    expect(text(r)).toContain("3 frames");
    expect(text(r)).toContain("sprites/hero-frames/");
    expect((await readdir(join(ws.root, "sprites/hero-frames"))).sort()).toEqual([
      "hero_1.png",
      "hero_2.png",
      "hero_3.png",
    ]);
    expect(await readFile(join(ws.root, "sprites/hero.tres"), "utf8")).toContain('&"hero"');
  });

  it("uses the person's Aseprite for its own files, and Pixelorama when there is none", async () => {
    await writeFile(join(ws.root, "hero.aseprite"), "ase");
    const used: string[] = [];
    const t = godotTool(ws, {
      ...deps({ aseprite: () => "/opt/ase/aseprite" }),
      run: async (f, a) => {
        used.push(f);
        const out = (a[a.indexOf("--save-as") + 1] as string).replace("{frame}", "0");
        await writeFile(out, Buffer.from(solid(COLORS[0] as never), "base64"));
        return { stdout: "", stderr: "", exitCode: 0 };
      },
    });
    const r = await t.run({ action: "sprites", source: "hero.aseprite" } as never, ctx);
    expect(isErr(r), text(r)).toBe(false);
    expect(used).toEqual(["/opt/ase/aseprite"]);
    expect(asked).toEqual([]);
    const r2 = await tool({ aseprite: () => undefined }).run(
      { action: "sprites", source: "hero.aseprite", name: "b" } as never,
      ctx,
    );
    expect(isErr(r2), text(r2)).toBe(false);
    expect(asked).toEqual(["pixelorama"]);
  });

  it("says plainly what is wrong", async () => {
    const t = tool();
    const table: [Record<string, unknown>, RegExp][] = [
      [{ action: "sprites" }, /exactly one of files, folder or source/],
      [{ action: "sprites", folder: "art", files: ["a.png"] }, /exactly one/],
      [{ action: "sprites", folder: "empty" }, /no PNG files in empty/],
      [{ action: "sprites", files: ["missing.png"] }, /missing\.png is not there/],
      [{ action: "sprites", source: "x.png" }, /\.pxo, \.aseprite or \.ase/],
      [{ action: "sprites", source: "no.pxo" }, /no\.pxo is not there/],
    ];
    await mkdir(join(ws.root, "empty"), { recursive: true });
    for (const [i, re] of table) {
      const r = await t.run(i as never, ctx);
      expect(isErr(r), JSON.stringify(i)).toBe(true);
      expect(text(r), JSON.stringify(i)).toMatch(re);
    }
    await writeFile(join(ws.root, "bad.png"), "not a png");
    const bad = await t.run({ action: "sprites", files: ["bad.png"] } as never, ctx);
    expect(text(bad)).toMatch(/bad\.png is not a PNG/);
    await frame("g.png", COLORS[0] as never);
    const out = await t.run(
      { action: "sprites", files: ["g.png"], out: "../outside" } as never,
      ctx,
    );
    expect(isErr(out)).toBe(true);
    expect(existsSync(join(root, "outside"))).toBe(false);
  });

  it("a read-only workspace writes nothing", async () => {
    const ro = Object.create(ws, { readOnly: { value: true } }) as LocalWorkspace;
    const t = godotTool(ro, { ...deps(), programs: {} as never });
    const r = await t.run({ action: "sprites", files: ["a.png"] } as never, ctx);
    expect(text(r)).toMatch(/read-only/);
  });
});

describe("pixel routes", () => {
  async function setup(o: { found?: boolean; aseprite?: boolean; display?: boolean } = {}) {
    const exe = await fakeProgram(join(root, "bin"));
    const wsDir = join(root, "ws");
    await mkdir(wsDir, { recursive: true });
    await writeFile(join(wsDir, "hero.pxo"), "pxo-bytes");
    await writeFile(join(wsDir, "notes.txt"), "x");
    const launched: [string, string[]][] = [];
    const ensured: string[] = [];
    let found = o.found ?? true;
    const events: unknown[] = [];
    const core = {
      jobs: new Jobs(),
      dataDir: join(root, "data"),
      programs: {
        find: () => (found ? exe : undefined),
        canDownload: () => true,
        ensure: async () => {
          ensured.push("pixelorama");
          found = true;
          return exe;
        },
      },
      projects: { get: async () => ({ path: wsDir }) },
      assertWritable: () => {},
      store: { append: async (e: unknown) => void events.push(e) },
      editor: { flush: async () => {} },
    };
    const app = new Hono();
    app.onError((err, c) =>
      err instanceof BadRequestError
        ? c.json({ error: err.message }, 400)
        : err instanceof NotFoundError
          ? c.json({ error: err.message }, 404)
          : c.json({ error: String(err) }, 500),
    );
    pixelRoutes(app as never, core as never, () => "me", {
      launch: (f, a) => launched.push([f, a]),
      display: () => o.display ?? false,
      run: realRun,
      aseprite: () => (o.aseprite ? "/opt/ase/aseprite" : undefined),
    });
    return { app, launched, ensured, wsDir, q: "scope=project%3Ap1", events, exe };
  }
  const json = async (r: Response) => ({
    status: r.status,
    body: (await r.json()) as Record<string, unknown>,
  });
  const post = (a: { app: Hono }, path: string, body: unknown) =>
    a.app.request(path, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    });
  const pngs = async () =>
    (await readdir(join(root, "data/cache/pixel"))).filter((n) => n.endsWith(".png"));

  it("says what is on this computer", async () => {
    const a = await setup({ aseprite: true, display: true });
    const r = await json(await a.app.request("/api/pixel/status"));
    expect(r.body).toMatchObject({
      pixelorama: {
        wanted: "1.2.4",
        pinned: "1.2.4",
        found: true,
        version: "1.2.4",
        canDownload: true,
        size: "30-75 MB",
      },
      aseprite: true,
      display: true,
    });
    const none = await setup({ found: false });
    const s = await json(await none.app.request("/api/pixel/status"));
    expect((s.body.pixelorama as { found: boolean }).found).toBe(false);
    expect((s.body.pixelorama as { version?: string }).version).toBeUndefined();
  });

  it("downloads Pixelorama as a job", async () => {
    const a = await setup({ found: false });
    const r = await json(await post(a, "/api/pixel/install", {}));
    expect(r.status).toBe(202);
    for (let i = 0; i < 100 && a.ensured.length === 0; i++)
      await new Promise((x) => setTimeout(x, 10));
    expect(a.ensured).toEqual(["pixelorama"]);
  });

  it("the preview is the PNG the program made, cached for the same file", async () => {
    const a = await setup();
    const r = await a.app.request(`/api/pixel/preview?${a.q}&path=hero.pxo`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/png");
    const bytes = new Uint8Array(await r.arrayBuffer());
    expect([...bytes.subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
    expect(await pngs()).toHaveLength(1);
    await a.app.request(`/api/pixel/preview?${a.q}&path=hero.pxo`);
    expect(await pngs()).toHaveLength(1);
  });

  it("refuses a file that is not a pixel file, a missing one and a missing program", async () => {
    const a = await setup();
    expect((await a.app.request(`/api/pixel/preview?${a.q}&path=notes.txt`)).status).toBe(400);
    expect((await a.app.request(`/api/pixel/preview?${a.q}&path=nope.pxo`)).status).toBe(404);
    expect((await a.app.request("/api/pixel/preview?path=hero.pxo")).status).toBe(400);
    const none = await setup({ found: false });
    const r = await json(await none.app.request(`/api/pixel/preview?${none.q}&path=hero.pxo`));
    expect(r.status).toBe(404);
    expect(r.body.error).toMatch(/Pixelorama is not on this computer yet/);
  });

  it("exports the frames beside the file, as ordinary PNG files", async () => {
    const a = await setup();
    const r = await json(
      await post(a, "/api/pixel/frames", { scope: "project:p1", path: "hero.pxo" }),
    );
    expect(r.body).toEqual({
      folder: "hero-frames",
      files: ["hero-frames/hero_1.png", "hero-frames/hero_2.png", "hero-frames/hero_3.png"],
    });
    expect(existsSync(join(a.wsDir, "hero-frames/hero_2.png"))).toBe(true);
    expect(a.events).toHaveLength(1);
  });

  it("packs the atlas for Godot beside the file", async () => {
    const a = await setup();
    await writeFile(join(a.wsDir, "project.godot"), "config_version=5\n");
    const r = await json(
      await post(a, "/api/pixel/atlas", { scope: "project:p1", path: "hero.pxo" }),
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.text).toMatch(/sprites\/hero\.png \(12x4, 3 frames\)/);
    expect(await readFile(join(a.wsDir, "sprites/hero.tres"), "utf8")).toContain(
      'path="res://sprites/hero.png"',
    );
  });

  it("opens the editor only where there is a screen", async () => {
    const no = await setup({ display: false });
    expect(
      (await post(no, "/api/pixel/open", { scope: "project:p1", path: "hero.pxo" })).status,
    ).toBe(400);
    const yes = await setup({ display: true });
    const r = await json(
      await post(yes, "/api/pixel/open", { scope: "project:p1", path: "hero.pxo" }),
    );
    expect(r.body).toEqual({ opened: true, program: "pixelorama" });
    expect(yes.launched).toEqual([[yes.exe, [join(yes.wsDir, "hero.pxo")]]]);
    const ase = await setup({ display: true, aseprite: true });
    await writeFile(join(ase.wsDir, "x.aseprite"), "a");
    await post(ase, "/api/pixel/open", { scope: "project:p1", path: "x.aseprite" });
    expect(ase.launched[0]?.[0]).toBe("/opt/ase/aseprite");
  });
});
