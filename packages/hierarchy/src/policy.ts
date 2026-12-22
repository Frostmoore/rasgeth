import { posix } from "node:path";
import type { ToolCallInfo } from "@redgiant/agent";
import { type CriticalHit, criticalOf, type RemoteMachineInfo } from "./critical.js";
import {
  applyChoices,
  exceptionAllows,
  NAMEABLE_ACTIONS,
  paymentAmount,
} from "./critical-choice.js";
import {
  editReadsOnly,
  type LockedFolder,
  lockedWrites,
  outsideShows,
  outsideWrites,
  readsIntoKnowledge,
} from "./guardian.js";
import { commandsRun } from "./shell-view.js";

/** The guardian's danger: writing outside the agent's folders (only the human approves it). */
export const OUTSIDE_PROJECT = "outside-project";

/**
 * An email leaving through `mail_send` (G38.1): a message, so an ordinary request that only the
 * person answers. Not a pattern the person can switch off: every send asks, whatever the rules.
 */
export const OUTGOING_MAIL = "outgoing-mail";

/**
 * An event written, moved or deleted in a person's calendar (3.12.3, p3.18.0): an ordinary request
 * in every mode, answered as the person chose (their classifier included); their own rules about
 * the tool decide first, like for every other tool.
 */
export const CALENDAR_WRITE = "calendar-write";
const CALENDAR_WRITES = new Map([
  ["calendar_create_event", "adds an event to a calendar"],
  ["calendar_update_event", "moves or changes an event in a calendar"],
  ["calendar_delete_event", "deletes an event from a calendar"],
]);

/**
 * An agent's batch of credentials for the keychain (`keychain_save`, 2026-12-22): ONE ordinary
 * request for the whole batch, answered as the person chose (their classifier included). The
 * request shows service, groups and labels, never a value (the tool's input is redacted before it
 * gets here). Never critical by itself: saving puts nothing anywhere, hosts stay empty.
 */
export const KEYCHAIN_SAVE = "keychain-save";

/** Installing an app on an emulator (3.11): an ordinary request, as the person's choices say. */
export const DEVICE_INSTALL = "device-install";
/** Installing or launching an app on a real phone (3.11): the person's alone. */
export const DEVICE_PHONE_APP = "device-phone-app";
/**
 * Mouse, keyboard and gestures on the screen of a node that is an app (3.19: `screen_click`,
 * `screen_type`, `screen_key`, `screen_scroll`, `screen_drag`): an ordinary request, answered as
 * the person chose (their classifier included), never critical by itself. Looking (`screen_look`)
 * is read-only. Text that is a secret is the truly dangerous case (`criticalOf`).
 */
export const SCREEN_INPUT = "screen-input";
/** A device id that is an emulator (`avd:<name>`, `emulator-<port>`); anything else is a phone. */
const EMULATOR_ID = "^(avd:|emulator-\\d+(@|$))";

/**
 * Another agent's model changing (G38.9, decision «Il modello degli agenti lo sceglie la persona»):
 * an agent does it only when the person asked, and the person approves every change. Never a
 * parent agent, never a rule or a mode that lets it through.
 */
export const AGENT_MODEL = "agent-model";

/**
 * Removing an agent from the team (p3.8.9): nothing is deleted (its log stays, it can be
 * restored), so an ordinary request on the Safety page, the person's by default; their rules,
 * modes and «don't ask me anything» apply to it. Never a critical one.
 */
export const REMOVE_AGENT = "remove-agent";

/** Dangers only the person answers whatever their settings say (the broker reads this). */
export const ALWAYS_HUMAN: readonly string[] = [OUTGOING_MAIL, AGENT_MODEL];

import type {
  AgentException,
  AgentKind,
  CriticalChoices,
  CriticalDetail,
  PermissionMode,
} from "@redgiant/protocol";

export type Decision = "allow" | "ask" | "deny";

/** Explicit user rule. `tool` accepts `*`; `match` is a regex on the call's input as JSON. */
export interface PermissionRule {
  tool: string;
  match?: string;
  decision: Decision;
}

