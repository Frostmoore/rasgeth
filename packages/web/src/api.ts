import {
  type AgentConnection,
  type AgentSet,
  type ArtifactGrant,
  type Automation,
  type AutomationRun,
  type BackupEntry,
  type BackupPreview,
  type BackupSchedule,
  type BackupSettings,
  type BlockDisk,
  type CalendarInfo,
  type ClaudeCodeSource,
  type ClaudeConversationInfo,
  type ClaudeConversationPreview,
  type ClaudeOpened,
  type ClientMessage,
  type CloudEmbeddingModel,
  type DeviceView,
  type EmuDeviceView,
  type EmuInstallPlan,
  type EmuInstallPlanBody,
  type EmulatorsState,
  type Event,
  type FoundBackup,
  type GodMessageRequest,
  type GodMessageResponse,
  type GoogleCalendarApp,
  type GoogleSignedIn,
  type GoogleSignIn,
  type ImportApply,
  type ImportPreview,
  type ImportRecord,
  type Improvement,
  type IosBridgePlan,
  type Job,
  type KnowledgeAgentCollection,
  type KnowledgeCollection,
  type KnowledgeCollectionInput,
  type KnowledgeDisk,
  type KnowledgeDocument,
  type KnowledgeOpenTarget,
  type KnowledgeSearchInput,
  type KnowledgeSearchResult,
  type KnowledgeSettings,
  type KnowledgeSource,
  type KnowledgeSourceInput,
  type KnowledgeStatus,
  type LocalEmbeddingModel,
  type LocalHttps,
  type LocalModel,
  type LocalOffer,
  type LocalRerankModel,
  type MachineAccess,
  type MachineAuth,
  type MachineTest,
  type MachineView,
  type MagicAutomation,
  type MagicExtension,
  type MagicExtKind,
  type MagicRule,
  type Mailbox as MailboxInfo,
  type MascotSpec,
  type ModelsCatalogStatus,
  type MoveRequest,
  type MoveResponse,
  type NameProbe,
  type NetDetected,
  type NodeGrant,
  type NodePlacement,
  type NodeRight,
  type NodesState,
  type OCR_MODEL,
  type OcrLanguage,
  type OsUpdates,
  type PairCode,
  type PendingPair,
  type PermissionRequestInfo,
  type PersonRule,
  type PortraitAgents,
  type PortraitCategory,
  type PortraitView,
  PROTOCOL_VERSION,
  type Recipe,
  type RedGiantRole,
  type RefineEstimate,
  type RefineRequest,
  type RefineResult,
  type RuleDraftInput,
  type RuleFire,
  type RuleHold,
  type RuleTrial,
  type RuleVersion,
  type SavedCreateBody,
  type SavedItem,
  type SavedList,
  type SavedQuery,
  type SavedUpdateBody,
  type SearchProviderId,
  type SecretaryAccountView,
  type SecretaryChannel,
  type SecretaryCheck,
  type SecretaryContactView,
  type SecretaryMessageView,
  type SecretaryPendingView,
  type ServerMessage,
  type SetupHomeChoice,
  type SetupHomeResult,
  type SetupNetworkInfo,
  type SharedMemoryEntry,
  type SharedMemoryView,
  type SshAccess,
  type StorageInfo,
  type SystemInfo,
  type TelegramBotInput,
  type TopicList,
  type UpdateStatus,
  type VaultAllow,
  type VaultBrowser,
  type VaultBrowserCode,
  type VaultEntry,
  type VaultImportPreview,
  type VaultInput,
  type VaultView,
  type WhatsAppBusinessInput,
  type WifiState,
  type WikiHistoryEntry,
  type WikiPageFull,
  type WikiPageView,
  type WikiProposalView,
  type WikiReportView,
  type WikiStatus,
} from "@redgiant/protocol";

/** What the «Knowledge» page can choose (`GET /api/knowledge/models`). */
export interface KnowledgeModels {
  providers: readonly string[];
  rerankProviders: readonly string[];
  local: (LocalEmbeddingModel & { here: boolean })[];
  localRerank: (LocalRerankModel & { here: boolean })[];
  cloud: CloudEmbeddingModel[];
  languages: string[];
  ocr: (OcrLanguage & { here: boolean })[];
  /** The document reader with a model (3.14.0), and whether it is on this computer. */
  ocrModel: typeof OCR_MODEL & { here: boolean; available: boolean };
}

export interface ChatSummary {
  id: string;
  title: string;
  /** Its folder, if the person put it in one. */
  folder?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChatEntry {
  id: number;
  message: import("@redgiant/protocol").ChatMessage;
  shown: string | null;
  metrics: import("@redgiant/protocol").MessageMetrics | null;
  costUsd: number | null;
  model: string | null;
  createdAt: string;
}

export type ChatStreamEvent =
  | { type: "delta"; kind: "text" | "thinking"; text: string }
  | { type: "tool"; name: string; input: unknown }
  | { type: "entry"; entry: ChatEntry }
  | { type: "done" }
  | { type: "error"; error: string };

export interface ClaudeAccount {
  loggedIn: boolean;
  email: string | null;
  plan: string | null;
}

export interface SetupState {
  /** The local engine sleeps now (p3.18.2): it wakes at the next call. */
  engineSleeping?: boolean;
  /** Model files inside WSL that the engine on Windows could run instead (2026-11-04). */
  config: {
    completed: boolean;
    /** A complete RedGiant (default) or a node of another one (G39.3). */
    role?: RedGiantRole;
    /** Scheduled backups (G39.3). */
    backups?: BackupSettings;
    /** The interface's language. */
    language?: "it" | "en";
    /** The language the agents speak to the person (G33.5, BCP-47). */
    agentLanguage?: string;
    /** The person's instructions for every agent (2026-11-05). */
    instructions?: string;
    backupModel?: { provider: string; model: string; effort?: string };
    defaultModel?: { provider: string; model: string; effort?: string };
    keyProviders?: string[];
    mode?: "standard" | "advanced";
    /** The interface new devices open with (3.12); absent: the full one. */
    ui?: "simple" | "full";
    /** What the person likes to be called (3.12). */
    personName?: string;
    git?: {
      github?: { login: string };
      gitea?: { user: string; publicUrl: string; external?: boolean };
    };
    remote?: { way: "tailscale" | "cloudflare" | "caddy"; url: string };
    /** «Skip: I am reachable already» (G39.8): the person's own way in. */
    reachable?: { url?: string; at: string };
    pihole?: { lanIp: string; domain?: string; adminUrl: string };
    server?: { baseUrl: string };
    searxngUrl?: string;
    searxngManaged?: boolean;
    searchProvider?: SearchProviderId;
    transcription?: import("@redgiant/protocol").TranscriptionChoice;
    imagesModel?: string;
    media?: Partial<
      Record<
        import("@redgiant/protocol").MediaKind,
        { provider: string; model: string; voice?: string }
      >
    >;
    /** «Use the model's own tool when it has one» (2026-11-19): false when switched off. */
    mediaNative?: boolean;
    subscriptions?: { claude?: boolean; chatgpt?: boolean };
    /** What was measured on this computer for each improvement of the local model (p3.12.6). */
    improvementTests?: ImprovementTest[];
    engine?: {
      variant: EngineVariant;
      model: string;
      stream?: boolean;
      tuning?: { moeCacheShare?: number; opOffload?: boolean; batch?: number };
      /** Bigger reading passes with SSD stream (G32.1, experimental). */
      bigChunks?: boolean;
      /** The next layer's experts copied ahead, patched llama.cpp (G32.2, experimental). */
      moePrefetch?: boolean;
      /** Turned off by the person: kept, not loaded (2026-11-04). */
      off?: boolean;
      /** Speculative decoding (2026-11-04); «none» even without the model's own MTP (p3.18.2). */
      speculative?: "draft" | "ngram" | "mtp" | "none";
      /** Minutes without a call before the engine sleeps (p3.18.2); 0 never; unset: 15. */
      sleepAfterMin?: number;
      draftModel?: string;
      /** No Repack (p3.12.6): the weights as they are in the file. */
      noRepack?: boolean;
      /** Long context (p3.13.0): the full-context layers' cache in RAM, the patched engine. */
      longContext?: boolean;
      /** Selective reading (p3.14.0, experimental): only with Long context. */
      selectiveReading?: boolean;
      /** The context booked (3.12.10) and the engine we recommend, when on. */
      ctx?: number;
      recommended?: string;
      threads?: number;
      threadsBatch?: number;
      /** The tuning's tries (2026-11-05): the kept one's speed is the model's measured speed. */
      trials?: { genTps?: number; chosen?: boolean }[];
      /** What the last start decided (SSD stream). */
      plan?: {
        ctx: number;
        moeCacheMib: number;
        source: "card" | "ram" | "ssd";
        ssdGbPerWord: number;
        /** The free RAM the plan counted on (2026-11-04). */
        ramGb?: number;
        /** Tokens a reading pass (G32.1). */
        batch?: number;
      };
    };
    retentionDays?: number;
    subscriptionAck?: boolean;
  };
  secretsSet: {
    keys: string[];
    server: boolean;
    telegram: boolean;
    /** Chat platforms set up besides Telegram (G29.5). */
    chats?: ChatPlatform[];
    transcription?: boolean;
    /** Voice providers in the cloud with a key, their own or a shared one (3.7.3). */
    voice?: string[];
    images?: boolean;
    /** Media providers with a key (G25.3). */
    media?: string[];
    claudeSubscription?: boolean;
    github?: boolean;
    gitea?: boolean;
    /** Web search services with a saved key (2026-11-03). */
    search?: string[];
  };
  locked: Partial<
    Record<
      | "anthropic"
      | "server"
      | "telegram"
      | "defaultModel"
      | "search"
      | "engine"
      | "voice"
      | "images",
      boolean
    >
  >;
  providers: string[];
  /** Providers whose key was refused and not yet changed, with when (ms). */
  keysRefused?: { provider: string; at: number }[];
  /** The machine as a whole (G39.3), each part said missing where the system does not tell. */
  system: SystemInfo;
  /** Cloud models always; local ones only when one fits (never forced). */
  offer: LocalOffer;
  hardware: {
    os: string;
    cpu: string;
    cores: number;
    ramGb: number;
    /** The RAM a model may use now (free, not total; 2026-11-04). */
    freeRamGb?: number;
    diskFreeGb: number | null;
    /** The computer's disks and the one each engine keeps its models on (2026-11-03). */
    disks?: { name: string; ssd: boolean | null; bus: string; freeGb: number; totalGb: number }[];
    modelDisk?: { docker?: string; windows?: string };
    gpus: {
      name: string;
      vramGb: number;
      vendor: "nvidia" | "amd" | "intel" | "other";
      integrated: boolean;
    }[];
    dockerGpu: boolean;
    gpuAccess: "dri" | "";
    windowsEngine: boolean;
    /** RedGiant's Windows installation (the launcher's folder is shared). */
    onWindows?: boolean;
    suggestion: {
      engine: EngineVariant;
      maxModelGb: number;
      kind: "gpu" | "gpu-unknown" | "igpu" | "cpu";
      vramGb: number;
    };
  };
  names: {
    god: string | null;
    demigod: string | null;
    godPrompt: string | null;
    /** God's built-in instructions, {name} and {demigod} standing for the names. */
    godPromptTemplate?: string;
  };
  policy: {
    humanOnly: string[];
    disabledDanger: string[];
    /** Dangers off by default (`offByDefault`) the person switched on (remove-agent, 3.10). */
    enabledDanger?: string[];
    dangers: { id: string; offByDefault?: boolean }[];
    /** The guardian (2026-11-04): ask before writing outside the project, or let it be. */
    guardian?: "ask" | "auto";
    /** Skills written by agents (G29.4): wait for the human, or install once tested. */
    skills?: "ask" | "auto";
  };
  budgetUsd: number | null;
  canRunSearch: boolean;
  /**
   * «Next layer ahead» (G32.2): this version's release has the patched engine, or not; null (or
   * absent, an older server) where it does not apply (not Windows, no NVIDIA card).
   */
  moePrefetch?: "available" | "missing" | null;
  /** The same for the `cuda` engine in Docker (Linux): the patched image is there, or not. */
  moePrefetchImage?: "available" | "missing" | null;
}

export interface GgufFile {
  file: string;
  sizeGb: number;
  quant: string | null;
}

export type EngineVariant = "cpu" | "cuda" | "vulkan" | "windows";

/** A suggested local model with the best file for this computer (G24.3). */
export interface LocalModelChoice extends LocalModel {
  file: (GgufFile & { quality: "high" | "good" | "reduced" }) | null;
  smallestGb: number | null;
  unavailable?: boolean;
  /** SSD stream: bigger than RAM and card together, part of it read from the SSD at each token. */
  beyondMemory?: boolean;
  /** Every version worth offering, smallest first. */
  versions?: (GgufFile & { quality: "high" | "good" | "reduced" })[];
  /** The small model's file for speculative decoding, when the family has one. */
  draftFile?: GgufFile;
  /** What can be turned on for this model here, with the reason when not (p3.12.6). */
  improvements?: Improvement[];
  /** Which version suits this computer (p3.15.11, Qwen 4): `file` is already that one; null `quant`: none fits. */
  quantAdvice?: { quant: string | null; reason: "gpu_16" | "gpu_small" | "cpu_ram" | "too_small" };
}

/** One improvement measured on this computer (p3.12.6): tokens a second before and after. */
export interface ImprovementTest {
  model: string;
  improvement: "prefetch" | "bigChunks" | "noRepack";
  at: string;
  read: { before: number; after: number };
  write: { before: number; after: number };
}

/** A file of the models folder: ready, or a download paused halfway. */
export interface LocalFile {
  file: string;
  bytes: number;
  partial: boolean;
}

/**
 * A subscription's program (2026-11-05): carried, downloaded before, the person's own, or not
 * here yet (downloaded when switched on); and whether the person's own sign-in is used.
 */
export interface SubscriptionProgram {
  program?: "bundled" | "downloaded" | "system" | null;
  sharedLogin?: boolean;
}

/** Chat platforms besides Telegram (G29.5). */
export type ChatPlatform =
  | "discord"
  | "slack"
  | "signal"
  | "whatsapp"
  | "matrix"
  | "teams"
  | "imessage";

export interface PlatformInfo {
  sandbox: "host" | "docker";
  metal: boolean;
  codeChanges: boolean;
  supervised: boolean;
  /** A transcription service is set: the microphone records and the server transcribes. */
  voice?: boolean;
  /** Providers whose key was refused (a banner until a new key works). */
  keyProblems?: { provider: string; message: string; at?: number }[];
  /** Parts of the start waiting for the internet (3.9.1): they connect once it is back. */
  waitingNetwork?: { id: string; label: string }[];
  lastGood: string | null;
  releases: {
    commit: string;
    result: "promoted" | "rolled_back";
    reason?: string;
    changeId?: string;
    at: string;
  }[];
}

export interface PlatformChange {
  id: string;
  kind: "config" | "code";
  change: string;
  stage: "proposed" | "tested" | "failed" | "promoted" | "rolled_back" | "discarded" | "undone";
  target: string | null;
  before: unknown;
  after: unknown;
  detail: string | null;
  by: string;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  name: string;
  path: string;
  createdAt: string;
  /** Archived (2026-11-09): out of every list, read only until it is restored. */
  archivedAt?: string;
  /** Whether its folder has its own git repository (3.5.12); on creation, why not. */
  git?: boolean;
  gitError?: string;
  /** How many agents it may have besides its orchestrator (2026-11-18): 0 to 10, default 3. */
  maxAgents?: number;
  /** How many count toward that limit now: its agents, and the sub-agents at work. */
  agents?: number;
  /** The folder's size in bytes, every worktree included (p3.20.9); once the server has measured it. */
  sizeBytes?: number;
  /** Its biggest folders. */
  sizeTop?: { path: string; bytes: number }[];
}

/** When a project, or the disk, is told to the person (p3.20.9). */
export interface DiskWarn {
  projectGb: number;
  diskPct: number;
}

/** Who works in a project now: what archiving it stops (the window says it first). */
export interface ProjectWork {
  working: { sessionId: string; agentId: string; agentName: string; title: string | null }[];
  automations: { id: string; name: string }[];
}

/** A project's task, from the log. */
export interface ProjectTask {
  id: string;
  title: string;
  agentId: string | null;
  agentName: string;
  sessionId: string | null;
  outcome: "open" | "verified" | "not_testable" | "abandoned";
  openedAt: string;
}

/** Instructions as the person reads them: the text in use, whether built-in, and the built-in one. */
export interface PromptView {
  text: string;
  isDefault: boolean;
  defaultText: string;
}

/** What an agent may be connected to (3.12.3), by kind. */
export interface ConnectionOptions {
  mailboxes: { id: string; name: string; address: string }[];
  chats: string[];
  calendars: { id: string; name: string; writable: boolean }[];
  mcp: string[];
}

export interface Agent {
  id: string;
  kind: "god" | "demigod" | "orchestrator" | "agent" | "subagent" | "inspector" | "assistant";
  parentId: string | null;
  projectId: string | null;
  name: string;
  role?: string;
  systemPrompt?: string;
  model?: { provider: string; model: string; effort?: string };
  mode?: string;
  /** What it is connected to (3.12.3), any number: mailboxes, chats, calendars, MCP servers. */
  connections?: AgentConnection[];
  /** The subproject it works in (G24.13). */
  subprojectId?: string;
  /** The skills it uses; all when absent (G24.14c). */
  skills?: string[];
  /** When its conversations are summarised and how much stays (G24.14c). */
  compaction?: { at?: number; keep?: number };
  /** Other projects it is assigned to, under their orchestrators (2026-11-03). */
  projects?: string[];
  /** "removed" only in `GET /api/agents/removed` (p3.8.9): never in the team's list. */
  status: "active" | "stopped" | "removed";
  /** An external ACP agent (G38.6): its program runs its turns, without RedGiant's figures. */
  external?: "acp";
  /** Its mascot's seed, fixed at creation (G40.2). */
  mascotSeed?: string;
  /** Its mascot (G40.2), from the server: the same face everywhere. */
  mascot?: MascotSpec;
  /** Its latest conversation activity (p3.20.2); absent when it was never used. */
  lastUsedAt?: string;
}

/** How the Team page orders the agents (p3.20.2), kept on the server for the page and the app. */
export interface TeamOrderPref {
  teamOrder: "recent" | "mine";
  /** The person's own order, by agent id. */
  teamManual: string[];
}

/** An agent named in a removal (p3.8.9). */
export interface AgentBrief {
  id: string;
  name: string;
  kind: Agent["kind"];
}

/** What removing an agent would do (p3.8.9), for the confirmation. */
export interface RemovePreview {
  agent: AgentBrief;
  /** The agents below it, removed with it. */
  with: AgentBrief[];
  /** Open tasks that close («agent removed»). */
  tasks: number;
  /** Turns that stop. */
  running: number;
  /** False for God, Demi-God and the Chat: nobody removes them. */
  allowed: boolean;
  why?: string;
}

/** A removed agent (p3.8.9): its history stays; «Restore» brings it back with those removed with it. */
export interface RemovedAgent extends Agent {
  removed: {
    at: string;
    /** "person", or the name of the agent that removed it. */
    by: string;
    reason: string;
    with: AgentBrief[];
    sessions: number;
    /**
     * Worktrees left in place because they hold work not in the project (3.10.2): this agent's and
     * those removed with it. Restoring the agent picks the work up again.
     */
    kept?: {
      id: string;
      name: string;
      branch: string;
      commits: number;
      changes: number;
      error?: boolean;
    }[];
  };
}

export interface SessionInfo {
  id: string;
  agentId: string;
  projectId: string | null;
  createdAt: string;
  lastAt: string | null;
  title: string | null;
  pinned: boolean;
  archived: boolean;
  running: boolean;
  /** The title of the task it works on, while one is open (p3.5.4). */
  task?: string | null;
  model: { provider: string; model: string; effort?: string } | null;
}

/** A flat subscription's usage windows (5 hours, 7 days, per-model ones). */
export interface PlanLimits {
  provider: string;
  windows: { id: string; label: string; usedPct: number; resetsAt?: string }[];
  /** When the plan was last read (3.12.3), ISO; absent: unknown. */
  readAt?: string;
}

export interface ModelChoice {
  provider: string;
  model: string;
  effort: boolean;
  /** As people know it (from the models catalog or the provider). */
  name?: string;
  /** "new": released in the last weeks; "unconfirmed": not in the models catalog yet (3.5.4). */
  status?: "new" | "unconfirmed";
  /** The day it was released, per the models catalog (the menus put the newest first). */
  released?: string;
}

export interface SearchHit {
  kind: "session" | "chat" | "inspector";
  id: string;
  agentId: string | null;
  projectId: string | null;
  title: string | null;
  at: string;
  excerpt: string;
}

/** Echo (3.9.6): one past conversation found, with the places that have the words. */
export interface EchoHit {
  sessionId: string;
  title: string | null;
  agentId: string;
  projectId: string | null;
  at: string;
  lastAt: string | null;
  matches: number;
  archived: boolean;
  snippets: {
    role: "person" | "agent" | "other";
    at: string;
    text: string;
    marks: [number, number][];
  }[];
}

export interface FileEntry {
  name: string;
  path: string;
  type: "file" | "dir" | "link";
  size: number;
  modifiedAt: string;
}

/** One of the person's artifacts (3.5.9, `GET /api/artifacts`). */
export interface ArtifactInfo {
  scope: string;
  place: string;
  projectId: string | null;
  path: string;
  file: string;
  name: string;
  header: boolean;
  version: number | null;
  libs: string[];
  wants: string[];
  granted: string[];
  /** The grants in full (3.6): `ask`'s agent, cap and spending. */
  grants: ArtifactGrant[];
  /** It keeps data of its own (`storage`, 3.6). */
  hasData: boolean;
  from: string | null;
  size: number;
  modifiedAt: string;
  readOnly: boolean;
  /** Imported and never run: the Canvas opens it on its source with «Run». */
  pendingRun: boolean;
}

export interface Budget {
  scope: "agent" | "project" | "global";
  id: string;
  limit: { usd?: number; tokens?: number };
  used: { usd: number; tokens: number };
}

export interface BoardThread {
  id: string;
  projectId: string | null;
  /** The subproject it belongs to; null: the whole project (G24.14c). */
  subprojectId?: string | null;
  title: string;
  status: "open" | "resolved" | "blocked";
  createdBy: string;
  updatedAt: string;
  posts: number;
  summary: string | null;
}

export interface BoardPost {
  id: string;
  threadId: string;
  author: string;
  kind: "task" | "result" | "question" | "decision" | "blocker" | "note";
  body: string;
  createdAt: string;
}

export interface Proposal {
  id: string;
  projectId: string | null;
  kind: "tool" | "skill";
  name: string;
  author: string;
  status: "failed" | "pending" | "installed" | "rejected";
  report: { name: string; passed: boolean; detail: string }[];
  createdAt: string;
  input: {
    description?: string;
    spec?: { description: string; command: string };
    body?: string;
    files?: Record<string, string>;
    /** G36.8: the problem and what worked, in the agent's words. */
    summary?: string;
    /** G36.8: it changes the installed skill of the same name. */
    updates?: boolean;
  };
  /** G36.8: the installed skill an update replaces, as it is now (3.9.7: and where it lives). */
  previous?: { skillMd: string; files: string[]; scope?: string } | null;
  /** 3.9.7: the SKILL.md the proposal would write, for the differences. */
  proposedSkillMd?: string;
  /** 3.9.7: «what changed: why», the line a new version is approved by. */
  updateLine?: string;
  decidedBy?: string | null;
}

/** One version of an installed skill (3.9.7). */
export interface SkillVersion {
  name: string;
  scope: string;
  version: number;
  how: "baseline" | "edited" | "install" | "update" | "import" | "rollback";
  author: string | null;
  approvedBy: string | null;
  reason: string | null;
  fromVersion: number | null;
  proposalId: string | null;
  createdAt: string;
  files: string[];
  restorable: boolean;
  current: boolean;
}

export interface Installed {
  kind: "tool" | "skill";
  name: string;
  description: string;
  scope: string;
  path: string;
}

/** A pack of skills written by us, offered as one thing to install (3.15.0). */
export interface SkillPackState {
  id: string;
  skills: string[];
  installed: string[];
  descriptions: Record<string, string>;
}

export interface McpEntry {
  name: string;
  project_id: string | null;
  transport:
    | { type: "stdio"; command: string; args?: string[] }
    | { type: "http"; url: string; oauth?: boolean; loopback?: boolean };
}

/** A part of a project in its own folder (G24.13). */
export interface Subproject {
  id: string;
  projectId: string;
  name: string;
  dir: string;
  createdAt: string;
}

/** A group chat (G24.12): the person and 1–6 agents, each answering in its own session. */
export interface Room {
  id: string;
  title: string;
  members: { agentId: string; sessionId: string; costUsd?: number; context?: number }[];
  createdAt: string;
  lastAt: string | null;
  answering: string[];
}

export interface McpStatus {
  name: string;
  projectId: string | null;
  state: "connected" | "login" | "error";
  tools: number;
  error?: string;
}

/** Where backups may go without mounting anything (p3.7.2). */
export interface BackupTargets {
  machines: {
    id: string;
    name: string;
    host: string;
    user: string;
    trusted: boolean;
    windows: boolean;
  }[];
  nodes: { fingerprint: string; name: string; online: boolean }[];
  smb: { available: boolean; password: boolean };
}

/** One of the person's machines that is a Proxmox host, as RedGiant read it. */
export interface ProxmoxHost {
  machineId: string;
  name: string;
  proxmox: string;
  containers: { id: string; status: string; name: string }[];
  guess: string | null;
  disks: (BlockDisk & { usable: boolean; why?: string; title: string })[];
}

/** A fact's date (p3.17.0): an ISO day, and whether it comes back every year. */
export interface MemoryDate {
  on: string | null;
  yearly: boolean;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Why, in a code the UI explains in plain words (`key_rejected`…), when the server says. */
    readonly code?: string,
    /** The words that go in the code's sentence (a provider's name, a status). */
    readonly vars?: Record<string, string>,
  ) {
    super(message);
  }
}

