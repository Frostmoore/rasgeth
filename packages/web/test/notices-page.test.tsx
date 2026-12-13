// @vitest-environment jsdom
// P.1: Settings › Notifications and the page's own browser notifications. The switches per kind and
// the quiet hours are kept through the server's route; «Send a test notification» goes to the
// server and shows the browser's own; the permission button asks the browser once; the browser
// notification obeys the person's choices (the protocol's table), shows only when the page is out
// of view (a test shows at once) and a click focuses the page and opens the right place.
import { DEFAULT_NOTICE_SETTINGS, type NoticeSettings } from "@redgiant/protocol";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lang } from "../src/i18n.js";
import { type NoticeEnv, notifyPage } from "../src/notify.js";

const calls: [string, unknown[]][] = [];
let stored: NoticeSettings = DEFAULT_NOTICE_SETTINGS;
vi.mock("../src/api.js", async (orig) => {
  const real = await orig<typeof import("../src/api.js")>();
  class Api {
    constructor() {
      // biome-ignore lint/correctness/noConstructorReturn: a stand-in for the whole API
      return new Proxy(
        {},
        {
          get:
            (_t, name: string) =>
            (...args: unknown[]) => {
              calls.push([name, args]);
              if (name === "noticeSettings") return Promise.resolve(stored);
              if (name === "setNoticeSettings") {
                stored = args[0] as NoticeSettings;
                return Promise.resolve(stored);
              }
              return Promise.resolve(name === "sendTestNotice" ? { ok: true } : []);
            },
        },
      );
    }
  }
  class Live {
    send() {}
    close() {}
  }
  return { ...real, Api, Live };
});

const { NoticesPage } = await import("../src/components/NoticesPage.js");
const { GROUPS } = await import("../src/components/Settings.js");
const { noticeSettings, signIn } = await import("../src/state.js");
const { t } = await import("../src/i18n.js");

beforeEach(async () => {
  await signIn("t", { keep: false }).catch(() => {});
  lang.value = "it";
  calls.length = 0;
  stored = DEFAULT_NOTICE_SETTINGS;
  noticeSettings.value = null;
  vi.stubGlobal("Notification", class {} as never);
  (Notification as unknown as { permission: string }).permission = "default";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Settings › Notifications", () => {
  it("is a section of Settings, with a drawn icon", () => {
    const s = GROUPS.flatMap((g) => g.sections).find((x) => x.id === "notices");
    expect(s?.label()).toBe("Notifiche");
    expect(s?.icon).toBeTruthy();
  });

  it("shows the four switches and the quiet hours, and keeps a change on the server", async () => {
    const view = render(<NoticesPage />);
    await waitFor(() => view.getByText(t("ntAdvice")));
    // Our switches, never native checkboxes.
    expect(view.container.querySelector('input[type="checkbox"], input[type="radio"]')).toBeNull();
    const advice = view.getByText(t("ntAdvice")).closest(".st-switch-row") as HTMLElement;
    fireEvent.click(advice.querySelector("button") as HTMLElement);
    await waitFor(() => expect(stored.advice).toBe(false));
    expect(stored.requests).toBe(true);
    // The quiet hours: on by default, from 21:00 to 09:00.
    const from = view.getByLabelText(t("ntFrom")) as HTMLInputElement;
    expect(from.value).toBe("21:00");
    expect((view.getByLabelText(t("ntTo")) as HTMLInputElement).value).toBe("09:00");
    fireEvent.change(from, { target: { value: "22:30" } });
    await waitFor(() => expect(stored.quiet.from).toBe("22:30"));
    // Off: the hours go away.
    const quiet = view.getAllByText(t("ntQuiet"))[0]?.closest(".st-row") as HTMLElement;
    fireEvent.click(quiet.querySelector("button") as HTMLElement);
    await waitFor(() => expect(stored.quiet.on).toBe(false));
    await waitFor(() => expect(view.queryByLabelText(t("ntFrom"))).toBeNull());
  });

  it("sends a test notification to the server and says so", async () => {
    const view = render(<NoticesPage />);
    fireEvent.click(view.getByText(t("ntTestSend")));
    await waitFor(() => view.getByText(t("ntTestSent")));
    expect(calls.some(([n]) => n === "sendTestNotice")).toBe(true);
  });

  it("asks the browser for its permission with a button, once", async () => {
    const asked = vi.fn(async () => "granted");
    (Notification as unknown as { requestPermission: unknown }).requestPermission = asked;
    const view = render(<NoticesPage />);
    fireEvent.click(view.getByText(t("notifyEnable")));
    await waitFor(() => view.getByText(t("notifyOn")));
    expect(asked).toHaveBeenCalledTimes(1);
    expect(view.queryByText(t("notifyEnable"))).toBeNull();
  });

  it("says when the browser blocks them", () => {
    (Notification as unknown as { permission: string }).permission = "denied";
    const view = render(<NoticesPage />);
    expect(view.getByText(t("notifyBlocked"))).toBeTruthy();
  });

  it("has every text in both languages", () => {
    for (const k of [
      "ntSection",
      "ntQ",
      "ntLead",
      "ntRequests",
      "ntTasks",
      "ntMessages",
      "ntAdvice",
      "ntQuiet",
      "ntTestSend",
      "ntTestSent",
    ] as const) {
      lang.value = "it";
      const it = t(k);
      lang.value = "en";
      const en = t(k);
      expect(it).not.toBe("");
      expect(en).not.toBe(it);
    }
  });
});

