// Demi-God on every chat platform (G29.5, RedGiant 2.0). The bridge holds what is the same
// everywhere (pairing, relaying to Demi-God, voice notes, approvals, questions, /new /status
// /stop); a transport only receives and sends messages on its platform. Telegram keeps its own
// gateway (`@redgiant/telegram`); every other platform goes through here.
//
// The conversation is the owner's, not the chat's: Demi-God keeps one work session per person,
// so a talk started on Telegram goes on on Discord, Slack, Signal, WhatsApp or the web.

import { randomBytes, randomInt } from "node:crypto";
import type { SqlClient } from "@redgiant/events";
import {
  type Answers,
  appViaName,
  CHANNEL_NAMES,
  criticalChatLines,
  dangerWords,
  findSecrets,
  hideSecrets,
  type ImagePart,
  mailRequestLines,
  offersWorkAllow,
  type PermissionRequestInfo,
  PLAN_APPROVE,
  PLAN_REVISE,
  type QuestionRequestInfo,
  requestReasons,
  requestSentence,
  type SecretSpan,
  type SkillUpdateRequestInfo,
} from "@redgiant/protocol";
import { type Language, say, type TextKey, VOICE_FAILURES, type VoiceFailure } from "./texts.js";

export type Platform =
  | "discord"
  | "slack"
  | "signal"
  | "whatsapp"
  | "matrix"
  | "teams"
  | "imessage";

export const PLATFORM_NAMES: Record<Platform, string> = {
  discord: "Discord",
  slack: "Slack",
  signal: "Signal",
  whatsapp: "WhatsApp",
  matrix: "Matrix",
  teams: "Microsoft Teams",
  imessage: "iMessage",
};

export interface Button {
  id: string;
  label: string;
}

/** A message from the platform, already in plain terms. */
export interface Incoming {
  userId: string;
  chatId: string;
  username?: string | null;
  text?: string;
  /** The id of a button pressed under one of our messages. */
  button?: string;
  audio?: { data: Uint8Array; mime: string };
  files?: { name: string; data: Buffer; mime: string }[];
  /** The id of the message this one replies to, on the platforms that say it (3.12.3). */
  replyTo?: string;
  /** Something arrived that cannot be read here (an encrypted Matrix message, G36.9). */
  unreadable?: "encrypted";
}

/** One platform: how messages arrive and how they leave. */
export interface Transport {
  readonly platform: Platform;
  /** Buttons under a message; without them the bridge numbers the choices. */
  readonly buttons: boolean;
  /** The longest text one message may carry. */
  readonly maxLength: number;
  start(on: (m: Incoming) => Promise<void>): Promise<void>;
  stop(): Promise<void>;
  /** Sends a message; returns its id when the platform can edit it later. */
  send(chatId: string, text: string, buttons?: Button[]): Promise<string | undefined>;
  /** Replaces a message's text and drops its buttons. */
  edit?(chatId: string, messageId: string, text: string): Promise<void>;
  sendFile?(
    chatId: string,
    data: Buffer,
    name: string,
    mime: string,
    caption?: string,
  ): Promise<void>;
  /** "Typing…" while Demi-God works, where the platform shows it. */
  typing?(chatId: string): Promise<void>;
}

/** What the bridge needs from the RedGiant core (the same as Telegram's). */
export interface GatewayHost {
  askDemigod(
    ownerId: string,
    chatId: string,
    text: string,
    extra?: {
      images?: ImagePart[];
      files?: { name: string; data: Buffer }[];
      onQueued?: () => void;
      /**
       * The person chose «Send anyway» on the secret warning (2026-11-19): their words go as
       * written, and the choice is in the log (`message.user.secretOk`).
       */
      secretOk?: boolean;
      /** The chat message this one replies to: it goes to that message's topic (3.12.3). */
      replyTo?: { chat: string; messageId: string };
      /** Told once the words are routed to one of God's topics. */
      onRouted?: (r: { topicId: string; title: string; isNew: boolean }) => void;
    },
  ): Promise<string>;
  /** What a chat message was said in (God's topics, 3.12.3): a reply to it goes there. */
  rememberChatMessage?(
    ownerId: string,
    chat: string,
    messageId: string,
    topicId: string,
  ): Promise<void>;
  /** The active topics, for /sposta and /argomenti. */
  chatTopics?(ownerId: string): Promise<{ id: string; title: string }[]>;
  /** /sposta: the chat's last exchange in `from` goes to another topic (or a new one). */
  moveFromChat?(
    ownerId: string,
    from: string,
    to: string | "new",
  ): Promise<{ topicId: string; title: string; answer: string }>;
  /**
   * A password manager's export into the person's keychain (3.9.8, «Put them in the keychain»):
   * only counts come back; a closed keychain imports nothing and throws `vault_closed`.
   */
  importPasswords?(ownerId: string, text: string): Promise<{ added: number; skipped: number }>;
  /**
   * A message from a linked person, before Demi-God reads it (G33.3): automations waiting for
   * one like it start; `taken` when one keeps it, then Demi-God does not answer it and the chat
   * is told which automation took it.
   */
  chatMessage?(
    ownerId: string,
    m: { platform: string; userId: string; from: string; chatId: string; text: string },
  ): Promise<{ taken: boolean; names: string[] }>;
  transcribe?(audio: Uint8Array, mime: string, language?: string): Promise<string>;
  readonly transcription?: unknown;
  newConversation?(ownerId: string): void;
  stopWork?(ownerId: string): Promise<boolean>;
  statusSummary?(ownerId: string): Promise<{
    working: string[];
    approvals: number;
    questions: number;
    spentUsd: number;
    limitUsd: number | null;
  }>;
  approvals: {
    on(event: "request", l: (ownerId: string, info: PermissionRequestInfo) => void): unknown;
    on(
      event: "closed",
      l: (
        ownerId: string,
        requestId: string,
        decision: "allow" | "deny",
        via: string | undefined,
      ) => void,
    ): unknown;
    /** `via`: where the person decided (this platform), told to the other copies. */
    decide(
      ownerId: string,
      requestId: string,
      decision: "allow" | "deny",
      reason?: string,
      via?: string,
      /** «Always allow for this job» (3.9.8). */
      scope?: "work",
    ): boolean;
  };
  questions?: {
    on(event: "request", l: (ownerId: string, info: QuestionRequestInfo) => void): unknown;
    on(
      event: "closed",
      l: (ownerId: string, requestId: string, via: string | undefined) => void,
    ): unknown;
    answer(ownerId: string, requestId: string, answers: Answers, via?: string): boolean;
  };
  language?(ownerId: string): Language;
  /** 3.9.7: new versions of skills waiting for the person, approved or rejected here. */
  skillUpdates?: {
    on(event: "request", l: (ownerId: string, info: SkillUpdateRequestInfo) => void): unknown;
    on(
      event: "closed",
      l: (ownerId: string, proposalId: string, decision: "approve" | "reject", via: string) => void,
    ): unknown;
    decide(
      ownerId: string,
      proposalId: string,
      decision: "approve" | "reject",
      via: string,
    ): Promise<boolean>;
  };
}

