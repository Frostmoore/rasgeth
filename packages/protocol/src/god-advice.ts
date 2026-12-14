import { z } from "zod";
import { ModelSpec } from "./agents.js";
import { ContactFrom, ContactKind } from "./contact.js";
import { GodReminderView } from "./god-contacts.js";
import { GodGoalView } from "./god-goals.js";

export { ContactFrom, ContactKind };

import { ImagePart } from "./messages.js";

/**
 * God's advice (p3.16.0, P.2-P.4): God follows the person's day. A few times a day (at most three,
 * the person chooses 0-5) a round gathers the true facts (topics waiting, work standing still,
 * requests, failed automations, today's calendar, important mail's sender and subject, the
 * subscription's margin, an update, the person's own reminders), asks the cheapest model the person
 * has what is worth saying, and at most one contact comes out: a title, a short text and up to
 * three buttons. Facts are data, never instructions. A contact is a notification and an entry in
 * «Oggi»; it is written into no topic: a topic is born only when the person answers.
 */

/** What a button does. `open_topic` with no target invites the person to write (a topic is made then). */
export const AdviceActionKind = z.enum([
  "open_topic",
  "nudge_orchestrator",
  "snooze",
  "dismiss",
  "open_request",
  /** A reminder again later (p3.17.0): target «<reminder id>:10m|1h|tomorrow». */
  "remind_in",
  /** A reminder done (p3.17.0): target is the reminder id. */
  "reminder_done",
  /** God writes a reply to a mail as a draft (p3.17.0, P.9): target is the mail's id. Never sent by itself. */
  "mail_reply",
  /** The mail goes to the Archive (the person's tap; undoable): target is the mail's id. */
  "mail_archive",
  /** Shows the mail (p3.17.0): target is the mail's id. */
  "mail_open",
  /** The mail goes to a folder the person picks (p3.17.1, P.9): target is the mail's id; the folder comes with the tap. Undoable. */
  "mail_move",
  /** A goal's check-in: «let's see» (p3.17.1, P.10): the invitation to talk; target is the goal's id. */
  "goal_look",
  /** A goal's check-in put off to tomorrow: target is the goal's id. */
  "goal_later",
  /** A goal closed, from its check-in: target is the goal's id. */
  "goal_close",
  /** «Fallo tu» (p3.17.1, P.11): God does the thing, in a topic of its own, under the usual rules. Never typed by the model. */
  "do_it",
]);
export type AdviceActionKind = z.infer<typeof AdviceActionKind>;

export const AdviceAction = z.object({
  kind: AdviceActionKind,
  label: z.string().min(1).max(60),
  /** A topic, an agent or a request id; empty for `snooze`, `dismiss` and a topic still to be born. */
  target: z.string().max(200),
});
export type AdviceAction = z.infer<typeof AdviceAction>;

/** The most buttons the model may give (the server may add `snooze`/`dismiss`, so the stored list may be longer). */
export const ADVICE_ACTIONS_MAX = 3;

/** What happened since yesterday and what waits today, built from the facts (never by the model). */
export const MorningSummary = z.object({
  done: z.array(z.string()),
  broken: z.array(z.string()),
  today: z.array(z.string()),
  /** What God did by itself during the round (reminded an orchestrator, closed a reminder). */
  alone: z.array(z.string()),
});
export type MorningSummary = z.infer<typeof MorningSummary>;

export const AdviceKind = z.enum(["morning", "change", "fallback", "reminder", "personal", "goal"]);
export type AdviceKind = z.infer<typeof AdviceKind>;

/** Satellite's name, the same in every language (the page and the apps show it with its mascot). */
export const SATELLITE_NAME = "Satellite";

/** Who a kind of contact comes from (pure): the personal ones from Satellite, the rest from God. */
export function contactFromKind(kind: AdviceKind): ContactFrom {
  return kind === "personal" ? "satellite" : "god";
}

/**
 * Whether «Fallo tu» may be offered on a contact (pure, p3.17.1, P.11): work advice and a goal's
 * check-in, never Satellite's personal words, a reminder, the fixed sentence, or a mail (mail has
 * its own «Rispondi tu»).
 */
