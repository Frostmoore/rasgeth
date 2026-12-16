// Calendars (3.12.3): CalDAV accounts (iCloud, Nextcloud, Fastmail...: read and write),
// read-only iCal addresses (for example Google's secret iCal address) and, from p3.18.0, Google
// accounts signed in with the person's own OAuth app (read and write). The password, the refresh
// token, or an iCal address that is itself a secret, never leaves the keychain.
import { z } from "zod";

export const CalendarKind = z.enum(["caldav", "ics", "google"]);
export type CalendarKind = z.infer<typeof CalendarKind>;

/** A calendar as the page shows it: no password, and an iCal address only as its host. */
export const CalendarInfo = z.object({
  id: z.string(),
  name: z.string(),
  kind: CalendarKind,
  /**
   * CalDAV: the collection's address. iCal: only the host (the address is a secret). Google: the
   * calendar's id in the account.
   */
  url: z.string(),
  /** CalDAV: the user. Google: the account's address. */
  user: z.string().optional(),
  /** CalDAV and Google (owner or writer) can be written to; an iCal address is read only. */
  writable: z.boolean(),
  /** The agents may read it (and, CalDAV, ask to write); off until the person says so. */
  agents: z.boolean().optional(),
  createdAt: z.string(),
});
export type CalendarInfo = z.infer<typeof CalendarInfo>;

export const CalendarEvent = z.object({
  uid: z.string(),
  summary: z.string(),
  /** ISO 8601; a whole-day event is a plain date (YYYY-MM-DD). */
  start: z.string(),
  end: z.string().optional(),
  allDay: z.boolean(),
  location: z.string().optional(),
  description: z.string().optional(),
  calendar: z.string().optional(),
});
export type CalendarEvent = z.infer<typeof CalendarEvent>;

/** The person's Google app for calendars (p3.18.0): whether it is there, never its secret. */
export const GoogleCalendarApp = z.object({
  configured: z.boolean(),
  clientId: z.string().optional(),
});
export type GoogleCalendarApp = z.infer<typeof GoogleCalendarApp>;

/** A Google sign-in started: the consent page, and whether the person pastes the address back. */
export const GoogleSignIn = z.object({
  url: z.string(),
  /** Google goes back to an address that does not open: the person pastes it in the page. */
  paste: z.boolean(),
});
export type GoogleSignIn = z.infer<typeof GoogleSignIn>;

/** A Google sign-in finished: the account and its calendars added or signed in again. */
export const GoogleSignedIn = z.object({
  account: z.string(),
  added: z.array(CalendarInfo),
  renewed: z.number().int(),
});
export type GoogleSignedIn = z.infer<typeof GoogleSignedIn>;