export interface ChatLink {
  platform: Platform;
  ownerId: string;
  userId: string;
  chatId: string;
  username: string | null;
  linkedAt: string;
}

export async function migrateGateway(db: SqlClient): Promise<void> {
  await db.query(`
    CREATE TABLE IF NOT EXISTS rg_chat_links (
      platform  text NOT NULL,
      user_id   text NOT NULL,
      owner_id  text NOT NULL,
      chat_id   text NOT NULL,
      username  text,
      linked_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (platform, user_id)
    )`);
}

/** Splits on paragraph or line ends, so no message passes the platform's limit. */
export function splitText(text: string, max: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n\n", max);
    if (cut < max / 2) cut = rest.lastIndexOf("\n", max);
    if (cut < max / 2) cut = max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n+/, "");
  }
  if (rest) out.push(rest);
  return out;
}

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];

/** What a chat is being asked right now: its numbered choices answer it. */
type Prompt =
  | { kind: "perm"; requestId: string; work?: boolean }
  | { kind: "question"; requestId: string; index: number }
  | { kind: "secret"; requestId: string }
  | { kind: "move"; requestId: string }
  | { kind: "skill"; requestId: string };

/** How long a message that looks like a secret waits for the person's choice. */
export const SECRET_HOLD_MS = 10 * 60_000;

/** The words for each kind of secret found. */
const SECRET_WORDS: Record<SecretSpan["kind"], TextKey> = {
  key: "secretKey",
  password: "secretPassword",
  code: "secretCode",
  card: "secretCard",
  iban: "secretIban",
  export: "secretExport",
};

type RelayExtra = {
  images?: ImagePart[];
  files?: { name: string; data: Buffer }[];
  /** The id of the message the person replied to (God's topics, 3.12.3). */
  replyTo?: string;
};

/** After this much silence an answer says its topic again (3.12.3). */
export const TOPIC_HEADER_MS = 30 * 60_000;

/**
 * A message held because it looks like a secret (2026-11-19): only in memory, never written
 * anywhere, gone once the person chooses or the time runs out.
 */
interface HeldSecret {
  ownerId: string;
  chatId: string;
  text: string;
  extra?: RelayExtra | undefined;
  expires: number;
  messageId?: string;
  notice: string;
  /** A password manager's export (3.9.8): how many passwords; «Send anyway» asks again. */
  rows?: number;
  /** The second question («Yes, send N passwords») is the one waiting. */
  sure?: boolean;
}

/** The choices on a held secret, in the order they are numbered. */
const SECRET_CHOICES = ["send", "clean", "drop"] as const;
/** On a password export (3.9.8): the keychain first; «Send anyway» asks a second time. */
const EXPORT_CHOICES = ["vault", "clean", "send", "drop"] as const;
const SURE_CHOICES = ["sure", "drop"] as const;
type SecretChoice = "send" | "clean" | "drop" | "vault" | "sure";
const choicesOf = (h: HeldSecret | undefined): readonly SecretChoice[] =>
  h?.sure ? SURE_CHOICES : h?.rows ? EXPORT_CHOICES : SECRET_CHOICES;

/** A question being answered: one message per question, in order. */
interface Asking {
  ownerId: string;
  info: QuestionRequestInfo;
  answers: string[][];
  sent: { chatId: string; messageId?: string; text: string }[];
}

export interface BridgeOptions {
  db: SqlClient;
  host: GatewayHost;
  transport: Transport;
  /** Pairing codes expire after this long (default 10 minutes). */
  pairingTtlMs?: number;
  /** The clock (tests pass a fake one). */
  now?: () => number;
}

export class ChatBridge {
  private readonly codes = new Map<string, { ownerId: string; expires: number }>();
  private readonly sent = new Map<string, { chatId: string; messageId?: string; text: string }[]>();
  private readonly sentOwner = new Map<string, string>();
  private readonly asking = new Map<string, Asking>();
  private readonly prompts = new Map<string, Prompt>();
  private readonly held = new Map<string, HeldSecret>();
  private readonly inFlight = new Set<Promise<void>>();
  /** The topic of each chat's last answer and when: the header is said when it changes. */
  private readonly lastTopic = new Map<string, { id: string; at: number }>();
  /** «Move» menus waiting for a choice: the topics behind the numbers. */
  private readonly moves = new Map<string, { ownerId: string; from: string; to: string[] }>();
  private stopped = false;

  constructor(private readonly o: BridgeOptions) {}