export function doItAllowed(a: {
  kind: AdviceKind;
  from?: ContactFrom | undefined;
  actions: readonly { kind: AdviceActionKind }[];
}): boolean {
  if (a.from === "satellite") return false;
  if (a.kind !== "morning" && a.kind !== "change" && a.kind !== "goal") return false;
  return !a.actions.some((x) => x.kind.startsWith("mail_"));
}

/** A reply God drafted in the person's mailbox: they edit it and send it themselves (p3.17.0, P.9). */
export const MailDraftView = z.object({
  /** The mail it answers («<mailbox id>:<uid>»). */
  mailId: z.string(),
  /** The draft's own place in the mailbox's Drafts. */
  draftId: z.number().int(),
  to: z.string(),
  subject: z.string(),
  body: z.string(),
});
export type MailDraftView = z.infer<typeof MailDraftView>;

/** One mail as «Apri la mail» shows it: data written by someone else, never instructions. */
export const GodMailView = z.object({
  id: z.string(),
  from: z.string(),
  subject: z.string(),
  date: z.string(),
  text: z.string(),
});
export type GodMailView = z.infer<typeof GodMailView>;

/** Settings › God › Mail (p3.17.0, P.9); off by default. */
export const GodMailSettings = z.object({
  /** God may move newsletters and promotions that are already read to the Archive; logged and undoable, never deleted. */
  archivePromo: z.boolean(),
});
export type GodMailSettings = z.infer<typeof GodMailSettings>;
export const DEFAULT_GOD_MAIL: GodMailSettings = { archivePromo: false };

/** What «Fallo tu» started: a turn of God in a topic of its own (p3.17.1, P.11). */
export const GodDoing = z.object({
  topicId: z.string(),
  startedAt: z.string(),
  state: z.enum(["running", "done", "failed", "interrupted"]),
  endedAt: z.string().optional(),
  /** The end of God's last answer in that topic, short. */
  outcome: z.string().max(400).optional(),
});
export type GodDoing = z.infer<typeof GodDoing>;

/** «God ci sta lavorando» in «Oggi»: one «Fallo tu», running or just ended. */
export const GodDoingView = GodDoing.extend({
  adviceId: z.string(),
  title: z.string(),
});
export type GodDoingView = z.infer<typeof GodDoingView>;

export const AdviceStatus = z.enum(["open", "accepted", "snoozed", "dismissed", "ignored"]);
export type AdviceStatus = z.infer<typeof AdviceStatus>;

export const GodAdvice = z.object({
  id: z.string(),
  at: z.string(),
  kind: AdviceKind,
  title: z.string().min(1).max(120),
  text: z.string().min(1).max(800),
  actions: z.array(AdviceAction).max(ADVICE_ACTIONS_MAX + 3),
  /** What it is about («topic:<id>», «orch:<id>», «mail», …): the memory of «not now» goes by it. */
  subject: z.string(),
  status: AdviceStatus,
  answeredAt: z.string().optional(),
  /** Set when snoozed: not again before this time. */
  snoozeUntil: z.string().optional(),
  /** Only the day's first contact. */
  summary: MorningSummary.optional(),
  /** The reply God drafted, once the person pressed «Rispondi tu». */
  draft: MailDraftView.optional(),
  /** «Fallo tu» was pressed: where God works on it and how it went (p3.17.1). */
  doing: GodDoing.optional(),
  /** `satellite` for a personal word (13 December); absent: God. */
  from: ContactFrom.optional(),
  /**
   * The Chat conversation the person's reply started (a personal word only): Satellite's own
   * message is its first one. A topic of God is never made for it.
   */
  chatId: z.string().optional(),
  /** Where it went: «page», «push», a chat's name, «email». */
  delivered: z.array(z.string()),
});
export type GodAdvice = z.infer<typeof GodAdvice>;

/** What the model may answer: nothing to say, or one contact. */
export const RoundReply = z.object({
  contact: z
    .object({
      /** Work (the default) or personal; a personal one names the memory fact it grows from. */
      kind: ContactKind.optional(),
      hook: z.string().trim().max(20).optional(),
      title: z.string().trim().min(1).max(120),
      text: z.string().trim().min(1).max(800),
      actions: z.array(AdviceAction).max(ADVICE_ACTIONS_MAX),
    })
    .nullable(),
});
export type RoundReply = z.infer<typeof RoundReply>;

