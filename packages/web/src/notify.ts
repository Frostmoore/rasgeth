// The page's own notifications (P.1, 3.16): the browser's, with the person's permission, from what
// reaches the page over the live connection while the tab is open (it shows them only when the
// page is not in view; a test shows at once). The person's choices (which kinds, quiet hours) are
// the protocol's `noticeAllowed`, the same rule the server and the app apply. A click focuses the
// page and opens the right place. The browser is injected so that the rules are tested.
import {
  DEFAULT_NOTICE_SETTINGS,
  type NoticeSettings,
  noticeAllowed,
  type PushNotice,
} from "@redgiant/protocol";

/** What the page needs of the browser. */
export interface NoticeEnv {
  supported: () => boolean;
  permission: () => "default" | "denied" | "granted";
  /** The page is not in view (another tab or window in front). */
  hidden: () => boolean;
  /** Minutes since midnight on the person's clock. */
  minuteOfDay: () => number;
  focus: () => void;
  show: (title: string, o: { body: string; tag?: string }, onClick: () => void) => void;
}

export const browserEnv: NoticeEnv = {
  supported: () => typeof Notification !== "undefined",
  permission: () => (typeof Notification === "undefined" ? "denied" : Notification.permission),
  hidden: () => typeof document !== "undefined" && document.hidden,
  minuteOfDay: () => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  },
  focus: () => window.focus(),
  show: (title, o, onClick) => {
    try {
      const n = new Notification(title, o);
      n.onclick = () => {
        onClick();
        n.close();
      };
    } catch {}
  },
};

export interface PageNotice {
  kind: PushNotice["kind"];
  critical?: boolean;
  title: string;
  body: string;
  tag?: string;
  /** Where a click goes (a conversation, a topic, God's screen). */
  open?: () => void;
}

/**
 * Shows [n] as a browser notification when the person allowed them, the choices let it through
 * and the page is not in view (or [force]: the test). True when it was shown.
 */
export function notifyPage(
  n: PageNotice,
  settings: NoticeSettings | null,
  env: NoticeEnv = browserEnv,
  force = false,
): boolean {
  if (!env.supported() || env.permission() !== "granted") return false;
  if (!force && !env.hidden()) return false;
  const s = settings ?? DEFAULT_NOTICE_SETTINGS;
  if (!noticeAllowed({ kind: n.kind, ...(n.critical && { critical: true }) }, s, env.minuteOfDay()))
    return false;
  env.show(n.title, { body: n.body, ...(n.tag && { tag: n.tag }) }, () => {
    env.focus();
    n.open?.();
  });
  return true;
}