/** A loss as a stable code (`loss_<code>` in i18n) with its values; null code: only the English. */
export interface LossCode {
  code: string | null;
  vars?: Record<string, string>;
}

/** The closed app a file needs when no free program can read it (INDD, Affinity, XD, .fig). */
export interface FileNeeds {
  app: "affinity" | "indesign" | "figma" | "xd";
  name: string;
  url?: string;
  /** The open format another program can make from it instead (INDD: the IDML). */
  alt?: string;
  /** What to export from the app, beside the file. */
  export: string[];
  /** For the agents, in English. */
  message: string;
  /** The app is on this computer: «Open in…» works. */
  installed: boolean;
}

/** Godot on the server's computer (G41.10, `GET /api/godot/status`). */
export interface GodotStatus {
  wanted: string;
  pinned: string;
  found: boolean;
  version?: string;
  canDownload: boolean;
  size: string;
  templates: boolean;
  templatesSize: string;
  display: boolean;
}

/** The status and what a project's `project.godot` asks for (`GET /api/godot/info`). */
export interface GodotInfo extends GodotStatus {
  name?: string;
  projectVersion?: string;
  advice?: string;
}

/** A program on the server's computer, as a card (`GET /api/programs`): Blender, LibreOffice, ffmpeg, Scribus. */
export interface ProgramInfo {
  id: "blender" | "libreoffice" | "ffmpeg" | "scribus";
  name: string;
  found: boolean;
  version?: string;
  where?: string;
  /** About how much it weighs to download, e.g. "275-410 MB". */
  size: string;
  canDownload: boolean;
}

/** Pixelorama and Aseprite on the server's computer (G41.11, `GET /api/pixel/status`). */
export interface PixelStatus {
  pixelorama: {
    wanted: string;
    pinned: string;
    found: boolean;
    version?: string;
    canDownload: boolean;
    size: string;
  };
  /** The person's own Aseprite was found (it is never downloaded). */
  aseprite: boolean;
  display: boolean;
}

/** The local 3D engine, TripoSR (G41.14, `GET /api/triposr/status`). */
export interface TriposrStatus {
  offered: boolean;
  /** Why not: "os" | "arch" | "no-nvidia" | "vram". */
  why?: "os" | "arch" | "no-nvidia" | "vram";
  gpu?: string;
  vramGb?: number;
  minVramGb: number;
  installed: boolean;
  size: { download: number; disk: number };
}

/** What «Atlante per Godot» made (`POST /api/pixel/atlas`). */
export interface PixelAtlas {
  png: string;
  json: string;
  tres: string;
  width: number;
  height: number;
  frameCount: number;
  animations: string[];
  framesDir?: string;
}

/** The converter's report on a file (G34.3, `GET /api/files/convert`). */
export interface FileReport {
  path: string;
  format: { id: string; name: string; kind: string; open: boolean; browser: boolean } | null;
  needsConversion: boolean;
  suggested: boolean;
  targets: {
    ext: string;
    via: string;
    /** In English, for the agents; `lossCodes` says the same for the page. */
    losses: string[];
    lossCodes?: LossCode[];
    asked?: boolean;
    unless?: string;
    preview?: boolean;
    program?: { id: string; name: string; here: boolean; canDownload: boolean; size: string };
  }[];
  converted: {
    outputs: { path: string; ext: string }[];
    losses: string[];
    lossCodes?: LossCode[];
    convertedAt: string;
    stale: boolean;
    /** Only the picture stored inside the file: not a conversion. */
    previewOnly?: boolean;
  } | null;
  needs?: FileNeeds;
}

/** HTTP calls with the bearer token. */
export class Api {
  constructor(private readonly token: string) {}