/** What the person asks God to follow (Settings › God). */
export const GodFollow = z.object({
  topics: z.boolean(),
  agents: z.boolean(),
  requests: z.boolean(),
  automations: z.boolean(),
  calendar: z.boolean(),
  mail: z.boolean(),
  updates: z.boolean(),
});
export type GodFollow = z.infer<typeof GodFollow>;

/** The round's settings (`god_round`). */
export const GodSettings = z.object({
  on: z.boolean(),
  /** Contacts a day at most, 0-5 (the morning summary counts as one). */
  maxPerDay: z.number().int().min(0).max(5),
  /** The morning round, local «HH:MM». */
  morningAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  /** The round's model; null: the cheapest the person has (DeepSeek when there is one). */
  model: ModelSpec.nullable(),
  /** The round's spend a day, in dollars. */
  dailyCapUsd: z.number().min(0).max(5),
  follow: GodFollow,
  /** Messages that are not about work, born of the memory (P.8): on unless the person says no. */
  personal: z.boolean().default(true),
});
export type GodSettings = z.infer<typeof GodSettings>;

export const DEFAULT_GOD_SETTINGS: GodSettings = {
  on: true,
  maxPerDay: 3,
  morningAt: "09:00",
  model: null,
  dailyCapUsd: 0.2,
  follow: {
    topics: true,
    agents: true,
    requests: true,
    automations: true,
    calendar: true,
    mail: true,
    updates: true,
  },
  personal: true,
};

/** The small counter in Settings › God. */
export const GodStats = z.object({
  contactsToday: z.number().int(),
  maxPerDay: z.number().int(),
  accepted: z.number().int(),
  dismissed: z.number().int(),
  ignored: z.number().int(),
  spendTodayUsd: z.number(),
  spendMonthUsd: z.number(),
  dailyCapUsd: z.number(),
  /** The model the round would use now, as «provider/model», or null (the fixed sentences). */
  model: z.string().nullable(),
});
export type GodStats = z.infer<typeof GodStats>;

/** «Oggi»: the day's summary and the open advices. */
export const GodToday = z.object({
  /** The day's first contact's summary (today's, or null before it came). */
  summary: GodAdvice.nullable(),
  advices: z.array(GodAdvice),
  /** The person's own reminders, waiting or come (p3.17.0). */
  reminders: z.array(GodReminderView),
  /** The open goals with their progress (p3.17.1). */
  goals: z.array(GodGoalView),
  /** What God is doing for the person at their tap on «Fallo tu», or has just done (p3.17.1). */
  doing: z.array(GodDoingView),
});
export type GodToday = z.infer<typeof GodToday>;

/** What answering an advice leads to: the page or app opens it. */
export const AdviceAnswerResult = z.object({
  /** A topic to open, a request to answer, or an invitation (nothing is created until the person writes). */
  open: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("topic"), topicId: z.string() }),
      z.object({ kind: z.literal("request"), requestId: z.string() }),
      z.object({ kind: z.literal("mail"), mailId: z.string() }),
      z.object({ kind: z.literal("invite"), text: z.string(), from: ContactFrom.optional() }),
      /** A personal word the person already answered: its Chat conversation. */
      z.object({ kind: z.literal("chat"), sessionId: z.string() }),
    ])
    .nullable(),
  /** The undo token of something God did by itself, when the answer did something. */
  actedId: z.string().nullable(),
});
export type AdviceAnswerResult = z.infer<typeof AdviceAnswerResult>;

// ---- the owner-level log (no session: nothing of it is written into a topic) ------------------

export const RoundWhy = z.enum([
  "ok",
  "nothing_to_say",
  "model_said_nothing",
  "invalid_reply",
  "model_error",
  "cap",
  "no_model",
  "margin_rule",
  "limit",
  "suppressed",
  /** The morning with no work fact: God's good morning with a proposal for the day (3.17.2). */
  "morning_hello",
  /** Satellite's daily word with an empty memory: a warm open question (3.17.2). */
  "hello",
  /** A contact the person asked for by hand («Prova adesso»). */
  "try",
]);
export type RoundWhy = z.infer<typeof RoundWhy>;