describe("the browser's notifications", () => {
  const env = (o: Partial<NoticeEnv> = {}) => {
    const shown: { title: string; body: string; click: () => void }[] = [];
    const focus = vi.fn();
    const e: NoticeEnv = {
      supported: () => true,
      permission: () => "granted",
      hidden: () => true,
      minuteOfDay: () => 12 * 60,
      focus,
      show: (title, o2, click) => shown.push({ title, body: o2.body, click }),
      ...o,
    };
    return { e, shown, focus };
  };
  const nudge = { kind: "nudge" as const, title: "God", body: "Ciao", tag: "nudge:x" };

  it("shows when the page is out of view and the person allowed it; a click focuses and opens", () => {
    const { e, shown, focus } = env();
    const open = vi.fn();
    expect(notifyPage({ ...nudge, open }, DEFAULT_NOTICE_SETTINGS, e)).toBe(true);
    expect(shown).toHaveLength(1);
    shown[0]?.click();
    expect(focus).toHaveBeenCalled();
    expect(open).toHaveBeenCalled();
  });

  it("stays quiet in view, without permission, or without support", () => {
    expect(notifyPage(nudge, DEFAULT_NOTICE_SETTINGS, env({ hidden: () => false }).e)).toBe(false);
    expect(notifyPage(nudge, DEFAULT_NOTICE_SETTINGS, env({ permission: () => "default" }).e)).toBe(
      false,
    );
    expect(notifyPage(nudge, DEFAULT_NOTICE_SETTINGS, env({ supported: () => false }).e)).toBe(
      false,
    );
  });

  it("obeys the switches and the quiet hours; a dangerous request and a test break the hours", () => {
    const night = env({ minuteOfDay: () => 23 * 60 });
    expect(notifyPage(nudge, DEFAULT_NOTICE_SETTINGS, night.e)).toBe(false);
    expect(
      notifyPage({ ...nudge, kind: "request", critical: true }, DEFAULT_NOTICE_SETTINGS, night.e),
    ).toBe(true);
    expect(
      notifyPage(
        { ...nudge, kind: "request" },
        { ...DEFAULT_NOTICE_SETTINGS, requests: false },
        env().e,
      ),
    ).toBe(false);
    expect(notifyPage({ ...nudge, kind: "test" }, DEFAULT_NOTICE_SETTINGS, night.e, true)).toBe(
      true,
    );
    // Not yet loaded: the defaults apply.
    expect(notifyPage(nudge, null, env().e)).toBe(true);
  });

  it("a test shows even with the page in view", () => {
    const view = env({ hidden: () => false });
    expect(notifyPage({ ...nudge, kind: "test" }, DEFAULT_NOTICE_SETTINGS, view.e, true)).toBe(
      true,
    );
    expect(view.shown).toHaveLength(1);
  });
});