  async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await fetch(path, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        ...(body !== undefined && { "content-type": "application/json" }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const data = (await r.json().catch(() => ({}))) as {
      error?: string;
      code?: string;
      vars?: Record<string, string>;
    };
    if (!r.ok) throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`, data.code, data.vars);
    return data as T;
  }

  /**
   * An attachment of any size (p3.18.4): the file's bytes sent as they are (the browser reads them from the disk while
   * sending, never whole in memory), with the progress; the server writes them to the disk in pieces.
   */
  uploadFile(
    scope: string,
    path: string,
    file: Blob,
    onProgress?: (sent: number, total: number) => void,
  ): Promise<{ path: string; size: number }> {
    return new Promise((ok, ko) => {
      const x = new XMLHttpRequest();
      x.open(
        "PUT",
        `/api/files/upload?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}&size=${file.size}`,
      );
      x.setRequestHeader("authorization", `Bearer ${this.token}`);
      x.setRequestHeader("content-type", "application/octet-stream");
      if (onProgress) x.upload.onprogress = (e) => onProgress(e.loaded, e.total || file.size);
      x.onload = () => {
        let data: { error?: string; code?: string; path?: string; size?: number } = {};
        try {
          data = JSON.parse(x.responseText);
        } catch {}
        if (x.status >= 200 && x.status < 300) ok(data as { path: string; size: number });
        else ko(new ApiError(x.status, data.error ?? `HTTP ${x.status}`, data.code));
      };
      x.onerror = () => ko(new ApiError(0, "The upload was interrupted"));
      x.send(file);
    });
  }

  /** A recording to text (the server's transcription service). */
  async transcribe(audio: Blob, lang: string): Promise<string> {
    const r = await fetch(`/api/transcribe?lang=${encodeURIComponent(lang)}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.token}`,
        "content-type": audio.type || "application/octet-stream",
      },
      body: audio,
    });
    const data = (await r.json().catch(() => ({}))) as {
      text?: string;
      error?: string;
      code?: string;
      vars?: Record<string, string>;
    };
    if (!r.ok) throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`, data.code, data.vars);
    return data.text ?? "";
  }

  /** An answer read by a provider in the cloud (3.7.3): its audio, made on the server. */
  async speech(
    choice: { provider: string; model: string; voice?: string },
    text: string,
    signal?: AbortSignal,
  ): Promise<ArrayBuffer> {
    const r = await fetch("/api/voice/speech", {
      method: "POST",
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      body: JSON.stringify({ ...choice, text }),
      ...(signal && { signal }),
    });
    if (!r.ok) {
      const data = (await r.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
        vars?: Record<string, string>;
      };
      throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`, data.code, data.vars);
    }
    return r.arrayBuffer();
  }

  /** Which words of a wake word the language's model does not know (3.7.3). */
  wakeWords = (lang: string, words: string[]) =>
    this.call<{ ready: boolean; missing: string[] }>(
      "GET",
      `/api/voice/wake-words?lang=${encodeURIComponent(lang)}&words=${encodeURIComponent(words.join(","))}`,
    );
  /** A key for the voice in the cloud (3.7.3), kept in the keychain; null removes it. */
  setupVoiceKey = (provider: string, key: string | null) =>
    this.call("PUT", `/api/setup/voice-keys/${encodeURIComponent(provider)}`, { key });

  /** The wake word's model on the server (G38.4): there already, and its size. */
  wakeModel = (lang: string) =>
    this.call<{ ready: boolean; file: string; size: number | null }>(
      "GET",
      `/api/voice/wake-model?lang=${encodeURIComponent(lang)}`,
    );
  /** Downloads it on the server once (a job with its bar), unless it is there. */
  prepareWakeModel = (lang: string) =>
    this.call<{ ready: boolean; file: string; size: number | null; job?: Job }>(
      "POST",
      "/api/voice/wake-model",
      { lang },
    );

  projects = () => this.call<Project[]>("GET", "/api/projects");
  createProject = (name: string) => this.call<Project>("POST", "/api/projects", { name });
  projectWork = (id: string) => this.call<ProjectWork>("GET", `/api/projects/${id}/work`);
  projectTasks = (id: string) => this.call<ProjectTask[]>("GET", `/api/projects/${id}/tasks`);
  /** «Initialise git» (3.5.12): the repository a new project gets. */
  initProjectGit = (id: string) =>
    this.call<{ git: "created" | "present" }>("POST", `/api/projects/${id}/git`);
  archiveProject = (id: string) => this.call<unknown>("POST", `/api/projects/${id}/archive`);
  restoreProject = (id: string) => this.call<unknown>("POST", `/api/projects/${id}/restore`);
  /** The project's agent limit (2026-11-18): in the history, undoable; removes nobody. */
  setProjectMaxAgents = (id: string, maxAgents: number) =>
    this.call<PlatformChange>("PUT", `/api/projects/${id}/max-agents`, { maxAgents });
  diskWarning = () => this.call<DiskWarn>("GET", "/api/disk-warning");
  setDiskWarning = (v: DiskWarn) => this.call<DiskWarn>("PUT", "/api/disk-warning", v);
  agents = () => this.call<Agent[]>("GET", "/api/agents");
  teamOrder = () => this.call<TeamOrderPref>("GET", "/api/settings/team-order");
  setTeamOrder = (p: TeamOrderPref) =>
    this.call<TeamOrderPref>("PUT", "/api/settings/team-order", p);
  createAgent = (a: Record<string, unknown>) => this.call<Agent>("POST", "/api/agents", a);
  configureAgent = (id: string, change: Record<string, unknown>) =>
    this.call<Agent>("PATCH", `/api/agents/${id}`, change);
  /** «Change mascot» (G40.2): a new face for the agent, only when the person asks. */
  changeMascot = (id: string) => this.call<Agent>("POST", `/api/agents/${id}/mascot`);
  /** An agent's instructions as they are now, and the built-in ones (2026-11-06). */
  agentPrompt = (id: string) => this.call<PromptView>("GET", `/api/agents/${id}/prompt`);
  /** null: the built-in instructions again. */
  setAgentPrompt = (id: string, text: string | null) =>
    this.call<PromptView>("PUT", `/api/agents/${id}/prompt`, { text });
  chatPrompt = () => this.call<PromptView>("GET", "/api/chat/prompt");
  setChatPrompt = (text: string | null) =>
    this.call<PromptView>("PUT", "/api/chat/prompt", { text });
  /** About how much a revision of instructions takes (G36.13): nothing is spent. */
  refineEstimate = (r: RefineRequest) =>
    this.call<RefineEstimate>("POST", "/api/prompts/refine/estimate", r);
  /** A revised text and what changed: never saved by itself. */
  refinePrompt = (r: RefineRequest) => this.call<RefineResult>("POST", "/api/prompts/refine", r);
  /** A pause (p3.8.9): its turns stop, its open tasks wait (`waiting`) for «Resume». */
  stopAgent = (id: string) =>
    this.call<{ stopped: string[]; waiting: number }>("POST", `/api/agents/${id}/stop`, {
      reason: "stopped from the web UI",
    });
  /** A stopped agent back at work (p3.8.9): its open tasks go on in the same conversations. */
  resumeAgent = (id: string) =>
    this.call<{ resumed: string[]; tasks: string[] }>("POST", `/api/agents/${id}/resume`);
  /** What removing it would do (p3.8.9): who goes with it, tasks, turns, whether it may. */
  removePreview = (id: string) =>
    this.call<RemovePreview>("GET", `/api/agents/${id}/remove-preview`);
  /** Removes it from the team with everything below it; its history stays (p3.8.9). */
  removeAgent = (id: string, reason = "removed by the person") =>
    this.call<{ removed: string[] }>("POST", `/api/agents/${id}/remove`, { reason });
  removedAgents = () => this.call<RemovedAgent[]>("GET", "/api/agents/removed");
  restoreAgent = (id: string) =>
    this.call<{ restored: string[] }>("POST", `/api/agents/${id}/restore`);
  /** The Chat's agent (2026-11-03), made on first use. */
  chatAgent = () => this.call<Agent>("GET", "/api/chat/agent");
  /** Its id if it exists already (nothing is made). */
  chatAgentIdOf = () => this.call<{ id: string | null }>("GET", "/api/chat/agent-id");
  sessions = (agentId?: string) =>
    this.call<SessionInfo[]>("GET", `/api/sessions${agentId ? `?agentId=${agentId}` : ""}`);
  updateSession = (
    id: string,
    change: {
      title?: string;
      pinned?: boolean;
      archived?: boolean;
      model?: { provider: string; model: string; effort?: string } | null;
      folder?: string | null;
    },
  ) => this.call("PATCH", `/api/sessions/${id}`, change);
  models = () => this.call<ModelChoice[]>("GET", "/api/models");
  /** The models catalog in use (3.5.4): its date, and «Update now». */
  modelsCatalog = () => this.call<ModelsCatalogStatus | null>("GET", "/api/models/catalog");
  refreshModelsCatalog = () =>
    this.call<ModelsCatalogStatus | null>("POST", "/api/models/catalog/refresh");
  search = (q: string) => this.call<SearchHit[]>("GET", `/api/search?q=${encodeURIComponent(q)}`);
  /** Echo (3.9.6): the same conversations the agents' search_conversations finds. */
  searchConversations = (q: string, limit = 20) =>
    this.call<EchoHit[]>(
      "GET",
      `/api/conversations/search?q=${encodeURIComponent(q)}&limit=${limit}`,
    );
  startSession = (agentId: string) =>
    this.call<{ sessionId: string }>("POST", "/api/sessions", { agentId });
  /** Only some event types of a conversation (p3.20.7): no screen downloads a whole one. */
  eventsOfTypes = (sessionId: string, types: string[]) =>
    this.call<Event[]>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/events?types=${types.join(",")}`,
    );
  /** One board's events only (p3.20.6); an older server (404) gets the typed read. */
  boardEvents = async (sessionId: string, proposalId: string): Promise<Event[]> => {
    try {
      return await this.call<Event[]>(
        "GET",
        `/api/sessions/${encodeURIComponent(sessionId)}/variants/${encodeURIComponent(proposalId)}`,
      );
    } catch (e) {
      if ((e as { status?: number }).status !== 404) throw e;
      return (await this.events(sessionId)).filter((x) => x.type.startsWith("variants."));
    }
  };
  events = (sessionId: string) => this.call<Event[]>("GET", `/api/sessions/${sessionId}/events`);
  approvals = () => this.call<PermissionRequestInfo[]>("GET", "/api/permissions");
  budgets = () => this.call<Budget[]>("GET", "/api/budgets");
  setBudget = (b: { scope: Budget["scope"]; id: string; usd?: number; tokens?: number }) =>
    this.call("PUT", "/api/budgets", b);
  threads = (projectId: string | null) =>
    this.call<BoardThread[]>(
      "GET",
      `/api/board/threads${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ""}`,
    );
  thread = (id: string) =>
    this.call<{ thread: BoardThread; posts: BoardPost[] }>("GET", `/api/board/threads/${id}`);
  boardPost = (p: {
    threadId?: string;
    projectId?: string | null;
    subprojectId?: string | null;
    title?: string;
    kind: BoardPost["kind"];
    body: string;
  }) => this.call<{ threadId: string; postId: string }>("POST", "/api/board/posts", p);
  boardStatus = (id: string, status: BoardThread["status"]) =>
    this.call("POST", `/api/board/threads/${id}/status`, { status });
  boardSearch = (q: string) =>
    this.call<(BoardPost & { title: string; projectId: string | null })[]>(
      "GET",
      `/api/board/search?q=${encodeURIComponent(q)}`,
    );
  proposals = (status?: Proposal["status"]) =>
    this.call<Proposal[]>("GET", `/api/extensions/proposals${status ? `?status=${status}` : ""}`);
  createExtension = (projectId: string | null, input: unknown) =>
    this.call<Proposal>("POST", "/api/extensions/proposals", { projectId, input });
  decideExtension = (id: string, decision: "approve" | "reject") =>
    this.call<Proposal>("POST", `/api/extensions/proposals/${id}/decision`, { decision });
  installed = () => this.call<Installed[]>("GET", "/api/extensions/installed");
  /** Skills switched off for every agent (they leave new conversations; open ones keep theirs). */
  skillsOff = () => this.call<{ off: string[] }>("GET", "/api/skills/off");
  setSkillsOff = (off: string[]) => this.call<{ off: string[] }>("PUT", "/api/skills/off", { off });
  skillPacks = () => this.call<SkillPackState[]>("GET", "/api/extensions/packs");
  installSkillPack = (id: string) =>
    this.call<{ installed: string[]; kept: string[] }>(
      "POST",
      `/api/extensions/packs/${encodeURIComponent(id)}/install`,
      {},
    );
  removeSkillPack = (id: string) =>
    this.call<{ removed: string[] }>("DELETE", `/api/extensions/packs/${encodeURIComponent(id)}`);
  /** 3.9.7: a skill's versions, newest first (scope as in `installed`). */
  skillVersions = (name: string, scope: string) =>
    this.call<SkillVersion[]>(
      "GET",
      `/api/extensions/skills/${encodeURIComponent(name)}/versions?scope=${encodeURIComponent(scope)}`,
    );
  skillVersion = (name: string, scope: string, version: number) =>
    this.call<{ name: string; version: number; skillMd: string }>(
      "GET",
      `/api/extensions/skills/${encodeURIComponent(name)}/versions/${version}?scope=${encodeURIComponent(scope)}`,
    );
  /** «Go back to version N»: a new version equal to it. */
  rollbackSkill = (name: string, scope: string, version: number) =>
    this.call<{ name: string; version: number; fromVersion: number }>(
      "POST",
      `/api/extensions/skills/${encodeURIComponent(name)}/rollback?scope=${encodeURIComponent(scope)}`,
      { version },
    );
  /** A skill's folder as a .zip, to share it (scope as in `installed`). */
  async exportSkill(name: string, scope: string): Promise<{ blob: Blob; name: string }> {
    const r = await fetch(
      `/api/extensions/skills/${encodeURIComponent(name)}/export?scope=${encodeURIComponent(scope)}`,
      { headers: { authorization: `Bearer ${this.token}` } },
    );
    if (!r.ok) {
      const data = (await r.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`);
    }
    return { blob: await r.blob(), name: `${name}.zip` };
  }
  /** Installs a shared skill (.zip); a 409 means one of that name exists (ask, then `replace`). */
  async importSkill(
    file: Blob,
    scope: string,
    replace = false,
  ): Promise<{ name: string; description: string; replaced: boolean }> {
    const r = await fetch(
      `/api/extensions/skills/import?scope=${encodeURIComponent(scope)}${replace ? "&replace=1" : ""}`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${this.token}`, "content-type": "application/zip" },
        body: file,
      },
    );
    const data = (await r.json().catch(() => ({}))) as {
      error?: string;
      name: string;
      description: string;
      replaced: boolean;
    };
    if (!r.ok) throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`);
    return data;
  }
  mcpServers = () => this.call<McpEntry[]>("GET", "/api/extensions/mcp");
  setMcp = (m: {
    name: string;
    projectId: string | null;
    transport: McpEntry["transport"];
    secrets?: { headers?: Record<string, string>; env?: Record<string, string> };
  }) => this.call("PUT", "/api/extensions/mcp", m);
  subprojects = (projectId: string) =>
    this.call<Subproject[]>("GET", `/api/projects/${projectId}/subprojects`);
  /** An existing project goes into this one as a subproject, with its history (G24.14c). */
  adoptProject = (projectId: string, project: string, dir?: string) =>
    this.call<Subproject>("POST", `/api/projects/${projectId}/adopt`, {
      project,
      ...(dir && { dir }),
    });
  /** A subproject's own sandbox image; null: the project's again. */
  setSubprojectImage = (projectId: string, sub: string, image: string | null) =>
    this.call("PATCH", `/api/projects/${projectId}/subprojects/${encodeURIComponent(sub)}`, {
      image,
    });
  createSubproject = (projectId: string, name: string, dir?: string) =>
    this.call<Subproject>("POST", `/api/projects/${projectId}/subprojects`, {
      name,
      ...(dir && { dir }),
    });
  rooms = () => this.call<Room[]>("GET", "/api/rooms");
  /** `members` takes agent ids, or "inspector:<project>" for a project's inspector. */
  createRoom = (r: {
    title?: string;
    members: string[];
    from?: { agentId: string; sessionId: string };
    /** An earlier chat this group continues. */
    context?: string;
  }) => this.call<Room>("POST", "/api/rooms", r);
  roomEvents = (id: string) => this.call<Event[]>("GET", `/api/rooms/${id}/events`);
  addRoomMember = (id: string, agentId: string) =>
    this.call<Room>("POST", `/api/rooms/${id}/members`, { agentId });
  removeRoomMember = (id: string, agentId: string) =>
    this.call<Room>("DELETE", `/api/rooms/${id}/members/${encodeURIComponent(agentId)}`);
  postRoom = (id: string, text: string, images: import("@redgiant/protocol").ImagePart[] = []) =>
    this.call("POST", `/api/rooms/${id}/messages`, { text, ...(images.length > 0 && { images }) });
  mcpStatus = () => this.call<McpStatus[]>("GET", "/api/extensions/mcp/status");
  /** Signs in to a server: either it already works, or the service's sign-in page. */
  mcpLogin = (name: string, origin: string) =>
    this.call<{ connected: true; tools: number } | { authorizeUrl: string; manual?: true }>(
      "POST",
      `/api/extensions/mcp/${encodeURIComponent(name)}/login`,
      { origin },
    );
  /** Finishes a loopback sign-in with the address the browser landed on (3.20.10). */
  mcpFinish = (name: string, url: string) =>
    this.call<{ connected: true; name: string; tools: number }>(
      "POST",
      `/api/extensions/mcp/${encodeURIComponent(name)}/finish`,
      { url },
    );
  removeMcp = (name: string) =>
    this.call("DELETE", `/api/extensions/mcp/${encodeURIComponent(name)}`);
  chats = (projectId?: string) =>
    this.call<ChatSummary[]>(
      "GET",
      projectId ? `/api/projects/${encodeURIComponent(projectId)}/inspector/chats` : "/api/chats",
    );
  createChat = (projectId?: string) =>
    this.call<ChatSummary>(
      "POST",
      projectId ? `/api/projects/${encodeURIComponent(projectId)}/inspector/chats` : "/api/chats",
    );
  inspectorSettings = (projectId: string) =>
    this.call<{
      alerts?: boolean;
      summaryHour?: number;
      model?: { provider: string; model: string };
    }>("GET", `/api/projects/${encodeURIComponent(projectId)}/inspector/settings`);
  setInspectorSettings = (projectId: string, s: Record<string, unknown>) =>
    this.call("PUT", `/api/projects/${encodeURIComponent(projectId)}/inspector/settings`, s);
  chat = (id: string) => this.call<ChatEntry[]>("GET", `/api/chats/${id}`);
  renameChat = (id: string, title: string) => this.call("PATCH", `/api/chats/${id}`, { title });
  setChatFolder = (id: string, folder: string | null) =>
    this.call("PATCH", `/api/chats/${id}`, { folder });
  deleteChat = (id: string) => this.call("DELETE", `/api/chats/${id}`);
  chatSettings = () =>
    this.call<{
      model?: { provider: string; model: string; effort?: string };
      systemPrompt?: string;
    }>("GET", "/api/chat/settings");
  setChatSettings = (s: Record<string, unknown>) => this.call("PUT", "/api/chat/settings", s);

  /** Sends a chat message; the answer arrives as server-sent events. */
  async sendChat(
    id: string,
    text: string,
    attachments: ({ name: string; content: string } | import("@redgiant/protocol").ImagePart)[],
    onEvent: (e: ChatStreamEvent) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const r = await fetch(`/api/chats/${id}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      body: JSON.stringify({ text, attachments }),
      ...(signal && { signal }),
    });
    if (!r.ok || !r.body) {
      const data = (await r.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`);
    }
    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let cut = buffer.indexOf("\n\n");
      while (cut >= 0) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const event = block.match(/^event: (.*)$/m)?.[1];
        const data = block.match(/^data: (.*)$/m)?.[1];
        if (event && data)
          onEvent({ ...(JSON.parse(data) as object), type: event } as ChatStreamEvent);
        cut = buffer.indexOf("\n\n");
      }
    }
  }

  setup = () => this.call<SetupState>("GET", "/api/setup");
  setupModels = (b: Record<string, unknown>) => this.call("PUT", "/api/setup/models", b);
  /** Starts the local engine: a job to follow (null stops it). */
  setupEngine = (
    engine: {
      variant: EngineVariant;
      model: string;
      stream?: boolean;
      /** Bigger reading passes (G32.1). */
      bigChunks?: boolean;
      /** «Next layer ahead» (G32.2). */
      moePrefetch?: boolean;
      speculative?: "draft" | "ngram" | "mtp" | "none";
      draftModel?: string;
      /** No Repack (p3.12.6). */
      noRepack?: boolean;
      /** Long context (p3.13.0). */
      longContext?: boolean;
      /** Selective reading (p3.14.0). */
      selectiveReading?: boolean;
      /** The context chosen on the bar and the engine we recommend (3.12.10). */
      ctx?: number;
      recommended?: string;
      threads?: number;
      threadsBatch?: number;
      /** A row of the tuning table picked by the person (2026-11-05). */
      tuning?: { moeCacheShare: number; opOffload: boolean; batch?: number };
    } | null,
  ) => this.call<Job>("PUT", "/api/setup/engine", { engine });
  setupNames = (b: Record<string, unknown>) => this.call("PUT", "/api/setup/names", b);
  /** The interface's language and the agents' (G33.5). */
  setupLanguages = (b: { language?: "it" | "en"; agentLanguage?: string }) =>
    this.call("PUT", "/api/setup/languages", b);
  setupTelegram = (token: string | null) =>
    this.call<{ username: string } | null>("PUT", "/api/setup/telegram", { token });
  setupSafety = (b: Record<string, unknown>) => this.call("PUT", "/api/setup/safety", b);
  setupInstructions = (text: string) => this.call("PUT", "/api/setup/instructions", { text });
  setupBackupModel = (model: { provider: string; model: string; effort?: string } | null) =>
    this.call("PUT", "/api/setup/backup-model", { model });
  /** The interface new devices open with (3.12): simple or full. */
  setupInterface = (ui: "simple" | "full") => this.call("PUT", "/api/setup/interface", { ui });
  /** What the person likes to be called (3.12, the simple interface's greeting). */
  setupPerson = (name: string | null) => this.call("PUT", "/api/setup/person", { name });
  // ---- God's reminders, channels and reply hours (p3.17.0, `god-contacts.ts` in the protocol) ----
  godReminders = () =>
    this.call<import("@redgiant/protocol").GodReminderView[]>("GET", "/api/god/reminders");
  addGodReminder = (text: string, when: string) =>
    this.call<{ id: string }>("POST", "/api/god/reminders", { text, when });
  editGodReminder = (id: string, e: import("@redgiant/protocol").GodReminderEdit) =>
    this.call<{ ok: true }>("PATCH", `/api/god/reminders/${encodeURIComponent(id)}`, e);
  deleteGodReminder = (id: string) =>
    this.call<{ ok: true }>("DELETE", `/api/god/reminders/${encodeURIComponent(id)}`);
  doneGodReminder = (id: string) =>
    this.call<{ ok: true }>("POST", `/api/god/reminders/${encodeURIComponent(id)}/done`);
  snoozeGodReminder = (id: string, how: import("@redgiant/protocol").RemindIn) =>
    this.call<{ ok: true }>("POST", `/api/god/reminders/${encodeURIComponent(id)}/snooze`, { how });
  godHours = () => this.call<import("@redgiant/protocol").GodHoursView>("GET", "/api/god/hours");
  setGodHours = (h: import("@redgiant/protocol").GodHours) =>
    this.call<{ ok: true }>("PUT", "/api/god/hours", h);
  // ---- God and the person's mail (p3.17.0, P.9) ----
  updateGodDraft = (adviceId: string, body: string) =>
    this.call<import("@redgiant/protocol").GodAdvice>(
      "PATCH",
      `/api/god/advice/${encodeURIComponent(adviceId)}/draft`,
      { body },
    );
  sendGodDraft = (adviceId: string) =>
    this.call<{ ok: true }>("POST", `/api/god/advice/${encodeURIComponent(adviceId)}/draft/send`);
  godMail = (mailId: string) =>
    this.call<import("@redgiant/protocol").GodMailView>(
      "GET",
      `/api/god/mail/${encodeURIComponent(mailId)}`,
    );
  godMailSettings = () =>
    this.call<import("@redgiant/protocol").GodMailSettings>("GET", "/api/god/mail-settings");
  setGodMailSettings = (m: import("@redgiant/protocol").GodMailSettings) =>
    this.call<{ ok: true }>("PUT", "/api/god/mail-settings", m);
  // ---- Settings › Notifications (P.1, `notices.ts` in the protocol) ----
  noticeSettings = () =>
    this.call<import("@redgiant/protocol").NoticeSettings>("GET", "/api/notices/settings");
  setNoticeSettings = (s: import("@redgiant/protocol").NoticeSettings) =>
    this.call<import("@redgiant/protocol").NoticeSettings>("PUT", "/api/notices/settings", s);
  sendTestNotice = () => this.call<{ ok: true }>("POST", "/api/notices/test", {});
  // ---- God's friendly nudges (3.12.1, `nudges.ts` in the protocol) ----
  nudgeSettings = () =>
    this.call<import("@redgiant/protocol").NudgeSettings>("GET", "/api/god/nudges");
  setNudgeSettings = (s: import("@redgiant/protocol").NudgeSettings) =>
    this.call<{ ok: true }>("PUT", "/api/god/nudges", s);
  // ---- God's advice (p3.16.0, `god-advice.ts` in the protocol) ----
  godToday = () => this.call<import("@redgiant/protocol").GodToday>("GET", "/api/god/today");
  godRound = () => this.call<import("@redgiant/protocol").GodSettings>("GET", "/api/god/round");
  setGodRound = (s: import("@redgiant/protocol").GodSettings) =>
    this.call<{ ok: true }>("PUT", "/api/god/round", s);
  godStats = () => this.call<import("@redgiant/protocol").GodStats>("GET", "/api/god/stats");
  answerAdvice = (id: string, index: number, folder?: string) =>
    this.call<import("@redgiant/protocol").AdviceAnswerResult>(
      "POST",
      `/api/god/advice/${encodeURIComponent(id)}/answer`,
      { index, ...(folder && { folder }) },
    );
  // ---- God's goals and «Sposta in…» (p3.17.1, P.9-P.10) ----
  godMailFolders = (mailId: string) =>
    this.call<import("@redgiant/protocol").GodMailFolder[]>(
      "GET",
      `/api/god/mail/${encodeURIComponent(mailId)}/folders`,
    );
  godGoals = () => this.call<import("@redgiant/protocol").GodGoalView[]>("GET", "/api/god/goals");
  addGodGoal = (g: import("@redgiant/protocol").GodGoalNew) =>
    this.call<{ id: string }>("POST", "/api/god/goals", g);
  editGodGoal = (id: string, g: import("@redgiant/protocol").GodGoalEdit) =>
    this.call<{ ok: true }>("PATCH", `/api/god/goals/${encodeURIComponent(id)}`, g);
  closeGodGoal = (id: string, how: "done" | "dropped" = "done") =>
    this.call<{ ok: true }>("POST", `/api/god/goals/${encodeURIComponent(id)}/close`, { how });
  /** «Prova adesso»: one round now, of the kind asked (outside the schedule). */
  tryGod = (kind: "work" | "personal") =>
    this.call<import("@redgiant/protocol").GodTryResult>("POST", "/api/god/try", { kind });
  /** One contact by id (a notification of Satellite opens «Oggi» on it, or its conversation). */
  godAdvice = (id: string) =>
    this.call<import("@redgiant/protocol").GodAdvice>(
      "GET",
      `/api/god/advice/${encodeURIComponent(id)}`,
    );
  /** The reply to a personal word of Satellite: a Chat conversation is born (never a God topic). */
  replyAdvice = (
    id: string,
    body: { text: string; images?: import("@redgiant/protocol").ImagePart[]; clientId?: string },
  ) =>
    this.call<import("@redgiant/protocol").AdviceReplyResult>(
      "POST",
      `/api/god/advice/${encodeURIComponent(id)}/reply`,
      body,
    );
  undoGodActed = (id: string) =>
    this.call<{ ok: true }>("POST", `/api/god/acted/${encodeURIComponent(id)}/undo`);
  // ---- God's topics (3.12, `topics.ts` in the protocol) ----
  /** «Oggi»'s topics: the active ones; `archived` the archive, `q` words in titles and summaries. */
  topics = (o: { archived?: boolean; q?: string } = {}) => {
    const q = new URLSearchParams();
    if (o.archived) q.set("archived", "true");
    if (o.q?.trim()) q.set("q", o.q.trim());
    const s = q.toString();
    return this.call<TopicList>("GET", `/api/god/topics${s ? `?${s}` : ""}`);
  };
  /** A message to God, routed to a topic (or written inside one with `topicId`). */
  godMessage = (b: GodMessageRequest) =>
    this.call<GodMessageResponse>("POST", "/api/god/messages", b);
  /** «Move» an exchange (the person's message at `seq`) to another topic or a new one. */
  moveMessage = (sessionId: string, seq: number, b: MoveRequest) =>
    this.call<MoveResponse>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionId)}/messages/${seq}/move`,
      b,
    );
  topicAction = (id: string, what: "archive" | "restore" | "read") =>
    this.call<{ ok: true }>("POST", `/api/god/topics/${encodeURIComponent(id)}/${what}`);
  /** The conversation an agent works in for the chats (the same on every platform). */
  workSession = (agentId: string) =>
    this.call<{ sessionId: string }>("POST", `/api/agents/${agentId}/work-session`);
  /** An agent's or a project's notes (memory), or the shared notes about the person. */
  notes = (q: { scope: string; agentId?: string; projectId?: string }) =>
    this.call<{ text: string }>("GET", `/api/notes?${new URLSearchParams(q)}`);
  setNotes = (q: { scope: string; agentId?: string; projectId?: string }, text: string) =>
    this.call("PUT", `/api/notes?${new URLSearchParams(q)}`, { text });
  /** The shared memory (G33.2): what every agent knows about the person. */
  sharedMemory = () => this.call<SharedMemoryView>("GET", "/api/memory");
  addMemory = (text: string, date?: MemoryDate) =>
    this.call<{ entry: SharedMemoryEntry; duplicate: boolean }>("POST", "/api/memory", {
      text,
      ...(date?.on && { on: date.on, yearly: date.yearly }),
    });
  /** `date.on: null` takes the date away; no `date` leaves it as it is. */
  editMemory = (id: string, text: string, date?: { on: string | null; yearly: boolean }) =>
    this.call<SharedMemoryEntry>("PUT", `/api/memory/${encodeURIComponent(id)}`, {
      text,
      ...(date && { on: date.on, yearly: date.yearly }),
    });
  /** What mentions a person or a subject (the preview of «forget everything about…»). */
  memoryAbout = (subject: string) =>
    this.call<{ entries: SharedMemoryEntry[] }>("POST", "/api/memory/about", { subject });
  /** Forgets for good everything that mentions the subject; how many went. */
  forgetAbout = (subject: string) =>
    this.call<{ forgotten: number }>("POST", "/api/memory/forget-about", { subject });
  removeMemory = (id: string) => this.call("DELETE", `/api/memory/${encodeURIComponent(id)}`);
  undoMemory = (seq: number) => this.call("POST", "/api/memory/undo", { seq });
  /** Forgets a memory for good: its text goes from every past change too. */
  forgetMemory = (id: string) => this.call("POST", `/api/memory/${encodeURIComponent(id)}/forget`);
  setMemoryAuto = (auto: boolean) => this.call("PUT", "/api/memory/settings", { auto });
  /** The person's portrait (3.9.4): built by itself from the conversations, corrected here. */
  portrait = () => this.call<PortraitView>("GET", "/api/portrait");
  addTrait = (text: string, category: PortraitCategory) =>
    this.call<{ id: string }>("POST", "/api/portrait", { text, category });
  editTrait = (id: string, change: { text?: string; category?: PortraitCategory }) =>
    this.call("PUT", `/api/portrait/${encodeURIComponent(id)}`, change);
  removeTrait = (id: string) => this.call("DELETE", `/api/portrait/${encodeURIComponent(id)}`);
  /** «Not true»: gone, and never proposed again. */
  denyTrait = (id: string) => this.call("POST", `/api/portrait/${encodeURIComponent(id)}/deny`);
  forgetPortrait = () => this.call("POST", "/api/portrait/forget");
  setPortrait = (change: { on?: boolean; agents?: PortraitAgents }) =>
    this.call("PUT", "/api/portrait/settings", change);
  /** The keychain (G33.4): values go up once and come back only through `revealVault`. */
  vault = () => this.call<VaultView>("GET", "/api/vault");
  addVault = (e: VaultInput) => this.call<VaultEntry>("POST", "/api/vault", e);
  editVault = (id: string, e: VaultInput) =>
    this.call<VaultEntry>("PUT", `/api/vault/${encodeURIComponent(id)}`, e);
  removeVault = (id: string) => this.call("DELETE", `/api/vault/${encodeURIComponent(id)}`);
  /** A whole service or group at once (2026-12-22): moved or renamed, deleted, or who may use it. */
  vaultGroup = (
    body:
      | { action: "move"; service: string; group: string; toService: string; toGroup: string }
      | { action: "delete"; service: string; group: string }
      | { action: "allow"; service: string; group: string; allow: VaultAllow },
  ) =>
    this.call<{ count?: number; removed?: number; kept?: number }>(
      "POST",
      "/api/vault-group",
      body,
    );
  revealVault = (id: string) =>
    this.call<{ value: string }>("POST", `/api/vault/${encodeURIComponent(id)}/reveal`);
  previewVaultImport = (csv: string) =>
    this.call<VaultImportPreview>("POST", "/api/vault-import/preview", { csv });
  confirmVaultImport = (id: string, keep: number[]) =>
    this.call<{ added: number }>("POST", "/api/vault-import/confirm", { id, keep });
  /** A password export into the keychain (3.9.8): only counts and names come back. */
  importPasswordText = (text: string) =>
    this.call<{ added: number; skipped: number; names: string[] }>(
      "POST",
      "/api/vault-import/text",
      { text },
    );
  /** An agent's import_passwords proposal, confirmed (3.9.8): the file is destroyed after. */
  importProposedPasswords = (sessionId: string, callId: string) =>
    this.call<{ added: number; skipped: number; names: string[]; file: string }>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionId)}/import-passwords`,
      { callId },
    );
  /** «Cancella per sempre» (3.9.8): what it would take, then the erasure. */
  erasePreview = (sessionId: string, seq: number) =>
    this.call<{ quotes: number; engine: boolean }>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionId)}/erase-preview`,
      { seq },
    );
  eraseMessage = (sessionId: string, seq: number, withQuotes: boolean) =>
    this.call<{
      erased: number;
      seqs: number[];
      echo: number;
      traits: number;
      transcripts: number;
    }>("POST", `/api/sessions/${encodeURIComponent(sessionId)}/erase`, { seq, withQuotes });
  exportVault = (passphrase: string) =>
    this.call<{ file: string }>("POST", "/api/vault-export", { passphrase });
  importVaultFile = (file: string, passphrase: string) =>
    this.call<{ added: number }>("POST", "/api/vault-import/sealed", { file, passphrase });
  /** Browsers linked to the keychain (G36.21): the list, a code to link one, «Unlink». */
  vaultBrowsers = () => this.call<VaultBrowser[]>("GET", "/api/vault-browsers");
  vaultBrowserCode = () => this.call<VaultBrowserCode>("POST", "/api/vault-browsers/code");
  unlinkVaultBrowser = (id: string) =>
    this.call("DELETE", `/api/vault-browsers/${encodeURIComponent(id)}`);
  // Import from other agents (G36.7).
  importScan = (places: {
    home?: boolean;
    projects?: boolean;
    claudeProjects?: boolean;
    repos?: string[];
    folder?: string;
  }) => this.call<ImportPreview>("POST", "/api/import/scan", places);
  importUpload = () => this.call<{ id: string }>("POST", "/api/import/upload");
  importPreview = (id: string) =>
    this.call<ImportPreview>("POST", `/api/import/upload/${encodeURIComponent(id)}/preview`);
  importApply = (body: ImportApply) => this.call<Job>("POST", "/api/import/apply", body);
  importHistory = () => this.call<ImportRecord[]>("GET", "/api/import/history");
  importUndo = (id: string) =>
    this.call<ImportRecord>("POST", `/api/import/${encodeURIComponent(id)}/undo`);
  importMemories = (id: string) =>
    this.call<ImportPreview>("POST", `/api/import/${encodeURIComponent(id)}/memories`);
  // Claude Code from any place, conversation by conversation (p3.14.2, I.6).
  claudeOpen = (source: ClaudeCodeSource) =>
    this.call<ClaudeOpened>("POST", "/api/import/claude/open", { source });
  claudeConversations = (id: string, project: string) =>
    this.call<ClaudeConversationInfo[]>(
      "GET",
      `/api/import/claude/${encodeURIComponent(id)}/projects/${encodeURIComponent(project)}/conversations`,
    );
  claudePreview = (id: string, project: string, conversation: string) =>
    this.call<ClaudeConversationPreview>(
      "GET",
      `/api/import/claude/${encodeURIComponent(id)}/projects/${encodeURIComponent(project)}/conversations/${encodeURIComponent(conversation)}/preview?limit=12`,
    );
  claudeScan = (id: string) =>
    this.call<ImportPreview>("POST", `/api/import/claude/${encodeURIComponent(id)}/scan`);
  claudeClose = (id: string) => this.call("DELETE", `/api/import/claude/${encodeURIComponent(id)}`);
  importDiscard = (previewId: string) =>
    this.call("DELETE", `/api/import/preview/${encodeURIComponent(previewId)}`);
  /** A zip or tar.gz of `.claude`, sent as it is, with its progress. */
  claudeArchive(
    file: Blob,
    progress: (done: number, total: number) => void,
  ): Promise<{ uploadId: string; bytes: number }> {
    return new Promise((ok, ko) => {
      const x = new XMLHttpRequest();
      x.open("PUT", "/api/import/claude/archive");
      x.setRequestHeader("authorization", `Bearer ${this.token}`);
      x.setRequestHeader("content-type", "application/octet-stream");
      x.upload.onprogress = (e) => progress(e.loaded, e.total || file.size);
      x.onerror = () => ko(new ApiError(0, "Network error"));
      x.onload = () => {
        let data: { error?: string; uploadId?: string; bytes?: number } = {};
        try {
          data = JSON.parse(x.responseText) as typeof data;
        } catch {}
        if (x.status >= 400 || !data.uploadId)
          ko(new ApiError(x.status, data.error ?? x.statusText));
        else ok({ uploadId: data.uploadId, bytes: data.bytes ?? file.size });
      };
      x.send(file);
    });
  }
  /** One picked file into an upload (a .zip is opened there), with its progress. */
  importFile(
    id: string,
    path: string,
    file: Blob,
    progress: (done: number, total: number) => void,
  ): Promise<{ added: number }> {
    return new Promise((ok, ko) => {
      const x = new XMLHttpRequest();
      x.open(
        "PUT",
        `/api/import/upload/${encodeURIComponent(id)}?path=${encodeURIComponent(path)}`,
      );
      x.setRequestHeader("authorization", `Bearer ${this.token}`);
      x.setRequestHeader("content-type", "application/octet-stream");
      x.upload.onprogress = (e) => progress(e.loaded, e.total || file.size);
      x.onerror = () => ko(new ApiError(0, "Network error"));
      x.onload = () => {
        let data: { error?: string; added?: number } = {};
        try {
          data = JSON.parse(x.responseText) as typeof data;
        } catch {}
        if (x.status >= 400) ko(new ApiError(x.status, data.error ?? x.statusText));
        else ok({ added: data.added ?? 0 });
      };
      x.send(file);
    });
  }
  /**
   * A new conversation that goes on from this one (G36.23): from a message (`fromSeq`, «Continua da
   * qui») or before one (`beforeSeq`, to send it edited).
   */
  forkSession = (sessionId: string, at: { fromSeq: number } | { beforeSeq: number }) =>
    this.call<{ sessionId: string }>("POST", `/api/sessions/${sessionId}/fork`, at);
  /** «Intanto» (G36.24): a side question, never part of the conversation. */
  aside = (sessionId: string, question: string) =>
    this.call<{ aside: { id: string; answer: string; error?: string } }>(
      "POST",
      `/api/sessions/${sessionId}/aside`,
      { question },
    );
  /** «Porta nella chat»: the side question and its answer become a normal exchange. */
  promoteAside = (sessionId: string, asideId: string) =>
    this.call("POST", `/api/sessions/${sessionId}/asides/${asideId}/chat`);
  setupSubscriptions = (b: Record<string, unknown>) =>
    this.call("PUT", "/api/setup/subscriptions", b);
  chatgptStatus = () =>
    this.call<
      {
        on: boolean;
        account: { email: string | null; plan: string | null } | null;
      } & SubscriptionProgram
    >("GET", "/api/subscriptions/chatgpt");
  chatgptLogin = () =>
    this.call<{ url: string; code: string }>("POST", "/api/subscriptions/chatgpt/login");
  chatgptLogout = () => this.call("POST", "/api/subscriptions/chatgpt/logout");
  setupKey = (id: string, key: string) =>
    this.call<{ models: string[] }>("PUT", `/api/setup/keys/${encodeURIComponent(id)}`, { key });
  removeKey = (id: string) => this.call("DELETE", `/api/setup/keys/${encodeURIComponent(id)}`);
  setupServer = (b: { baseUrl: string; key?: string }) =>
    this.call<{ models: string[] }>("PUT", "/api/setup/server", b);
  removeServer = () => this.call("DELETE", "/api/setup/server");
  setupMode = (mode: "standard" | "advanced") => this.call("PUT", "/api/setup/mode", { mode });
  /** Opens a way in from outside home: a job to follow. */
  startRemote = (
    req:
      | { way: "tailscale" }
      | { way: "cloudflare"; token: string; hostname: string }
      | { way: "caddy"; domain: string },
  ) => this.call<Job>("POST", "/api/setup/remote", req);
  stopRemote = () => this.call("DELETE", "/api/setup/remote");
  /** «Skip: I am reachable already» (G39.8), or the invitations back (`on: false`). */
  setReachable = (on: boolean, url?: string) =>
    this.call("PUT", "/api/setup/reachable", { on, ...(url && { url }) });
  setPassword = (password: string, signOutOthers = false) =>
    this.call("PUT", "/api/auth/password", { password, signOutOthers });
  newCodeSecret = () => this.call<{ secret: string; url: string }>("POST", "/api/auth/code/new");
  enableCode = (secret: string, code: string) =>
    this.call("POST", "/api/auth/code", { secret, code });
  disableCode = () => this.call("DELETE", "/api/auth/code");
  loginSessions = () =>
    this.call<
      {
        id: string;
        name: string;
        createdAt: string;
        expiresAt: string;
        lastSeenAt: string | null;
      }[]
    >("GET", "/api/auth/sessions");
  revokeSessions = () => this.call("POST", "/api/auth/sessions/revoke");
  /** The person's saved passages (G40.14). */
  savedList = (q: SavedQuery = {}) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") p.set(k, String(v));
    const qs = p.toString();
    return this.call<SavedList>("GET", `/api/saved${qs ? `?${qs}` : ""}`);
  };
  saveItem = (body: SavedCreateBody) => this.call<SavedItem>("POST", "/api/saved", body);
  updateSaved = (id: string, body: SavedUpdateBody) =>
    this.call<SavedItem>("PATCH", `/api/saved/${encodeURIComponent(id)}`, body);
  deleteSaved = (id: string) => this.call("DELETE", `/api/saved/${encodeURIComponent(id)}`);
  /** Every saved item matching the filters, as one Markdown file. */
  async exportSaved(q: Omit<SavedQuery, "before" | "limit">, lang: "it" | "en"): Promise<Blob> {
    const p = new URLSearchParams({ lang });
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, String(v));
    const r = await fetch(`/api/saved/export?${p}`, {
      headers: { authorization: `Bearer ${this.token}` },
    });
    if (!r.ok) throw new ApiError(r.status, `HTTP ${r.status}`);
    return r.blob();
  }
  /** The person's devices with RGCompanion (G40.1): never a token. */
  devices = () => this.call<DeviceView[]>("GET", "/api/devices");
  renameDevice = (id: string, name: string) =>
    this.call<DeviceView>("PATCH", `/api/devices/${encodeURIComponent(id)}`, { name });
  revokeDevice = (id: string) => this.call("DELETE", `/api/devices/${encodeURIComponent(id)}`);
  /** 3.9.8: every device that never signed in once (but those paired in the last minutes). */
  forgetUnusedDevices = () =>
    this.call<{ removed: number }>("POST", "/api/devices/forget-unused", {});
  /** «Send a test» to a device's notifications (G40.4). */
  testDevicePush = (id: string) =>
    this.call<{ ok: boolean; error?: string; gone?: boolean }>(
      "POST",
      `/api/devices/${encodeURIComponent(id)}/push/test`,
    );
  setupGithub = (token: string) =>
    this.call<{ login: string }>("PUT", "/api/setup/github", { token });
  removeGithub = () => this.call("DELETE", "/api/setup/github");
  /** Starts Gitea: a job to follow. */
  startGitea = (user: string, password: string) =>
    this.call<Job>("POST", "/api/setup/gitea", { user, password });
  stopGitea = () => this.call("DELETE", "/api/setup/gitea");
  /** A Gitea the person already has (p3.7.2): checked, then it keeps the code. */
  connectGitea = (url: string, user: string, token: string) =>
    this.call<{ user: string; url: string }>("PUT", "/api/setup/gitea/external", {
      url,
      user,
      token,
    });
  /** Starts Pi-hole, the home's own DNS: a job to follow. */
  startPihole = (lanIp: string, domain?: string) =>
    this.call<Job>("POST", "/api/setup/pihole", { lanIp, ...(domain && { domain }) });
  stopPihole = () => this.call("DELETE", "/api/setup/pihole");
  piholePassword = () =>
    this.call<{ password: string | null }>("GET", "/api/setup/pihole/password");
  gitSync = () =>
    this.call<{ project: string; ok: boolean; error?: string; code?: string }[]>(
      "POST",
      "/api/setup/git/sync",
    );
  claudeStatus = () =>
    this.call<{ on: boolean; account: ClaudeAccount | null } & SubscriptionProgram>(
      "GET",
      "/api/subscriptions/claude",
    );
  claudeLogin = (ack: boolean) =>
    this.call<{ url: string }>("POST", "/api/subscriptions/claude/login", { ack });
  claudeCode = (code: string) =>
    this.call<ClaudeAccount>("POST", "/api/subscriptions/claude/code", { code });
  claudeLogout = () => this.call("POST", "/api/subscriptions/claude/logout");
  limits = () => this.call<PlanLimits[]>("GET", "/api/limits");
  setupComplete = () => this.call("POST", "/api/setup/complete");
  // The first boot anywhere (G39.3).
  setupRole = (role: RedGiantRole, confirm?: boolean) =>
    this.call("PUT", "/api/setup/role", { role, ...(confirm && { confirm }) });
  setupStorage = () =>
    this.call<StorageInfo & { backups: BackupSettings | null; running: boolean }>(
      "GET",
      "/api/setup/storage",
    );
  setupBackupDisk = (uuid: string) =>
    this.call<BackupSettings>("POST", "/api/setup/backups/disk", { uuid });
  setupBackupPlace = (path: string) =>
    this.call<BackupSettings>("POST", "/api/setup/backups/place", { path });
  setupBackupFolder = (path: string) =>
    this.call<BackupSettings>("PUT", "/api/setup/backups/folder", { path });
  setupBackups = (b: { schedule?: Partial<BackupSchedule>; destination?: null }) =>
    this.call<BackupSettings>("PUT", "/api/setup/backups", b);
  setupBackupRun = () => this.call<{ started: boolean }>("POST", "/api/setup/backups/run");
  // Backups anywhere (p3.7.2): network destinations, the backups there, the Proxmox host.
  setupBackupTargets = () => this.call<BackupTargets>("GET", "/api/setup/backups/targets");
  setupBackupSftp = (machineId: string, path: string) =>
    this.call<BackupSettings>("PUT", "/api/setup/backups/sftp", { machineId, path });
  setupBackupSmb = (b: { address: string; user: string; password?: string; domain?: string }) =>
    this.call<BackupSettings>("PUT", "/api/setup/backups/smb", b);
  setupBackupNode = (fingerprint: string) =>
    this.call<BackupSettings>("PUT", "/api/setup/backups/node", { fingerprint });
  setupBackupList = () =>
    this.call<{ where: string; backups: BackupEntry[] }>("GET", "/api/setup/backups/list");
  setupBackupRestore = (id: string) => this.call<Job>("POST", "/api/setup/backups/restore", { id });
  setupProxmoxHosts = () =>
    this.call<{ checked: number; hosts: ProxmoxHost[]; errors: { name: string; error: string }[] }>(
      "GET",
      "/api/setup/backups/proxmox",
    );
  setupProxmoxMount = (b: {
    machineId: string;
    ctid: string;
    device: string;
    name: string;
    format?: string;
  }) => this.call<Job>("POST", "/api/setup/backups/proxmox", b);
  setupNet = () => this.call<NetDetected>("GET", "/api/setup/net");
  /** «Try a name» (p3.7.3): a home service's name as RedGiant sees it. */
  probeName = (name: string) => this.call<NameProbe>("POST", "/api/setup/net/probe", { name });
  setupSsh = () => this.call<SshAccess>("GET", "/api/setup/ssh");
  // RedGiant OS (G39.1): Wi-Fi, HTTPS in the local network, its updates, a restart.
  // RedGiant OS's temporary network (G40.3): the home network chosen from it.
  setupNetwork = () => this.call<SetupNetworkInfo>("GET", "/api/setup-network");
  setupNetworkHome = (b: SetupHomeChoice) =>
    this.call<SetupHomeResult>("POST", "/api/setup-network/home", b);
  setupWifi = () => this.call<WifiState>("GET", "/api/setup/wifi");
  setupWifiScan = () => this.call<WifiState>("POST", "/api/setup/wifi/scan");
  setupWifiConnect = (ssid: string, password: string, hidden = false) =>
    this.call<{ state: "connected" | "saved"; wifi: WifiState }>(
      "POST",
      "/api/setup/wifi/connect",
      { ssid, password, ...(hidden && { hidden }) },
    );
  setupWifiForget = (ssid: string) =>
    this.call<WifiState>("POST", "/api/setup/wifi/forget", { ssid });
  setupHttps = () => this.call<LocalHttps>("GET", "/api/setup/https");
  setSetupHttps = (b: { local?: boolean; redirect?: boolean; trusted?: boolean }) =>
    this.call<LocalHttps>("PUT", "/api/setup/https", b);
  setupOsUpdates = () => this.call<OsUpdates>("GET", "/api/setup/os-updates");
  setupOsUpdatesCheck = () => this.call<OsUpdates>("POST", "/api/setup/os-updates/check");
  setupReboot = () => this.call<{ in: number }>("POST", "/api/setup/os/reboot", { confirm: true });
  setSetupSsh = (on: boolean, key?: string) =>
    this.call<SshAccess>("PUT", "/api/setup/ssh", { on, ...(key && { key }) });
  hfSearch = (q: string) =>
    this.call<{ id: string; downloads: number; likes: number }[]>(
      "GET",
      `/api/setup/hf/search?q=${encodeURIComponent(q)}`,
    );
  hfFiles = (repo: string) =>
    this.call<GgufFile[]>("GET", `/api/setup/hf/files?repo=${encodeURIComponent(repo)}`);
  /** The suggested models and the folder's files, for the engine `variant` (each has its folder). */
  localModels = (variant: EngineVariant, stream = false) =>
    this.call<{
      models: LocalModelChoice[];
      files: LocalFile[];
      budgetGb?: number;
      diskFreeGb?: number;
    }>("GET", `/api/setup/local-models?variant=${variant}${stream ? "&stream=1" : ""}`);
  /**
   * The context bar of a model's card (3.12.10): the longest context the model knows, and how much stays in the card
   * (null without a card of its own), with the recommended engine of `recommended` when it is on; with `longContext`
   * the cells the card keeps while the rest of the full-context cache is in RAM (p3.13.0).
   */
  contextInfo = (
    variant: EngineVariant,
    repo: string,
    file: string,
    recommended?: string,
    longContext?: boolean,
  ) =>
    this.call<{ trained: number; inCard: number | null }>(
      "GET",
      `/api/setup/context?variant=${variant}&repo=${encodeURIComponent(repo)}&file=${encodeURIComponent(file)}${
        recommended ? `&recommended=${encodeURIComponent(recommended)}` : ""
      }${longContext ? "&longContext=1" : ""}`,
    );
  /** Downloads a model file: a job to follow; cancelling it pauses, starting again goes on. */
  downloadModel = (repo: string, file: string, variant: EngineVariant) =>
    this.call<Job>("POST", "/api/setup/local-models/download", { repo, file, variant });
  removeModel = (file: string, variant: EngineVariant) =>
    this.call("DELETE", `/api/setup/local-models/${encodeURIComponent(file)}?variant=${variant}`);
  jobs = () => this.call<Job[]>("GET", "/api/jobs");
  job = (id: string) => this.call<Job>("GET", `/api/jobs/${encodeURIComponent(id)}`);
  /** The models out of WSL to the engine on Windows (2026-11-04): a job with a bar. */
  /** The local model turned on (a job that loads it) or off (2026-11-04). */
  setEnginePower = (on: boolean) => this.call<Job | null>("PUT", "/api/setup/engine/power", { on });
  /** Minutes without a call before the local engine sleeps (p3.18.2); 0 never. No restart. */
  setEngineSleep = (minutes: number) =>
    this.call<{ minutes: number; sleeping: boolean }>("PUT", "/api/setup/engine/sleep", {
      minutes,
    });
  /** Measures what speculative decoding gains here (2026-11-04): a job; the engine is put back. */
  speedTest = (
    engine: {
      variant: EngineVariant;
      model: string;
      stream?: boolean;
      draftModel?: string;
    },
    modes: ("none" | "draft" | "ngram" | "mtp")[],
  ) => this.call<Job>("POST", "/api/setup/engine/speed-test", { engine, modes });
  /** Measures one improvement here (p3.12.6): a job; the result goes to `config.improvementTests`. */
  improvementTest = (
    engine: {
      variant: EngineVariant;
      model: string;
      stream?: boolean;
      bigChunks?: boolean;
      moePrefetch?: boolean;
      noRepack?: boolean;
      longContext?: boolean;
      selectiveReading?: boolean;
      ctx?: number;
      recommended?: string;
      threads?: number;
      threadsBatch?: number;
      speculative?: "draft" | "ngram" | "mtp" | "none";
      draftModel?: string;
    },
    improvement: ImprovementTest["improvement"],
  ) => this.call<Job>("POST", "/api/setup/engine/improvement-test", { engine, improvement });
  cancelJob = (id: string) => this.call("POST", `/api/jobs/${encodeURIComponent(id)}/cancel`);
  platform = () => this.call<PlatformInfo>("GET", "/api/platform");
  platformChanges = () => this.call<PlatformChange[]>("GET", "/api/platform/changes");
  /** The tools page (G34.5): every common tool and its weight, for every agent or for one. */
  toolsView = (agentId?: string) =>
    this.call<import("@redgiant/protocol").ToolsView>(
      "GET",
      `/api/tools${agentId ? `?agentId=${encodeURIComponent(agentId)}` : ""}`,
    );
  /** External ACP agents (G38.6, Settings › External agents). */
  acpWorkers = () =>
    this.call<{
      workers: import("@redgiant/protocol").AcpWorkerInfo[];
      presets: { id: string; name: string; command: string; args: string[] }[];
    }>("GET", "/api/acp/workers");
  createAcpWorker = (
    w: { name: string; projectId: string } & import("@redgiant/protocol").AcpWorkerConfig,
  ) => this.call<import("@redgiant/protocol").AcpWorkerInfo>("POST", "/api/acp/workers", w);
  updateAcpWorker = (agentId: string, c: import("@redgiant/protocol").AcpWorkerConfig) =>
    this.call<import("@redgiant/protocol").AcpWorkerInfo>(
      "PUT",
      `/api/acp/workers/${encodeURIComponent(agentId)}`,
      c,
    );
  removeAcpWorker = (agentId: string) =>
    this.call("DELETE", `/api/acp/workers/${encodeURIComponent(agentId)}`);
  /** Starts the command in an empty folder of its own and asks who it is (never a project). */
  tryAcpWorker = (c: import("@redgiant/protocol").AcpWorkerConfig) =>
    this.call<{ name: string; version?: string; loadSession: boolean; signIn: string[] }>(
      "POST",
      "/api/acp/try",
      c,
    );
  /** Background commands' and bash's limits (G36.16, Settings > Commands). */
  commandSettings = () =>
    this.call<{
      settings: import("@redgiant/protocol").CommandSettings;
      defaults: import("@redgiant/protocol").CommandSettings;
      /** The steps of a turn nobody started when none is chosen (REDGIANT_MAX_TURNS, else 200; 3.5.6). */
      serverMaxTurns?: number;
    }>("GET", "/api/settings/commands");
  setCommandSettings = (s: import("@redgiant/protocol").CommandSettings) =>
    this.call<PlatformChange>("PUT", "/api/settings/commands", s);
  /** The agents at work and the line waiting for a place (3.8.10). */
  turns = () => this.call<import("@redgiant/protocol").TurnQueueView>("GET", "/api/turns");
  /** Moves a waiting conversation to the front of the line (3.8.10). */
  turnFirst = (sessionId: string) =>
    this.call<import("@redgiant/protocol").TurnQueueView>(
      "POST",
      `/api/turns/${encodeURIComponent(sessionId)}/first`,
    );
  /** What reaches the person and what their classifier decides (G36.17, Settings > Requests). */
  requestSettings = () =>
    this.call<{
      settings: import("@redgiant/protocol").RequestSettings;
      defaults: import("@redgiant/protocol").RequestSettings;
      defaultModel: { provider: string; model: string } | null;
      /** The truly dangerous requests (G36.17b): they always reach the person. */
      critical: import("@redgiant/protocol").CriticalId[];
    }>("GET", "/api/settings/requests");
  setRequestSettings = (s: import("@redgiant/protocol").RequestSettings) =>
    this.call<PlatformChange>("PUT", "/api/settings/requests", s);
  /** The rule for the agents' edits in the editor (G37.1): at once or proposed, per agent or file. */
  editorSettings = () =>
    this.call<{ settings: import("@redgiant/protocol").EditorSettings }>(
      "GET",
      "/api/settings/editor",
    );
  setEditorSettings = (s: import("@redgiant/protocol").EditorSettings) =>
    this.call<PlatformChange>("PUT", "/api/settings/editor", s);
  /** A file before and after a change, a turn or a proposal (G37.2: the difference view). */
  editorDiff = (
    file: import("@redgiant/protocol").DocFile,
    what: { revision?: number; groupId?: string; proposalId?: string },
  ) =>
    this.call<{
      before: import("@redgiant/protocol").DocSnapshot;
      after: import("@redgiant/protocol").DocSnapshot;
      from: number;
      to: number;
    }>("POST", "/api/editor/diff", { file, ...what });
  /** Requests decided without the person (the classifier, or the time running out). */
  unattended = () =>
    this.call<import("@redgiant/protocol").UnattendedDecision[]>("GET", "/api/unattended");
  /** Tools off for every agent (the essential ones are refused). */
  setToolsOff = (off: string[]) => this.call<PlatformChange>("PUT", "/api/tools", { off });
  /** One agent's own choice: always on, off, or as for every agent ("default"). */
  setAgentTools = (agentId: string, tools: Record<string, "on" | "off" | "default">) =>
    this.call<PlatformChange>("PUT", `/api/agents/${encodeURIComponent(agentId)}/tools`, {
      tools,
    });
  /** Tool groups (3.9.4): for every agent, and for one. */
  setKits = (kits: Record<string, "on" | "auto" | "off" | "default">) =>
    this.call<PlatformChange>("PUT", "/api/tools/kits", { kits });
  setAgentKits = (agentId: string, kits: Record<string, "on" | "auto" | "off" | "default">) =>
    this.call<PlatformChange>("PUT", `/api/agents/${encodeURIComponent(agentId)}/tools/kits`, {
      kits,
    });
  /** What an agent's summaries do when it sets nothing (12% kept on a local model). */
  compactionDefaults = (agentId: string) =>
    this.call<{ at: number; keep: number }>(
      "GET",
      `/api/agents/${encodeURIComponent(agentId)}/compaction-defaults`,
    );
  /** A background command's log (p3.3.1): the last lines, or from a line on. */
  commandOutput = (sessionId: string, id: string, from?: number) =>
    this.call<{
      log: { started?: string; folder?: string; by?: string; command?: string; dropped: number };
      lines: { n: number; clock: string; at: number; stream: "out" | "err"; text: string }[];
      running: boolean;
    }>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/commands/${encodeURIComponent(id)}/output${from ? `?from=${from}` : ""}`,
    );
  undoCompaction = (sessionId: string) =>
    this.call("POST", `/api/sessions/${sessionId}/compaction/undo`);
  promoteChange = (id: string) =>
    this.call<{ commit: string }>("POST", `/api/platform/changes/${id}/promote`);
  spendDaily = (from: string) =>
    this.call<{ day: string; scope: Budget["scope"]; id: string; usd: number; tokens: number }[]>(
      "GET",
      `/api/budgets/daily?from=${from}`,
    );
  undoChange = (id: string) =>
    this.call<PlatformChange>("POST", `/api/platform/changes/${id}/undo`);
  discardChange = (id: string) =>
    this.call<PlatformChange>("POST", `/api/platform/changes/${id}/discard`);
  automations = () => this.call<Automation[]>("GET", "/api/automations");
  createAutomation = (yaml: string) =>
    this.call<{ automation: Automation; webhookSecret?: string }>("POST", "/api/automations", {
      yaml,
    });
  updateAutomation = (id: string, yaml: string) =>
    this.call<{ automation: Automation; webhookSecret?: string }>("PUT", `/api/automations/${id}`, {
      yaml,
    });
  deleteAutomation = (id: string) => this.call("DELETE", `/api/automations/${id}`);
  enableAutomation = (id: string, enabled: boolean) =>
    this.call<Automation>("POST", `/api/automations/${id}/enabled`, { enabled });
  emailSettings = () =>
    this.call<{
      configured: boolean;
      host?: string;
      port?: number;
      secure?: boolean;
      user?: string;
    }>("GET", "/api/settings/email");
  setEmailSettings = (a: {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    password: string;
  }) => this.call("PUT", "/api/settings/email", a);
  removeEmailSettings = () => this.call("DELETE", "/api/settings/email");
  /** The ready-made agent sets (3.12.3), as the server has them. */
  agentSets = () => this.call<{ sets: AgentSet[] }>("GET", "/api/agent-sets");
  /** What an agent may be connected to (3.12.3). */
  connectionOptions = () => this.call<ConnectionOptions>("GET", "/api/connections/options");
  /** Calendars (3.12.3); secrets never come back. */
  calendars = () => this.call<{ calendars: CalendarInfo[] }>("GET", "/api/settings/calendars");
  addCalendar = (b: {
    name: string;
    kind: "caldav" | "ics";
    url: string;
    user?: string;
    password?: string;
    agents?: boolean;
  }) => this.call<CalendarInfo>("POST", "/api/settings/calendars", b);
  updateCalendar = (id: string, b: { name?: string; agents?: boolean }) =>
    this.call<CalendarInfo>("PUT", `/api/settings/calendars/${encodeURIComponent(id)}`, b);
  removeCalendar = (id: string) =>
    this.call("DELETE", `/api/settings/calendars/${encodeURIComponent(id)}`);
  /** Google (p3.18.0): the person's own app (never its secret), then a sign-in. */
  googleCalendarApp = () =>
    this.call<GoogleCalendarApp>("GET", "/api/settings/calendars/google/app");
  setGoogleCalendarApp = (b: { clientId: string; clientSecret: string }) =>
    this.call<GoogleCalendarApp>("PUT", "/api/settings/calendars/google/app", b);
  startGoogleCalendar = (b: { origin: string; agents: boolean }) =>
    this.call<GoogleSignIn>("POST", "/api/settings/calendars/google/start", b);
  finishGoogleCalendar = (address: string) =>
    this.call<GoogleSignedIn>("POST", "/api/settings/calendars/google/finish", { address });
  /** The message secretary (3.12.4): business accounts, contacts, ready replies; keys never come back. */
  secretaryAccounts = () =>
    this.call<{ accounts: SecretaryAccountView[] }>("GET", "/api/secretary/accounts");
  secretaryCheck = (b: {
    channel: SecretaryChannel;
    step: string;
    token?: string;
    phoneNumberId?: string;
  }) => this.call<SecretaryCheck>("POST", "/api/secretary/check", b);
  secretaryStartWhatsApp = (b: { name: string }) =>
    this.call<SecretaryAccountView>("POST", "/api/secretary/whatsapp/start", b);
  secretaryFinishWhatsApp = (id: string, b: WhatsAppBusinessInput) =>
    this.call<SecretaryAccountView>(
      "POST",
      `/api/secretary/whatsapp/${encodeURIComponent(id)}/finish`,
      b,
    );
  secretaryConnectTelegram = (b: TelegramBotInput) =>
    this.call<SecretaryAccountView>("POST", "/api/secretary/telegram", b);
  secretaryUpdateAccount = (
    id: string,
    b: { name?: string; agentId?: string | null; limitPerHour?: number },
  ) =>
    this.call<SecretaryAccountView>(
      "PATCH",
      `/api/secretary/accounts/${encodeURIComponent(id)}`,
      b,
    );
  secretaryRemoveAccount = (id: string) =>
    this.call("DELETE", `/api/secretary/accounts/${encodeURIComponent(id)}`);
  secretaryContacts = () =>
    this.call<{ contacts: SecretaryContactView[]; pending: SecretaryPendingView[] }>(
      "GET",
      "/api/secretary/contacts",
    );
  secretaryConversation = (id: string) =>
    this.call<{
      contact: SecretaryContactView;
      messages: SecretaryMessageView[];
      pending: SecretaryPendingView[];
    }>("GET", `/api/secretary/contacts/${encodeURIComponent(id)}`);
  secretaryPatchContact = (id: string, b: { name?: string; notes?: string; paused?: boolean }) =>
    this.call("PATCH", `/api/secretary/contacts/${encodeURIComponent(id)}`, b);
  secretaryDeleteContact = (id: string) =>
    this.call("DELETE", `/api/secretary/contacts/${encodeURIComponent(id)}`);
  secretarySend = (id: string, text: string) =>
    this.call("POST", `/api/secretary/contacts/${encodeURIComponent(id)}/send`, { text });
  secretaryApprove = (id: string, text?: string) =>
    this.call("POST", `/api/secretary/pending/${encodeURIComponent(id)}/approve`, {
      ...(text !== undefined && { text }),
    });
  secretaryRefuse = (id: string) =>
    this.call("POST", `/api/secretary/pending/${encodeURIComponent(id)}/refuse`);
  /** Many mailboxes, by category (G33.3); passwords never come back. */
  mailboxes = () =>
    this.call<{ boxes: MailboxInfo[]; categories: string[] }>("GET", "/api/settings/mailboxes");
  addMailbox = (b: {
    name: string;
    category: string;
    host: string;
    port: number;
    secure: boolean;
    user: string;
    password: string;
    smtp?: { host: string; port: number; secure: boolean };
    agents?: boolean;
  }) => this.call<MailboxInfo>("POST", "/api/settings/mailboxes", b);
  updateMailbox = (
    id: string,
    b: Partial<{
      name: string;
      category: string;
      host: string;
      port: number;
      secure: boolean;
      user: string;
      password: string;
      smtp: { host: string; port: number; secure: boolean } | null;
      agents: boolean;
    }>,
  ) => this.call<MailboxInfo>("PUT", `/api/settings/mailboxes/${encodeURIComponent(id)}`, b);
  removeMailbox = (id: string) =>
    this.call("DELETE", `/api/settings/mailboxes/${encodeURIComponent(id)}`);
  /** Nodes (G39.4): the tree, pairs waiting for the yes, grants, placements; never a key. */
  nodes = () => this.call<NodesState>("GET", "/api/nodes");
  emulators = (fresh = false) =>
    this.call<EmulatorsState>("GET", `/api/emulators${fresh ? "?fresh=1" : ""}`);
  setEmulatorSettings = (b: { sdkPath?: string | null; maxRunning?: number }) =>
    this.call<EmulatorsState>("PUT", "/api/emulators/settings", b);
  emulatorDevices = () => this.call<{ devices: EmuDeviceView[] }>("GET", "/api/emulators/devices");
  stopEmulatorDevice = (id: string) =>
    this.call<{ devices: EmuDeviceView[] }>("POST", "/api/emulators/devices/stop", { id });
  /** 3.11 phase 5: the guided install's plan (steps, sizes, licences) and the person's yes. */
  emulatorInstallPlan = (b: EmuInstallPlanBody) =>
    this.call<EmuInstallPlan>("POST", "/api/emulators/install/plan", b);
  startEmulatorInstall = (b: { planId: string; licenceAccepted: boolean }) =>
    this.call<{ jobId: string }>("POST", "/api/emulators/install/start", b);
  /** 3.12.2: the iOS bridge's plan (what, where, why not) and the person's yes. */
  iosBridgePlan = () => this.call<IosBridgePlan>("POST", "/api/emulators/ios-bridge/plan", {});
  startIosBridgeInstall = (b: { planId: string }) =>
    this.call<{ jobId: string }>("POST", "/api/emulators/ios-bridge/start", b);
  /** 3.12.2: the person's repair of an iOS simulator's touches (after a confirmation). */
  repairDeviceTouches = (id: string) =>
    this.call<{ ok: true }>("POST", "/api/emulators/devices/repair", { id });
  nodeCode = () => this.call<PairCode>("POST", "/api/nodes/code");
  cancelNodeCode = () => this.call("DELETE", "/api/nodes/code");
  pairNode = (b: { address: string; code: string; name?: string }) =>
    this.call<PendingPair>("POST", "/api/nodes/pair", b);
  confirmNode = (fingerprint: string, rights?: NodeRight[], name?: string) =>
    this.call<NodesState>("POST", "/api/nodes/confirm", {
      fingerprint,
      ...(rights && { rights }),
      ...(name && { name }),
    });
  /** The person's name for a paired machine, here only (empty: the name it reports). */
  setNodeLabel = (fingerprint: string, name: string) =>
    this.call("PUT", "/api/nodes/label", { fingerprint, name });
  rejectNode = (fingerprint: string) => this.call("POST", "/api/nodes/reject", { fingerprint });
  unpairNode = (fingerprint: string) => this.call("POST", "/api/nodes/unpair", { fingerprint });
  grantNode = (b: { controller: string; target: string; rights: NodeRight[] }) =>
    this.call<NodeGrant>("POST", "/api/nodes/grants", b);
  revokeNodeGrant = (target: string, id: string) =>
    this.call("POST", "/api/nodes/grants/revoke", { target, id });
  setNodePlacement = (b: {
    scope: string;
    commands?: string | null;
    backups?: string | null;
    render?: string | null;
  }) => this.call<{ placements: NodePlacement[] }>("PUT", "/api/nodes/placements", b);
  setNodeName = (name: string) => this.call("PUT", "/api/nodes/name", { name });
  nodeBackup = (projectId: string) =>
    this.call<{ name: string; bytes: number }>("POST", "/api/nodes/backup", { projectId });
  nodeStorage = (fingerprint: string) =>
    this.call<{ files: { name: string; size: number; at: string }[] }>(
      "GET",
      `/api/nodes/storage?node=${encodeURIComponent(fingerprint)}`,
    );
  /** The person's machines over SSH (G38.2): public keys and fingerprints, never a secret. */
  machines = () => this.call<{ machines: MachineView[] }>("GET", "/api/settings/machines");
  addMachine = (b: {
    name: string;
    host: string;
    port: number;
    user: string;
    auth: MachineAuth;
    privateKey?: string;
    passphrase?: string;
    password?: string;
    folder?: string;
    access: MachineAccess;
  }) => this.call<MachineView>("POST", "/api/settings/machines", b);
  updateMachine = (
    id: string,
    b: Partial<{
      name: string;
      host: string;
      port: number;
      user: string;
      folder: string | null;
      access: MachineAccess;
      password: string | null;
      privateKey: string;
      passphrase: string | null;
      newKey: boolean;
    }>,
  ) => this.call<MachineView>("PUT", `/api/settings/machines/${encodeURIComponent(id)}`, b);
  removeMachine = (id: string) =>
    this.call("DELETE", `/api/settings/machines/${encodeURIComponent(id)}`);
  testMachine = (id: string) =>
    this.call<MachineTest>("POST", `/api/settings/machines/${encodeURIComponent(id)}/test`);
  trustMachine = (id: string, fingerprint: string) =>
    this.call<MachineView>("POST", `/api/settings/machines/${encodeURIComponent(id)}/trust`, {
      fingerprint,
    });
  /** The recipe as the server reads it, or why not, and its next times (G33.3). */
  previewAutomation = (yaml: string, count = 5) =>
    this.call<{ recipe: Recipe | null; error: string | null; next: string[] }>(
      "POST",
      "/api/automations/preview",
      { yaml, count },
    );
  /** Magic automations (G33.3): a conversation with God that ends in a proposal. */
  magicAutomations = () => this.call<MagicAutomation[]>("GET", "/api/magic");
  magicAutomation = (id: string) => this.call<MagicAutomation>("GET", `/api/magic/${id}`);
  startMagic = (request: string) => this.call<MagicAutomation>("POST", "/api/magic", { request });
  approveMagic = (id: string, yaml?: string) =>
    this.call<{ magic: MagicAutomation; automation: Automation; webhookSecret?: string }>(
      "POST",
      `/api/magic/${id}/approve`,
      yaml ? { yaml } : {},
    );
  rejectMagic = (id: string, reason?: string) =>
    this.call<MagicAutomation>("POST", `/api/magic/${id}/reject`, reason ? { reason } : {});
  dismissMagic = (id: string) => this.call("DELETE", `/api/magic/${id}`);
  /** The person's rules (3.12, Settings > Rules). */
  rules = () =>
    this.call<{ rules: PersonRule[]; holds: RuleHold[]; fires: RuleFire[] }>("GET", "/api/rules");
  createRule = (rule: RuleDraftInput, enable = false) =>
    this.call<PersonRule>("POST", "/api/rules", { rule, enable });
  updateRule = (id: string, rule: RuleDraftInput) =>
    this.call<PersonRule>("PUT", `/api/rules/${id}`, { rule });
  enableRule = (id: string, enabled: boolean) =>
    this.call<PersonRule>("POST", `/api/rules/${id}/enabled`, { enabled });
  removeRule = (id: string) => this.call("DELETE", `/api/rules/${id}`);
  /** A webhook rule's secret, new, shown only now (3.12). */
  rotateRuleSecret = (id: string) =>
    this.call<{ webhookSecret: string }>("POST", `/api/rules/${id}/secret`, {});
  undoRule = (id: string) =>
    this.call<{ rule: PersonRule | null }>("POST", `/api/rules/${id}/undo`, {});
  tryRule = (rule: RuleDraftInput) => this.call<RuleTrial>("POST", "/api/rules/try", { rule });
  ruleHistory = (id?: string) =>
    this.call<RuleVersion[]>(
      "GET",
      `/api/rules/history${id ? `?id=${encodeURIComponent(id)}` : ""}`,
    );
  addRuleTemplate = (template: "weekly-margin", enable = false) =>
    this.call<PersonRule[]>("POST", "/api/rules/template", { template, enable });
  resumeRules = (ruleId?: string) =>
    this.call<{ holds: RuleHold[] }>("POST", "/api/rules/resume", ruleId ? { ruleId } : {});
  magicRules = () => this.call<MagicRule[]>("GET", "/api/magic-rules");
  magicRule = (id: string) => this.call<MagicRule>("GET", `/api/magic-rules/${id}`);
  startMagicRule = (request: string) =>
    this.call<MagicRule>("POST", "/api/magic-rules", { request });
  approveMagicRule = (id: string, rule?: RuleDraftInput) =>
    this.call<{ magic: MagicRule; rule: PersonRule }>(
      "POST",
      `/api/magic-rules/${id}/approve`,
      rule ? { rule } : {},
    );
  rejectMagicRule = (id: string, reason?: string) =>
    this.call<MagicRule>("POST", `/api/magic-rules/${id}/reject`, reason ? { reason } : {});
  dismissMagicRule = (id: string) => this.call("DELETE", `/api/magic-rules/${id}`);
  /** Magic integrations and extensions (G38.3): a conversation with God that ends in a package. */
  magicExts = () => this.call<MagicExtension[]>("GET", "/api/magic-ext");
  magicExt = (id: string) => this.call<MagicExtension>("GET", `/api/magic-ext/${id}`);
  startMagicExt = (kind: MagicExtKind, request: string) =>
    this.call<MagicExtension>("POST", "/api/magic-ext", { kind, request });
  approveMagicExt = (id: string) =>
    this.call<MagicExtension>("POST", `/api/magic-ext/${id}/approve`, {});
  rejectMagicExt = (id: string, reason?: string) =>
    this.call<MagicExtension>("POST", `/api/magic-ext/${id}/reject`, reason ? { reason } : {});
  retestMagicExt = (id: string) =>
    this.call<MagicExtension>("POST", `/api/magic-ext/${id}/retest`, {});
  /** The value goes straight into the keychain; it never comes back. */
  addMagicExtCredential = (id: string, name: string, value: string) =>
    this.call<MagicExtension>("POST", `/api/magic-ext/${id}/credential`, { name, value });
  bindMagicExtCredential = (id: string, name: string) =>
    this.call<MagicExtension>("POST", `/api/magic-ext/${id}/bind`, { name });
  updateMagicExt = (id: string, request: string) =>
    this.call<MagicExtension>("POST", `/api/magic-ext/${id}/update`, { request });
  uninstallMagicExt = (id: string) => this.call("POST", `/api/magic-ext/${id}/uninstall`, {});
  dismissMagicExt = (id: string) => this.call("DELETE", `/api/magic-ext/${id}`);
  /** Adds the routine's webhook to the project's repository (Gitea or GitHub). */
  repoHook = (id: string, secret: string, project: string) =>
    this.call("POST", `/api/automations/${id}/repo-hook`, { secret, project });
  runAutomation = (id: string) => this.call<AutomationRun>("POST", `/api/automations/${id}/run`);
  rotateAutomationSecret = (id: string) =>
    this.call<{ webhookSecret: string }>("POST", `/api/automations/${id}/secret`);
  automationRuns = (id: string) => this.call<AutomationRun[]>("GET", `/api/automations/${id}/runs`);
  telegramPair = () =>
    this.call<{ code: string; expiresAt: string; bot: string; link: string }>(
      "POST",
      "/api/telegram/pair",
    );
  telegramLinks = () =>
    this.call<{ userId: number; chatId: number; username: string | null; linkedAt: string }[]>(
      "GET",
      "/api/telegram/links",
    );
  telegramUnlink = (userId: number) => this.call("DELETE", `/api/telegram/links/${userId}`);
  setupChat = (p: ChatPlatform, settings: Record<string, string> | null) =>
    this.call("PUT", `/api/setup/chats/${p}`, { settings });
  chatPair = (p: ChatPlatform) =>
    this.call<{ code: string; expiresAt: string }>("POST", `/api/chats/${p}/pair`);
  chatLinks = (p: ChatPlatform) =>
    this.call<{ userId: string; username: string | null; linkedAt: string }[]>(
      "GET",
      `/api/chats/${p}/links`,
    );
  /** One whole event of a conversation (p3.15.15): what followers were sent cut. */
  sessionEvent = (sessionId: string, seq: number) =>
    this.call<Event>("GET", `/api/sessions/${encodeURIComponent(sessionId)}/events/${seq}`);
  /** A picture the server left out of a conversation's history (p3.15.15), by its `ref`. */
  async sessionImage(sessionId: string, ref: string): Promise<Blob> {
    const r = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/images/${ref}`, {
      headers: { authorization: `Bearer ${this.token}` },
    });
    if (!r.ok) throw new ApiError(r.status, `HTTP ${r.status}`);
    return r.blob();
  }
  /** The app package to upload in Teams (G36.9), naming RedGiant's public host. */
  async teamsApp(host: string): Promise<Blob> {
    const r = await fetch(`/api/chats/teams/app.zip?host=${encodeURIComponent(host)}`, {
      headers: { authorization: `Bearer ${this.token}` },
    });
    if (!r.ok) throw new ApiError(r.status, `HTTP ${r.status}`);
    return r.blob();
  }
  chatUnlink = (p: ChatPlatform, userId: string) =>
    this.call("DELETE", `/api/chats/${p}/links/${encodeURIComponent(userId)}`);
  verify = () =>
    this.call<{ ok: boolean; checked?: number; seq?: number; reason?: string }>(
      "GET",
      "/api/log/verify",
    );
  list = (scope: string, path = ".") =>
    this.call<FileEntry[]>(
      "GET",
      `/api/files/list?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}`,
    );
  read = (scope: string, path: string) =>
    this.call<{
      path: string;
      encoding: "utf8" | "base64";
      content: string;
      size: number;
      modifiedAt: string;
    }>(
      "GET",
      `/api/files/content?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}`,
    );
  write = (
    scope: string,
    path: string,
    content: string,
    encoding: "utf8" | "base64" = "utf8",
    opts: {
      expectedModifiedAt?: string | null;
      ifExists?: "replace" | "keep-both" | "fail";
    } = {},
  ) =>
    this.call<{ path: string; modifiedAt: string }>("PUT", "/api/files/content", {
      scope,
      path,
      content,
      encoding,
      ...opts,
    });
  fileOp = (
    op:
      | { op: "mkdir" | "delete"; scope: string; path: string }
      | { op: "rename"; scope: string; path: string; to: string },
  ) => this.call("POST", "/api/files/op", op);
  /** The person's artifacts (3.5.9): every `artefatti/*.html` they see. */
  artifacts = () => this.call<ArtifactInfo[]>("GET", "/api/artifacts");
  /** Whether an artifact was imported and has not run yet (the Canvas: source and «Run»). */
  artifactState = (scope: string, path: string) =>
    this.call<{ pendingRun: boolean }>(
      "GET",
      `/api/artifacts/state?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}`,
    );
  /** The person grants an artifact a capability it declared (3.6), with `ask`'s cap. */
  artifactGrant = (scope: string, path: string, capability: string, capUsd?: number) =>
    this.call<ArtifactGrant[]>("POST", "/api/artifacts/grant", {
      scope,
      path,
      capability,
      ...(capUsd !== undefined && { capUsd }),
    });
  /** The person takes a capability back (3.6). */
  artifactRevoke = (scope: string, path: string, capability: string) =>
    this.call<ArtifactGrant[]>("POST", "/api/artifacts/revoke", { scope, path, capability });
  /** «Run» on an imported artifact: it opens as an app from now on. */
  artifactRun = (scope: string, path: string) =>
    this.call<{ pendingRun: false }>("POST", "/api/artifacts/run", { scope, path });
  /** An artifact as a `.rgartifact` (zip) or as its bare HTML. */
  async artifactExport(
    scope: string,
    path: string,
    as: "zip" | "html",
    data = false,
  ): Promise<Blob> {
    const r = await fetch(
      `/api/artifacts/export?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}&as=${as}${data ? "&data=1" : ""}`,
      { headers: { authorization: `Bearer ${this.token}` } },
    );
    if (!r.ok) {
      const data = (await r.json().catch(() => ({}))) as { error?: string; code?: string };
      throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`, data.code);
    }
    return r.blob();
  }
  /** A `.rgartifact` into a place's `artefatti/`: checked on the server, never run there. */
  async artifactImport(
    scope: string,
    file: Blob,
  ): Promise<{ path: string; name: string; dataIgnored: boolean; dataImported?: boolean }> {
    const r = await fetch(`/api/artifacts/import?scope=${encodeURIComponent(scope)}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.token}`,
        "content-type": "application/octet-stream",
      },
      body: file,
    });
    const data = (await r.json().catch(() => ({}))) as {
      error?: string;
      code?: string;
      path: string;
      name: string;
      dataIgnored: boolean;
      dataImported?: boolean;
    };
    if (!r.ok) throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`, data.code);
    return data;
  }
  /** Debug mode (2026-11-04): its state, the switch, deleting the logs. */
  debugState = () =>
    this.call<{ enabled: boolean; forced: boolean; bytes: number; files: number }>(
      "GET",
      "/api/debug",
    );
  setDebug = (enabled: boolean) =>
    this.call<{ enabled: boolean; forced: boolean; bytes: number; files: number }>(
      "PUT",
      "/api/debug",
      {
        enabled,
      },
    );
  clearDebugLogs = () =>
    this.call<{ enabled: boolean; forced: boolean; bytes: number; files: number }>(
      "DELETE",
      "/api/debug/logs",
    );
  /** Every log as one archive, to send to whoever helps. */
  async debugLogs(): Promise<{ blob: Blob; name: string }> {
    const r = await fetch("/api/debug/logs", {
      headers: { authorization: `Bearer ${this.token}` },
    });
    if (!r.ok) throw new ApiError(r.status, `HTTP ${r.status}`);
    const header = r.headers.get("content-disposition") ?? "";
    const name = header.match(/filename="([^"]+)"/)?.[1] ?? "rasgeth-logs.tar.gz";
    return { blob: await r.blob(), name };
  }
  /** A conversation as a Markdown file. */
  async exportSession(id: string): Promise<{ blob: Blob; name: string }> {
    const r = await fetch(`/api/sessions/${id}/export`, {
      headers: { authorization: `Bearer ${this.token}` },
    });
    if (!r.ok) throw new ApiError(r.status, `HTTP ${r.status}`);
    const header = r.headers.get("content-disposition") ?? "";
    const name = decodeURIComponent(
      header.match(/filename\*=UTF-8''([^;]+)/)?.[1] ?? "conversation.md",
    );
    return { blob: await r.blob(), name };
  }

  /** Who makes one kind of media (G25.3); null: nobody. */
  setupMedia = (kind: string, choice: { provider: string; model: string; voice?: string } | null) =>
    this.call("PUT", `/api/setup/media/${encodeURIComponent(kind)}`, { choice });
  /** «Use the model's own tool when it has one» (2026-11-19). */
  setupMediaNative = (on: boolean) => this.call("PUT", "/api/setup/media-native", { on });
  setupMediaKey = (provider: string, key: string | null) =>
    this.call("PUT", `/api/setup/media-keys/${encodeURIComponent(provider)}`, { key });
  mediaVoices = (provider: string) =>
    this.call<{ id: string; label: string }[]>(
      "GET",
      `/api/setup/media/voices?provider=${encodeURIComponent(provider)}`,
    );
  /** The person chose a variant of a board, or commented on one (G25.4). */
  answerVariants = (
    sessionId: string,
    a: { proposalId: string; variant: number | null; choice?: boolean; comment?: string },
  ) => this.call("POST", `/api/sessions/${encodeURIComponent(sessionId)}/variants`, a);
  /** A signed link to a board's pages: `<base><n>.html`. */
  boardLink = (sessionId: string, proposalId: string) =>
    this.call<{ base: string }>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/variants/${encodeURIComponent(proposalId)}/link`,
    );
  /** A signed link to show something in the canvas (G25.1). */
  canvasLink = (
    target:
      | { kind: "file"; scope: string; path: string }
      | { kind: "port"; agentId: string; port: number; path?: string | undefined },
  ) =>
    // `folder`: the path is a folder (its site), not a file (p3.5.1: `Makefile`, `hosts`).
    // `artifact`: an HTML file that runs as an artifact (3.5.9).
    this.call<{ url: string; folder?: boolean; artifact?: boolean }>(
      "POST",
      "/api/canvas/link",
      target,
    );
  /** A signed link to a widget of an answer (3.5.9). */
  widgetLink = (sessionId: string, seq: number, index: number) =>
    this.call<{ url: string }>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionId)}/widgets/${seq}/${index}/link`,
    );
  /** «Tienilo»: the widget becomes `artefatti/<name>.html` (3.5.9). */
  keepWidget = (sessionId: string, seq: number, index: number) =>
    this.call<{ scope: string; path: string }>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionId)}/widgets/${seq}/${index}/keep`,
    );
  /** «Fanne un progetto»: the artifact as index.html of a folder of its own (3.5.9). */
  artifactToProject = (scope: string, path: string, sessionId?: string) =>
    this.call<{ scope: string; path: string }>("POST", "/api/artifacts/project", {
      scope,
      path,
      ...(sessionId && { sessionId }),
    });
  /** Errors an artifact or a widget met in the page, for its agent (3.5.9). */
  artifactErrors = (body: {
    ref: import("@redgiant/protocol").ArtifactRef;
    sessionId?: string;
    errors: import("@redgiant/protocol").ArtifactError[];
    fresh?: boolean;
  }) => this.call<{ added: number }>("POST", "/api/artifacts/errors", body);
  /** A timeline's files for the page's playback (G41.5a): links, and the jobs started. */
  videoPrepare = (scope: string, path: string, extra?: string[]) =>
    this.call<import("@redgiant/protocol").VideoPrepared>("POST", "/api/editor/video/prepare", {
      scope,
      path,
      ...(extra?.length && { extra }),
    });
  /** The exact preview of frames [from, to) of a timeline, made by ffmpeg: a job to follow. */
  videoExact = (scope: string, path: string, from: number, to: number) =>
    this.call<{ job: Job }>("POST", "/api/editor/video/exact", { scope, path, from, to });
  /** A finished exact preview's link (plays with ranges). */
  /** The subtitles from what the timeline plays (G41.5c): `captions`, or the jobs analysing. */
  videoCaptions = (scope: string, path: string) =>
    this.call<{
      jobs: string[];
      silent: string[];
      captions?: {
        start: number;
        end: number;
        text: string;
        words: import("@redgiant/protocol").VideoCaptionWord[];
      }[];
    }>("POST", "/api/editor/video/captions", { scope, path });
  /** G41.6: the video made on this machine, a job `video_render` (its result: the MP4's path). */
  videoRender = (scope: string, path: string, ask: import("@redgiant/protocol").VideoRenderAsk) =>
    this.call<{ job: Job }>("POST", "/api/editor/video/render", { scope, path, ...ask });
  /**
   * G41.6b: the timeline for another editor, saved beside it: `resolve` (FCP7 XML for DaVinci
   * Resolve, as montatore writes it) or `otio`; `mediaRoot` the folder of the originals on the
   * computer with Resolve (empty: this machine).
   */
  /** 3.10: the music's beats of a timeline's audio clip (else the music's), in frames. */
  videoBeats = (scope: string, path: string, clip?: string) =>
    this.call<{ clip: string; bpm: number; frames: number[] }>("POST", "/api/editor/video/beats", {
      scope,
      path,
      ...(clip && { clip }),
    });
  videoExport = (
    scope: string,
    path: string,
    format: import("@redgiant/protocol").VideoExportFormat,
    mediaRoot?: string,
  ) =>
    this.call<{ result: import("@redgiant/protocol").VideoExportResult }>(
      "POST",
      "/api/editor/video/export",
      { scope, path, format, ...(mediaRoot && { mediaRoot }) },
    );
  /** G41.7: where a render can go, and the project's choice (unset: not asked yet). */
  videoMachines = (scope: string) =>
    this.call<{ machines: import("@redgiant/protocol").RenderMachine[]; chosen?: string }>(
      "GET",
      `/api/editor/video/machines?scope=${encodeURIComponent(scope)}`,
    );
  /** A5: a timeline's named versions, the newest first. */
  videoVersions = (scope: string, path: string) =>
    this.call<{ versions: import("@redgiant/protocol").VideoVersionEntry[] }>(
      "POST",
      "/api/editor/video/versions",
      { scope, path },
    );
  videoVersionSave = (scope: string, path: string, name: string) =>
    this.call<{ version: import("@redgiant/protocol").VideoVersionEntry }>(
      "POST",
      "/api/editor/video/versions/save",
      { scope, path, name },
    );
  videoVersionRead = (scope: string, path: string, version: string) =>
    this.call<{ doc: import("@redgiant/protocol").RgVideo }>(
      "POST",
      "/api/editor/video/versions/read",
      { scope, path, version },
    );
  videoExactLink = (id: string) =>
    this.call<{ url: string }>("GET", `/api/editor/video/exact/${encodeURIComponent(id)}`);
  /** When what the canvas shows last changed (ms). */
  canvasVersion = (scope: string, path: string, fileOnly = false) =>
    this.call<{ version: number }>(
      "GET",
      `/api/canvas/version?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}${fileOnly ? "&only=file" : ""}`,
    );

  /** What a file is and what it can become (G34.3): the converter's report. */
  fileReport = (scope: string, path: string) =>
    this.call<FileReport>(
      "GET",
      `/api/files/convert?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}`,
    );
  // ---- The knowledge (G36): what the «Knowledge» page (G36.5) uses ----
  knowledgeStatus = () => this.call<KnowledgeStatus>("GET", "/api/knowledge");
  knowledgeSearch = (input: KnowledgeSearchInput) =>
    this.call<KnowledgeSearchResult>("POST", "/api/knowledge/search", input);
  /** Where a citation opens: a file at its page or line, a web page, a mail's text, a conversation. */
  knowledgeOpen = (chunkId: string) =>
    this.call<KnowledgeOpenTarget>("GET", `/api/knowledge/open/${encodeURIComponent(chunkId)}`);
  /** The models and OCR languages one can choose (G36.5), and which are here already. */
  knowledgeModels = () => this.call<KnowledgeModels>("GET", "/api/knowledge/models");
  setKnowledgeSettings = (
    s: Partial<
      Pick<KnowledgeSettings, "embedding" | "rerank" | "threads" | "ocr" | "backupVectors">
    >,
  ) => this.call<KnowledgeSettings>("PUT", "/api/knowledge/settings", s);
  downloadKnowledgeModel = (role: "embed" | "rerank", id: string, gpu = false) =>
    this.call<{ ok: true }>("POST", "/api/knowledge/models/download", { role, id, gpu });
  downloadOcr = (languages: string[], engine: "simple" | "model" = "simple") =>
    this.call<{ ok: true }>("POST", "/api/knowledge/ocr/download", { languages, engine });
  rebuildKnowledge = () => this.call<{ ok: true }>("POST", "/api/knowledge/rebuild");
  pauseKnowledge = (paused: boolean) =>
    this.call<{ ok: true }>("POST", "/api/knowledge/pause", { paused });
  knowledgeDisk = () => this.call<KnowledgeDisk>("GET", "/api/knowledge/disk");
  knowledgeMailboxes = () =>
    this.call<{ mailboxes: { id: string; name: string }[] }>("GET", "/api/knowledge/mailboxes");
  knowledgeCollections = () =>
    this.call<{ collections: KnowledgeCollection[] }>("GET", "/api/knowledge/collections");
  createKnowledgeCollection = (c: KnowledgeCollectionInput) =>
    this.call<KnowledgeCollection>("POST", "/api/knowledge/collections", c);
  updateKnowledgeCollection = (id: string, c: Partial<KnowledgeCollectionInput>) =>
    this.call<KnowledgeCollection>(
      "PUT",
      `/api/knowledge/collections/${encodeURIComponent(id)}`,
      c,
    );
  // ---- The collection's wiki (3.14.0) ----
  private wikiUrl = (id: string, rest = "") =>
    `/api/knowledge/collections/${encodeURIComponent(id)}/wiki${rest}`;
  wikiStatus = (id: string) => this.call<WikiStatus>("GET", this.wikiUrl(id));
  wikiPages = (id: string) =>
    this.call<{ pages: WikiPageView[] }>("GET", this.wikiUrl(id, "/pages"));
  wikiPage = (id: string, slug: string) =>
    this.call<WikiPageFull>("GET", this.wikiUrl(id, `/pages/${encodeURIComponent(slug)}`));
  wikiEditPage = (
    id: string,
    slug: string,
    page: { title?: string; summary?: string; body: string },
  ) => this.call<WikiPageFull>("PUT", this.wikiUrl(id, `/pages/${encodeURIComponent(slug)}`), page);
  wikiHistory = (id: string, slug?: string) =>
    this.call<{ history: WikiHistoryEntry[] }>(
      "GET",
      this.wikiUrl(id, `/history${slug ? `?slug=${encodeURIComponent(slug)}` : ""}`),
    );
  wikiUndo = (id: string, seq: number) =>
    this.call<{ ok: true }>("POST", this.wikiUrl(id, "/undo"), { seq });
  wikiProposals = (id: string) =>
    this.call<{ proposals: WikiProposalView[] }>("GET", this.wikiUrl(id, "/proposals"));
  wikiDecide = (id: string, proposal: string, decision: "approved" | "rejected") =>
    this.call<{ ok: true }>(
      "POST",
      this.wikiUrl(id, `/proposals/${encodeURIComponent(proposal)}`),
      {
        decision,
      },
    );
  wikiReports = (id: string) =>
    this.call<{ reports: WikiReportView[] }>("GET", this.wikiUrl(id, "/reports"));
  wikiSchema = (id: string) => this.call<{ text: string }>("GET", this.wikiUrl(id, "/schema"));
  setWikiSchema = (id: string, text: string) =>
    this.call<{ text: string }>("PUT", this.wikiUrl(id, "/schema"), { text });
  wikiGenerated = (id: string) =>
    this.call<{ index: string; log: string }>("GET", this.wikiUrl(id, "/generated"));
  wikiRun = (id: string) => this.call<{ queued: number }>("POST", this.wikiUrl(id, "/run"));
  wikiLint = (id: string) => this.call<{ ok: true }>("POST", this.wikiUrl(id, "/lint"));
  removeKnowledgeCollection = (id: string) =>
    this.call<{ ok: true }>("DELETE", `/api/knowledge/collections/${encodeURIComponent(id)}`);
  knowledgeSources = (id: string) =>
    this.call<{ sources: KnowledgeSource[] }>(
      "GET",
      `/api/knowledge/collections/${encodeURIComponent(id)}/sources`,
    );
  addKnowledgeSource = (id: string, source: KnowledgeSourceInput) =>
    this.call<KnowledgeSource>(
      "POST",
      `/api/knowledge/collections/${encodeURIComponent(id)}/sources`,
      source,
    );
  removeKnowledgeSource = (id: string, source: string) =>
    this.call<{ ok: true }>(
      "DELETE",
      `/api/knowledge/collections/${encodeURIComponent(id)}/sources/${encodeURIComponent(source)}`,
    );
  rescanKnowledge = (id: string, source?: string) =>
    this.call<{ ok: true }>(
      "POST",
      `/api/knowledge/collections/${encodeURIComponent(id)}/rescan`,
      source ? { source } : {},
    );
  knowledgeDocuments = (id: string, state?: KnowledgeDocument["state"], limit = 200) =>
    this.call<{ documents: KnowledgeDocument[] }>(
      "GET",
      `/api/knowledge/collections/${encodeURIComponent(id)}/documents?limit=${limit}${state ? `&state=${state}` : ""}`,
    );
  /** One agent's collections (its window's Knowledge tab, G36.5). */
  agentKnowledge = (agentId: string) =>
    this.call<{ collections: KnowledgeAgentCollection[] }>(
      "GET",
      `/api/knowledge/agents/${encodeURIComponent(agentId)}`,
    );
  setAgentKnowledge = (agentId: string, collection: string, pick: "on" | "off" | null) =>
    this.call<{ collections: KnowledgeAgentCollection[] }>(
      "PUT",
      `/api/knowledge/agents/${encodeURIComponent(agentId)}`,
      { collection, pick },
    );
  /** Converts a file into open formats beside it: a job to follow (G34.3). */
  convertFile = (scope: string, path: string, to?: string[]) =>
    this.call<Job>("POST", "/api/files/convert", { scope, path, ...(to && { to }) });
  /** The formats the converter knows and its outside programs (here, can come down). */
  fileFormats = () =>
    this.call<{ programs: { id: string; name: string; here: boolean; canDownload: boolean }[] }>(
      "GET",
      "/api/files/formats",
    );
  /** Opens a file no free program reads in the closed app on this computer (Affinity, InDesign). */
  openWith = (scope: string, path: string) =>
    this.call<{ opened: boolean; app: string }>("POST", "/api/files/open-with", { scope, path });
  /** The paged preview of an office file (LibreOffice): ready now, or a job to follow. */
  startFilePreview = (scope: string, path: string) =>
    this.call<{ ready: boolean; job?: Job }>("POST", "/api/files/preview", { scope, path });
  /** The paged preview as a PDF, once ready. */
  async filePreview(scope: string, path: string): Promise<Blob> {
    const r = await fetch(
      `/api/files/preview?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}`,
      { headers: { authorization: `Bearer ${this.token}` } },
    );
    if (!r.ok) throw new ApiError(r.status, `HTTP ${r.status}`);
    return r.blob();
  }

  /** What saving a sheet needs, and the closed original an open copy came from (G37.3). */
  sheetInfo = (scope: string, path: string) =>
    this.call<{
      libreoffice: boolean;
      canDownload: boolean;
      original?: string;
      noReexport?: boolean;
    }>(
      "GET",
      `/api/files/sheet-info?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}`,
    );
  /** A sheet in another format made by LibreOffice («Esporta come…», G37.3). */
  async sheetExport(scope: string, path: string, to: string): Promise<Blob> {
    const r = await fetch(
      `/api/files/sheet-export?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}&to=${encodeURIComponent(to)}`,
      { headers: { authorization: `Bearer ${this.token}` } },
    );
    if (!r.ok) {
      const body = (await r.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(r.status, body.error ?? `HTTP ${r.status}`);
    }
    return r.blob();
  }

  // ---- documents and presentations in the editor (G37.4) ----
  /** Whether the full editor (ZetaOffice) is here, and what it weighs the first time. */
  officeState = () =>
    this.call<import("@redgiant/protocol").OfficeEngineState>("GET", "/api/editor/office");
  /** Its download on the server, as a job with the bar. */
  officePrepare = () =>
    this.call<{ ready: boolean; job?: string }>("POST", "/api/editor/office/prepare");
  private async bytes(method: string, path: string, body?: BodyInit): Promise<Uint8Array> {
    const r = await fetch(path, {
      method,
      headers: { authorization: `Bearer ${this.token}` },
      ...(body !== undefined && { body }),
    });
    if (!r.ok) {
      const data = (await r.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`);
    }
    return new Uint8Array(await r.arrayBuffer());
  }
  /** The bytes a document opens from (the file, or a page's saved one). */
  officeFile = (scope: string, path: string, hash: string) =>
    this.bytes(
      "GET",
      `/api/editor/office/file?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}&hash=${hash}`,
    );
  /** A picture an action puts in a document. */
  officeBlob = (hash: string) => this.bytes("GET", `/api/editor/blobs/${hash}`);
  /** The file the page's editor saved: kept, and the items it changed since `base`. */
  async officeUpload(scope: string, path: string, base: number, bytes: Uint8Array) {
    const r = await fetch(
      `/api/editor/office/upload?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}&base=${base}`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${this.token}` },
        body: bytes as BodyInit,
      },
    );
    const data = (await r.json().catch(() => ({}))) as {
      error?: string;
      blob: string;
      size: number;
      hunks: import("@redgiant/protocol").OfficeHunk[];
    };
    if (!r.ok) throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`);
    return data;
  }
  /** The person's find and replace, applied by LibreOffice on the server. */
  officeReplace = (b: { scope: string; path: string; find: string; text: string; all: boolean }) =>
    this.call<{ revision: number }>("POST", "/api/editor/office/replace", b);
  /** The open copy of a DOCX/PPTX (made with its bar when missing). */
  officeCopy = (scope: string, path: string) =>
    this.call<{ path: string; job?: string }>("POST", "/api/editor/office/copy", { scope, path });
  /** An original's open copy, if it exists, and whether it is older than the original (p3.5.12). */
  editorCopy = (scope: string, path: string) =>
    this.call<{ copy: string | null; stale?: boolean }>(
      "GET",
      `/api/editor/copy?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}`,
    );
  /** «Rifai la copia»: the open copy made again from its original, as a job (p3.5.12). */
  remakeCopy = (scope: string, path: string) =>
    this.call<{ job: string }>("POST", "/api/editor/copy/remake", { scope, path });
  /** «Esporta come…»: the document in another format. */
  async officeExport(scope: string, path: string, to: string): Promise<Blob> {
    const r = await fetch("/api/editor/office/export", {
      method: "POST",
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      body: JSON.stringify({ scope, path, to }),
    });
    if (!r.ok) {
      const data = (await r.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`);
    }
    return r.blob();
  }

  // ---- drawings in the editor (G37.6) ----
  /** Inkscape on this computer, how a PDF would be made, and the AI/EPS a copy came from. */
  svgInfo = (scope: string, path: string) =>
    this.call<{
      inkscape: boolean;
      pdf: "inkscape" | "libreoffice" | "download" | "missing";
      original?: string;
    }>(
      "GET",
      `/api/editor/svg/info?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}`,
    );
  /** «Apri in Inkscape»: the drawing as last saved, in the Inkscape installed here. */
  openInInkscape = (scope: string, path: string) =>
    this.call<{ opened: boolean }>("POST", "/api/editor/svg/inkscape", { scope, path });
  /** «Esporta come PDF» (SVG and PNG are made in the page). */
  async svgExport(scope: string, path: string, to: "pdf"): Promise<Blob> {
    const r = await fetch("/api/editor/svg/export", {
      method: "POST",
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      body: JSON.stringify({ scope, path, to }),
    });
    if (!r.ok) {
      const data = (await r.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`);
    }
    return r.blob();
  }
  // ---- layered pictures in the editor (G37.5) ----
  /** Krita on this computer, the PSD an .ora copy came from, a PNG's layers copy. */
  imageInfo = (scope: string, path: string) =>
    this.call<{ krita: boolean; original?: string; layers?: string }>(
      "GET",
      `/api/editor/image/info?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}`,
    );
  /** A blob of the host (a layer's or a tile's PNG). */
  imageBlobBytes = (hash: string) => this.bytes("GET", `/api/editor/blobs/${hash}`);
  /** A font file text layers are drawn with (p3.5.8, the server's own). */
  imageFont = (file: string) => this.bytes("GET", `/api/editor/fonts/${encodeURIComponent(file)}`);
  /** Pixels the page made (a tile, a layer) kept as a blob: its hash. */
  async imageBlob(scope: string, path: string, png: Blob): Promise<string> {
    const r = await fetch(
      `/api/editor/image/blob?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}`,
      { method: "POST", headers: { authorization: `Bearer ${this.token}` }, body: png },
    );
    const data = (await r.json().catch(() => ({}))) as { error?: string; blob: string };
    if (!r.ok) throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`);
    return data.blob;
  }
  /** «Esporta come» OpenRaster or Photoshop (PNG, JPEG and WebP are made in the page). */
  async imageExport(scope: string, path: string, to: "ora" | "psd"): Promise<Blob> {
    const r = await fetch("/api/editor/image/export", {
      method: "POST",
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      body: JSON.stringify({ scope, path, to }),
    });
    if (!r.ok) {
      const data = (await r.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`);
    }
    return r.blob();
  }
  /** «Apri in Krita»: the picture as last saved, in the Krita installed here. */
  openInKrita = (scope: string, path: string) =>
    this.call<{ opened: boolean }>("POST", "/api/editor/image/krita", { scope, path });

  // ---- 3D models in the editor (G37.7) ----
  /** Blender on this computer, and the 3D file a GLB copy came from. */
  modelInfo = (scope: string, path: string) =>
    this.call<{ blender: boolean; original?: string }>(
      "GET",
      `/api/editor/model/info?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}`,
    );
  /** The GLB copy of an OBJ/STL/PLY/FBX…: made now, or `convert` (the converter's job, Blender). */
  modelCopy = (scope: string, path: string) =>
    this.call<{ path: string; convert?: boolean; by?: string }>("POST", "/api/editor/model/copy", {
      scope,
      path,
    });
  /** «Apri in Blender»: the model, as last saved, in the Blender installed here. */
  openInBlender = (scope: string, path: string) =>
    this.call<{ opened: boolean }>("POST", "/api/editor/model/blender", { scope, path });
  // ---- Godot (G41.10) ----
  /** Godot on this computer (for the Extensions page). */
  godotStatus = () => this.call<GodotStatus>("GET", "/api/godot/status");
  /** The same for a project's `project.godot`, with what it asks for. */
  godotInfo = (scope: string, path: string) =>
    this.call<GodotInfo>(
      "GET",
      `/api/godot/info?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}`,
    );
  /** Godot downloaded now, as a job with its bar. */
  godotInstall = () => this.call<Job>("POST", "/api/godot/install", {});
  /**
   * «Prova il gioco»: the web export as a job (its result `{path}` is the page to open), or
   * `needs: "templates"` until the person said yes to the 1.3 GB of export templates.
   */
  godotPreview = (scope: string, path: string, templates = false) =>
    this.call<Job | { needs: "templates"; size: string }>("POST", "/api/godot/preview", {
      scope,
      path,
      ...(templates && { templates: true }),
    });
  /** «Apri in Godot»: the editor, on the computer where the server runs and has a screen. */
  openInGodot = (scope: string, path: string) =>
    this.call<{ opened: boolean }>("POST", "/api/godot/open", { scope, path });
  // ---- The other programs as cards (Blender, LibreOffice, ffmpeg, Scribus) ----
  programs = () => this.call<ProgramInfo[]>("GET", "/api/programs");
  /** The program downloaded now, as a job with its bar. */
  installProgram = (id: ProgramInfo["id"]) =>
    this.call<Job>("POST", `/api/programs/${encodeURIComponent(id)}/install`, {});
  // ---- Pixel sprites (G41.11) ----
  /** Pixelorama and Aseprite on this computer. */
  pixelStatus = () => this.call<PixelStatus>("GET", "/api/pixel/status");
  // ---- The local 3D engine (G41.14) ----
  triposrStatus = () => this.call<TriposrStatus>("GET", "/api/triposr/status");
  /** TripoSR downloaded now, as a job with its bar. */
  triposrInstall = () => this.call<Job>("POST", "/api/triposr/install", {});
  /** Pixelorama downloaded now, as a job with its bar. */
  pixelInstall = () => this.call<Job>("POST", "/api/pixel/install", {});
  /** The spritesheet PNG of a `.pxo` / `.aseprite` / `.ase` file, made by the program's command line. */
  async pixelPreview(scope: string, path: string): Promise<Blob> {
    const r = await fetch(
      `/api/pixel/preview?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}`,
      { headers: { authorization: `Bearer ${this.token}` } },
    );
    if (!r.ok) {
      const data = (await r.json().catch(() => ({}))) as { error?: string; code?: string };
      throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`, data.code);
    }
    return r.blob();
  }
  /** One PNG per frame, saved beside the file. */
  pixelFrames = (scope: string, path: string) =>
    this.call<{ folder: string; files: string[] }>("POST", "/api/pixel/frames", { scope, path });
  /** The frames packed for Godot: atlas PNG, JSON and `SpriteFrames` `.tres`. */
  pixelAtlas = (scope: string, path: string) =>
    this.call<PixelAtlas>("POST", "/api/pixel/atlas", { scope, path });
  /** «Apri in Pixelorama»: the file in the editor, on the computer where the server runs. */
  openInPixel = (scope: string, path: string) =>
    this.call<{ opened: boolean; program: "pixelorama" | "aseprite" }>("POST", "/api/pixel/open", {
      scope,
      path,
    });
  // ---- PDFs in the editor (G37.8) ----
  /** The PDF at its head revision (what the page shows). */
  pdfFile = (scope: string, path: string) =>
    this.bytes(
      "GET",
      `/api/editor/pdf/file?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}`,
    );
  /** Its pages, annotations and fields at the head, and the head's revision. */
  pdfOutline = (scope: string, path: string) =>
    this.call<{ revision: number; outline: import("@redgiant/protocol").PdfOutline }>(
      "GET",
      `/api/editor/pdf/outline?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}`,
    );
  /** A picture the person puts on a page (a stamp, a signature): kept apart, cited by hash. */
  async pdfBlob(scope: string, path: string, bytes: Uint8Array) {
    const r = await fetch(
      `/api/editor/pdf/blob?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${this.token}` },
        body: bytes as BodyInit,
      },
    );
    const data = (await r.json().catch(() => ({}))) as {
      error?: string;
      blob: string;
      mime: "image/png" | "image/jpeg";
    };
    if (!r.ok) throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`);
    return data;
  }
  /** The person's redaction: checked on the written file, then applied. */
  pdfRedact = (b: {
    scope: string;
    path: string;
    page: number;
    rects: [number, number, number, number][];
  }) => this.call<{ revision: number }>("POST", "/api/editor/pdf/redact", b);
  /** The versions kept before the file was written anew (pages taken out or moved, redactions). */
  pdfVersions = (scope: string, path: string) =>
    this.call<{ versions: { name: string; size: number; at: string }[] }>(
      "GET",
      `/api/editor/pdf/versions?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}`,
    );
  pdfVersion = (scope: string, path: string, name: string) =>
    this.bytes(
      "GET",
      `/api/editor/pdf/version?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}&name=${encodeURIComponent(name)}`,
    );

  /** A web search service tried before it is saved: how many results, the first's title. */
  trySearch = (c: { provider: SearchProviderId; url?: string; key?: string }) =>
    this.call<{ results: number; first?: string }>("POST", "/api/setup/search/try", c);
  /** The models to another SSD (Windows): a job for the engine's folder; the distribution restarts RedGiant. */
  moveModels = (drive: string, kind: "models" = "models", folder?: string) =>
    this.call<Job>("POST", "/api/setup/models-disk", { drive, kind, ...(folder && { folder }) });
  /** Looks for a newer RedGiant (on Windows RedGiant.exe asks on the desktop). */
  checkUpdates = () =>
    this.call<{ state: "available" | "latest" | "unreachable" | "manual"; version?: string }>(
      "POST",
      "/api/update/check",
    );
  /** Mandatory and breaking updates (G36.19): the last look, a look now, the window's buttons. */
  updateStatus = () => this.call<UpdateStatus>("GET", "/api/update/status");
  updateLook = () => this.call<UpdateStatus>("POST", "/api/update/look");
  updateAct = (action: "update" | "quit" | "uninstall") =>
    this.call<{ ok: true }>("POST", "/api/update/act", { action });
  /** A full backup into Documents (or the data volume), read back to the end. */
  safetyBackup = (keychainPassphrase?: string) =>
    this.call<Job>("POST", "/api/update/safety-backup", {
      ...(keychainPassphrase && { keychainPassphrase }),
    });
  /** The backups a breaking update left in that folder, for the wizard. */
  foundBackups = () => this.call<FoundBackup[]>("GET", "/api/backup/found");
  restoreFound = (id: string, keychainPassphrase?: string) =>
    this.call<Job>("POST", "/api/backup/found/import", {
      id,
      ...(keychainPassphrase && { keychainPassphrase }),
    });
  /** RedGiant's own search engine (SearXNG). */
  startSearch = () => this.call<Job>("POST", "/api/setup/searxng");
  stopSearch = () => this.call("DELETE", "/api/setup/searxng");
  /** Backup (2026-11-03): made on the server as a job, then downloaded with its progress. */
  /** With a passphrase, the keychain goes in sealed (G33.4). */
  exportBackup = (keychainPassphrase?: string) =>
    this.call<Job>(
      "POST",
      "/api/backup/export",
      keychainPassphrase ? { keychainPassphrase } : undefined,
    );
  importBackup = (b: {
    id: string;
    godName?: string;
    demigodName?: string;
    keychainPassphrase?: string;
  }) => this.call<Job>("POST", "/api/backup/import", b);
  async downloadBackup(
    name: string,
    progress: (done: number, total: number) => void,
  ): Promise<Blob> {
    const r = await fetch(`/api/backup/file/${encodeURIComponent(name)}`, {
      headers: { authorization: `Bearer ${this.token}` },
    });
    if (!r.ok || !r.body) throw new ApiError(r.status, `HTTP ${r.status}`);
    const total = Number(r.headers.get("content-length") ?? 0);
    const parts: BlobPart[] = [];
    let done = 0;
    const reader = r.body.getReader();
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      parts.push(value);
      done += value.length;
      progress(done, total);
    }
    return new Blob(parts, { type: "application/octet-stream" });
  }
  /** A backup file sent up with its progress (fetch cannot tell an upload's), then what it holds. */
  uploadBackup(
    file: Blob,
    progress: (done: number, total: number) => void,
  ): Promise<{ id: string; preview: BackupPreview }> {
    return new Promise((ok, ko) => {
      const x = new XMLHttpRequest();
      x.open("POST", "/api/backup/upload");
      x.setRequestHeader("authorization", `Bearer ${this.token}`);
      x.setRequestHeader("content-type", "application/octet-stream");
      x.upload.onprogress = (e) => progress(e.loaded, e.total || file.size);
      x.onerror = () => ko(new ApiError(0, "Network error"));
      x.onload = () => {
        let data: { error?: string } = {};
        try {
          data = JSON.parse(x.responseText) as { error?: string };
        } catch {}
        if (x.status >= 200 && x.status < 300) ok(data as { id: string; preview: BackupPreview });
        else ko(new ApiError(x.status, data.error ?? `HTTP ${x.status}`));
      };
      x.send(file);
    });
  }

  /** A product card's picture (G40.16), downloaded by the server: the page never calls the shop. */
  async productImage(id: string): Promise<Blob> {
    const r = await fetch(`/api/products/images/${encodeURIComponent(id)}`, {
      headers: { authorization: `Bearer ${this.token}` },
    });
    if (!r.ok) throw new ApiError(r.status, `HTTP ${r.status}`);
    return r.blob();
  }

  async download(scope: string, path: string): Promise<Blob> {
    const r = await fetch(
      `/api/files/raw?scope=${encodeURIComponent(scope)}&path=${encodeURIComponent(path)}`,
      {
        headers: { authorization: `Bearer ${this.token}` },
      },
    );
    if (!r.ok) throw new ApiError(r.status, `HTTP ${r.status}`);
    return r.blob();
  }
}

