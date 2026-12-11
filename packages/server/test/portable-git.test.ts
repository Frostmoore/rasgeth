import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  downloadPortableGit,
  GIT_TAG,
  gitOnPath,
  portableGitAsset,
  portableGitDir,
  usePortableGit,
} from "../src/portable-git.js";

const saved = { ...process.env };
// Restored key by key: a new object in place of process.env leaves the real environment (what the
// programs started later inherit) as the test changed it, and on macOS `mkdir` is not in /usr/bin.
afterEach(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v;
});

describe("Git on Windows (Rasgeth 3.0)", () => {
  it("sees a git.exe on the PATH, and puts the portable one first when used", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rg-git-"));
    expect(gitOnPath(dir)).toBe(false);
    await writeFile(join(dir, "git.exe"), "");
    expect(gitOnPath(["/nowhere", dir].join(delimiter))).toBe(true);

    const portable = portableGitDir(join(dir, "data"));
    expect(portable).toBe(join(dir, "data", "tools", "git"));
    await mkdir(join(portable, "cmd"), { recursive: true });
    process.env.PATH = "/usr/bin";
    delete process.env.REDGIANT_SHELL;
    usePortableGit(portable);
    usePortableGit(portable);
    // Its git and its tools first, once; its bash becomes the agents' shell.
    expect(process.env.PATH?.split(delimiter)).toEqual([
      join(portable, "cmd"),
      join(portable, "usr", "bin"),
      "/usr/bin",
    ]);
    expect(process.env.REDGIANT_SHELL).toBe(join(portable, "bin", "bash.exe"));
  });
});

describe("PortableGit is pinned (2026-11-29)", () => {
  it("has a tag, a sha256 and a size for every processor the code can ask for", () => {
    expect(GIT_TAG).toMatch(/^v\d+\.\d+\.\d+\.windows\.\d+$/);
    for (const arch of ["x64", "arm64"]) {
      const a = portableGitAsset(arch);
      expect(a?.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(a?.size).toBeGreaterThan(50_000_000);
      expect(a?.url).toBe(
        `https://github.com/git-for-windows/git/releases/download/${GIT_TAG}/${a?.name}`,
      );
    }
    expect(portableGitAsset("x64")?.name).toMatch(/-64-bit\.7z\.exe$/);
    expect(portableGitAsset("arm64")?.name).toMatch(/-arm64\.7z\.exe$/);
    // Never "the latest release".
    expect(JSON.stringify([portableGitAsset("x64"), portableGitAsset("arm64")])).not.toMatch(
      /latest/,
    );
  });
});

describe.skipIf(process.platform === "win32")(
  "PortableGit downloaded (a Windows without Git)",
  () => {
    // A stand-in for the self-extracting archive: "-y -o<folder>" makes cmd/git.exe there.
    const sfx = Buffer.from(
      '#!/bin/sh\nd="${2#-o}"\nmkdir -p "$d/cmd" && touch "$d/cmd/git.exe"\n',
    );
    const serve = async (bytes: Buffer) => {
      const server = createServer((req, res) => {
        if (req.url === "/git.exe") {
          res.writeHead(200, { "content-length": bytes.length });
          res.end(bytes);
        } else res.writeHead(404).end();
      });
      await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
      const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      return { server, url: `${base}/git.exe` };
    };
    const pinned = (url: string) => ({
      name: "PortableGit-2.56.1-64-bit.7z.exe",
      url,
      sha256: createHash("sha256").update(sfx).digest("hex"),
      size: sfx.length,
    });

    it("downloads the pinned build with its progress, checks its sha256 and unpacks it", async () => {
      const { server, url } = await serve(sfx);
      const dir = join(await mkdtemp(join(tmpdir(), "rg-pgit-")), "git");
      const seen: number[] = [];
      try {
        await downloadPortableGit(
          dir,
          (d) => seen.push(d),
          AbortSignal.timeout(20_000),
          pinned(url),
        );
        expect(seen.at(-1)).toBe(sfx.length);
        expect(existsSync(join(dir, "cmd", "git.exe"))).toBe(true);
        expect(existsSync(`${dir}.part`)).toBe(false);
      } finally {
        server.close();
      }
    });

    it("refuses a file with another sha256 or size, deletes it and never runs it", async () => {
      // Same size, other bytes: it would write cmd/git.exe if it were ever run.
      const other = Buffer.from(sfx.toString().replace("touch", "touch ").padEnd(sfx.length, "#"));
      const { server, url } = await serve(other.subarray(0, sfx.length));
      const dir = join(await mkdtemp(join(tmpdir(), "rg-pgit-")), "git");
      try {
        await expect(
          downloadPortableGit(dir, () => {}, AbortSignal.timeout(20_000), pinned(url)),
        ).rejects.toThrow(/does not match the sha256 pinned in Rasgeth/);
        expect(existsSync(`${dir}.part`)).toBe(false);
        expect(existsSync(join(dir, "cmd", "git.exe"))).toBe(false);
        // The right hash of what is served, but not the size the pin says.
        const sized = {
          ...pinned(url),
          sha256: createHash("sha256").update(other.subarray(0, sfx.length)).digest("hex"),
          size: sfx.length + 1,
        };
        await expect(
          downloadPortableGit(dir, () => {}, AbortSignal.timeout(20_000), sized),
        ).rejects.toThrow(/does not match/);
        expect(existsSync(`${dir}.part`)).toBe(false);
      } finally {
        server.close();
      }
    });
  },
);
