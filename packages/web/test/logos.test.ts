// Real logos only where the licence allows it (decision 2026-12-02): which id has one, as a table,
// and the NOTICE that every used logo needs (source, licence, attribution).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GODOT_SVG } from "../src/logo-art.js";
import { hasLicensedLogo, LOGOS } from "../src/logos.js";

const dir = join(import.meta.dirname, "../src/assets/logos");
const appDir = join(import.meta.dirname, "../../../apps/companion/assets/logos");
const notice = readFileSync(join(dir, "NOTICE.md"), "utf8");

describe("the logos map", () => {
  const table: [string, boolean][] = [
    ["godot", true],
    ["pixelorama", false],
    ["blender", false],
    ["libreoffice", false],
    ["ffmpeg", false],
    ["scribus", false],
    ["krita", false],
    ["inkscape", false],
    ["gimp", false],
    ["fal", false],
    ["meshy", false],
    ["tripo", false],
    ["openai", false],
    ["elevenlabs", false],
    ["something-unknown", false],
  ];
  it.each(table)("%s licensed logo: %s", (id, want) => {
    expect(hasLicensedLogo(id)).toBe(want);
  });

  it("every id appears once", () => {
    const ids = LOGOS.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("the NOTICE of the logos", () => {
  const used = LOGOS.filter((l) => l.licensed);
  it.each(used.map((l) => [l.id, l] as const))(
    "%s has its file, source, licence and notice entry",
    (id, l) => {
      expect(l.file && existsSync(join(dir, l.file))).toBe(true);
      expect(l.file && existsSync(join(appDir, l.file))).toBe(true);
      expect(l.licence).toBeTruthy();
      expect(notice).toContain(`### ${id}`);
      expect(notice).toContain(l.source ?? "no source");
      expect(notice).toContain("Attribution shown");
    },
  );
  it("every id not used is listed as not used", () => {
    for (const l of LOGOS.filter((x) => !x.licensed)) expect(notice).toContain(l.id);
  });
  it("the drawn markup is the original file's", () => {
    const svg = readFileSync(join(dir, "godot.svg"), "utf8");
    expect(svg).toContain(GODOT_SVG);
    expect(readFileSync(join(appDir, "godot.svg"), "utf8")).toBe(svg);
  });
});