export const wsUrl = (path: string) =>
  `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}${path}`;

/**
 * A page whose server came back as another version (3.5.3, an update) loads again, so it runs
 * the new page. `seen` is the version of the first welcome (undefined before it); a server that
 * says no version (an older one) never makes the page reload.
 */
export function versionChanged(
  seen: string | null | undefined,
  now: string | null | undefined,
): boolean {
  return seen !== undefined && now !== undefined && now !== seen;
}

/**
 * The longest wait between two reconnections: 5 s for a RedGiant on this computer (the desktop
 * launchers: after an update the page comes back within seconds, and the launcher opens no
 * other), 30 s elsewhere.
 */
export function reconnectCap(hostname: string): number {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]"
    ? 5_000
    : 30_000;
}

/** How often the page asks whether the server is there (p3.5.4), and how long it waits. */
export const PING_EVERY = 15_000;
export const PONG_WITHIN = 10_000;
/**
 * The wait for a pong while a conversation's history or an older page is on its way (p3.15.15):
 * on a slow link the pong queues behind the frame, and dropping the connection would only ask for
 * the same frame again.
 */
export const PONG_WITHIN_HISTORY = 60_000;
const PING = JSON.stringify({ type: "ping" });

/**
 * The live channel, with automatic reconnection (1 s … 30 s, 5 s on this computer) and a queue
 * for messages sent while offline. After a reconnection followed sessions are followed again
 * from the last event the page has (`afterSeq`; the server sends their state again); a server
 * back as another version reloads the page.
 *
 * A heartbeat (p3.5.4, a page left with stale spinners on Windows): every `PING_EVERY` a `ping`;
 * with nothing at all from the server within `PONG_WITHIN` the connection counts as dead even if
 * the browser still calls it open: it is dropped and opened again. A «Stop» sent on a connection
 * not yet confirmed alive goes again after the reconnection.
 */