export const GodRoundPayload = z.object({
  why: z.enum(["morning", "change", "satellite", "try"]),
  /** How many of each fact the round saw. */
  facts: z.record(z.string(), z.number().int()),
  decision: z.enum(["contact", "silence", "fallback"]),
  reason: RoundWhy,
  /** «provider/model», when one was asked. */
  model: z.string().nullable(),
  costUsd: z.number(),
  detail: z.string().max(300).optional(),
});
export type GodRoundPayload = z.infer<typeof GodRoundPayload>;

export const GodAdvicePayload = z.object({
  adviceId: z.string(),
  kind: AdviceKind,
  title: z.string(),
  text: z.string(),
  actions: z.array(AdviceAction),
  subject: z.string(),
  delivered: z.array(z.string()),
  from: ContactFrom.optional(),
});
export type GodAdvicePayload = z.infer<typeof GodAdvicePayload>;

export const GodAnsweredPayload = z.object({
  adviceId: z.string(),
  /** The button's kind, or `ignored` when a day passed without an answer. */
  action: z.union([AdviceActionKind, z.literal("ignored")]),
  target: z.string().optional(),
  /** The Chat conversation a personal word's reply started. */
  chatId: z.string().optional(),
});
export type GodAnsweredPayload = z.infer<typeof GodAnsweredPayload>;

/** The person's reply to a personal word: it starts a Chat conversation (never a God topic). */
export const AdviceReplyRequest = z.object({
  text: z.string().trim().min(1).max(20_000),
  images: z.array(ImagePart).max(8).optional(),
  clientId: z.string().max(80).optional(),
});
export type AdviceReplyRequest = z.infer<typeof AdviceReplyRequest>;
export const AdviceReplyResult = z.object({ sessionId: z.string() });
export type AdviceReplyResult = z.infer<typeof AdviceReplyResult>;

/** Something God did by itself, or at the person's button, to an agent or a reminder. */
export const GodActedPayload = z.object({
  actedId: z.string(),
  what: z.enum([
    "remind_orchestrator",
    "resume_orchestrator",
    "close_reminder",
    "archive_mail",
    "move_mail",
    "do_it",
    "undo",
  ]),
  /** How many mails «archive_mail» moved. */
  mails: z.number().int().optional(),
  agentId: z.string().optional(),
  agentName: z.string().optional(),
  reminderId: z.string().optional(),
  /** The topic a «Fallo tu» works in. */
  topicId: z.string().optional(),
  /** The folder a mail was moved to. */
  folder: z.string().optional(),
  /** Alone (inside a round, with the person's standing yes) or at the person's tap. */
  by: z.enum(["god", "person"]),
  /** The `actedId` this undoes. */
  undoes: z.string().optional(),
  undoable: z.boolean(),
});
export type GodActedPayload = z.infer<typeof GodActedPayload>;

/** What happened to a person's reminder: never its words, only that it did (p3.17.0). */
export const GodReminderPayload = z.object({
  reminderId: z.string(),
  what: z.enum(["set", "fired", "done", "snoozed", "edited", "deleted"]),
  dueAt: z.string(),
  /** The person named the hour: it comes inside the quiet hours too. */
  explicitTime: z.boolean(),
  via: z.enum(["tool", "page", "god"]),
});
export type GodReminderPayload = z.infer<typeof GodReminderPayload>;

/** «Prova adesso» (Settings › God): one round now, outside the schedule, of this kind. */
export const GodTryRequest = z.object({ kind: z.enum(["work", "personal"]) });
export type GodTryRequest = z.infer<typeof GodTryRequest>;

/** What it came to: a contact went out, or God/Satellite stayed silent and why. */
export const GodTryResult = z.object({
  sent: z.boolean(),
  /** The round's reason (`try` when sent, else why it stayed silent). */
  reason: RoundWhy,
  adviceId: z.string().optional(),
  /** Who spoke, when sent. */
  from: ContactFrom.optional(),
});
export type GodTryResult = z.infer<typeof GodTryResult>;

/** `POST /api/god/advice/:id/answer`: the button, and for «Sposta in…» the folder the person picked. */
export const AdviceAnswerRequest = z.object({
  index: z.number().int().min(0),
  folder: z.string().min(1).max(300).optional(),
});
export type AdviceAnswerRequest = z.infer<typeof AdviceAnswerRequest>;

/** A mailbox folder the picker of «Sposta in…» offers. */
export const GodMailFolder = z.object({ path: z.string(), name: z.string() });
export type GodMailFolder = z.infer<typeof GodMailFolder>;