  get platform(): Platform {
    return this.o.transport.platform;
  }

  get transport(): Transport {
    return this.o.transport;
  }

  private get t(): Transport {
    return this.o.transport;
  }

  private say(ownerId: string | undefined, key: TextKey, vars: Record<string, string> = {}) {
    const lang = (ownerId && this.o.host.language?.(ownerId)) || "en";
    return say(lang, key, { platform: PLATFORM_NAMES[this.platform], ...vars });
  }

  private failure(ownerId: string | undefined, err: unknown) {
    const { code, vars } = err as { code?: unknown; vars?: Record<string, string> };
    if (code === "no_model") return this.say(ownerId, "noModel");
    // A voice note that did not become text (3.7.3): why, in the person's language.
    if (typeof code === "string" && code.startsWith("voice_") && code in VOICE_FAILURES)
      return this.say(ownerId, code as VoiceFailure, vars ?? {});
    return this.say(ownerId, "error", { error: (err as Error).message });
  }

  async start(): Promise<void> {
    await migrateGateway(this.o.db);
    const h = this.o.host;
    const guard =
      <A extends unknown[]>(fn: (...a: A) => Promise<void>) =>
      (...a: A) => {
        if (!this.stopped) void fn(...a).catch(() => {});
      };
    h.approvals.on(
      "request",
      guard(async (owner: string, info: PermissionRequestInfo) => {
        await this.sendApproval(owner, info);
      }),
    );
    h.approvals.on(
      "closed",
      guard((_o: string, id: string, d: "allow" | "deny", via: string | undefined) =>
        this.closeApproval(id, d, via),
      ),
    );
    h.skillUpdates?.on(
      "request",
      guard(async (owner: string, info: SkillUpdateRequestInfo) => {
        await this.sendSkillUpdate(owner, info);
      }),
    );
    h.skillUpdates?.on(
      "closed",
      guard((_o: string, id: string, d: "approve" | "reject", via: string) =>
        this.closeSkillUpdate(id, d, via),
      ),
    );
    h.questions?.on(
      "request",
      guard(async (owner: string, info: QuestionRequestInfo) => {
        await this.sendQuestion(owner, info);
      }),
    );
    h.questions?.on(
      "closed",
      guard((_o: string, id: string, via: string | undefined) => this.closeQuestion(id, via)),
    );
    await this.t.start((m) => this.onIncoming(m));
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.t.stop();
  }

  /** Resolves when every message being relayed has been answered (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.allSettled([...this.inFlight]);
  }

  // ---------- Pairing ----------

  /** A one-time code the owner sends as `/start <code>` to link a chat. */
  pairingCode(ownerId: string): { code: string; expiresAt: string } {
    const code = String(randomInt(100_000, 1_000_000));
    const expires = Date.now() + (this.o.pairingTtlMs ?? 600_000);
    this.codes.set(code, { ownerId, expires });
    return { code, expiresAt: new Date(expires).toISOString() };
  }

  async links(ownerId: string): Promise<ChatLink[]> {
    const rows = await this.o.db.query<{
      platform: Platform;
      owner_id: string;
      user_id: string;
      chat_id: string;
      username: string | null;
      linked_at: Date | string;
    }>("SELECT * FROM rg_chat_links WHERE owner_id = $1 AND platform = $2 ORDER BY linked_at", [
      ownerId,
      this.platform,
    ]);
    return rows.map((r) => ({
      platform: r.platform,
      ownerId: r.owner_id,
      userId: r.user_id,
      chatId: r.chat_id,
      username: r.username,
      linkedAt: new Date(r.linked_at).toISOString(),
    }));
  }

  async unlink(ownerId: string, userId: string): Promise<void> {
    await this.o.db.query(
      "DELETE FROM rg_chat_links WHERE owner_id = $1 AND platform = $2 AND user_id = $3",
      [ownerId, this.platform, userId],
    );
  }

  private async ownerOf(userId: string): Promise<string | undefined> {
    const [r] = await this.o.db.query<{ owner_id: string }>(
      "SELECT owner_id FROM rg_chat_links WHERE platform = $1 AND user_id = $2",
      [this.platform, userId],
    );
    return r?.owner_id;
  }

  // ---------- Incoming ----------

  private reply(chatId: string, text: string) {
    return this.t.send(chatId, text).catch(() => undefined);
  }

  /** Not awaited by the transport: approvals of this very request must get through meanwhile. */
  private background(job: Promise<void>) {
    const work = job.finally(() => this.inFlight.delete(work));
    this.inFlight.add(work);
  }

  async onIncoming(m: Incoming): Promise<void> {
    const text = m.text?.trim() ?? "";
    const start = text.match(/^\/?start\s+(\d{6})$/i);
    if (start) {
      await this.pair(m, start[1] as string);
      return;
    }
    const owner = await this.ownerOf(m.userId);
    // Even the pairing code may be inside: the person is told why nothing happens.
    if (m.unreadable) {
      await this.reply(m.chatId, this.say(owner, "encrypted"));
      return;
    }
    if (!owner) {
      await this.reply(
        m.chatId,
        this.say(undefined, text.startsWith("/start") ? "linkHow" : "notLinked"),
      );
      return;
    }
    if (m.button) {
      await this.onButton(owner, m.button);
      return;
    }
    const cmd = text.match(/^\/(new|nuovo|status|stop|argomenti|sposta)\b/i)?.[1]?.toLowerCase();
    if (cmd) {
      await this.onCommand(
        owner,
        m.chatId,
        cmd === "nuovo" ? "new" : (cmd as "new" | "status" | "stop" | "argomenti" | "sposta"),
      );
      return;
    }
    if (text && (await this.answerPrompt(owner, m.chatId, text))) return;
    if (m.audio) {
      this.background(this.onVoice(owner, m.chatId, m.audio));
      return;
    }
    if (m.files?.length) {
      const images: ImagePart[] = [];
      const files: { name: string; data: Buffer }[] = [];
      for (const f of m.files) {
        if (IMAGE_TYPES.includes(f.mime))
          images.push({
            type: "image",
            mediaType: f.mime as ImagePart["mediaType"],
            data: f.data.toString("base64"),
            name: f.name,
          });
        else files.push({ name: f.name, data: f.data });
      }
      this.background(
        this.relay(owner, m.chatId, text || "(see the attachment)", {
          ...(images.length && { images }),
          ...(files.length && { files }),
          ...(m.replyTo && { replyTo: m.replyTo }),
        }),
      );
      return;
    }
    if (text) {
      const auto = await this.o.host
        .chatMessage?.(owner, {
          platform: this.platform,
          userId: m.userId,
          from: m.username ?? "",
          chatId: m.chatId,
          text,
        })
        .catch(() => undefined);
      if (auto?.taken) {
        await this.reply(
          m.chatId,
          this.say(owner, "automationTook", { names: auto.names.join(", ") }),
        );
        return;
      }
      this.background(this.relay(owner, m.chatId, text, m.replyTo ? { replyTo: m.replyTo } : {}));
    }
  }