export class Live {
  private ws: WebSocket | undefined;
  private queue: ClientMessage[] = [];
  private delay = 1000;
  private closed = false;
  /**
   * How many parts of the page follow each conversation (p3.5.4): its tab, a sub-agent's tab and
   * the row of tabs above it may follow the same one. The server keeps one follow per connection,
   * so it hears only the first follow and the last unfollow; before, any part letting go stopped
   * the conversation for all of them (an orchestrator's tab looked at and left, then nothing).
   */
  private readonly followed = new Map<string, number>();
  /**
   * The last event seen of each conversation, kept after unfollowing: the page keeps what it
   * has, so following again (or after a reconnection) asks only for what came after.
   */
  private readonly seen = new Map<string, number>();
  private readonly docs = new Map<string, ClientMessage>();
  /** Conversations whose history (or older page) was asked for on this connection and not yet read. */
  private readonly awaiting = new Set<string>();
  /** Stops sent since the server last said anything: sent again if the connection was dead. */
  private unconfirmed: ClientMessage[] = [];
  private version: string | null | undefined;
  private readonly cap = reconnectCap(location.hostname);
  private beat: ReturnType<typeof setInterval> | undefined;
  private deadline: ReturnType<typeof setTimeout> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private readonly onVisible = () => {
    if (document.visibilityState === "visible") this.ping();
  };

