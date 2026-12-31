// The explorer of Claude Code's files (p3.14.2, I.6): what a folder holds (a home folder, a `.claude` folder
// or Claude Code's `projects` folder), its projects, and for each project its conversations, listed
// cheaply (never parsing a huge file whole) and shown in a short preview. Nothing is changed here, and
// nothing that looks like a secret is read.

import { open, readdir, readFile, realpath, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import {
  type ClaudeConversationInfo,
  type ClaudeConversationPreview,
  type ClaudeProjectInfo,
  hideSecrets,
} from "@redgiant/protocol";
import { BadRequestError } from "./core.js";
import { parseTranscript, parseTranscriptFile } from "./import-claude-code.js";
import {
  type ClaudeLayout,
  claudeSlug,
  cwdOf,
  isSecretFile,
  projectName,
} from "./import-projects.js";

/** Files up to this size are parsed whole to list them; bigger ones are read at their ends only. */
export const FULL_PARSE_BYTES = 16_000_000;
const HEAD_BYTES = 1_000_000;
const TAIL_BYTES = 256_000;
const PREVIEW_TEXT_MAX = 2_000;
const PREVIEW_DEFAULT = 12;
const PREVIEW_MAX = 50;
const CACHE_MAX = 5000;

const within = (parent: string, child: string) => {
  const r = relative(parent, child);
  return r === "" || (!r.startsWith("..") && !r.startsWith(`${sep}`) && !/^[A-Za-z]:/.test(r));
};

/** Does `real` sit inside (or is it) one of the folders Rasgeth keeps for itself? */
export async function insideForbidden(
  real: string,
  forbidden: string[],
  /** 3.20.10: folders that stay readable though they sit inside a forbidden one (the workspaces). */
  allow: string[] = [],
): Promise<boolean> {
  const allowed: string[] = [];
  for (const a of allow) allowed.push(await realpath(resolve(a)).catch(() => resolve(a)));
  const room = allowed.find((a) => within(a, real));
  for (const f of forbidden) {
    const keep = await realpath(resolve(f)).catch(() => resolve(f));
    if (!within(keep, real)) continue;
    // A forbidden folder that only holds the allowed one (the data folder) gives way to it.
    if (room && within(keep, room) && !within(room, keep)) continue;
    return true;
  }
  return false;
}

const isDir = (p: string) =>
  stat(p).then(
    (s) => s.isDirectory(),
    () => false,
  );
const isFile = (p: string) =>
  stat(p).then(
    (s) => s.isFile(),
    () => false,
  );

/** What a folder is as Claude Code's files: a home folder, a `.claude` folder, or a `projects` folder. */
export async function detectLayout(root: string): Promise<ClaudeLayout | undefined> {
  const hasJson = await isFile(join(root, ".claude.json"));
  if (hasJson || (await isDir(join(root, ".claude", "projects"))))
    return {
      shape: "home",
      root,
      projectsDir: join(root, ".claude", "projects"),
      ...(hasJson ? { claudeJson: join(root, ".claude.json") } : {}),
    };
  if (await isDir(join(root, "projects")))
    return {
      shape: "claude",
      root,
      projectsDir: join(root, "projects"),
      ...(hasJson ? { claudeJson: join(root, ".claude.json") } : {}),
    };
  // A `projects` folder itself: subfolders that hold transcripts.
  const kids = (await readdir(root, { withFileTypes: true }).catch(() => [])).filter((e) =>
    e.isDirectory(),
  );
  for (const k of kids.slice(0, 300))
    if (
      (await readdir(join(root, k.name)).catch(() => [] as string[])).some((f) =>
        f.endsWith(".jsonl"),
      )
    )
      return { shape: "projects", root, projectsDir: root };
  return undefined;
}

/** A layout found at `root` or, for an archive that holds a folder, one or two levels down. */
export async function detectLayoutDeep(root: string): Promise<ClaudeLayout | undefined> {
  const here = await detectLayout(root);
  if (here) return here;
  for (const a of (await readdir(root, { withFileTypes: true }).catch(() => [])).filter((e) =>
    e.isDirectory(),
  )) {
    const l = await detectLayout(join(root, a.name));
    if (l) return l;
    for (const b of (await readdir(join(root, a.name), { withFileTypes: true }).catch(() => []))
      .filter((e) => e.isDirectory())
      .slice(0, 50)) {
      const l2 = await detectLayout(join(root, a.name, b.name));
      if (l2) return l2;
    }
  }
  return undefined;
}

/** After detection, the places that will be read must not lead into Rasgeth's own files (a symlink). */
export async function checkLayout(
  layout: ClaudeLayout,
  forbidden: string[],
  allow: string[] = [],
): Promise<void> {
  for (const p of [layout.projectsDir, layout.claudeJson]) {
    if (!p) continue;
    const real = await realpath(p).catch(() => undefined);
    if (real && (await insideForbidden(real, forbidden, allow)))
      throw new BadRequestError("That folder holds files Rasgeth keeps for itself: choose another");
  }
}

/** A project's folder under `projects` (an id is one folder name, never a path). */
export function projectDir(layout: ClaudeLayout, id: string): string {
  if (!id || id === "." || id === ".." || /[\\/\0]/.test(id))
    throw new BadRequestError("No such project");
  return join(layout.projectsDir, id);
}

/** A conversation's file name from its id (one file name, `.jsonl` added). */
function transcriptFile(id: string): string {
  if (!id || id.startsWith(".") || /[\\/\0]/.test(id))
    throw new BadRequestError("No such conversation");
  return `${id}.jsonl`;
}

// ---- projects ----------------------------------------------------------------------------------

/** The projects of a layout with their counts: sizes and names only, no transcript is parsed. */
export async function exploreProjects(layout: ClaudeLayout): Promise<ClaudeProjectInfo[]> {
  const known = new Map<string, string>();
  if (layout.claudeJson)
    try {
      const json = JSON.parse(await readFile(layout.claudeJson, "utf8")) as {
        projects?: Record<string, unknown>;
      };
      for (const p of Object.keys(json.projects ?? {})) known.set(claudeSlug(p), p);
    } catch {
      // no file, or not JSON: only the folders
    }
  const slugs = new Set(known.keys());
  for (const e of await readdir(layout.projectsDir, { withFileTypes: true }).catch(() => []))
    if (e.isDirectory()) slugs.add(e.name);
  const homeNorm = layout.shape === "home" ? layout.root.replace(/[\\/]+$/, "") : undefined;
  const out: ClaudeProjectInfo[] = [];
  for (const id of [...slugs].sort()) {
    const dir = join(layout.projectsDir, id);
    const path = known.get(id) ?? (await cwdOf(dir));
    if (homeNorm && path?.replace(/[\\/]+$/, "") === homeNorm) continue;
    let conversations = 0;
    let conversationBytes = 0;
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => []))
      if (e.isFile() && e.name.endsWith(".jsonl") && !isSecretFile(e.name)) {
        conversations++;
        const size = (await stat(join(dir, e.name)).catch(() => undefined))?.size ?? 0;
        conversationBytes += size;
      }
    const memory = (
      await readdir(join(dir, "memory"), { withFileTypes: true }).catch(() => [])
    ).filter((e) => e.isFile() && /\.md$/i.test(e.name) && !isSecretFile(e.name)).length;
    out.push({
      id,
      name: path ? projectName(path) : id,
      ...(path && { path }),
      onThisComputer: path ? await isDir(path) : false,
      conversations,
      conversationBytes,
      memory,
    });
  }
  return out;
}

