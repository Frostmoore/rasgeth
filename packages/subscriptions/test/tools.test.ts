import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { downloadTool, existingLogin, locateTool, nativePackage } from "../src/tools.js";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

describe("the subscriptions' programs, found or downloaded (2026-11-05)", () => {
  it("names this system's npm build, at the version the SDKs ask for", () => {
    const codex = nativePackage("codex");
    expect(codex.version).toMatch(
      new RegExp(`^\\d+\\.\\d+\\.\\d+-${process.platform}-${process.arch}$`),
    );
    expect(codex.tarball).toBe(
      `https://registry.npmjs.org/@openai/codex/-/codex-${codex.version}.tgz`,
    );
    const claude = nativePackage("claude");
    expect(claude.name).toBe(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`);
    expect(claude.tarball).toMatch(/\/-\/claude-agent-sdk-.+\.tgz$/);
    process.env.REDGIANT_NPM_REGISTRY = "http://mirror.local/";
    expect(nativePackage("codex").tarball).toMatch(/^http:\/\/mirror\.local\/@openai\/codex\/-\//);
  });

  it.skipIf(process.platform === "win32")(
    "downloads a build with its progress, then finds it there",
    async () => {
      const dir = await mkdtemp(join(tmpdir(), "rg-tools-"));
      // A package as npm serves it: package/claude inside a .tgz.
      await mkdir(join(dir, "src", "package"), { recursive: true });
      await writeFile(join(dir, "src", "package", "claude"), "#!/bin/sh\necho fake\n");
      execFileSync("tar", ["-czf", join(dir, "pkg.tgz"), "-C", join(dir, "src"), "package"]);
      const tgz = await readFile(join(dir, "pkg.tgz"));
      let asked = "";
      const integrity = `sha512-${createHash("sha512").update(tgz).digest("base64")}`;
      const server = createServer((req, res) => {
        if (!req.url?.includes("/-/")) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ dist: { integrity } }));
          return;
        }
        asked = req.url ?? "";
        res.writeHead(200, { "content-length": tgz.length });
        res.end(tgz);
      });
      await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
      process.env.REDGIANT_NPM_REGISTRY = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const tools = join(dir, "tools");
      const seen: number[] = [];
      try {
        const got = await downloadTool("claude", tools, (done) => seen.push(done));
        expect(asked).toBe(
          `/${nativePackage("claude").name}/-/${nativePackage("claude").name.split("/")[1]}-${nativePackage("claude").version}.tgz`,
        );
        expect(seen.at(-1)).toBe(tgz.length);
        // The bundled build (development) wins over a downloaded one; either is a real file.
        expect(["bundled", "downloaded"]).toContain(got.source);
        expect(
          await readFile(
            join(tools, "claude", nativePackage("claude").version, "package", "claude"),
            "utf8",
          ),
        ).toContain("echo fake");
        expect(locateTool("claude", tools)).toBeDefined();
      } finally {
        server.close();
      }
    },
  );

  it("sees the person's own sign-in, made with their own Codex or Claude Code", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rg-login-"));
    process.env.CODEX_HOME = join(dir, "codex");
    process.env.CLAUDE_CONFIG_DIR = join(dir, "claude");
    expect(existingLogin("codex")).toBeUndefined();
    expect(existingLogin("claude")).toBeUndefined();
    await mkdir(join(dir, "codex"), { recursive: true });
    await writeFile(join(dir, "codex", "auth.json"), "{}");
    await mkdir(join(dir, "claude"), { recursive: true });
    await writeFile(join(dir, "claude", ".credentials.json"), "{}");
    expect(existingLogin("codex")).toBe(join(dir, "codex"));
    expect(existingLogin("claude")).toBe(join(dir, "claude"));
  });

  describe("checksums of the downloads", () => {
    async function setup() {
      const dir = await mkdtemp(join(tmpdir(), "rg-sum-"));
      await mkdir(join(dir, "src", "package"), { recursive: true });
      await writeFile(join(dir, "src", "package", "claude"), "#!/bin/sh\necho fake\n");
      execFileSync("tar", ["-czf", join(dir, "pkg.tgz"), "-C", join(dir, "src"), "package"]);
      const tgz = await readFile(join(dir, "pkg.tgz"));
      const tools = join(dir, "tools");
      const fakeFetch = (meta: unknown | Error | number) =>
        (async (url: string | URL | Request) => {
          if (String(url).endsWith(".tgz")) return new Response(tgz);
          if (meta instanceof Error) throw meta;
          if (typeof meta === "number") return new Response("no", { status: meta });
          return new Response(JSON.stringify(meta));
        }) as unknown as typeof fetch;
      return { tgz, tools, fakeFetch };
    }
    const part = (tools: string) =>
      `${join(tools, "claude", nativePackage("claude").version)}.part`;

    it.skipIf(process.platform === "win32")("accepts the right sha512 integrity", async () => {
      const { tgz, tools, fakeFetch } = await setup();
      const integrity = `sha512-${createHash("sha512").update(tgz).digest("base64")}`;
      await downloadTool("claude", tools, undefined, undefined, fakeFetch({ dist: { integrity } }));
      expect(existsSync(part(tools))).toBe(false);
    });

    it.skipIf(process.platform === "win32")(
      "falls back to shasum only without integrity",
      async () => {
        const { tgz, tools, fakeFetch } = await setup();
        const shasum = createHash("sha1").update(tgz).digest("hex");
        await downloadTool("claude", tools, undefined, undefined, fakeFetch({ dist: { shasum } }));
        const { tools: t2, fakeFetch: f2 } = await setup();
        await expect(
          downloadTool(
            "claude",
            t2,
            undefined,
            undefined,
            f2({ dist: { shasum: "0".repeat(40) } }),
          ),
        ).rejects.toThrow(/sha1 checksum/);
      },
    );

    it("refuses and removes a download with a wrong checksum", async () => {
      const { tools, fakeFetch } = await setup();
      const integrity = `sha512-${createHash("sha512").update("other").digest("base64")}`;
      await expect(
        downloadTool("claude", tools, undefined, undefined, fakeFetch({ dist: { integrity } })),
      ).rejects.toThrow(/does not match/);
      expect(existsSync(part(tools))).toBe(false);
      expect(existsSync(join(tools, "claude", nativePackage("claude").version))).toBe(false);
    });

    it("refuses when the checksum cannot be read or is missing", async () => {
      for (const meta of [new Error("offline"), 500, { dist: {} }]) {
        const { tools, fakeFetch } = await setup();
        await expect(
          downloadTool("claude", tools, undefined, undefined, fakeFetch(meta)),
        ).rejects.toThrow(/unverified/);
        expect(existsSync(join(tools, "claude", nativePackage("claude").version))).toBe(false);
      }
    });
  });
});