  private async pair(m: Incoming, code: string) {
    const entry = this.codes.get(code);
    if (!entry || entry.expires < Date.now()) {
      await this.reply(m.chatId, this.say(entry?.ownerId, "linkHow"));
      return;
    }
    this.codes.delete(code);
    await this.o.db.query(
      `INSERT INTO rg_chat_links (platform, user_id, owner_id, chat_id, username) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (platform, user_id) DO UPDATE SET owner_id = EXCLUDED.owner_id, chat_id = EXCLUDED.chat_id, username = EXCLUDED.username, linked_at = now()`,
      [this.platform, m.userId, entry.ownerId, m.chatId, m.username ?? null],
    );
    await this.reply(m.chatId, this.say(entry.ownerId, "linked"));
  }

  private async onVoice(owner: string, chatId: string, audio: { data: Uint8Array; mime: string }) {
    const host = this.o.host;
    if (!host.transcribe || host.transcription === undefined) {
      await this.reply(chatId, this.say(owner, "noTranscription"));
      return;
    }
    try {
      const text = await host.transcribe(audio.data, audio.mime, host.language?.(owner) ?? "en");
      if (!text) {
        await this.reply(chatId, this.say(owner, "heardNothing"));
        return;
      }
      await this.reply(chatId, this.say(owner, "heard", { text }));
      await this.relay(owner, chatId, text);
    } catch (err) {
      await this.reply(chatId, this.failure(owner, err));
    }
  }

  private async onCommand(
    owner: string,
    chatId: string,
    cmd: "new" | "status" | "stop" | "argomenti" | "sposta",
  ) {
    const h = this.o.host;
    if (cmd === "argomenti") {
      const list = (await h.chatTopics?.(owner)) ?? [];
      await this.reply(
        chatId,
        list.length
          ? [this.say(owner, "topicsHeader"), ...list.map((t, i) => `${i + 1}. ${t.title}`)].join(
              "\n",
            )
          : this.say(owner, "noTopics"),
      );
    } else if (cmd === "sposta") {
      const from = this.lastTopic.get(this.chatKey(chatId))?.id;
      if (from) await this.offerMove(owner, chatId, from);
      else await this.reply(chatId, this.say(owner, "nothingToMove"));
    } else if (cmd === "new") {
      h.newConversation?.(owner);
      await this.reply(chatId, this.say(owner, "newConversation"));
    } else if (cmd === "stop") {
      const stopped = (await h.stopWork?.(owner)) ?? false;
      await this.reply(chatId, this.say(owner, stopped ? "stopped" : "nothingToStop"));
    } else {
      const s = await h.statusSummary?.(owner);
      if (!s) return;
      await this.reply(
        chatId,
        [
          s.working.length
            ? this.say(owner, "working", { names: s.working.join(", ") })
            : this.say(owner, "idle"),
          this.say(owner, "waiting", {
            approvals: String(s.approvals),
            questions: String(s.questions),
          }),
          this.say(owner, s.limitUsd === null ? "spent" : "spentOf", {
            spent: s.spentUsd.toFixed(2),
            limit: (s.limitUsd ?? 0).toFixed(2),
          }),
        ].join("\n"),
      );
    }
  }

  private async relay(
    owner: string,
    chatId: string,
    text: string,
    extra?: RelayExtra,
    /**
     * The person already chose on the secret warning: "anyway" sends it as written (secretOk),
     * "without" is blanked here (the server never changes the person's words).
     */
    chosen?: "anyway" | "without",
  ) {
    // A secret in the message (G33.4) waits for the person's choice, as in the page and the app.
    if (!chosen) {
      const found = findSecrets(text);
      if (found.length > 0) {
        await this.holdSecret(owner, chatId, text, found, extra);
        return;
      }
    }
    const typing = this.t.typing
      ? setInterval(() => void this.t.typing?.(chatId).catch(() => {}), 4500)
      : undefined;
    void this.t.typing?.(chatId).catch(() => {});
    try {
      const { replyTo, ...rest } = extra ?? {};
      // «Send without it» is the person's own choice: it is blanked here, never by the server.
      if (chosen === "without") text = hideSecrets(text, "[secret removed]").text;
      let topic: { topicId: string; title: string } | undefined;
      const answer = await this.o.host.askDemigod(owner, chatId, text, {
        ...rest,
        ...(chosen !== undefined && { secretOk: true }),
        ...(replyTo && { replyTo: { chat: this.chatKey(chatId), messageId: replyTo } }),
        onRouted: (r) => {
          topic = r;
        },
        onQueued: () => void this.reply(chatId, this.say(owner, "queued")),
      });
      await this.deliver(owner, chatId, answer, topic);
    } catch (err) {
      await this.reply(chatId, this.failure(owner, err));
    } finally {
      if (typing) clearInterval(typing);
    }
  }