  constructor(
    private readonly token: string,
    private readonly onMessage: (m: ServerMessage) => void,
    private readonly onStatus: (s: "online" | "offline" | "connecting") => void,
    private readonly onNewVersion: () => void = () => location.reload(),
  ) {
    // Back on a page that was hidden (or frozen): check at once that the server still hears it.
    document.addEventListener("visibilitychange", this.onVisible);
    this.connect();
  }

  private connect() {
    this.retry = undefined;
    this.onStatus("connecting");
    const ws = new WebSocket(wsUrl("/ws"));
    this.ws = ws;
    ws.onopen = () =>
      ws.send(
        JSON.stringify({
          type: "hello",
          protocolVersion: PROTOCOL_VERSION,
          token: this.token,
          reloads: true,
        }),
      );
    ws.onmessage = (e) => {
      // Anything from the server says the connection is alive.
      this.alive();
      const m = JSON.parse(String(e.data)) as ServerMessage;
      if (m.type === "pong") return;
      if (m.type === "event" && this.followed.has(m.sessionId))
        this.seen.set(m.sessionId, Math.max(this.seen.get(m.sessionId) ?? -1, m.event.seq));
      if (m.type === "session.history") this.awaiting.delete(m.sessionId);
      if (m.type === "session.history" && this.followed.has(m.sessionId) && m.events.length > 0)
        this.seen.set(m.sessionId, Math.max(this.seen.get(m.sessionId) ?? -1, m.lastSeq));
      if (m.type === "welcome") {
        if (versionChanged(this.version, m.version)) {
          this.closed = true;
          ws.close();
          this.onNewVersion();
          return;
        }
        if (this.version === undefined) this.version = m.version;
        this.delay = 1000;
        this.onStatus("online");
        for (const s of this.followed.keys()) {
          const afterSeq = this.seen.get(s);
          this.awaiting.add(s);
          ws.send(
            JSON.stringify({
              type: "session.follow",
              sessionId: s,
              history: true,
              ...(afterSeq !== undefined && { afterSeq }),
            }),
          );
        }
        for (const d of this.docs.values()) ws.send(JSON.stringify(d));
        for (const q of this.queue.splice(0)) ws.send(JSON.stringify(q));
        this.startBeat();
      }
      this.onMessage(m);
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.stopBeat();
      this.awaiting.clear();
      this.onStatus("offline");
      if (this.closed || e.code === 4003) return;
      this.later();
    };
  }