// ---- conversations -----------------------------------------------------------------------------

type Listed = Omit<ClaudeConversationInfo, "imported">;

/** Reads `len` bytes of a file from `pos`. */
async function slice(path: string, pos: number, len: number): Promise<string> {
  const fh = await open(path, "r");
  try {
    const b = Buffer.alloc(len);
    const { bytesRead } = await fh.read(b, 0, len, pos);
    return b.subarray(0, bytesRead).toString("utf8");
  } finally {
    await fh.close();
  }
}

/** Whole lines only: a chunk cut from a file loses its partial first and/or last line. */
const wholeLines = (text: string, dropFirst: boolean, dropLast: boolean) => {
  let t = text;
  if (dropFirst) t = t.slice(t.indexOf("\n") + 1);
  if (dropLast) t = t.slice(0, t.lastIndexOf("\n") + 1);
  return t;
};

const lastMatch = (text: string, re: RegExp): string | undefined => {
  let m: RegExpExecArray | null;
  let found: string | undefined;
  for (m = re.exec(text); m; m = re.exec(text)) found = m[1];
  return found;
};
const unJson = (s: string | undefined) => {
  if (s === undefined) return undefined;
  try {
    return JSON.parse(`"${s}"`) as string;
  } catch {
    return s;
  }
};