  private chatKey(chatId: string): string {
    return `${this.platform}:${chatId}`;
  }

  private now(): number {
    return this.o.now?.() ?? Date.now();
  }

  /** The title as bold, the way each platform writes it (Signal and iMessage have none). */
  private bold(title: string): string {
    switch (this.platform) {
      case "slack":
      case "whatsapp":
        return `*${title}*`;
      case "signal":
      case "imessage":
        return title;
      default:
        return `**${title}**`;
    }
  }

  /**
   * An answer to the chat (3.12.3): the topic's title as the first line (put here, not by the
   * model) when it changes from the previous answer or after 30 minutes of silence. Every message
   * is remembered with its topic, so a reply to it goes back there.
   */
  private async deliver(
    owner: string,
    chatId: string,
    answer: string,
    topic: { topicId: string; title: string } | undefined,
  ) {
    let header = false;
    if (topic) {
      const key = this.chatKey(chatId);
      const last = this.lastTopic.get(key);
      header = !last || last.id !== topic.topicId || this.now() - last.at > TOPIC_HEADER_MS;
      this.lastTopic.set(key, { id: topic.topicId, at: this.now() });
    }
    const body = header && topic ? `${this.bold(topic.title)}\n${answer}` : answer;
    for (const part of splitText(body, this.t.maxLength)) {
      const id = await this.t.send(chatId, part);
      if (topic && id)
        await this.o.host
          .rememberChatMessage?.(owner, this.chatKey(chatId), id, topic.topicId)
          .catch(() => {});
    }
  }

  /** /sposta: the other active topics and «New topic», by buttons or by number. */
  private async offerMove(owner: string, chatId: string, from: string) {
    const topics = ((await this.o.host.chatTopics?.(owner)) ?? []).filter((t) => t.id !== from);
    const id = randomBytes(5).toString("hex");
    this.moves.set(id, { ownerId: owner, from, to: [...topics.map((t) => t.id), "new"] });
    await this.ask(
      chatId,
      owner,
      this.say(owner, "movePick"),
      [
        ...topics.map((t, i) => ({ id: `mv:${id}:${i}`, label: t.title })),
        { id: `mv:${id}:${topics.length}`, label: this.say(owner, "newTopicButton") },
      ],
      { kind: "move", requestId: id },
    );
  }

  private async settleMove(owner: string, chatId: string, id: string, index: number) {
    const menu = this.moves.get(id);
    const to = menu?.to[index];
    if (!menu || menu.ownerId !== owner || to === undefined) return;
    this.moves.delete(id);
    this.clearPrompt(chatId, id);
    try {
      const r = await this.o.host.moveFromChat?.(owner, menu.from, to);
      if (!r) return;
      await this.reply(chatId, this.say(owner, "moved", { title: r.title }));
      if (r.answer) await this.deliver(owner, chatId, r.answer, r);
    } catch (err) {
      await this.reply(chatId, this.failure(owner, err));
    }
  }

  /**
   * «This looks like a secret» (2026-11-19): buttons where the platform has them, numbered
   * choices where not (1 send anyway, 2 send without it, 3 leave it). The secret is never repeated.
   */
  private async holdSecret(
    owner: string,
    chatId: string,
    text: string,
    found: SecretSpan[],
    extra?: RelayExtra,
  ) {
    const now = Date.now();
    for (const [id, h] of this.held) if (h.expires <= now) this.held.delete(id);
    const id = randomBytes(6).toString("hex");
    const what = [...new Set(found.map((s) => s.kind))]
      .map((k) => this.say(owner, SECRET_WORDS[k]))
      .join(", ");
    const rows = found.reduce((n, s) => n + (s.kind === "export" ? (s.rows ?? 0) : 0), 0);
    const h: HeldSecret = {
      ownerId: owner,
      chatId,
      text,
      extra,
      expires: now + SECRET_HOLD_MS,
      notice: "",
      ...(rows > 0 && { rows }),
    };
    await this.askSecret(
      owner,
      id,
      h,
      rows > 0
        ? this.say(owner, "exportHeld", { what: this.howMany(owner, rows) })
        : this.say(owner, "secretHeld", { what }),
    );
  }

  private howMany(owner: string, n: number): string {
    return n === 1 ? this.say(owner, "pwOne") : this.say(owner, "pwMany", { n: String(n) });
  }

  /** Holds a message and asks what to do with it, with the choices its kind has. */
  private async askSecret(owner: string, id: string, h: HeldSecret, notice: string) {
    const what = this.howMany(owner, h.rows ?? 0);
    const labels: Record<SecretChoice, string> = {
      send: this.say(owner, "secretSendAnyway"),
      clean: this.say(owner, "secretSendWithout"),
      drop: this.say(owner, "secretDrop"),
      vault: this.say(owner, "exportVault"),
      sure: this.say(owner, "exportSureYes", { what }),
    };
    this.held.set(id, h);
    const m = await this.ask(
      h.chatId,
      owner,
      notice,
      choicesOf(h).map((c) => ({ id: `sec:${id}:${c}`, label: labels[c] })),
      { kind: "secret", requestId: id },
    );
    h.notice = m.text;
    if (m.messageId) h.messageId = m.messageId;
  }