/** What makes a call "dangerous" (RD12): editable by the user, each rule can be disabled. */
export interface DangerRule {
  id: string;
  label: string;
  tool: string;
  /** Input field to test; the whole input as JSON when omitted. */
  field?: string;
  pattern: string;
  /** Tools the rule never applies to (when `tool` is a prefix pattern). */
  except?: string[];
  /** A regex the tool's name must match too (for tools of connected services). */
  name?: string;
  /** False switches the rule off; in DEFAULT_DANGER_RULES it marks a rule off by default. */
  enabled?: boolean;
}

/**
 * Where a program starts in the commands really run (3.9.8): a line, after a pipe or a separator,
 * after a wrapper (env, xargs, nohup, timeout…) or inside inline code. A rule anchored here matches
 * the program, never a word of its arguments («Vaultwarden su Severino» in a commit message).
 */
const PROGRAM =
  "(?:^|\\n|[|;&(]\\s*|\\b(?:env|xargs|nice|nohup|exec|time|timeout|-c)\\s+(?:(?:\\w+=\\S*|-\\S+|\\d+\\S*)\\s+)*|['\"`]|\\bdo\\s+|\\bthen\\s+)";

export const DEFAULT_DANGER_RULES: DangerRule[] = [
  {
    id: "rm-recursive",
    label: "Recursive delete",
    tool: "bash",
    field: "command",
    pattern: "\\brm\\s+(-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)\\b",
  },
  {
    id: "git-push",
    label: "git push",
    tool: "bash",
    field: "command",
    pattern: "\\bgit\\s+push\\b",
  },
  {
    id: "git-history",
    label: "Rewrite git history",
    tool: "bash",
    field: "command",
    pattern:
      "\\bgit\\s+(reset\\s+--hard|push\\s+.*--force|rebase|filter-(branch|repo)|clean\\s+-[a-zA-Z]*f)",
  },
  {
    id: "pipe-to-shell",
    label: "Download and run",
    tool: "bash",
    field: "command",
    // On the commands run (`commandsRun`): one pipeline per line.
    pattern: "(curl|wget)[^|\\n]*\\|\\s*(sudo\\s+)?(ba|z)?sh\\b",
  },
  {
    id: "privilege",
    label: "Privilege escalation",
    tool: "bash",
    field: "command",
    // The program run, never a word of its arguments (3.9.8: «su» in a commit message): at the start
    // of a command, after a pipe or a separator, or after a wrapper (env, xargs, nohup, timeout…).
    // chmod only when it escalates (3.17.3: `chmod 700 .` on an agent's own temp folder stopped an
    // APK signing): setuid/setgid (4xxx, 2xxx, u+s, g+s) or writable by everyone (xx7, xx6, o+w, a+w).
    // Making a file private (700, 600) or executable (755, +x) is not an escalation.
    pattern: `${PROGRAM}(?:sudo|su|doas|chown|chmod\\s+(?:-\\S+\\s+)*(?:[0-7]{2,3}[2367]|[2-7][0-7]{3}|[ugoa]*[+=][rwxXt]*s[rwxXst]*|[ugo]*[oa][ugoa]*[+=][rwxXst]*w[rwxXst]*)(?=\\s|$|[;&|)]))\\b`,
  },
  {
    id: "disk",
    label: "Disk and system",
    tool: "bash",
    field: "command",
    pattern: `${PROGRAM}(?:sudo\\s+(?:-\\S+\\s+)*)?(dd|mkfs[.\\w]*|fdisk|parted|shutdown|reboot|systemctl)\\b`,
  },
  {
    id: "containers",
    label: "Containers and clusters",
    tool: "bash",
    field: "command",
    // On the commands run: looking (ps, inspect, logs, exec of a read) is gone already (3.9.8).
    // The program, not a word in a path (`ls /var/lib/docker`, `cat docker-compose.yml`).
    pattern: `${PROGRAM}(?:sudo\\s+(?:-\\S+\\s+)*)?(docker|podman|kubectl|helm|pct)(?=$|[\\s;|&)])`,
  },
  {
    id: "database-drop",
    label: "Destructive SQL",
    tool: "*",
    pattern:
      // DELETE without a WHERE; on the commands run and the call's own arguments (not file contents).
      '\\b(DROP\\s+(TABLE|DATABASE|SCHEMA)|TRUNCATE\\s+TABLE|DELETE\\s+FROM\\s+[\\w."`]+\\s*(;|"|\\\\n|$))',
  },
  {
    id: "deploy",
    label: "Deploy and publish",
    tool: "bash",
    field: "command",
    pattern:
      "\\b(npm\\s+publish|pnpm\\s+publish|cargo\\s+publish|terraform\\s+apply|fly\\s+deploy|vercel\\s+--prod)\\b",
  },
  {
    // RD27: God changing the platform (configuration, policy, its own code) asks first.
    id: "platform",
    label: "Changes the platform",
    tool: "platform_*",
    pattern: ".*",
    // Opening or dropping a code change touches nothing live; testing and promoting it do.
    except: ["platform_code_start", "platform_code_discard"],
  },
  {
    // G24.11: what leaves through a connected service (an email, a post, a payment) asks first.
    id: "outgoing",
    label: "Sends, publishes, deletes or pays",
    tool: "mcp__*",
    // Whole words of the tool's own name: send_email and createPost ask, list_posts does not.
    name: "(^|_)(send|post|publish|reply|forward|share|invite|delete|remove|trash|archive|cancel|pay|purchase|buy|order|charge|refund|transfer)(_|$)",
    pattern: ".*",
  },
  {
    // G24.14b: the same in the agents' browser, by the name of the button clicked.
    id: "outgoing-browser",
    label: "Sends, publishes, pays or deletes in the browser",
    tool: "browser_click",
    field: "name",
    pattern:
      "\\b(send|invia|inviare|post|posta|pubblica|publish|pay|paga|pagare|buy|compra|acquista|purchase|order|ordina|checkout|delete|elimina|cancella|remove|rimuovi|transfer|bonifico|confirm|conferma)\\b",
  },
  {
    // 3.11: an app installed on an emulator (the person decided: an ordinary request).
    id: DEVICE_INSTALL,
    label: "Installs an app on an emulator",
    tool: "device_install",
    field: "device",
    pattern: EMULATOR_ID,
  },
  {
    // 3.11: on a real phone an app installed or launched is the person's (installing is also
    // truly dangerous, in `criticalOf`). Gestures and looking are ordinary work.
    id: DEVICE_PHONE_APP,
    label: "Installs or launches an app on a real phone",
    tool: "device_*",
    field: "device",
    pattern: "^(?!avd:|emulator-\\d+(@|$)).+",
    except: [
      "device_list",
      "device_open",
      "device_look",
      "device_tap",
      "device_swipe",
      "device_type",
      "device_press",
      "device_rotate",
      "device_wait",
      "device_logs",
    ],
  },
  {
    id: SCREEN_INPUT,
    label: "Uses the mouse or keyboard of a computer or phone",
    tool: "screen_*",
    pattern: ".*",
    except: ["screen_look"],
  },
  {
    // G24.14c: a pull request or an issue on the project's repository is public to its readers.
    id: "git-publish",
    label: "Opens a pull request or an issue",
    tool: "repo_*",
    pattern: ".*",
    except: ["repo_list"],
  },
  {
    // Off by default (3.10, the person's decision of 2026-11-21): removing is undone by
    // restore_agent, so it asks nobody unless the person switches it back on (Settings > Safety).
    id: REMOVE_AGENT,
    label: "Removes an agent from the team",
    tool: "remove_agent",
    pattern: ".*",
    enabled: false,
  },
  {
    id: "secrets-files",
    label: "Secret files",
    tool: "*",
    // Files by name (p3.8.9): `.env` and its variants (not `.env.example`, not `process.env` nor
    // `env.sh`), private keys (not `.pub`), `*.pem`, credentials, `.netrc`, `/etc/shadow`; a `*.key`
    // only in a folder (`certs/server.key`), since `event.key` in code is no file. A backslash ends
    // a name too: the input is JSON, where a new line is `\n`.
    pattern:
      "((^|[\\s\"'=:/\\\\(<>,\\[])(\\.env(?!\\.(example|sample|template|dist)\\b)(\\.[\\w-]+)?|id_(rsa|dsa|ecdsa|ed25519)|[\\w.-]+\\.pem|credentials\\.json|\\.netrc)|[/\\\\][\\w.-]+\\.key|/etc/shadow)(?=$|[\\s\"';|&)<>,\\]\\\\])",
  },
];

