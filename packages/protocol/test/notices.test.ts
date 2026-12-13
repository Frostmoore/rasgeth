// The rule of the notices (P.1): which kinds go, and what the quiet hours do (hold, never drop),
// as tables; the same rule the server, the page and the app apply.
import { describe, expect, it } from "vitest";
import {
  collapseHeld,
  DEFAULT_NOTICE_SETTINGS,
  inQuietHours,
  localMinuteOfDay,
  type NoticeSettings,
  noticeAllowed,
  noticeVerdict,
  quietEndsAt,
} from "../src/index.js";

const S = DEFAULT_NOTICE_SETTINGS;
const at = (h: number, m = 0) => h * 60 + m;

describe("the quiet hours", () => {
  it("cross midnight, include the start and exclude the end", () => {
    const table: [number, boolean][] = [
      [at(20, 59), false],
      [at(21), true],
      [at(0), true],
      [at(8, 59), true],
      [at(9), false],
      [at(12), false],
    ];
    for (const [m, want] of table) expect(inQuietHours(S.quiet, m), String(m)).toBe(want);
    expect(inQuietHours({ on: false, from: "21:00", to: "09:00" }, at(23))).toBe(false);
    expect(inQuietHours({ on: true, from: "10:00", to: "10:00" }, at(10))).toBe(false);
  });

  it("end at the next «to», to the minute", () => {
    const t = (iso: string) => Date.parse(iso);
    const cases: [string, string][] = [
      ["2026-12-13T22:00:00Z", "2026-12-14T09:00:00.000Z"],
      ["2026-12-14T03:10:45Z", "2026-12-14T09:00:00.000Z"],
      ["2026-12-14T08:59:59Z", "2026-12-14T09:00:00.000Z"],
    ];
    for (const [now, end] of cases)
      expect(
        new Date(quietEndsAt(S.quiet, localMinuteOfDay(t(now), 0), t(now))).toISOString(),
      ).toBe(end);
    // The person's clock: 22:00 UTC is 23:00 in Rome; their 09:00 is 08:00 UTC.
    const now = t("2026-12-13T22:00:00Z");
    expect(new Date(quietEndsAt(S.quiet, localMinuteOfDay(now, 60), now)).toISOString()).toBe(
      "2026-12-14T08:00:00.000Z",
    );
  });
});

describe("what happens to a notice (send, hold or drop)", () => {
  const off = (k: keyof NoticeSettings): NoticeSettings => ({ ...S, [k]: false });
  const rows: [string, Parameters<typeof noticeVerdict>[0], NoticeSettings, number, string][] = [
    ["a request by day", { kind: "request" }, S, at(12), "send"],
    ["a request at night is held", { kind: "request" }, S, at(23), "hold"],
    ["a critical request at night goes", { kind: "request", critical: true }, S, at(23), "send"],
    [
      "a critical request, kind off, is dropped",
      { kind: "request", critical: true },
      off("requests"),
      at(12),
      "drop",
    ],
    ["a withdrawal at night goes", { kind: "request", closed: {} }, S, at(23), "send"],
    [
      "a withdrawal with the kind off goes",
      { kind: "request", closed: {} },
      off("requests"),
      at(12),
      "send",
    ],
    ["a test at night goes", { kind: "test" }, S, at(23), "send"],
    ["a nudge at night is held", { kind: "nudge" }, S, at(23), "hold"],
    ["a nudge with advice off is dropped", { kind: "nudge" }, off("advice"), at(12), "drop"],
    ["a personal word by day", { kind: "nudge", contact: "personal" }, S, at(12), "send"],
    ["a personal word at night is held", { kind: "nudge", contact: "personal" }, S, at(23), "hold"],
    [
      "a personal word with its own switch off is dropped",
      { kind: "nudge", contact: "personal" },
      off("personal"),
      at(12),
      "drop",
    ],
    [
      "a personal word still goes when only advice is off",
      { kind: "nudge", contact: "personal" },
      off("advice"),
      at(12),
      "send",
    ],
    [
      "advice with only the personal switch off still goes",
      { kind: "nudge" },
      off("personal"),
      at(12),
      "send",
    ],
    ["a task at night is held", { kind: "task" }, S, at(2), "hold"],
    ["an automation, tasks off, is dropped", { kind: "automation" }, off("tasks"), at(12), "drop"],
    ["a message by day", { kind: "message" }, S, at(10), "send"],
    ["a message, off, at night is dropped", { kind: "message" }, off("messages"), at(23), "drop"],
  ];
  for (const [name, n, s, m, want] of rows)
    it(name, () => {
      expect(noticeVerdict(n, s, m)).toBe(want);
      expect(noticeAllowed(n, s, m)).toBe(want === "send");
    });
});

describe("collapsing what was held", () => {
  it("keeps the newest per conversation and kind, in order", () => {
    const list = [
      { kind: "message" as const, sessionId: "a", n: 1 },
      { kind: "message" as const, sessionId: "b", n: 2 },
      { kind: "message" as const, sessionId: "a", n: 3 },
      { kind: "nudge" as const, n: 4 },
      { kind: "nudge" as const, n: 5 },
      { kind: "task" as const, sessionId: "a", n: 6 },
    ];
    expect(collapseHeld(list).map((x) => x.n)).toEqual([2, 3, 5, 6]);
  });
});
