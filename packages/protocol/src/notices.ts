// The inbox of notices (P.1, 3.16): every notification the server would push to a device is also
// kept in a small queue for that device, so an app (or a page) that is closed can ask «what is
// new» when it wakes (Android's periodic work, the desktop's tray) with no push distributor.
// The person's choices (which kinds, quiet hours) are pure rules here, tested as tables, and
// applied twice: by the server when it queues, and by the device when it shows.
import { z } from "zod";
import { PushNotice } from "./push.js";

/** What the person switches on or off: the kinds of notice are grouped in four. */
export const NoticeGroup = z.enum(["requests", "tasks", "messages", "advice", "personal"]);
export type NoticeGroup = z.infer<typeof NoticeGroup>;

const Clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const NoticeSettings = z.object({
  /** Requests and questions to the person. */
  requests: z.boolean(),
  /** Tasks and automations that finished. */
  tasks: z.boolean(),
  /** An agent's answer when nobody watches the conversation. */
  messages: z.boolean(),
  /** God's advice and nudges. */
  advice: z.boolean(),
  /** God's words that are not about work (p3.17.0, P.8). */
  personal: z.boolean().default(true),
  /** Quiet hours (local clock of the device, from inclusive to exclusive; may cross midnight). */
  quiet: z.object({ on: z.boolean(), from: Clock, to: Clock }),
});
export type NoticeSettings = z.infer<typeof NoticeSettings>;

export const DEFAULT_NOTICE_SETTINGS: NoticeSettings = {
  requests: true,
  tasks: true,
  messages: true,
  advice: true,
  personal: true,
  quiet: { on: true, from: "21:00", to: "09:00" },
};

/** Which switch a kind of notice belongs to (a test always goes: null). */
export function noticeGroup(
  kind: PushNotice["kind"],
  contact?: PushNotice["contact"],
): NoticeGroup | null {
  if (kind === "nudge" && contact === "personal") return "personal";
  switch (kind) {
    case "request":
    case "question":
      return "requests";
    case "task":
    case "automation":
      return "tasks";
    case "message":
      return "messages";
    case "nudge":
      return "advice";
    case "test":
      return null;
  }
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Whether a local time of day (minutes since midnight) falls in the quiet hours. */
export function inQuietHours(q: NoticeSettings["quiet"], minuteOfDay: number): boolean {
  if (!q.on) return false;
  const from = minutes(q.from);
  const to = minutes(q.to);
  if (from === to) return false;
  return from < to
    ? minuteOfDay >= from && minuteOfDay < to
    : minuteOfDay >= from || minuteOfDay < to;
}

/** The local minute of the day (0-1439) of a time; `offsetMin` is minutes east of UTC. */
export function localMinuteOfDay(now: number, offsetMin: number): number {
  const d = new Date(now + offsetMin * 60_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

/**
 * When the quiet hours that hold `minuteOfDay` end, as a time (ms): the next local `to`, to the
 * minute. Meaningful only while `inQuietHours` is true.
 */
export function quietEndsAt(q: NoticeSettings["quiet"], minuteOfDay: number, now: number): number {
  const wait = (minutes(q.to) - minuteOfDay + 1440) % 1440;
  return now - (now % 60_000) + wait * 60_000;
}

/** What happens to a notice now: shown, held until the quiet hours end, or dropped. */
export type NoticeVerdict = "send" | "hold" | "drop";

/**
 * What to do with a notice now (pure). A withdrawal always goes (it only takes a notice away), a
 * test always goes, a kind switched off is dropped, a truly dangerous request breaks the quiet
 * hours, and anything else that falls in the quiet hours is held until they end.
 */
export function noticeVerdict(
  n: Pick<PushNotice, "kind" | "critical" | "closed" | "explicit"> &
    Pick<Partial<PushNotice>, "contact">,
  s: NoticeSettings,
  minuteOfDay: number,
): NoticeVerdict {
  if (n.closed) return "send";
  const group = noticeGroup(n.kind, n.contact);
  if (group === null) return "send";
  if (!s[group]) return "drop";
  // A truly dangerous request, or the very time the person asked for, breaks the quiet hours.
  if (n.critical || n.explicit) return "send";
  return inQuietHours(s.quiet, minuteOfDay) ? "hold" : "send";
}

/** Whether a notice may be shown right now (pure): `noticeVerdict` is «send». */
export function noticeAllowed(
  n: Pick<PushNotice, "kind" | "critical" | "closed" | "explicit"> &
    Pick<Partial<PushNotice>, "contact">,
  s: NoticeSettings,
  minuteOfDay: number,
): boolean {
  return noticeVerdict(n, s, minuteOfDay) === "send";
}

/**
 * When the held notices are let out, at most one per conversation and kind remains, the newest
 * (pure; the order of the rest is kept). Notices without a conversation collapse by kind.
 */
export function collapseHeld<T extends Pick<PushNotice, "kind" | "sessionId">>(list: T[]): T[] {
  const last = new Map<string, number>();
  for (const [i, n] of list.entries()) last.set(`${n.kind}:${n.sessionId ?? ""}`, i);
  return list.filter((n, i) => last.get(`${n.kind}:${n.sessionId ?? ""}`) === i);
}

/** One notice in a device's inbox. */
export const InboxNotice = z.object({
  /** Increasing: the next ask is `?after=<the last one seen>`. */
  cursor: z.number().int(),
  at: z.string(),
  notice: PushNotice,
});
export type InboxNotice = z.infer<typeof InboxNotice>;

/** `GET /api/devices/me/notices?after=<cursor>`. */
export const InboxResponse = z.object({
  notices: z.array(InboxNotice),
  /** The cursor to ask from next time (the last notice's, or the one asked when none). */
  cursor: z.number().int(),
  /** The person's choices, so the device applies the quiet hours when it shows. */
  settings: NoticeSettings,
});
export type InboxResponse = z.infer<typeof InboxResponse>;

/** The inbox keeps at most this many notices per device, each for this long. */
export const INBOX_CAP = 100;
export const INBOX_TTL_MS = 7 * 86_400_000;