export interface PolicySettings {
  rules: PermissionRule[];
  danger: DangerRule[];
  /** Danger ids that only the human may approve, whatever the parents' modes. */
  humanOnly: string[];
  /** Which parent kinds may approve requests of the agents below them. */
  approverKinds: AgentKind[];
  /** A request nobody answers is denied after this long; undefined = wait forever. */
  askTimeoutMs?: number;
  /**
   * The guardian (2026-11-04, RedGiant 2.0): "ask" (the default) asks the human before an agent
   * writes outside its folders; "auto" lets it. The folders are the agent's project and worktree.
   */
  guardian?: "ask" | "auto";
  roots?: string[];
  home?: string;
  /**
   * What the truly dangerous requests need besides the folders (G36.17b): the keychain's values
   * (read when a call is checked, never stored here) and RedGiant's own files.
   */
  critical?: {
    knownSecrets?: () => readonly string[];
    protectedPaths?: readonly string[];
    /** The person's machines (G38.2): their working folders and homes, read when a call is checked. */
    machines?: () => Readonly<Record<string, RemoteMachineInfo>>;
    /** The name of the node pinned for this agent (G39.4), for a `node_run` naming none. */
    pinnedNode?: () => string | undefined;
    /** The person's three switches (payments, keys going out, protections), read when a call is checked. */
    choices?: () => CriticalChoices | undefined;
    /** What this agent may do without asking (the person's exceptions for it). */
    exception?: () => AgentException | undefined;
    /** What this agent already paid today, for the caps of an exception. */
    spentToday?: () => number;
    /** What the agent made itself in this conversation: deleting it is ordinary. */
    created?: () => readonly string[];
    /** The person already confirmed this target in this job: it passes. */
    granted?: (d: CriticalDetail) => boolean;
    /**
     * The person named exactly this deletion in their own recent words (`namedByPerson`, 2026-12-05):
     * what they said, or undefined. Only a deletion the person can name (a project, a database, a
     * folder) is lifted; the broker fills it only for the calls that need it.
     */
    named?: (d: CriticalDetail) => string | undefined;
  };
  /**
   * Archived projects' folders (p3.5.3): no agent writes there or runs a command there, whatever
   * the rules, the mode or the person would answer. Refused at once, never asked.
   */
  locked?: LockedFolder[];
}

