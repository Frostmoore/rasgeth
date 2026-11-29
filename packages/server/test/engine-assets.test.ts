import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { WIN_ENGINE_ASSETS } from "../src/engine-assets.js";
import { WIN_ENGINE_BUILD } from "../src/win-engine.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const cs = readFileSync(join(root, "packaging", "windows", "launcher", "Rasgeth.cs"), "utf8");

describe("the Windows launcher's engine checksums", () => {
  const block = /engine-sha256:begin([\s\S]*?)engine-sha256:end/.exec(cs)?.[1] ?? "";
  const rows = [...block.matchAll(/\{\s*"([^"]+)",\s*"([0-9a-f]{64})"\s*\}/g)].map(
    (m) => [m[1] as string, m[2] as string] as const,
  );

  it("has the rows", () => {
    expect(rows.length).toBe(3);
  });

  it("agree with the server's table, file by file", () => {
    for (const [file, sha] of rows) expect(WIN_ENGINE_ASSETS[file]).toBe(sha);
  });

  it("cover every Windows asset the server pins (and the Mac's are not in the launcher)", () => {
    const windows = Object.keys(WIN_ENGINE_ASSETS).filter((f) => f.includes("-win-"));
    expect(rows.map(([f]) => f).sort()).toEqual(windows.sort());
  });

  it("are for the build the server asks for", () => {
    for (const [file] of rows)
      if (!file.startsWith("cudart-")) expect(file).toContain(WIN_ENGINE_BUILD);
  });

  it("refuses a download whose sha256 differs, and one that has none", () => {
    expect(cs).toMatch(/PinnedSha256\(file\)/);
    expect(cs).toMatch(/VerifySha256\(zip, want, url\)/);
    expect(cs).toMatch(/VerifySha256\(rt, wantRt/);
    // The patched zip is checked against the .sha256 the release publishes next to it.
    expect(cs).toMatch(/PublishedSha256\(url\)/);
    const yml = readFileSync(join(root, ".github", "workflows", "release.yml"), "utf8");
    expect(yml.match(/\$\{\{ env\.ZIP \}\}\.sha256/g)?.length).toBeGreaterThanOrEqual(2);
  });
});