  /** The person's choice on a held secret, from a button or a number. */
  private async settleSecret(owner: string, id: string, choice: SecretChoice) {
    const h = this.held.get(id);
    if (!h || h.ownerId !== owner || !choicesOf(h).includes(choice)) return;
    this.held.delete(id);
    this.clearPrompt(h.chatId, id);
    const expired = h.expires <= Date.now();
    if (!expired && (choice === "vault" || (choice === "send" && h.rows))) {
      await this.settleExport(owner, h, choice);
      return;
    }
    const tail = this.say(
      owner,
      expired
        ? "secretExpired"
        : choice === "send" || choice === "sure"
          ? "secretSent"
          : choice === "clean"
            ? "secretSentWithout"
            : "secretDropped",
    );
    if (h.messageId && this.t.edit)
      await this.t.edit(h.chatId, h.messageId, `${h.notice}\n\n${tail}`).catch(() => {});
    else await this.reply(h.chatId, tail);
    if (expired || choice === "drop") return;
    this.background(
      this.relay(
        owner,
        h.chatId,
        h.text,
        h.extra,
        choice === "send" || choice === "sure" ? "anyway" : "without",
      ),
    );
  }

  /**
   * A password export (3.9.8): «Put them in the keychain» imports it (only counts are said) and
   * sends the words without it; «Send anyway» asks once more, naming how many.
   */
  private async settleExport(owner: string, h: HeldSecret, choice: SecretChoice) {
    const edit = async (tail: string) => {
      if (h.messageId && this.t.edit)
        await this.t.edit(h.chatId, h.messageId, `${h.notice}\n\n${tail}`).catch(() => {});
      else await this.reply(h.chatId, tail);
    };
    if (choice === "send") {
      await edit(this.say(owner, "secretDropped"));
      const what = this.howMany(owner, h.rows ?? 0);
      const again = randomBytes(6).toString("hex");
      await this.askSecret(
        owner,
        again,
        { ...h, sure: true, notice: "" },
        this.say(owner, "exportSure", { what }),
      );
      return;
    }
    let tail: string;
    let ok = false;
    try {
      if (!this.o.host.importPasswords) throw new Error("not available here");
      const r = await this.o.host.importPasswords(owner, h.text);
      tail = this.say(owner, "exportVaulted", {
        added: String(r.added),
        skipped: String(r.skipped),
      });
      ok = true;
    } catch (err) {
      tail =
        (err as { code?: string }).code === "vault_closed"
          ? this.say(owner, "exportVaultClosed")
          : this.say(owner, "exportVaultFailed", { error: (err as Error).message });
    }
    await edit(tail);
    if (ok) this.background(this.relay(owner, h.chatId, h.text, h.extra, "without"));
  }

  // ---------- Outgoing ----------

  async notify(ownerId: string, text: string): Promise<void> {
    for (const link of await this.links(ownerId))
      for (const part of splitText(text, this.t.maxLength)) await this.reply(link.chatId, part);
  }

  async sendFile(
    ownerId: string,
    data: Buffer,
    name: string,
    mime: string,
    caption?: string,
  ): Promise<void> {
    if (!this.t.sendFile) return;
    for (const link of await this.links(ownerId))
      await this.t.sendFile(link.chatId, data, name, mime, caption).catch(() => {});
  }

  /** Buttons where the platform has them; numbered lines (answered by number) where not. */
  private async ask(
    chatId: string,
    owner: string,
    text: string,
    choices: Button[],
    prompt: Prompt,
    many = false,
  ): Promise<{ messageId?: string; text: string }> {
    let body = text;
    let buttons: Button[] | undefined = choices;
    if (!this.t.buttons) {
      body = [
        text,
        "",
        ...choices.map((c, i) => `${i + 1}. ${c.label}`),
        "",
        this.say(owner, "pickByNumber", { many: many ? this.say(owner, "pickMany") : "" }),
      ].join("\n");
      buttons = undefined;
    }
    this.prompts.set(chatId, prompt);
    const messageId = await this.t.send(chatId, body, buttons).catch(() => undefined);
    return { ...(messageId && { messageId }), text: body };
  }

  private async sendApproval(ownerId: string, info: PermissionRequestInfo) {
    const input = JSON.stringify(info.input);
    const s = (key: TextKey, vars?: Record<string, string>) => this.say(ownerId, key, vars);
    const lang = this.o.host.language?.(ownerId) ?? "en";
    const reasons = requestReasons(lang, info);
    const text = [
      // A truly dangerous request starts with its danger, in words (p3.5.4).
      ...criticalChatLines(lang, info),
      s("approvalNeeded", {
        agent: info.agentName,
        project: info.projectId ? ` (${info.names?.[info.projectId] ?? info.projectId})` : "",
      }),
      // What happens, in words and with the call's arguments (3.5.6); the raw input comes last.
      `${requestSentence(lang, info.tool, info.input, info.names)}.`,
      // An email about to leave (G38.1): who it goes to and what it says, field by field.
      ...mailRequestLines(lang, info.input),
      ...(reasons.length ? [s("why", { reasons: reasons.join("; ") })] : []),
      ...(info.danger.length
        ? [s("danger", { danger: info.danger.map((d) => dangerWords(lang, d).name).join(", ") })]
        : []),
      s("details", {
        tool: info.tool,
        input: input.length > 400 ? `${input.slice(0, 400)}...` : input,
      }),
    ].join("\n");
    // «Always allow for this job» (3.9.8) third, so 1 and 2 keep their meaning.
    const work = offersWorkAllow(info);
    const choices = [
      { id: `perm:${info.requestId}:allow`, label: s("allow") },
      { id: `perm:${info.requestId}:deny`, label: s("deny") },
      ...(work ? [{ id: `perm:${info.requestId}:work`, label: s("allowWork") }] : []),
    ];
    this.sentOwner.set(info.requestId, ownerId);
    for (const link of await this.links(ownerId)) {
      const m = await this.ask(link.chatId, ownerId, text, choices, {
        kind: "perm",
        requestId: info.requestId,
        ...(work && { work }),
      });
      this.sent.set(info.requestId, [
        ...(this.sent.get(info.requestId) ?? []),
        { chatId: link.chatId, ...m },
      ]);
    }
  }