export const DEFAULT_POLICY: PolicySettings = {
  rules: [],
  danger: DEFAULT_DANGER_RULES,
  humanOnly: [
    OUTSIDE_PROJECT,
    "git-push",
    "git-history",
    "privilege",
    "disk",
    "deploy",
    "database-drop",
    "secrets-files",
    "platform",
    "outgoing",
    "outgoing-browser",
    "git-publish",
    REMOVE_AGENT,
    DEVICE_PHONE_APP,
  ],
  approverKinds: ["god", "orchestrator", "agent"],
};

/** Tools that cannot change anything; allowed in every mode. */
export const READ_ONLY_TOOLS = new Set([
  "read_file",
  "glob",
  "grep",
  // Names and paths anywhere on the computer, never contents (p3.4.0): like ls or find in bash.
  "find_files",
  "web_search",
  "fetch",
  "view_image",
  // Product cards (G40.16): shown in the answer; the server only downloads public pictures.
  "show_products",
  // Widgets for pictures, trains, flights and routes (3.12.2): only shown, nothing is paid.
  "show_results",
  // Calendars and chats (3.12.3): reading events and listing the connected chats change nothing.
  "calendar_list_events",
  "chat_accounts",
  // A notification to the person (p3.18.0) changes nothing; it is capped per agent per day.
  "notify_person",
  "list_agents",
  "read_agent",
  "board_list",
  "board_read",
  "board_search",
  // Talking on the board changes no workspace.
  "board_post",
  // Closing a task changes nothing by itself; its verifier command is checked as a bash call.
  "complete_task",
  "platform_status",
  "platform_changes",
  // The inspector only reads.
  "ask_inspector",
  // Asking the human changes nothing; approving a plan is the human's own decision.
  "ask_user",
  "propose_plan",
  // The agent's own notes (G29.3): no workspace, no project file.
  "memory",
  // The person's canvas (G36.12): looking and leafing through change no file (a path outside the
  // folders is the guardian's, above).
  "canvas_look",
  "canvas_act",
  // Searching the person's documents (G36.5) only reads; so does their state (3.5.3).
  "search_knowledge",
  "knowledge_status",
  // Past conversations (Echo, 3.9.6): only reads.
  "search_conversations",
  // The agent's list of steps (2026-11-05): shown to the person, changes nothing.
  "update_todos",
  // Reads or stops the conversation's own background command (p3.3.1): starting it was a bash
  // call, checked as such.
  "bash_output",
  // A timer for the agent itself and the list or cancel of its own wakes (2026-12-07): it only
  // starts a later turn of the same conversation, under the same rules and approvals.
  "wake_me",
  // A reminder for the person (p3.17.0): it only makes a message to them later; no file, no machine.
  "remind_me",
  // A goal for the person (p3.17.1): only a record and later messages to them; no file, no machine.
  "set_goal",
  // Opens a file in the person's canvas (G34.1); outside the folders the guardian asks.
  "show_file",
  // Magic automations (G33.3): a proposal the person approves (or the list of links).
  "propose_automation",
  // Magic integrations (G38.3): a package tested in a throwaway sandbox that the person installs.
  "propose_magic_extension",
  // Asking the person to switch a tool back on (G36.15): the person's yes is asked by the tool itself.
  "request_tool",
  // Asking the person to allow a key, a machine, a tool or an action (2026-12-03): the tool asks.
  "request_permission",
  // God giving an agent a key, a machine or a tool (2026-12-03): his own decision, recorded in the log.
  "grant_permission",
  // Another machine's folders and text files (G38.2): looked at, never changed.
  "ssh_list",
  "ssh_read",
  // The nodes one may use and how they are (G39.4): looked at, never changed.
  "node_list",
  // Searching the person's mailboxes (G38.1) changes nothing; reading uses PEEK (nothing marked
  // as read) and only writes when it saves the attachments (below).
  "mail_search",
  // Devices (3.11): which there are, their screen and tree, waiting for a text, their logs.
  "device_list",
  "device_look",
  "device_wait",
  "device_logs",
  // What an app node's screen shows (3.19): a picture, nothing changes.
  "screen_look",
]);

