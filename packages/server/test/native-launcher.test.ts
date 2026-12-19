import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  UPSTREAM_ENGINE_BUILD,
  upstreamBuildFor,
  WIN_ENGINE_ASSETS,
} from "../src/engine-assets.js";
import { appleGpu, detectHardware } from "../src/hardware.js";
import {
  engineArgs,
  engineAsset,
  modelParts,
  NativeLauncher,
  parseVmStat,
  safeArgs,
} from "../src/native-launcher.js";
import { WIN_ENGINE_BUILD, WinEngine } from "../src/win-engine.js";

/** A tar.gz with these files (path → content, mode). */
function tgz(files: [string, string, number][]): Buffer {
  const blocks: Buffer[] = [];
  for (const [name, text, mode] of files) {
    const data = Buffer.from(text);
    const h = Buffer.alloc(512);
    h.write(name, 0);
    h.write(`${mode.toString(8).padStart(7, "0")}\0`, 100);
    h.write("0000000\0", 108);
    h.write("0000000\0", 116);
    h.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124);
    h.write(
      `${Math.floor(Date.now() / 1000)
        .toString(8)
        .padStart(11, "0")}\0`,
      136,
    );
    h.write("        ", 148);
    h.write("0", 156);
    h.write("ustar\0", 257);
    h.write("00", 263);
    let sum = 0;
    for (const b of h) sum += b;
    h.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148);
    blocks.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

let launcher: NativeLauncher | undefined;
afterEach(async () => {
  await launcher?.close();
  launcher = undefined;
});