  /** 3.9.7: «{agent} proposes a new version…», the line, and Approve / Reject (or 1 / 2). */
  private async sendSkillUpdate(ownerId: string, info: SkillUpdateRequestInfo) {
    const text = [
      this.say(ownerId, "skillUpdateFrom", { agent: info.agentName, name: info.name }),
      info.line,
      this.say(ownerId, "skillUpdateCompare"),
    ]
      .filter(Boolean)
      .join("\n");
    const choices = [
      { id: `xs:${info.proposalId}:approve`, label: this.say(ownerId, "skillApprove") },
      { id: `xs:${info.proposalId}:reject`, label: this.say(ownerId, "skillReject") },
    ];
    this.sentOwner.set(info.proposalId, ownerId);
    for (const link of await this.links(ownerId)) {
      const m = await this.ask(link.chatId, ownerId, text, choices, {
        kind: "skill",
        requestId: info.proposalId,
      });
      this.sent.set(info.proposalId, [
        ...(this.sent.get(info.proposalId) ?? []),
        { chatId: link.chatId, ...m },
      ]);
    }
  }

  private async closeSkillUpdate(proposalId: string, decision: "approve" | "reject", via: string) {
    const owner = this.sentOwner.get(proposalId);
    const sent = this.sent.get(proposalId) ?? [];
    const done = this.say(owner, decision === "approve" ? "skillApproved" : "skillRejected");
    const app = appViaName(via);
    const tail =
      via === this.platform
        ? done
        : this.say(owner, "decidedVia", {
            where:
              via === "web"
                ? this.say(owner, "whereWeb")
                : app
                  ? this.say(owner, "whereApp", { name: app })
                  : this.say(owner, "whereChat", { name: CHANNEL_NAMES[via] ?? via }),
            decision: done.split(":")[0]?.toLowerCase() ?? "",
          });
    for (const m of sent) {
      this.clearPrompt(m.chatId, proposalId);
      if (m.messageId && this.t.edit)
        await this.t.edit(m.chatId, m.messageId, `${m.text}\n\n${tail}`).catch(() => {});
    }
    if (!this.t.edit)
      for (const chatId of new Set(sent.map((m) => m.chatId))) await this.reply(chatId, tail);
    this.sent.delete(proposalId);
    this.sentOwner.delete(proposalId);
  }

  private async closeApproval(
    requestId: string,
    decision: "allow" | "deny",
    via: string | undefined,
  ) {
    const owner = this.sentOwner.get(requestId);
    const sent = this.sent.get(requestId) ?? [];
    const tail = this.closedText(owner, via, decision);
    for (const m of sent) {
      this.clearPrompt(m.chatId, requestId);
      if (m.messageId && this.t.edit)
        await this.t.edit(m.chatId, m.messageId, `${m.text}\n\n${tail}`).catch(() => {});
    }
    // A platform that cannot edit is told in a new line, when the answer came from elsewhere.
    if (!this.t.edit && via && via !== this.platform)
      for (const chatId of new Set(sent.map((m) => m.chatId))) await this.reply(chatId, tail);
    this.sent.delete(requestId);
    this.sentOwner.delete(requestId);
  }

  private optionLabel(owner: string, label: string) {
    return label === PLAN_APPROVE
      ? this.say(owner, "approvePlan")
      : label === PLAN_REVISE
        ? this.say(owner, "revisePlan")
        : label;
  }

  private async sendQuestion(ownerId: string, info: QuestionRequestInfo) {
    const a: Asking = { ownerId, info, answers: [], sent: [] };
    this.asking.set(info.requestId, a);
    await this.askNext(a);
  }

  /** Sends the next unanswered question to every linked chat. */
  private async askNext(a: Asking) {
    const index = a.answers.length;
    const q = a.info.questions[index];
    if (!q) return;
    const head = this.say(a.ownerId, a.info.plan ? "planFrom" : "questionFrom", {
      agent: a.info.agentName,
    });
    const text = [
      head,
      ...(a.info.plan && index === 0 ? [a.info.plan.slice(0, 3000)] : []),
      q.header ? `${q.header}: ${q.question}` : q.question,
      ...q.options.filter((o) => o.description).map((o) => `- ${o.label}: ${o.description}`),
    ].join("\n\n");
    const choices = q.options.map((o, i) => ({
      id: `q:${a.info.requestId}:${index}:${i}`,
      label: this.optionLabel(a.ownerId, o.label),
    }));
    for (const link of await this.links(a.ownerId)) {
      // Several at once read better as numbers, even where buttons exist.
      const m = await this.ask(
        link.chatId,
        a.ownerId,
        text,
        q.multiSelect && this.t.buttons ? [] : choices,
        { kind: "question", requestId: a.info.requestId, index },
        q.multiSelect,
      );
      if (q.multiSelect && this.t.buttons) {
        const listed = choices.map((c, i) => `${i + 1}. ${c.label}`).join("\n");
        await this.reply(
          link.chatId,
          `${listed}\n\n${this.say(a.ownerId, "pickByNumber", { many: this.say(a.ownerId, "pickMany") })}`,
        );
      }
      a.sent.push({ chatId: link.chatId, ...m });
    }
  }

  private async settle(a: Asking, answer: string[]) {
    a.answers.push(answer);
    for (const m of a.sent) {
      this.clearPrompt(m.chatId, a.info.requestId);
      if (m.messageId && this.t.edit)
        await this.t
          .edit(
            m.chatId,
            m.messageId,
            `${m.text}\n\n${this.say(a.ownerId, "answered", { answer: answer.join(", ") })}`,
          )
          .catch(() => {});
    }
    a.sent = [];
    if (a.answers.length < a.info.questions.length) {
      await this.askNext(a);
      return;
    }
    this.asking.delete(a.info.requestId);
    this.o.host.questions?.answer(a.ownerId, a.info.requestId, a.answers, this.platform);
  }

