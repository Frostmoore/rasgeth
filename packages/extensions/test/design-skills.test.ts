// The «Design» pack (G41.12): eight skills written for Rasgeth in recipes/skills/design-*.
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { installPack, loadSkills, packById, packState, removePack } from "../src/index.js";

const RECIPES = fileURLToPath(new URL("../../../recipes", import.meta.url));
const NAMES = [
  "design-md",
  "design-deck",
  "design-landing",
  "design-dashboard",
  "design-social",
  "design-email",
  "design-critique",
  "design-motion",
];
// Names of other people's design systems and documentation skills must not appear in our texts.
const FORBIDDEN = [
  "apple",
  "google material",
  "material design",
  "stripe",
  "airbnb",
  "atlassian",
  "ibm carbon",
  "carbon design",
  "fluent",
  "polaris",
  "anthropic",
  "opendesign",
  "open design",
  "figma",
  "shopify",
  "spotify",
];
const SCRIPT = /\.(sh|bash|zsh|ps1|bat|cmd|py|js|mjs|cjs|ts|rb|pl|php|exe|dll)$/i;

const walk = async (dir: string): Promise<string[]> => {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
};

describe("the Design pack", () => {
  it("loads all eight skills without warnings, each reading DESIGN.md first", async () => {
    const warnings: string[] = [];
    const skills = await loadSkills([{ dir: RECIPES, scope: "platform" }], (m) => warnings.push(m));
    expect(warnings).toEqual([]);
    for (const n of NAMES) {
      const s = skills.find((x) => x.name === n);
      expect(s, n).toBeDefined();
      expect(s?.description.length).toBeGreaterThan(40);
      expect(s?.description.length).toBeLessThanOrEqual(1024);
      expect(s?.body, n).toContain("DESIGN.md");
      expect(s?.body, n).toMatch(/Checklist/);
    }
    expect(
      skills
        .filter((s) => s.name.startsWith("design-"))
        .map((s) => s.name)
        .sort(),
    ).toEqual([...NAMES].sort());
  });

  it("has a NOTICE in every folder and no third-party names", async () => {
    for (const n of NAMES) {
      const dir = join(RECIPES, "skills", n);
      expect((await readFile(join(dir, "NOTICE"), "utf8")).trim()).toBe(
        "Written for Rasgeth; MIT, no third-party content.",
      );
      for (const f of await walk(dir)) {
        const text = (await readFile(f, "utf8")).toLowerCase();
        for (const word of FORBIDDEN) expect(text, `${f}: ${word}`).not.toContain(word);
      }
    }
  });

  it("holds no scripts or executables", async () => {
    for (const n of NAMES) {
      const dir = join(RECIPES, "skills", n);
      const files = await walk(dir);
      expect(files.map((f) => f.slice(dir.length + 1)).sort()).toEqual(["NOTICE", "SKILL.md"]);
      for (const f of files) {
        expect(f).not.toMatch(SCRIPT);
        expect((await stat(f)).mode & 0o111, f).toBe(0);
        expect(await readFile(f, "utf8")).not.toMatch(/^#!/);
      }
    }
  });

  it("names only tools that exist", async () => {
    const real = new Set([
      "write_file",
      "read_file",
      "edit_file",
      "show_file",
      "canvas_look",
      "convert_file",
      "image_generation",
      "view_image",
      "browser_open",
      "browser_read",
      "browser_screenshot",
      "fetch",
      "mail_draft",
      "mail_send",
    ]);
    for (const n of NAMES) {
      const body = await readFile(join(RECIPES, "skills", n, "SKILL.md"), "utf8");
      for (const m of body.matchAll(/`([a-z]+_[a-z_]+)`/g)) {
        const name = m[1] as string;
        if (/^(browser|canvas|mail|convert|show|write|read|edit|image|view)_/.test(name))
          expect(real.has(name), `${n}: ${name}`).toBe(true);
      }
    }
  });
});

describe("installing the pack", () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
  });
  const temp = async () => {
    const d = await mkdtemp(join(tmpdir(), "design-pack-"));
    dirs.push(d);
    return d;
  };

  it("installs as the person's own skills, keeps theirs, and removes", async () => {
    const root = await temp();
    const pack = packById("design");
    if (!pack) throw new Error("no pack");
    expect((await packState(root, pack)).installed).toEqual([]);
    const r = await installPack(RECIPES, root, pack);
    expect(r.installed).toEqual(NAMES);
    expect(r.kept).toEqual([]);
    expect((await packState(root, pack)).installed).toEqual(NAMES);
    const warnings: string[] = [];
    const loaded = await loadSkills([{ dir: root, scope: "platform" }], (m) => warnings.push(m));
    expect(warnings).toEqual([]);
    expect(loaded.map((s) => s.name).sort()).toEqual([...NAMES].sort());
    // Installing again changes nothing.
    expect(await installPack(RECIPES, root, pack)).toEqual({ installed: [], kept: NAMES });
    expect(await removePack(root, pack)).toEqual(NAMES);
    expect((await packState(root, pack)).installed).toEqual([]);
  });
});
