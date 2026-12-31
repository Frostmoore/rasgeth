// Import from other agents (G36.7): what RedGiant found in another agent's files (Claude Code,
// Codex, Cursor, Gemini/Antigravity, opencode, Hermes) or in a chat export (ChatGPT, Claude), shown
// to the person before anything changes, and what they chose. Shapes shared by page and server.

import { z } from "zod";

export const IMPORT_SOURCES = [
  "claude-code",
  "codex",
  "cursor",
  "gemini",
  "opencode",
  "hermes",
  "chatgpt",
  "claude",
] as const;
export type ImportSource = (typeof IMPORT_SOURCES)[number];

export const IMPORT_KINDS = [
  "project",
  "instructions",
  "skill",
  "mcp",
  "memory",
  "conversation",
] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

/**
 * Something worth saying about one item, as a code the page puts in words (`arg` fills it):
 * what the other agent had and RedGiant does not keep, or why an item is off.
 */
export const IMPORT_NOTES = [
  /** Limited to some files (`paths`, `globs`): in RedGiant instructions are for everything. */
  "only-paths",
  /** Named tools it may use (`allowed-tools`, `tools`): RedGiant agents keep their own. */
  "tools-dropped",
  /** Its own model (`model`): RedGiant agents use theirs. */
  "model-dropped",
  /** Hooks or shell lines (`!cmd`): not carried over. */
  "hooks-dropped",
  /** `$ARGUMENTS`, `{{args}}`: the request takes their place. */
  "arguments",
  /** A command or subagent made into a skill. */
  "as-skill",
  /** Files of a skill that are not text (pictures, programs): left out. */
  "binary-left",
  /** A server over SSE: RedGiant speaks Streamable HTTP, most servers do both. */
  "sse",
  /** Switched off in the other agent. */
  "disabled",
  /** Keys it needs (`arg`: their names), asked here or later in Extensions. */
  "needs-keys",
  /** Shortened to fit (`arg`: the limit). */
  "shortened",
  /** Looks like a password or a key: never kept in memory. */
  "secret",
  /** Its text was too short to be a skill. */
  "too-short",
  /** Pictures and files of the conversation are not in the export. */
  "no-attachments",
  /** Only the branch the person last saw (ChatGPT keeps every edit as a branch). */
  "branch",
  /** A project (alpha 4.0): a `git worktree`, a working copy of another project. */
  "worktree",
  /** A project whose folder is not there any more. */
  "missing-folder",
  /** A folder with no instructions and no repository: maybe not a project. */
  "not-a-project",
  /** Secret files (`arg`: how many) stay out: in the keychain if they are needed. */
  "secrets-out",
  /** Lines tied to this machine (`arg`: how many): its orchestrator will offer to adapt them. */
  "machine-lines",
  /** No repository address: it can be left where it is or copied, not cloned. */
  "no-remote",
] as const;
export type ImportNoteCode = (typeof IMPORT_NOTES)[number];
export interface ImportNote {
  code: ImportNoteCode;
  arg?: string;
}