describe("the local engine on a Mac (2026-11-05)", () => {
  it("knows llama.cpp's macOS builds and builds the launcher's arguments as a list", () => {
    expect(engineAsset("b1", "darwin", "arm64")).toBe("llama-b1-bin-macos-arm64.tar.gz");
    expect(engineAsset("b1", "darwin", "x64")).toBe("llama-b1-bin-macos-x64.tar.gz");
    expect(engineAsset("b1", "linux", "x64")).toBeUndefined();
    expect(safeArgs("--n-cpu-moe 30  -ot exps=CPU")).toEqual([
      "--n-cpu-moe",
      "30",
      "-ot",
      "exps=CPU",
    ]);
    // Anything but plain words is dropped, as by the Windows launcher.
    expect(safeArgs("--x; rm -rf /")).toEqual([]);
    expect(modelParts("/m", "a.gguf")).toEqual([join("/m", "a.gguf")]);
    expect(modelParts("/m", "big-00001-of-00003.gguf")).toEqual([
      join("/m", "big-00001-of-00003.gguf"),
      join("/m", "big-00002-of-00003.gguf"),
      join("/m", "big-00003-of-00003.gguf"),
    ]);
    const args = engineArgs(
      "/e",
      {
        id: "1",
        model: "m.gguf",
        build: "b1",
        ctx: 8192,
        parallel: 4,
        args: "--kv-unified-per-slot 8192",
        fit: "1",
        draft: "../evil.gguf",
      },
      8091,
    );
    expect(args.slice(0, 8)).toEqual([
      "-m",
      join("/e", "models", "m.gguf"),
      "--host",
      "127.0.0.1",
      "--port",
      "8091",
      "-c",
      "8192",
    ]);
    expect(args).toContain("--jinja");
    expect(args).not.toContain("--n-gpu-layers");
    expect(args.slice(-2)).toEqual(["--kv-unified-per-slot", "8192"]);
    // A draft model is a plain file name in models/, nothing else.
    expect(args).not.toContain("-md");
    // No Repack (p3.12.6) is a plain flag: the launcher's rule lets it through.
    expect(safeArgs("--kv-unified-per-slot 8192 --no-repack")).toContain("--no-repack");
  });

  it("passes the model's image projector when it is beside the model (3.12.10)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rg-mmproj-"));
    try {
      await mkdir(join(dir, "models"), { recursive: true });
      await writeFile(join(dir, "models", "vis.gguf"), "x");
      const req = {
        id: "1",
        model: "vis.gguf",
        build: "b1",
        ctx: 8192,
        parallel: 4,
        fit: "1" as const,
      };
      expect(engineArgs(dir, req, 8091)).not.toContain("--mmproj");
      await writeFile(join(dir, "models", "vis.mmproj.gguf"), "p");
      const args = engineArgs(dir, req, 8091);
      expect(args[args.indexOf("--mmproj") + 1]).toBe(join(dir, "models", "vis.mmproj.gguf"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("reads what macOS can hand out from vm_stat", () => {
    const text = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                               65536.
Pages active:                            300000.
Pages inactive:                           65536.
Pages speculative:                            0.
Pages purgeable:                          65536.
`;
    expect(parseVmStat(text)).toBe(3);
    expect(parseVmStat("nothing")).toBeUndefined();
  });

  it("sees Apple Silicon's GPU and runs the engine next to Rasgeth", async () => {
    expect(appleGpu("Apple M6", 16)).toEqual({
      name: "Apple M6",
      vramGb: 12,
      vendor: "apple",
      integrated: false,
    });
    const hw = await detectHardware({
      dataDir: tmpdir(),
      gpus: async () => [],
      hostGpus: "",
      platform: "darwin",
      arch: "arm64",
    });
    expect(hw.windowsEngine).toBe(true);
    expect(hw.gpus[0]?.vendor).toBe("apple");
    expect(hw.suggestion.engine).toBe("windows");
    expect(hw.suggestion.kind).toBe("gpu");
  });

  it.skipIf(process.platform === "win32")(
    "downloads llama.cpp once, starts the model, says when it is ready, and stops it",
    async () => {
      const dir = await mkdtemp(join(tmpdir(), "rg-native-engine-"));
      // A stand-in for llama-server: records its arguments and answers /health.
      const fake = `#!/usr/bin/env node
const fs = require("node:fs");
fs.writeFileSync(require("node:path").join(__dirname, "args.json"), JSON.stringify(process.argv.slice(2)));
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
require("node:http").createServer((q, r) => r.end("ok")).listen(port, "127.0.0.1");
`;
      const archive = tgz([
        ["llama-b7/", "", 0o755],
        ["llama-b7/llama-server", fake, 0o755],
        ["llama-b7/libggml.dylib", "lib", 0o644],
      ]);
      let downloads = 0;
      const server = createServer((req, res) => {
        if (req.url === "/b7/llama-b7-bin-macos-arm64.tar.gz") {
          downloads++;
          res.writeHead(200, { "content-length": archive.length });
          res.end(archive);
        } else res.writeHead(404).end();
      });
      await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
      // A port the system says is free (a random one may fall in a range Windows keeps for itself).
      const port = await new Promise<number>((ok) => {
        const probe = createServer();
        probe.listen(0, "127.0.0.1", () => {
          const { port } = probe.address() as { port: number };
          probe.close(() => ok(port));
        });
      });
      try {
        launcher = new NativeLauncher({
          dir,
          build: "b7",
          port,
          pollMs: 50,
          platform: "darwin",
          arch: "arm64",
          releases: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
          checksums: {
            "llama-b7-bin-macos-arm64.tar.gz": createHash("sha256").update(archive).digest("hex"),
          },
        });
        launcher.start();
        await mkdir(join(dir, "models"), { recursive: true });
        await writeFile(join(dir, "models", "tiny.gguf"), "GGUF");
        const engine = new WinEngine({ dir, host: "127.0.0.1", pollMs: 50, noticeMs: 5000 });
        const steps: string[] = [];
        const h = {
          signal: new AbortController().signal,
          step: (s: string) => void (steps.at(-1) !== s && steps.push(s)),
          progress: () => {},
          skip: () => {},
        };
        const url = await engine.start("tiny.gguf", h as never, undefined, true);
        expect(url).toBe(`http://127.0.0.1:${port}`);
        expect(await (await fetch(`${url}/health`)).text()).toBe("ok");
        // The steps the server shows (a fast fake server may pass the first ones between two looks).
        expect(steps.at(-1)).toBe("load");
        expect(downloads).toBe(1);
        const bin = join(dir, "bin", "current");
        expect(await readFile(join(bin, "build.txt"), "utf8")).toBe("b7");
        expect(existsSync(join(bin, "libggml.dylib"))).toBe(true);
        const args = JSON.parse(await readFile(join(bin, "args.json"), "utf8")) as string[];
        expect(args.slice(0, 2)).toEqual(["-m", join(dir, "models", "tiny.gguf")]);
        expect(args).toContain("--slot-save-path");
        // Memory for the models page, as Windows' launcher writes it.
        for (let i = 0; i < 50 && !existsSync(join(dir, "memory.json")); i++)
          await new Promise((r) => setTimeout(r, 50));
        const mem = JSON.parse(await readFile(join(dir, "memory.json"), "utf8"));
        expect(mem.totalGb).toBeGreaterThan(0);

        // Another model: the engine is there already, nothing comes down again.
        await writeFile(join(dir, "models", "other.gguf"), "GGUF");
        await engine.start("other.gguf", h as never);
        expect(downloads).toBe(1);
        await engine.stop();
        for (let i = 0; i < 50 && (await engine.status())?.state !== "stopped"; i++)
          await new Promise((r) => setTimeout(r, 50));
        expect((await engine.status())?.state).toBe("stopped");
        await expect(
          fetch(`${url}/health`, { signal: AbortSignal.timeout(1000) }),
        ).rejects.toThrow();
      } finally {
        server.close();
        await launcher?.close();
        await rm(dir, { recursive: true, force: true });
      }
    },
    30_000,
  );

  it("downloads the plain upstream build into a folder of its own when the request asks for it (p3.15.11)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rg-native-up-"));
    const archive = tgz([["llama-up/llama-server", "#!/bin/sh\nexit 1\n", 0o755]]);
    const asked: string[] = [];
    const server = createServer((req, res) => {
      asked.push(req.url ?? "");
      res.writeHead(200, { "content-length": archive.length });
      res.end(archive);
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    try {
      launcher = new NativeLauncher({
        dir,
        // The patched build's pin: an upstream request must not use it.
        build: WIN_ENGINE_BUILD,
        pollMs: 50,
        platform: "darwin",
        arch: "arm64",
        releases: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
        checksums: {
          [`llama-${UPSTREAM_ENGINE_BUILD}-bin-macos-arm64.tar.gz`]: createHash("sha256")
            .update(archive)
            .digest("hex"),
        },
      });
      launcher.start();
      await mkdir(join(dir, "models"), { recursive: true });
      await writeFile(join(dir, "models", "tiny.gguf"), "GGUF");
      await writeFile(
        join(dir, "engine.json"),
        JSON.stringify({
          id: "1",
          model: "tiny.gguf",
          build: UPSTREAM_ENGINE_BUILD,
          upstream: "1",
          ctx: 512,
          parallel: 1,
        }),
      );
      const marker = join(dir, "bin", "current-up", "build.txt");
      for (let i = 0; i < 100 && !existsSync(marker); i++)
        await new Promise((r) => setTimeout(r, 50));
      expect(await readFile(marker, "utf8")).toBe(UPSTREAM_ENGINE_BUILD);
      expect(asked).toEqual([
        `/${UPSTREAM_ENGINE_BUILD}/llama-${UPSTREAM_ENGINE_BUILD}-bin-macos-arm64.tar.gz`,
      ]);
      expect(existsSync(join(dir, "bin", "current"))).toBe(false);
    } finally {
      server.close();
      await launcher?.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  describe("checks the engine's archive (p3.14.0)", () => {
    const run = async (checksums: Record<string, string>) => {
      const dir = await mkdtemp(join(tmpdir(), "rg-native-sha-"));
      const archive = tgz([["llama-b7/llama-server", "#!/bin/sh\n", 0o755]]);
      let served = 0;
      const server = createServer((_req, res) => {
        served++;
        res.writeHead(200, { "content-length": archive.length });
        res.end(archive);
      });
      await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
      try {
        launcher = new NativeLauncher({
          dir,
          build: "b7",
          pollMs: 50,
          platform: "darwin",
          arch: "arm64",
          releases: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
          checksums,
        });
        launcher.start();
        await mkdir(join(dir, "models"), { recursive: true });
        await writeFile(join(dir, "models", "tiny.gguf"), "GGUF");
        await writeFile(
          join(dir, "engine.json"),
          JSON.stringify({ id: "1", model: "tiny.gguf", build: "b7", ctx: 512, parallel: 1 }),
        );
        let st: { state?: string; error?: string; log?: string } = {};
        for (let i = 0; i < 100 && st.state !== "failed"; i++) {
          await new Promise((r) => setTimeout(r, 50));
          st = JSON.parse(
            await readFile(join(dir, "engine-status.json"), "utf8").catch(() => "{}"),
          );
        }
        return { st, dir, served };
      } finally {
        server.close();
      }
    };

    it("refuses an archive whose sha256 differs, deletes it and unpacks nothing", async () => {
      const { st, dir } = await run({ "llama-b7-bin-macos-arm64.tar.gz": "0".repeat(64) });
      try {
        expect(st.state).toBe("failed");
        expect(st.log).toMatch(/checksum mismatch/);
        expect(existsSync(join(dir, "bin", "current"))).toBe(false);
        expect(existsSync(join(dir, "bin", "b7.part"))).toBe(false);
      } finally {
        await launcher?.close();
        await rm(dir, { recursive: true, force: true });
      }
    });

    it("refuses a build with no pinned checksum before downloading anything", async () => {
      const { st, dir, served } = await run({});
      try {
        expect(st.state).toBe("failed");
        expect(st.log).toMatch(/checksum mismatch: no sha256 is pinned/);
        expect(served).toBe(0);
      } finally {
        await launcher?.close();
        await rm(dir, { recursive: true, force: true });
      }
    });
  });

  it("pins every asset of the chat engine's build, as 64 hex digits", () => {
    for (const [file, sha] of Object.entries(WIN_ENGINE_ASSETS)) {
      expect(sha).toMatch(/^[0-9a-f]{64}$/);
      if (!file.startsWith("cudart-"))
        expect(
          [WIN_ENGINE_BUILD, UPSTREAM_ENGINE_BUILD, upstreamBuildFor("darwin", "x64")].some((b) =>
            file.includes(b),
          ),
        ).toBe(true);
    }
    expect(
      WIN_ENGINE_ASSETS[
        engineAsset(upstreamBuildFor("darwin", "arm64"), "darwin", "arm64") as string
      ],
    ).toBeDefined();
    // An Intel Mac keeps b13070: b13504 has no macos-x64 package (2026-12-19).
    expect(
      WIN_ENGINE_ASSETS[engineAsset(upstreamBuildFor("darwin", "x64"), "darwin", "x64") as string],
    ).toBeDefined();
    expect(engineAsset(WIN_ENGINE_BUILD, "darwin", "arm64")).toBeDefined();
    expect(
      WIN_ENGINE_ASSETS[engineAsset(WIN_ENGINE_BUILD, "darwin", "arm64") as string],
    ).toBeDefined();
    expect(
      WIN_ENGINE_ASSETS[engineAsset(WIN_ENGINE_BUILD, "darwin", "x64") as string],
    ).toBeDefined();
  });
});
