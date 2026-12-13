import { z } from "zod";
import { inQuietHours, type NoticeSettings } from "./notices.js";

/**
 * God's contacts and the reply hours (p3.17.0, P.6). God's contacts reach the app and the page
 * only (the person's choice: no chat, no email). Pure rules here, tested as tables.
 */

// ---- the reply hours (P.6) -----------------------------------------------------------------------

/** What the person's answers must be, at least, before God moves the morning round. */
export const REPLY_MIN_ANSWERS = 5;
/** Only the last 30 days count. */
export const REPLY_WINDOW_DAYS = 30;
/** The morning round moves at most this far from the chosen time. */
export const REPLY_SHIFT_MAX_MIN = 60;

export const GodHours = z.object({
  /** Move the morning round toward the hour the person usually answers; off keeps the exact time. */
  follow: z.boolean(),
});
export type GodHours = z.infer<typeof GodHours>;
export const DEFAULT_GOD_HOURS: GodHours = { follow: true };

export const GodHoursView = z.object({
  follow: z.boolean(),
  /** The time the person chose («HH:MM»). */
  chosen: z.string(),
  /** The time God writes at (the chosen one when it does not move). */
  effective: z.string(),
  /** The hour the person usually answers, when there are enough answers. */
  median: z.string().nullable(),
  answers: z.number().int(),
});
export type GodHoursView = z.infer<typeof GodHoursView>;

const clock = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** The median minute of the day of the answers, or null when there are too few (pure). */
export function replyMedian(minutes: readonly number[]): number | null {
  if (minutes.length < REPLY_MIN_ANSWERS) return null;
  const s = [...minutes].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2
    ? (s[mid] as number)
    : Math.round(((s[mid - 1] as number) + (s[mid] as number)) / 2);
}

/**
 * The morning time to use (pure): the chosen one moved toward the median hour of the person's
 * answers, at most an hour either way, to a multiple of five minutes, never into the quiet hours,
 * and not at all when the person keeps the exact time or there are too few answers.
 */
export function morningFor(
  chosen: string,
  answerMinutes: readonly number[],
  hours: GodHours,
  quiet: NoticeSettings["quiet"],
): GodHoursView {
  const median = replyMedian(answerMinutes);
  const base = minutesOf(chosen);
  const view = (effective: number): GodHoursView => ({
    follow: hours.follow,
    chosen,
    effective: clock(effective),
    median: median === null ? null : clock(median),
    answers: answerMinutes.length,
  });
  if (!hours.follow || median === null) return view(base);
  const near = Math.min(base + REPLY_SHIFT_MAX_MIN, Math.max(base - REPLY_SHIFT_MAX_MIN, median));
  const at = Math.min(1439, Math.max(0, Math.round(near / 5) * 5));
  return view(inQuietHours(quiet, at) ? base : at);
}

// ---- the person's reminders (P.6) ----------------------------------------------------------------

/** A reminder as the page and the app list it (never the server's private bookkeeping). */
export const GodReminderView = z.object({
  id: z.string(),
  text: z.string(),
  /** When it is due (ISO). */
  dueAt: z.string(),
  /** The person named the hour: it comes even inside the quiet hours. */
  explicitTime: z.boolean(),
  /** `waiting` for its time, `fired` came and waits for «Done». */
  state: z.enum(["waiting", "fired"]),
});
export type GodReminderView = z.infer<typeof GodReminderView>;

/** `PATCH /api/god/reminders/:id`: change the words or the time. */
export const GodReminderEdit = z.object({
  text: z.string().trim().min(1).max(300).optional(),
  /** ISO 8601, or words the same reader as the tool understands («domani alle 9»). */
  when: z.string().trim().min(1).max(120).optional(),
});
export type GodReminderEdit = z.infer<typeof GodReminderEdit>;

/** What a snooze button asks for (the target after the colon). */
export const REMIND_IN = ["10m", "1h", "tomorrow"] as const;
export type RemindIn = (typeof REMIND_IN)[number];