/** mail_read writes into the workspace only when it saves the attachments (G38.1). */
const mailReadOnly = (input: unknown) =>
  !(
    input &&
    typeof input === "object" &&
    (input as { save_attachments?: unknown }).save_attachments
  );

/**
 * The read-only tools that may run together within one answer (the session's batches). The
 * canvas's moves are read only but run in the model's order (p3.5.6): a show_file or a canvas_act
 * next to a canvas_look went at the same time, and the look saw the canvas from before the move.
 */
export const CONCURRENT_TOOLS: ReadonlySet<string> = new Set(
  [...READ_ONLY_TOOLS].filter((t) => t !== "show_file" && t !== "canvas_act"),
);

const toolMatches = (pattern: string, tool: string) =>
  pattern === "*" ||
  pattern === tool ||
  (pattern.endsWith("*") && tool.startsWith(pattern.slice(0, -1)));

function subject(call: ToolCallInfo, field?: string): string {
  if (field && call.input && typeof call.input === "object") {
    const v = (call.input as Record<string, unknown>)[field];
    return typeof v === "string" ? v : JSON.stringify(v ?? "");
  }
  return JSON.stringify(call.input ?? "");
}

/** A tool's own name as snake_case words, without the `mcp__<server>__` prefix. */
const toolWords = (name: string) =>
  name
    .replace(/^mcp__[a-z0-9-]+__/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[-\s]+/g, "_")
    .toLowerCase();

/**
 * A command on another machine (G38.2, `ssh_run`) or a node (G39.4, `node_run`) is classified with
 * the same rules as one here:
 * every rule for `bash` applies to it too.
 */
const ruleApplies = (pattern: string, tool: string) =>
  toolMatches(pattern, tool) || (pattern === "bash" && (tool === "ssh_run" || tool === "node_run"));

/**
 * What a call writes or says, never what it runs or reads (p3.8.9: a CSS file with «delete from»
 * in a comment asked as «Destructive SQL», `process.env` in a script as «Secret files»): the
 * danger rules do not read these fields.
 */
