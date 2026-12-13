// «Remind me tomorrow at 10» (P.6): the pure reader of the person's words for a time. A table of
// Italian and English phrases on a fixed clock (Rome, with daylight saving: the zone is a
// function, never the host's), and the phrases that must NOT be guessed.
import { describe, expect, it } from "vitest";
import { localToInstant, parseWhen, whenLabel } from "../src/when.js";

/** Europe/Rome's offset at an instant, in minutes east of UTC (+60 winter, +120 summer). */
const rome = (ms: number): number => {
  const part = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Rome",
    timeZoneName: "shortOffset",
  })
    .formatToParts(new Date(ms))
    .find((p) => p.type === "timeZoneName")?.value;
  const m = part?.match(/GMT([+-]\d+)/);
  return m ? Number(m[1]) * 60 : 0;
};
const local = (y: number, mo: number, d: number, h: number, mi = 0) =>
  localToInstant(y, mo, d, h, mi, rome);

// Wednesday 16 December 2026, 14:00 in Rome (13:00 UTC).
const NOW = local(2026, 12, 16, 14);

const ok = (s: string, now = NOW) => {
  const r = parseWhen(s, now, rome);
  if (!r.ok) throw new Error(`${s}: ${r.reason} (${r.hint})`);
  return r;
};

describe("parseWhen: what it understands", () => {
  const table: [string, number, boolean][] = [
    ["domani alle 10", local(2026, 12, 17, 10), true],
    ["Ricordamelo domani alle 10", local(2026, 12, 17, 10), true],
    ["tomorrow at 10", local(2026, 12, 17, 10), true],
    ["tomorrow at 3pm", local(2026, 12, 17, 15), true],
    ["tomorrow at 10:30 am", local(2026, 12, 17, 10, 30), true],
    ["domani", local(2026, 12, 17, 9), false],
    ["domani mattina", local(2026, 12, 17, 9), false],
    ["domani pomeriggio", local(2026, 12, 17, 15), false],
    ["domani sera", local(2026, 12, 17, 20), false],
    ["dopodomani alle 18:30", local(2026, 12, 18, 18, 30), true],
    ["the day after tomorrow at 18:30", local(2026, 12, 18, 18, 30), true],
    ["stasera", local(2026, 12, 16, 20), false],
    ["tonight", local(2026, 12, 16, 20), false],
    ["oggi alle 17", local(2026, 12, 16, 17), true],
    ["today at 17:15", local(2026, 12, 16, 17, 15), true],
    ["venerdì", local(2026, 12, 18, 9), false],
    ["venerdì alle 9:30", local(2026, 12, 18, 9, 30), true],
    ["friday at 5pm", local(2026, 12, 18, 17), true],
    ["next monday at 9am", local(2026, 12, 21, 9), true],
    ["lunedì prossimo", local(2026, 12, 21, 9), false],
    ["alle 18", local(2026, 12, 16, 18), true],
    ["at 16:45", local(2026, 12, 16, 16, 45), true],
    ["a mezzogiorno", local(2026, 12, 17, 12), true],
    ["alle 18 e mezza", local(2026, 12, 16, 18, 30), true],
    ["il 25 dicembre alle 9", local(2026, 12, 25, 9), true],
    ["25 dicembre", local(2026, 12, 25, 9), false],
    ["december 28 at 8pm", local(2026, 12, 28, 20), true],
    ["25/12 alle 10", local(2026, 12, 25, 10), true],
    ["10 gennaio", local(2027, 1, 10, 9), false],
    ["2026-12-20 08:00", local(2026, 12, 20, 8), true],
    ["2026-12-20T08:00:00Z", Date.UTC(2026, 11, 20, 8), true],
    ["2026-12-20", local(2026, 12, 20, 9), false],
    ["tra due ore", NOW + 2 * 3_600_000, true],
    ["in 30 minutes", NOW + 30 * 60_000, true],
    ["tra mezz'ora", NOW + 30 * 60_000, true],
    ["in an hour", NOW + 3_600_000, true],
    ["fra 15 minuti", NOW + 15 * 60_000, true],
    ["tra 3 giorni", local(2026, 12, 19, 9), false],
    ["in 2 weeks", local(2026, 12, 30, 9), false],
    ["tra 3 giorni alle 17", local(2026, 12, 19, 17), true],
  ];
  for (const [phrase, at, explicit] of table)
    it(`${phrase}`, () => {
      const r = ok(phrase);
      expect(new Date(r.at).toISOString()).toBe(new Date(at).toISOString());
      expect(r.explicitTime).toBe(explicit);
    });
});

