// The services' logos: the colour rule as a table, and a NOTICE row for every brand (2026-12-11).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  brandFill,
  brandInColour,
  brandSlugs,
  DARK_BG,
  hasBrand,
  LIGHT_BG,
  REMOVED_BRANDS,
  type Rgb,
} from "../src/brands.js";

const notice = readFileSync(join(import.meta.dirname, "../src/assets/logos/NOTICE.md"), "utf8");
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

describe("brandFill: the official colour or plain monochrome, never a tint", () => {
  const table: [string, string, Rgb, Rgb, boolean, string][] = [
    ["colour reads on light", "0052CC", LIGHT_BG, BLACK, true, "#0052cc"],
    ["colour reads on dark", "5865F2", DARK_BG, WHITE, true, "#5865f2"],
    ["yellow too pale on light: black", "FFD21E", LIGHT_BG, BLACK, true, "#000000"],
    ["near-black on dark: white", "181717", DARK_BG, WHITE, true, "#ffffff"],
    [
      "monochrome-only brand, readable colour: still black",
      "0052CC",
      LIGHT_BG,
      BLACK,
      false,
      "#000000",
    ],
    ["monochrome-only brand on dark: white", "0052CC", DARK_BG, WHITE, false, "#ffffff"],
  ];
  it.each(table)("%s", (_n, brand, bg, mono, ok, want) => {
    expect(brandFill(brand, bg, mono, ok)).toBe(want);
  });
});

describe("brand permissions", () => {
  it("every brand shown and every removed one has a NOTICE row", () => {
    for (const slug of [...brandSlugs(), ...REMOVED_BRANDS]) {
      expect(notice, slug).toMatch(new RegExp(`^\\| ${slug} \\|`, "m"));
    }
  });
  it("removed brands show nothing and the colour list is small", () => {
    for (const slug of REMOVED_BRANDS) expect(brandSlugs()).not.toContain(slug);
    for (const id of ["apple", "google", "whatsapp", "facebook"]) expect(hasBrand(id)).toBe(false);
    expect(brandSlugs().filter(brandInColour).sort()).toEqual([
      "asana",
      "discord",
      "huggingface",
      "neon",
      "postgresql",
    ]);
  });
});