const DATA_FIELDS = new Set([
  "content",
  "new_string",
  "old_string",
  "body",
  "text",
  "ops",
  "edits",
  "yaml",
  "summary",
  "description",
  "why",
  "message",
  "prompt",
  "task",
  "instructions",
  "system_prompt",
  "title",
  "note",
]);
/** Tools that write a file at `path`: inside the project's folders that is ordinary work. */
const FILE_WRITERS = new Set(["write_file", "edit_file", "edit_package", "canvas_edit"]);

/** Where the danger rules look: the project's folders (p3.8.9). */
export interface DangerContext {
  roots?: readonly string[] | undefined;
}

/**
 * The call as the danger rules read it (p3.8.9): a shell command becomes the commands it really
 * runs (`commandsRun`: a word for `which`, a heredoc written into a file, `rm -rf` of a folder
 * inside the project are not dangers); the other tools lose what they write (`DATA_FIELDS`), and a
 * file written inside the project's folders loses its path too (creating or changing a file there
 * is never a danger).
 */
function asRun(call: ToolCallInfo, ctx: DangerContext): ToolCallInfo {
  const input = call.input as Record<string, unknown> | null | undefined;
  if (!input || typeof input !== "object" || Array.isArray(input)) return call;
  if (call.name === "bash" || call.name === "ssh_run" || call.name === "node_run") {
    if (typeof input.command !== "string") return call;
    // Another machine's folders are not the project's.
    const place = call.name === "bash" ? { roots: ctx.roots } : {};
    return { ...call, input: { ...input, command: commandsRun(input.command, place) } };
  }
  const kept: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) if (!DATA_FIELDS.has(k)) kept[k] = v;
  const path = typeof input.path === "string" ? input.path : undefined;
  const roots = (ctx.roots ?? []).filter((r) => r.startsWith("/"));
  if (FILE_WRITERS.has(call.name) && path && roots.length) {
    const p = path.startsWith("/")
      ? posix.normalize(path)
      : posix.resolve(roots[0] as string, path);
    if (roots.some((r) => p.startsWith(r.endsWith("/") ? r : `${r}/`))) delete kept.path;
  }
  return { ...call, input: kept };
}

export function classify(
  raw: ToolCallInfo,
  rules: DangerRule[],
  ctx: DangerContext = {},
): DangerRule[] {
  const call = asRun(raw, ctx);
  return rules.filter(
    (r) =>
      r.enabled !== false &&
      ruleApplies(r.tool, call.name) &&
      !r.except?.includes(call.name) &&
      (!r.name || new RegExp(r.name, "i").test(toolWords(call.name))) &&
      new RegExp(r.pattern, "i").test(subject(call, r.field)),
  );
}

/**
 * The kind of call «Always allow for this job» covers (3.9.8): the tool, the machine, the dangers,
 * and for a command the programs that made it a danger with their first word (`pct exec`,
 * `docker restart`), so a yes to restarting a container is not a yes to removing one. Pure.
 */
export function workKind(
  raw: ToolCallInfo,
  danger: readonly string[],
  rules: DangerRule[],
  ctx: DangerContext = {},
): string {
  const input = (raw.input ?? {}) as Record<string, unknown>;
  const where = [input.machine, input.node].find((v): v is string => typeof v === "string");
  const programs = new Set<string>();
  if (typeof input.command === "string") {
    const call = asRun(raw, ctx);
    const lines = String((call.input as { command?: unknown }).command ?? "").split("\n");
    for (const line of lines)
      for (const part of line.split(" | ")) {
        const one = { ...call, input: { ...input, command: part } };
        const hit = rules.filter(
          (r) =>
            r.enabled !== false &&
            ruleApplies(r.tool, call.name) &&
            new RegExp(r.pattern, "i").test(subject(one, r.field)),
        );
        if (hit.length === 0) continue;
        const words = part.split(/\s+/).filter(Boolean);
        const verb = words.slice(1).find((w) => !w.startsWith("-"));
        programs.add([words[0], verb].filter(Boolean).join(" "));
      }
  }
  return [
    raw.name,
    where ?? "here",
    [...danger].sort().join(","),
    [...programs].sort().join(", "),
  ].join(" · ");
}