export interface ImportItem {
  /** Stable inside its preview. */
  id: string;
  kind: ImportKind;
  source: ImportSource;
  /** Where it was found, as the person reads it (`~/.claude/CLAUDE.md`, `conversations.json`). */
  from: string;
  /** Its name (a skill's, a server's, a conversation's title, a file's). */
  name: string;
  /** The first lines, to recognise it. */
  preview: string;
  /** Instructions and memories: the text that would be added (a memory may be edited). */
  text?: string;
  skill?: { description: string; files: string[]; scripts: string[] };
  mcp?: {
    transport: "stdio" | "http";
    /** The program or the address (never a key). */
    target: string;
    /** Keys it needs and the file did not hold (asked in the window, kept with the server). */
    missing: string[];
    /** Keys the file held: they go with the server's private credentials, never in the clear. */
    held: string[];
  };
  conversation?: { messages: number; createdAt?: string; updatedAt?: string; model?: string };
  /** A whole project (alpha 4.0): what an import would bring, and the ways it can come. */
  project?: {
    path: string;
    remote?: string;
    git: boolean;
    /** Instructions files found (CLAUDE.md, CLAUDE.local.md…): its orchestrator's instructions. */
    instructions: string[];
    /** Markdown files in its `memory/` (roadmap, plans, decisions). */
    notes: number;
    /** Claude's own memory of it. */
    memory: number;
    /** Its Claude Code conversations that can come (brought only when chosen, any size) and their size. */
    conversations: number;
    conversationBytes: number;
    secrets: string[];
    machine: { file: string; line: number; text: string; why: string }[];
    bytes: number;
    /** Left where it is (Rasgeth on the same computer), copied, or cloned from `remote`. */
    modes: ("adopt" | "copy" | "clone" | "empty")[];
    /** Claude Code's id of the project: its conversations are listed by `/api/import/claude/:id/...`. */
    claudeId?: string;
    /**
     * A project here with the same name or folder (3.20.10): the person can put the conversations, memories and
     * notes into it instead of making `name-2`. `folder`: what is in its folder now (files are never overwritten).
     */
    existing?: {
      id: string;
      name: string;
      orchestrator: boolean;
      folder: "missing" | "empty" | "has-files";
    };
  };
  /** What RedGiant already has: `same` = nothing to add; `taken` = the name is in use. */
  exists?: "same" | "taken";
  /** Chosen at first: off for what is already there or what needs a look. */
  on: boolean;
  /** Instructions: for whom, at first (`everyone`). */
  target?: "everyone";
  notes: ImportNote[];
}

export interface ImportPreview {
  id: string;
  items: ImportItem[];
  /** What was found and is not carried over (hooks, permissions, settings…), in plain words. */
  left: { from: string; what: string }[];
  /** Files read and files that could not be read. */
  read: number;
  unreadable: { from: string; why: string }[];
}

export const ImportChoice = z.object({
  id: z.string().min(1),
  on: z.boolean(),
  /** Instructions: "everyone" or an agent's id. */
  target: z.string().min(1).optional(),
  /** A skill or server whose name is taken: skip it, replace the old one, keep both. */
  conflict: z.enum(["skip", "replace", "rename"]).optional(),
  /** A memory, as the person corrected it. */
  text: z.string().max(400).optional(),
  /** A conversation: the agent it goes to (default the everyday Chat). */
  agentId: z.string().min(1).optional(),
  /** An MCP server's missing keys, typed in the window (kept with the server, never shown). */
  secrets: z.record(z.string(), z.string().max(4000)).optional(),
  /** A project: left where it is, copied, or cloned from its repository. */
  mode: z.enum(["adopt", "copy", "clone", "empty"]).optional(),
  /** A project: its notes and Claude's memory of it into the project's Knowledge (default yes). */
  knowledge: z.boolean().optional(),
  /** A project: its Claude Code conversations as its orchestrator's (default no). */
  conversations: z.boolean().optional(),
  /**
   * A project: the Claude Code conversations to bring, by id (`ClaudeConversationInfo.id`), none by default.
   * It wins over `conversations`; ones above the size cap are refused.
   */
  conversationIds: z.array(z.string().min(1).max(200)).max(5000).optional(),
  /**
   * 3.20.10, an existing project's id: a project item goes into it instead of a new `name-2` (files are never
   * overwritten: a folder with files is skipped, an empty or missing one is filled); a conversation goes to its
   * orchestrator (made when missing); a memory to its notes (Knowledge).
   */
  intoProject: z.string().min(1).max(120).optional(),
});
export type ImportChoice = z.infer<typeof ImportChoice>;

export const ImportApply = z.object({
  id: z.string().min(1),
  choices: z.array(ImportChoice).max(20_000),
});
export type ImportApply = z.infer<typeof ImportApply>;