describe("parseWhen: what it never guesses", () => {
  const ask: [string, string, number?][] = [
    ["alle 3", "ambiguous"],
    ["alle 8", "ambiguous"], // 08:00 has passed: 20:00 today or tomorrow morning?
    ["domani alle 3", "ambiguous"],
    ["at 5", "ambiguous"],
    ["mercoledì", "ambiguous"], // said on a Wednesday: today or next week?
    ["wednesday", "ambiguous"],
    ["alle 10", "ambiguous", local(2026, 12, 16, 11)], // 10:00 has passed: 22:00 today or tomorrow morning?
    ["a mezzanotte", "ambiguous"],
    ["ieri", "past"],
    ["oggi alle 9", "past"],
    ["2020-01-01 10:00", "past"],
    ["un giorno o l'altro", "unparsed"],
    ["", "unparsed"],
    ["31 febbraio", "unparsed"],
    ["alle 25", "ambiguous"],
  ];
  for (const [phrase, reason, now] of ask)
    it(`${phrase || "(empty)"} -> ${reason}`, () => {
      const r = parseWhen(phrase, now ?? NOW, rome);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe(reason);
    });

  it("a weekday said on that very day is fine when its hour is still ahead", () => {
    expect(ok("wednesday at 18").at).toBe(local(2026, 12, 16, 18));
  });
  it("a bare hour that has passed goes to tomorrow when the afternoon has gone too", () => {
    const night = local(2026, 12, 16, 23);
    expect(ok("alle 10", night).at).toBe(local(2026, 12, 17, 10));
    expect(ok("alle 9 e mezza", night).at).toBe(local(2026, 12, 17, 9, 30));
  });
});

describe("the zone and its daylight saving", () => {
  it("Rome in summer is two hours east of UTC", () => {
    const now = local(2027, 6, 1, 8);
    const r = ok("domani alle 10", now);
    expect(new Date(r.at).toISOString()).toBe("2027-06-02T08:00:00.000Z");
  });
  it("a reminder across the spring jump keeps the person's clock", () => {
    // Saturday 27 March 2027: Rome jumps on the night to Sunday the 28th (02:00 becomes 03:00).
    const now = local(2027, 3, 27, 12);
    expect(new Date(ok("domani alle 10", now).at).toISOString()).toBe("2027-03-28T08:00:00.000Z");
    // A time that does not exist moves ahead; the doubled hour of autumn is the first one.
    expect(new Date(local(2027, 3, 28, 2, 30)).toISOString()).toBe("2027-03-28T01:30:00.000Z");
    expect(new Date(local(2027, 10, 31, 2, 30)).toISOString()).toBe("2027-10-31T00:30:00.000Z");
  });
  it("an hour length is exact across the jump, a day keeps the local hour", () => {
    const now = local(2027, 3, 27, 23);
    expect(ok("tra 3 ore", now).at).toBe(now + 3 * 3_600_000);
    expect(new Date(ok("tra 1 giorno alle 10", now).at).toISOString()).toBe(
      "2027-03-28T08:00:00.000Z",
    );
  });
  it("says the time back on the person's clock", () => {
    expect(whenLabel(local(2026, 12, 18, 10), 60, "it")).toMatch(/venerdì.*18.*dicembre.*10:00/);
    expect(whenLabel(local(2026, 12, 18, 10), 60, "en")).toMatch(/Friday.*18.*December.*10:00/);
  });
});