async function describe(path: string, id: string, size: number): Promise<Listed> {
  const count = (t: ReturnType<typeof parseTranscript>, scale = 1) => ({
    userMessages: Math.round(t.messages.filter((m) => m.role === "user").length * scale),
    assistantMessages: Math.round(t.messages.filter((m) => m.role === "assistant").length * scale),
  });
  if (size <= FULL_PARSE_BYTES) {
    const t = await parseTranscriptFile(path, id);
    return {
      id,
      title: t.title,
      ...(t.createdAt && { firstAt: t.createdAt }),
      ...(t.updatedAt && { lastAt: t.updatedAt }),
      ...count(t),
      approximate: false,
      size,
    };
  }
  // A big file: its start for the title, the first day and a sample of the counts, its end for the last day.
  const head = wholeLines(await slice(path, 0, HEAD_BYTES), false, true);
  const tail = wholeLines(
    await slice(path, Math.max(0, size - TAIL_BYTES), TAIL_BYTES),
    true,
    false,
  );
  const t = parseTranscript(head, id);
  const aiTitle =
    unJson(lastMatch(tail, /"aiTitle"\s*:\s*"((?:[^"\\]|\\.)*)"/g)) ??
    unJson(lastMatch(head, /"aiTitle"\s*:\s*"((?:[^"\\]|\\.)*)"/g));
  const lastAt = lastMatch(tail, /"timestamp"\s*:\s*"([^"]+)"/g) ?? t.updatedAt;
  const scale = size / Math.max(1, Buffer.byteLength(head));
  return {
    id,
    title: (aiTitle ?? t.title).replace(/\s+/g, " ").trim().slice(0, 120),
    ...(t.createdAt && { firstAt: t.createdAt }),
    ...(lastAt && { lastAt }),
    ...count(t, scale),
    approximate: true,
    size,
  };
}

export interface ExplorerOptions {
  /** The server's redactor, applied before `hideSecrets`. */
  redactText?: ((s: string) => string) | undefined;
}

/** Lists and previews conversations; what it learned of a file is kept until the file changes. */
export class ConversationExplorer {
  private readonly cache = new Map<string, Listed>();
  constructor(private readonly o: ExplorerOptions = {}) {}

  private hide(s: string): string {
    return hideSecrets(this.o.redactText ? this.o.redactText(s) : s).text;
  }

  /** The conversations of one project, newest first. */
  async list(
    layout: ClaudeLayout,
    projectId: string,
    imported: Set<string>,
  ): Promise<ClaudeConversationInfo[]> {
    const dir = projectDir(layout, projectId);
    const out: ClaudeConversationInfo[] = [];
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (!e.isFile() || !e.name.endsWith(".jsonl") || isSecretFile(e.name)) continue;
      const path = join(dir, e.name);
      const s = await stat(path).catch(() => undefined);
      if (!s) continue;
      const id = e.name.replace(/\.jsonl$/, "");
      const key = `${path}|${s.mtimeMs}|${s.size}`;
      let info = this.cache.get(key);
      if (!info) {
        info = await describe(path, id, s.size).catch(
          (): Listed => ({
            id,
            title: id,
            userMessages: 0,
            assistantMessages: 0,
            approximate: false,
            size: s.size,
          }),
        );
        if (this.cache.size >= CACHE_MAX) this.cache.clear();
        this.cache.set(key, info);
      }
      out.push({
        ...info,
        title: this.hide(info.title),
        imported: imported.has(`claude-code:${id}`),
      });
    }
    return out.sort(
      (a, b) => (b.lastAt ?? "").localeCompare(a.lastAt ?? "") || a.id.localeCompare(b.id),
    );
  }

  /** The first messages of a conversation, shortened, with secrets hidden. */
  async preview(
    layout: ClaudeLayout,
    projectId: string,
    conversationId: string,
    limit = PREVIEW_DEFAULT,
  ): Promise<ClaudeConversationPreview> {
    const path = join(projectDir(layout, projectId), transcriptFile(conversationId));
    const s = await stat(path).catch(() => undefined);
    if (!s?.isFile() || isSecretFile(conversationId))
      throw new BadRequestError("No such conversation");
    const n = Math.max(1, Math.min(limit, PREVIEW_MAX));
    // Read as a stream and stopped as soon as there are enough messages: a huge file costs no more.
    const t = await parseTranscriptFile(path, conversationId, n);
    let clipped = false;
    const messages = t.messages.slice(0, n).map((m) => {
      const over = m.text.length > PREVIEW_TEXT_MAX;
      if (over) clipped = true;
      return {
        role: m.role,
        text: this.hide(over ? `${m.text.slice(0, PREVIEW_TEXT_MAX)}…` : m.text),
        ...(m.at && { at: m.at }),
      };
    });
    return {
      id: conversationId,
      title: this.hide(t.title),
      messages,
      truncated: clipped || t.messages.length > n || t.more,
    };
  }
}