export interface ImportDone {
  itemId: string;
  kind: ImportKind;
  name: string;
  ok: boolean;
  /** Why it did not go (in English, from the server). */
  error?: string;
  /** A conversation's new id, a skill's or server's final name. */
  ref?: string;
  /** Something to know though it went (keys still to add, already remembered…), in English. */
  note?: string;
}

/** One import, kept so it can be taken back. */
export interface ImportRecord {
  id: string;
  createdAt: string;
  sources: ImportSource[];
  done: ImportDone[];
  undoneAt: string | null;
  /** What could not be taken back when it was undone (changed since, gone…). */
  undoProblems?: string[];
}

// ---- Claude Code from any place, and conversation by conversation (p3.14.2, I.6) ----------------

/**
 * Where Claude Code's files are read from: `home` this computer's home (as before), `folder` a folder the
 * person chose on the server's computer (a home folder, a `.claude` folder or Claude Code's `projects`
 * folder), `archive` a zip or tar.gz the person uploaded (`PUT /api/import/claude/archive`), `node` the Claude
 * Code files of another machine paired as a node (its fingerprint; the node needs the `admin` right there).
 */
export const ClaudeCodeSource = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("home") }),
  z.object({ kind: z.literal("folder"), path: z.string().min(1).max(1000) }),
  z.object({ kind: z.literal("archive"), uploadId: z.string().min(1).max(60) }),
  z.object({ kind: z.literal("node"), node: z.string().min(10).max(100) }),
]);
export type ClaudeCodeSource = z.infer<typeof ClaudeCodeSource>;

export const CLAUDE_FOLDER_SHAPES = ["home", "claude", "projects"] as const;
/** What a chosen folder turned out to be: a home folder, a `.claude` folder, or a bare `projects` folder. */
export type ClaudeFolderShape = (typeof CLAUDE_FOLDER_SHAPES)[number];

/** One project Claude Code kept, as the explorer lists it (nothing parsed yet: sizes and counts only). */
export interface ClaudeProjectInfo {
  /** Claude Code's folder name for it (its path with every other character than a-z, 0-9 as «-»). */
  id: string;
  name: string;
  /** Its folder on the computer it came from; unknown when no conversation says where it was. */
  path?: string;
  /** False: the folder is not on this computer (another disk or machine): conversations and notes only. */
  onThisComputer: boolean;
  /** Conversations (`.jsonl`) and their size together. */
  conversations: number;
  conversationBytes: number;
  /** Claude's own memory of it (`memory/*.md`). */
  memory: number;
}

/** What `POST /api/import/claude/open` answers: the source, opened and read only for its list of projects. */
export interface ClaudeOpened {
  /** For every other `/api/import/claude/:id/...` route; held for an hour, deleted on `DELETE`. */
  id: string;
  source: ClaudeCodeSource["kind"];
  shape: ClaudeFolderShape;
  /** The folder read, as the person reads it (for an archive: its name). */
  label: string;
  projects: ClaudeProjectInfo[];
  /** An archive's entries refused (symlinks, other types): their names, at most 20. */
  refused: string[];
}

/** One conversation of a project, as the explorer lists it. */
export interface ClaudeConversationInfo {
  /** Claude Code's session id (the file's name without `.jsonl`): what `conversationIds` takes. */
  id: string;
  title: string;
  firstAt?: string;
  lastAt?: string;
  userMessages: number;
  assistantMessages: number;
  /** True for big files: the counts are an estimate from the start of the file. */
  approximate: boolean;
  size: number;
  /** Brought in before (an original `claude-code:<id>` is there already). */
  imported: boolean;
}

/** The first messages of a conversation, secrets hidden, each text shortened. */
export interface ClaudeConversationPreview {
  id: string;
  title: string;
  messages: { role: "user" | "assistant"; text: string; at?: string }[];
  /** More follows (more messages, or a text shortened). */
  truncated: boolean;
}