export interface Evaluation {
  decision: Decision;
  reasons: string[];
  /** Ids of the danger rules the call matched (and the critical ones, G36.17b). */
  danger: string[];
  /**
   * The truly dangerous kinds the call is (G36.17b, `criticalOf`): such a call always asks the
   * person, whatever the rules and the mode (a deny stays a deny), and only the person decides it.
   */
  critical: string[];
  /** What each of them does, for the person (p3.5.4: the red card's sentences). */
  criticalDetail?: CriticalDetail[];
  /**
   * The call pays with real money (whether the person is asked or an exception lets it through):
   * the broker adds its amount to the agent's day for the daily cap.
   */
  payment?: { amount?: number };
  /** What the person said that named the deletion, when that let the call through (2026-12-05). */
  named?: string[];
  /**
   * A dangerous target the person already confirmed in this job let the call through: the
   * ordinary questions about the same action (a disk, a deletion) are not asked again either.
   */
  granted?: boolean;
}

/**
 * Decides one tool call: the mode first (plan/readonly never modify), then the user's
 * rules (deny > ask > allow), then the mode's default — manual asks for anything that can
 * modify, auto asks only for dangerous calls.
 */
export function evaluate(mode: PermissionMode, call: ToolCallInfo, s: PolicySettings): Evaluation {
  if (s.locked?.length) {
    const hit = lockedWrites(call, {
      roots: s.roots ?? [],
      ...(s.home && { home: s.home }),
      locked: s.locked,
      readOnly: (name) => READ_ONLY_TOOLS.has(name),
    });
    const first = hit[0];
    if (first) {
      const project = s.locked.find((l) => first === l.path || first.startsWith(l.path))?.project;
      return {
        decision: "deny",
        reasons: [
          `The project "${project ?? "?"}" is archived: restore it first (nothing may change or run in ${first} until then)`,
        ],
        danger: [],
        critical: [],
      };
    }
  }
  const e = evaluateRules(mode, call, s);
  if (e.decision === "deny") return e;
  const all = criticalOf(call, {
    ...(s.roots && { roots: s.roots }),
    ...(s.home && { home: s.home }),
    ...(s.critical?.knownSecrets && { knownSecrets: s.critical.knownSecrets() }),
    ...(s.critical?.protectedPaths && { protectedPaths: s.critical.protectedPaths }),
    ...(s.critical?.machines && { machines: s.critical.machines() }),
    ...(s.critical?.pinnedNode && { pinnedNode: s.critical.pinnedNode() }),
    ...(s.critical?.created && { created: s.critical.created() }),
  });
  // What makes the machine unusable is refused, even if the person asks: never a request.
  const never = all.filter((h) => h.level === "never");
  if (never.length > 0)
    return {
      decision: "deny",
      reasons: never.map(
        (h) => `never done, whoever asks: it ${h.why}. Choose a narrower target instead.`,
      ),
      danger: e.danger,
      critical: [],
    };
  const choices = s.critical?.choices?.();
  const exception = s.critical?.exception?.();
  const amount = paymentAmount(call.input);
  const payment = all.some((h) => h.level === "payments")
    ? { ...(amount !== undefined && { amount }) }
    : undefined;
  const excepted = all.some(
    (h) =>
      (h.level === "payments" || h.level === "secrets" || h.level === "protections") &&
      exceptionAllows(h.level, { exception, amount, spentToday: s.critical?.spentToday?.() }),
  );
  const asked = applyChoices(all, {
    choices,
    exception,
    amount,
    spentToday: s.critical?.spentToday?.(),
  });
  const namedBy: string[] = [];
  const hits = asked.filter((h) => {
    if (s.critical?.granted?.(detailOf(h))) return false;
    // The person named it themself: only the kinds they can name, never anything else.
    if (h.level === "ask" && (NAMEABLE_ACTIONS as readonly string[]).includes(h.action)) {
      const why = s.critical?.named?.(detailOf(h));
      if (why) {
        namedBy.push(why);
        return false;
      }
    }
    return true;
  });
  if (hits.length === 0)
    return {
      ...e,
      ...(payment && { payment }),
      ...((asked.length > 0 || excepted) && { granted: true }),
      ...(namedBy.length > 0 && { named: namedBy }),
    };
  const critical = hits.map((h) => h.id);
  return {
    decision: "ask",
    reasons: [
      ...hits.map((h) => `truly dangerous: ${h.why}`),
      ...(e.decision === "ask" ? e.reasons : []),
    ],
    danger: [...e.danger, ...critical.filter((id) => !e.danger.includes(id))],
    critical,
    criticalDetail: hits.map(detailOf),
    ...(payment && { payment }),
  };
}

