// God's reply hours and the hour a reminder names (P.6): pure rules, as tables.
import { describe, expect, it } from "vitest";
import { morningFor, noticeVerdict, replyMedian } from "../src/index.js";

const quiet = { on: true, from: "21:00", to: "09:00" };
const min = (h: number, m = 0) => h * 60 + m;

describe("the reply hours", () => {
  const answers = (...m: number[]) => m;
  it("the median needs at least five answers", () => {
    expect(replyMedian(answers(570, 580, 590, 600))).toBeNull();
    expect(replyMedian(answers(570, 580, 590, 600, 610))).toBe(590);
    expect(replyMedian(answers(540, 560, 580, 600, 620, 640))).toBe(590);
  });
  it("moves the morning toward the median, at most an hour, in steps of five minutes", () => {
    const follow = { follow: true };
    const at = (chosen: string, a: number[]) => morningFor(chosen, a, follow, quiet).effective;
    expect(at("09:00", [min(9, 40), min(9, 35), min(9, 45), min(9, 40), min(9, 41)])).toBe("09:40");
    // Far later than an hour: only an hour.
    expect(at("09:00", [min(14), min(14), min(15), min(14), min(16)])).toBe("10:00");
    // Earlier than the chosen time, but the quiet hours (until 09:00) never let it in.
    expect(at("09:30", [min(8), min(8, 10), min(7, 50), min(8), min(8, 5)])).toBe("09:30");
    expect(at("10:30", [min(9, 20), min(9, 30), min(9, 25), min(9, 40), min(9, 35)])).toBe("09:30");
    // Too few answers: no move.
    expect(at("09:00", [min(10), min(10)])).toBe("09:00");
  });
  it("keeps the exact time when the person says so, and tells what it saw", () => {
    const v = morningFor(
      "09:00",
      [min(9, 40), min(9, 40), min(9, 40), min(9, 40), min(9, 40)],
      { follow: false },
      quiet,
    );
    expect(v).toEqual({
      follow: false,
      chosen: "09:00",
      effective: "09:00",
      median: "09:40",
      answers: 5,
    });
  });
});

describe("a reminder at the very hour the person named", () => {
  const night = min(23);
  it("is held in the quiet hours, unless the hour is the person's own choice", () => {
    expect(noticeVerdict({ kind: "nudge" }, DEFAULT_NOTICE, night)).toBe("hold");
    expect(noticeVerdict({ kind: "nudge", explicit: true }, DEFAULT_NOTICE, night)).toBe("send");
    // The switch of the kind still counts.
    expect(
      noticeVerdict({ kind: "nudge", explicit: true }, { ...DEFAULT_NOTICE, advice: false }, night),
    ).toBe("drop");
  });
});

const DEFAULT_NOTICE = {
  requests: true,
  tasks: true,
  messages: true,
  advice: true,
  quiet,
};