  /** Opens the connection again after the current delay, which grows up to the cap. */
  private later() {
    if (this.retry || this.closed) return;
    this.retry = setTimeout(() => this.connect(), this.delay);
    this.delay = Math.min(this.delay * 2, this.cap);
  }

  private startBeat() {
    this.stopBeat();
    this.beat = setInterval(() => this.ping(), PING_EVERY);
  }

  private stopBeat() {
    clearInterval(this.beat);
    this.beat = undefined;
    clearTimeout(this.deadline);
    this.deadline = undefined;
  }

  /** Asks the server whether it is there; silence within `PONG_WITHIN` drops the connection. */
  private ping() {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || this.closed) return;
    try {
      ws.send(PING);
    } catch {}
    this.deadline ??= setTimeout(
      () => this.drop(ws),
      this.awaiting.size > 0 ? PONG_WITHIN_HISTORY : PONG_WITHIN,
    );
  }

  /** A history or page was asked for: a pong may come late behind it, so the wait grows. */
  private awaitHistory(ws: WebSocket, sessionId: string) {
    this.awaiting.add(sessionId);
    if (!this.deadline) return;
    clearTimeout(this.deadline);
    this.deadline = setTimeout(() => this.drop(ws), PONG_WITHIN_HISTORY);
  }

  private alive() {
    clearTimeout(this.deadline);
    this.deadline = undefined;
    this.unconfirmed = [];
  }

  /** A connection that stopped answering: let go of it (without waiting for the browser). */
  private drop(ws: WebSocket) {
    if (this.ws !== ws) return;
    this.stopBeat();
    ws.onclose = null;
    ws.onmessage = null;
    try {
      ws.close();
    } catch {}
    this.ws = undefined;
    this.awaiting.clear();
    // What may never have arrived goes again once the connection is back.
    this.queue.unshift(...this.unconfirmed.splice(0));
    this.onStatus("offline");
    this.later();
  }

  /** True when the connection is open and has answered lately. */
  get online(): boolean {
    return this.ws?.readyState === WebSocket.OPEN && this.deadline === undefined;
  }

  send(m: ClientMessage): void {
    if (m.type === "session.follow" || m.type === "session.unfollow") {
      this.follow(m);
      return;
    }
    // Files open in the editor (G37.1) are opened again after a reconnection.
    if (m.type === "doc.open") this.docs.set(`${m.file.scope}\u0000${m.file.path}`, m);
    if (m.type === "doc.close") this.docs.delete(`${m.file.scope}\u0000${m.file.path}`);
    if (this.ws?.readyState === WebSocket.OPEN) {
      if (m.type === "session.page") this.awaitHistory(this.ws, m.sessionId);
      this.ws.send(JSON.stringify(m));
      // A stop must not be lost on a dead connection: kept until the server says anything,
      // and the server is asked at once.
      if (m.type === "session.interrupt") {
        this.unconfirmed.push(m);
        this.ping();
      }
    } else this.queue.push(m);
  }

  /**
   * A part of the page starts or stops following a conversation. Only the first and the last
   * reach the server, never queued: a connection opened later follows them all from its welcome.
   */
  private follow(m: Extract<ClientMessage, { type: "session.follow" | "session.unfollow" }>) {
    const id = m.sessionId;
    const n = this.followed.get(id) ?? 0;
    if (m.type === "session.unfollow") {
      if (n === 0) return;
      if (n > 1) {
        this.followed.set(id, n - 1);
        return;
      }
      this.followed.delete(id);
    } else {
      this.followed.set(id, n + 1);
      if (n > 0) return;
    }
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const afterSeq = this.seen.get(id);
    if (m.type === "session.follow") this.awaitHistory(this.ws, id);
    else this.awaiting.delete(id);
    this.ws.send(
      JSON.stringify(
        m.type === "session.follow"
          ? {
              ...m,
              // The history in one message (H14 in Officina): one drawing, not one per event.
              history: true,
              ...(afterSeq !== undefined && m.afterSeq === undefined && { afterSeq }),
            }
          : m,
      ),
    );
  }

  close(): void {
    this.closed = true;
    this.stopBeat();
    clearTimeout(this.retry);
    document.removeEventListener("visibilitychange", this.onVisible);
    this.ws?.close();
  }
}