/** A hit as the person sees it: without the English reason and the level. */
const detailOf = ({ why: _why, level: _level, ...d }: CriticalHit): CriticalDetail => d;

function evaluateRules(mode: PermissionMode, call: ToolCallInfo, s: PolicySettings): Evaluation {
  const matched = classify(call, s.danger, { roots: s.roots });
  const danger = matched.map((r) => r.id);
  // canvas_edit's catalog and dry runs only read (G37.1).
  const readOnly =
    READ_ONLY_TOOLS.has(call.name) ||
    (call.name === "canvas_edit" && editReadsOnly(call.input)) ||
    (call.name === "mail_read" && mailReadOnly(call.input));
  const out = (decision: Decision, ...reasons: string[]): Evaluation => ({
    decision,
    reasons,
    danger,
    critical: [],
  });

  if ((mode === "plan" || mode === "readonly") && !readOnly) {
    return out(
      "deny",
      `"${call.name}" can modify the workspace and the agent is in ${mode} mode${mode === "plan" ? " (explore, then present the plan with propose_plan if you have it)" : ""}`,
    );
  }
  const rules = s.rules.filter(
    (r) =>
      toolMatches(r.tool, call.name) &&
      (!r.match || new RegExp(r.match, "i").test(JSON.stringify(call.input ?? ""))),
  );
  // An email leaving (G38.1) always asks the person: no allow rule, no mode lets it through.
  if (call.name === "mail_send" && !rules.some((r) => r.decision === "deny"))
    return {
      decision: "ask",
      reasons: ["sends an email"],
      danger: [...danger, OUTGOING_MAIL],
      critical: [],
    };
  // A calendar event written, moved or deleted (3.12.3, p3.18.0): a request unless a rule decides.
  const calendarWrite = CALENDAR_WRITES.get(call.name);
  if (calendarWrite && rules.length === 0)
    return {
      decision: "ask",
      reasons: [calendarWrite],
      danger: [...danger, CALENDAR_WRITE],
      critical: [],
    };
  // A batch of credentials for the keychain: one request, unless a rule of the person decides.
  if (call.name === "keychain_save" && rules.length === 0)
    return {
      decision: "ask",
      reasons: ["saves credentials in your keychain"],
      danger: [...danger, KEYCHAIN_SAVE],
      critical: [],
    };
  // Another agent's model (G38.9) is the person's choice: every change asks them.
  if (call.name === "set_agent_model" && !rules.some((r) => r.decision === "deny"))
    return {
      decision: "ask",
      reasons: ["changes another agent's model"],
      danger: [...danger, AGENT_MODEL],
      critical: [],
    };
  for (const d of ["deny", "ask", "allow"] as const) {
    if (rules.some((r) => r.decision === d)) return out(d, `rule: ${d} ${call.name}`);
  }
  // The guardian for what is shown (G34.1): a file outside the folders is the human's call.
  if (s.guardian !== "auto" && s.roots?.length) {
    const shown = outsideShows(call, { roots: s.roots, ...(s.home && { home: s.home }) });
    if (shown.length > 0)
      return {
        decision: "ask",
        reasons: [
          readsIntoKnowledge(call)
            ? `reads files outside the project into the knowledge: ${shown.slice(0, 3).join(", ")}`
            : `${call.name === "canvas_look" ? "looks at" : "shows"} a file outside the project: ${shown.slice(0, 3).join(", ")}`,
        ],
        danger: [...danger, OUTSIDE_PROJECT],
        critical: [],
      };
  }
  if (readOnly) return out("allow");
  // The guardian: writing outside the agent's folders is the human's call (unless "auto").
  if (s.guardian !== "auto" && s.roots?.length) {
    const outside = outsideWrites(call, { roots: s.roots, ...(s.home && { home: s.home }) });
    if (outside.length > 0)
      return {
        decision: "ask",
        reasons: [`writes outside the project: ${outside.slice(0, 3).join(", ")}`],
        danger: [...danger, OUTSIDE_PROJECT],
        critical: [],
      };
  }
  if (mode === "manual") return out("ask", "manual mode", ...matched.map((r) => r.label));
  return matched.length > 0 ? out("ask", ...matched.map((r) => r.label)) : out("allow");
}