  private async closeQuestion(requestId: string, via: string | undefined) {
    const a = this.asking.get(requestId);
    if (!a) return;
    this.asking.delete(requestId);
    const tail = this.closedText(a.ownerId, via);
    for (const m of a.sent) {
      this.clearPrompt(m.chatId, requestId);
      if (m.messageId && this.t.edit)
        await this.t.edit(m.chatId, m.messageId, `${m.text}\n\n${tail}`).catch(() => {});
    }
    if (!this.t.edit && via)
      for (const chatId of new Set(a.sent.map((m) => m.chatId))) await this.reply(chatId, tail);
  }

  /**
   * What a copy of a request says once it closed (G36.17: every request reaches every channel,
   * the first answer decides): decided here, elsewhere ("already decided by you on Telegram"),
   * or the time ran out.
   */
  private closedText(
    owner: string | undefined,
    via: string | undefined,
    decision?: "allow" | "deny",
  ): string {
    if (via === "timeout") return this.say(owner, "timedOut");
    const done = decision && this.say(owner, decision === "allow" ? "allowed" : "denied");
    if (!via || via === this.platform) return done ?? this.say(owner, "noAnswer");
    // An answer given in RGCompanion (G40.1) names the device: «nell'app (Pixel 8)».
    const app = appViaName(via);
    const where =
      via === "web"
        ? this.say(owner, "whereWeb")
        : app
          ? this.say(owner, "whereApp", { name: app })
          : this.say(owner, "whereChat", { name: CHANNEL_NAMES[via] ?? via });
    return done
      ? this.say(owner, "decidedVia", { where, decision: done.toLowerCase() })
      : this.say(owner, "answeredVia", { where });
  }

  private clearPrompt(chatId: string, requestId: string) {
    if (this.prompts.get(chatId)?.requestId === requestId) this.prompts.delete(chatId);
  }

  /** A text that answers what this chat is being asked: numbers, or (for a question) words. */
  private async answerPrompt(owner: string, chatId: string, text: string): Promise<boolean> {
    const p = this.prompts.get(chatId);
    if (!p) return false;
    const numbers = /^\d+(\s*,\s*\d+)*$/.test(text)
      ? text.split(",").map((n) => Number(n.trim()) - 1)
      : undefined;
    if (p.kind === "secret") {
      const choice =
        numbers?.length === 1
          ? choicesOf(this.held.get(p.requestId))[numbers[0] as number]
          : undefined;
      if (!choice) return false;
      await this.settleSecret(owner, p.requestId, choice);
      return true;
    }
    if (p.kind === "move") {
      if (numbers?.length !== 1) return false;
      if (!this.moves.get(p.requestId)?.to[numbers[0] as number]) return false;
      this.background(this.settleMove(owner, chatId, p.requestId, numbers[0] as number));
      return true;
    }
    if (p.kind === "skill") {
      if (numbers?.length !== 1 || (numbers[0] !== 0 && numbers[0] !== 1)) return false;
      await this.o.host.skillUpdates?.decide(
        owner,
        p.requestId,
        numbers[0] === 0 ? "approve" : "reject",
        this.platform,
      );
      return true;
    }
    if (p.kind === "perm") {
      const n = numbers?.length === 1 ? numbers[0] : undefined;
      if (n !== 0 && n !== 1 && !(n === 2 && p.work)) return false;
      this.o.host.approvals.decide(
        owner,
        p.requestId,
        n === 1 ? "deny" : "allow",
        undefined,
        this.platform,
        n === 2 ? "work" : undefined,
      );
      return true;
    }
    const a = this.asking.get(p.requestId);
    const q = a?.info.questions[p.index];
    if (!a || !q || a.answers.length !== p.index) return false;
    if (numbers?.every((n) => n >= 0 && n < q.options.length)) {
      const picked = (q.multiSelect ? numbers : numbers.slice(0, 1)).map(
        (n) => q.options[n]?.label as string,
      );
      await this.settle(a, [...new Set(picked)]);
    } else await this.settle(a, [text]);
    return true;
  }

  private async onButton(owner: string, id: string) {
    const perm = id.match(/^perm:(.+):(allow|deny|work)$/);
    if (perm) {
      this.o.host.approvals.decide(
        owner,
        perm[1] as string,
        perm[2] === "deny" ? "deny" : "allow",
        undefined,
        this.platform,
        perm[2] === "work" ? "work" : undefined,
      );
      return;
    }
    const skill = id.match(/^xs:(.+):(approve|reject)$/);
    if (skill) {
      await this.o.host.skillUpdates?.decide(
        owner,
        skill[1] as string,
        skill[2] as "approve" | "reject",
        this.platform,
      );
      return;
    }
    const mv = id.match(/^mv:([0-9a-f]+):(\d+)$/);
    if (mv) {
      const chat = [...this.prompts].find(
        ([, p]) => p.kind === "move" && p.requestId === mv[1],
      )?.[0];
      if (chat) this.background(this.settleMove(owner, chat, mv[1] as string, Number(mv[2])));
      return;
    }
    const sec = id.match(/^sec:([0-9a-f]+):(send|clean|drop|vault|sure)$/);
    if (sec) {
      await this.settleSecret(owner, sec[1] as string, sec[2] as SecretChoice);
      return;
    }
    const q = id.match(/^q:(.+):(\d+):(\d+)$/);
    if (!q) return;
    const a = this.asking.get(q[1] as string);
    const index = Number(q[2]);
    const label = a?.info.questions[index]?.options[Number(q[3])]?.label;
    if (!a || a.ownerId !== owner || a.answers.length !== index || !label) return;
    await this.settle(a, [label]);
  }
}