/**
 * How this installation signs in (before any token): a password, and a code too. While there is
 * no password at a first start, `firstAccess` (G39.7) says what this page may do: create the
 * access ("password"), type the setup code the administrator asked for ("code"), or nothing from
 * this network ("not_here").
 */
export type LoginMethods = {
  password: boolean;
  code: boolean;
  setupCode?: boolean;
  firstAccess?: "password" | "code" | "not_here";
};
export async function loginMethods(): Promise<LoginMethods> {
  const r = await fetch("/api/auth/methods");
  return r.ok ? ((await r.json()) as LoginMethods) : { password: false, code: false };
}

/**
 * The one-time code of a first start (G39.3) for a session token; remembered for this tab, so
 * the wizard knows its password step cannot be skipped.
 */
export async function setupCodeLogin(code: string): Promise<string> {
  const r = await fetch("/api/auth/setup-code", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code }),
  });
  const data = (await r.json().catch(() => ({}))) as {
    token?: string;
    error?: string;
    code?: string;
  };
  if (!r.ok || !data.token)
    throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`, data.code);
  sessionStorage.setItem("rg.viaSetupCode", "1");
  return data.token;
}

/** «Create your access» (G39.7): the first password, for a session token. */
export async function firstAccessLogin(password: string): Promise<string> {
  const r = await fetch("/api/auth/first-access", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password }),
  });
  const data = (await r.json().catch(() => ({}))) as {
    token?: string;
    error?: string;
    code?: string;
  };
  if (!r.ok || !data.token)
    throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`, data.code);
  return data.token;
}

/** A password (and code) for a session token; errors carry their code. */
export async function passwordLogin(password: string, code?: string): Promise<string> {
  const r = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password, ...(code && { code }) }),
  });
  const data = (await r.json().catch(() => ({}))) as {
    token?: string;
    error?: string;
    code?: string;
  };
  if (!r.ok || !data.token)
    throw new ApiError(r.status, data.error ?? `HTTP ${r.status}`, data.code);
  return data.token;
}
