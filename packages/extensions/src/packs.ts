import { rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { exportSkill, importSkill } from "./share.js";

/**
 * A pack is a handful of skills written by us (recipes/skills/<name>) that a person installs with
 * one click (3.15.0, G41.12). They install as the person's own skills do, into the platform's
 * skills folder, and apply from the conversations started after: the prefix never changes
 * mid-session.
 */
export interface SkillPack {
  id: string;
  skills: string[];
}

export const SKILL_PACKS: SkillPack[] = [
  {
    id: "design",
    skills: [
      "design-md",
      "design-deck",
      "design-landing",
      "design-dashboard",
      "design-social",
      "design-email",
      "design-critique",
      "design-motion",
    ],
  },
];

export const packById = (id: string): SkillPack | undefined => SKILL_PACKS.find((p) => p.id === id);

export interface PackState {
  id: string;
  skills: string[];
  /** The pack's skills present in the platform's folder. */
  installed: string[];
}

const has = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

/** Which of the pack's skills are in the root's skills folder. */
export async function packState(root: string, pack: SkillPack): Promise<PackState> {
  const installed: string[] = [];
  for (const n of pack.skills)
    if (await has(join(root, "skills", n, "SKILL.md"))) installed.push(n);
  return { id: pack.id, skills: pack.skills, installed };
}

/**
 * Installs the pack's skills that are not there yet; one the person already has under the same
 * name stays as it is (their own wording wins). recipes is the folder holding skills/.
 */
export async function installPack(
  recipes: string,
  root: string,
  pack: SkillPack,
  hooks: { installed?: (name: string) => Promise<void> } = {},
): Promise<{ installed: string[]; kept: string[] }> {
  const installed: string[] = [];
  const kept: string[] = [];
  for (const name of pack.skills) {
    if (await has(join(root, "skills", name, "SKILL.md"))) {
      kept.push(name);
      continue;
    }
    const src = join(recipes, "skills", name);
    if (!(await has(join(src, "SKILL.md"))))
      throw new Error(`The pack's skill "${name}" is missing`);
    await importSkill(await exportSkill(src), root);
    await hooks.installed?.(name);
    installed.push(name);
  }
  return { installed, kept };
}

/** Removes the pack's skills (the history keeps their last version through the before hook). */
export async function removePack(
  root: string,
  pack: SkillPack,
  hooks: { before?: (name: string) => Promise<void> } = {},
): Promise<string[]> {
  const removed: string[] = [];
  for (const name of pack.skills) {
    const dir = join(root, "skills", name);
    if (!(await has(join(dir, "SKILL.md")))) continue;
    await hooks.before?.(name);
    await rm(dir, { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}
