// «Remind me tomorrow at 10» (p3.17.0, P.6): a pure reader of the person's words for a time, in
// Italian and English, on the person's clock. It never guesses: a phrase that could mean two
// times («at 3», «Friday» said on a Friday) answers `ambiguous` and the tool asks the person to
// be precise. The clock is a function (`offsetAt`: minutes east of UTC at a given instant), so
// daylight saving is the caller's zone, never the host's.

/** The hour a day with no hour gets («domani», «venerdì»): the morning. */
export const DEFAULT_HOUR = 9;
const MIN = 60_000;
const DAY = 86_400_000;

export type WhenResult =
  | {
      ok: true;
      /** The instant, in ms. */
      at: number;
      /** The person said a clock time or a length of time (not just a day): their choice wins over quiet hours. */
      explicitTime: boolean;
    }
  | { ok: false; reason: "ambiguous" | "unparsed" | "past"; hint: string };

export const NUMBERS: Record<string, number> = {
  un: 1,
  uno: 1,
  una: 1,
  a: 1,
  an: 1,
  one: 1,
  due: 2,
  two: 2,
  tre: 3,
  three: 3,
  quattro: 4,
  four: 4,
  cinque: 5,
  five: 5,
  sei: 6,
  six: 6,
  sette: 7,
  seven: 7,
  otto: 8,
  eight: 8,
  nove: 9,
  nine: 9,
  dieci: 10,
  ten: 10,
  quindici: 15,
  fifteen: 15,
  venti: 20,
  twenty: 20,
  trenta: 30,
  thirty: 30,
};

export const WEEKDAYS: Record<string, number> = {
  domenica: 0,
  sunday: 0,
  lunedi: 1,
  monday: 1,
  martedi: 2,
  tuesday: 2,
  mercoledi: 3,
  wednesday: 3,
  giovedi: 4,
  thursday: 4,
  venerdi: 5,
  friday: 5,
  sabato: 6,
  saturday: 6,
};

const MONTHS: Record<string, number> = {
  gennaio: 1,
  january: 1,
  febbraio: 2,
  february: 2,
  marzo: 3,
  march: 3,
  aprile: 4,
  april: 4,
  maggio: 5,
  may: 5,
  giugno: 6,
  june: 6,
  luglio: 7,
  july: 7,
  agosto: 8,
  august: 8,
  settembre: 9,
  september: 9,
  ottobre: 10,
  october: 10,
  novembre: 11,
  november: 11,
  dicembre: 12,
  december: 12,
};

export const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, " ")
    .trim();

/** A local wall-clock time as an instant; a time that does not exist (spring forward) moves ahead, a doubled one is the first. */
export function localToInstant(
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  offsetAt: (ms: number) => number,
): number {
  const base = Date.UTC(y, mo - 1, d, h, mi);
  const offs = [...new Set([offsetAt(base - DAY), offsetAt(base + DAY)])];
  const valid = offs.map((o) => base - o * MIN).filter((t) => offsetAt(t) === (base - t) / MIN);
  if (valid.length > 0) return Math.min(...valid);
  // In the gap: the clock jumped over this time; the one before the jump read it an hour later.
  return base - (offs[0] ?? 0) * MIN;
}

interface Local {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  dow: number;
}
const localOf = (ms: number, off: number): Local => {
  const x = new Date(ms + off * MIN);
  return {
    y: x.getUTCFullYear(),
    mo: x.getUTCMonth() + 1,
    d: x.getUTCDate(),
    h: x.getUTCHours(),
    mi: x.getUTCMinutes(),
    dow: x.getUTCDay(),
  };
};

const fail = (reason: "ambiguous" | "unparsed" | "past", hint: string): WhenResult => ({
  ok: false,
  reason,
  hint,
});

/** A clock time found in the words: hours and minutes, whether the person gave the part of the day. */
interface Clock {
  h: number;
  mi: number;
  /** 1-12 with nothing saying morning or afternoon. */
  open: boolean;
}

function readClock(s: string): { clock?: Clock; rest: string; bad?: string } {
  let rest = s;
  const take = (re: RegExp): RegExpMatchArray | null => {
    const m = rest.match(re);
    if (m) rest = rest.replace(m[0], " ");
    return m;
  };
  // Part of the day, said around the hour.
  const pm =
    /\b(di sera|stasera|di pomeriggio|del pomeriggio|nel pomeriggio|pomeriggio|sera|evening|afternoon|tonight)\b/;
  const am = /\b(di mattina|della mattina|domattina|stamattina|mattina|mattino|morning)\b/;
  const isPm = pm.test(rest);
  const isAm = am.test(rest);
  if (/\b(a |at )?(mezzogiorno|noon)\b/.test(rest)) {
    rest = rest.replace(/\b(a |at )?(mezzogiorno|noon)\b/, " ");
    return { clock: { h: 12, mi: 0, open: false }, rest };
  }
  if (/\b(a |at )?(mezzanotte|midnight)\b/.test(rest))
    return { rest, bad: "midnight is ambiguous: say the day and 00:00" };
  const m =
    take(
      /\b(?:alle|alle ore|all'|ore|at|@)\s*(\d{1,2})(?:[:.h](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?(?!\d)/,
    ) ??
    take(/\b(\d{1,2})[:.h](\d{2})\s*(a\.?m\.?|p\.?m\.?)?(?!\d)/) ??
    take(/\b(\d{1,2})\s*(a\.?m\.?|p\.?m\.?)(?![a-z])/);
  if (!m) return { rest };
  // The third pattern has no minutes: its second group is the suffix.
  const hasMin = m[2] !== undefined && /^\d/.test(m[2]);
  const h = Number(m[1]);
  const mi = hasMin ? Number(m[2]) : 0;
  const suffix = (m[3] ?? (m[2] && /^[ap]/.test(m[2]) ? m[2] : undefined))?.replace(/\./g, "");
  if (/\be mezza\b/.test(rest) && !hasMin) {
    rest = rest.replace(/\be mezza\b/, " ");
    return finishClock(h, 30, suffix, isAm, isPm, rest);
  }
  if (/\be un quarto\b/.test(rest) && !hasMin) {
    rest = rest.replace(/\be un quarto\b/, " ");
    return finishClock(h, 15, suffix, isAm, isPm, rest);
  }
  if (h > 24 || mi > 59) return { rest, bad: "that is not a time of day" };
  return finishClock(h, mi, suffix, isAm, isPm, rest);
}

function finishClock(
  h: number,
  mi: number,
  suffix: string | undefined,
  isAm: boolean,
  isPm: boolean,
  rest: string,
): { clock?: Clock; rest: string; bad?: string } {
  if (h > 23 || (h === 24 && mi > 0)) return { rest, bad: "that is not a time of day" };
  if (suffix === "pm" || (isPm && !suffix)) {
    if (h < 1 || h > 12)
      return h >= 13
        ? { clock: { h, mi, open: false }, rest }
        : { rest, bad: "pm needs an hour from 1 to 12" };
    return { clock: { h: h === 12 ? 12 : h + 12, mi, open: false }, rest };
  }
  if (suffix === "am" || isAm) {
    if (h < 1 || h > 12)
      return h === 0 || h >= 13
        ? { clock: { h: h % 24, mi, open: false }, rest }
        : { rest, bad: "am needs an hour from 1 to 12" };
    return { clock: { h: h === 12 ? 0 : h, mi, open: false }, rest };
  }
  // 24-hour clock or an hour that reads one way: 0, 13-23, or minutes given with 7-12 are plain.
  if (h === 0 || h >= 13) return { clock: { h: h % 24, mi, open: false }, rest };
  if (h >= 7) return { clock: { h, mi, open: false }, rest };
  return { clock: { h, mi, open: true }, rest };
}

/** How long, in ms of the calendar: minutes and hours are exact, days and weeks keep the local hour. */
function readDuration(
  s: string,
): { amount: number; unit: "min" | "hour" | "day" | "week" } | "bad" | null {
  if (
    /\b(?:tra|fra|in)\s+(?:mezz'ora|mezzora|half an hour)\b/.test(s) ||
    /\bin half an hour\b/.test(s)
  )
    return { amount: 30, unit: "min" };
  const m = s.match(
    /\b(?:tra|fra|in)\s+(un'|un|uno|una|an|a|\d+|[a-z]+)\s*(minuti|minuto|min|ore|ora|giorni|giorno|settimane|settimana|minutes?|mins?|hours?|days?|weeks?)\b/,
  );
  if (!m) return null;
  const word = (m[1] ?? "").replace(/'$/, "");
  const n = /^\d+$/.test(word) ? Number(word) : NUMBERS[word];
  if (n === undefined || n < 1 || n > 1000) return "bad";
  const u = m[2] ?? "";
  const unit = u.startsWith("min")
    ? "min"
    : u.startsWith("or") || u.startsWith("hour")
      ? "hour"
      : u.startsWith("sett") || u.startsWith("week")
        ? "week"
        : "day";
  return { amount: n, unit };
}

/**
 * Reads a time from the person's words (Italian or English, or ISO 8601). `now` and `offsetAt`
 * are the person's clock. Never guesses: an unclear phrase is `ambiguous` with a hint to say back.
 */
export function parseWhen(
  input: string,
  now: number,
  offsetAt: (ms: number) => number,
): WhenResult {
  const raw = input.trim();
  if (!raw) return fail("unparsed", "say when");
  // ISO 8601: with an offset it is absolute, without it is the person's clock.
  const iso = raw.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i,
  );
  if (iso) {
    const [, y, mo, d, h, mi, z] = iso;
    if (h === undefined)
      return atLocal(Number(y), Number(mo), Number(d), DEFAULT_HOUR, 0, false, now, offsetAt);
    if (z) {
      const sign = z.startsWith("-") ? -1 : 1;
      const zz = z.replace(/[+-:]/g, "");
      const off =
        z.toUpperCase() === "Z" ? 0 : sign * (Number(zz.slice(0, 2)) * 60 + Number(zz.slice(2, 4)));
      const at = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi)) - off * MIN;
      return at > now ? { ok: true, at, explicitTime: true } : fail("past", "that time has passed");
    }
    return atLocal(Number(y), Number(mo), Number(d), Number(h), Number(mi), true, now, offsetAt);
  }

  const s = norm(raw)
    .replace(
      /\b(ricordami|ricordamelo|ricordamela|ricordarmi|remind me|remind|per favore|please|il giorno|on|the|del|di|alle ore)\b/g,
      (w) => (w === "del" || w === "di" ? w : " "),
    )
    .replace(/\s+/g, " ")
    .trim();

  // «tra due ore», «in 30 minutes»: exact lengths of time.
  const dur = readDuration(s);
  if (dur === "bad") return fail("unparsed", "say how long, for example «in 2 hours»");
  if (dur && (dur.unit === "min" || dur.unit === "hour")) {
    const at = now + dur.amount * (dur.unit === "min" ? 1 : 60) * MIN;
    return { ok: true, at, explicitTime: true };
  }

  const c = readClock(s);
  if (c.bad) return fail("ambiguous", c.bad);
  let rest = c.rest;
  const here = localOf(now, offsetAt(now));
  let day: { y: number; mo: number; d: number } | undefined;
  let named = false;
  const addDays = (n: number) => {
    const x = new Date(Date.UTC(here.y, here.mo - 1, here.d + n));
    return { y: x.getUTCFullYear(), mo: x.getUTCMonth() + 1, d: x.getUTCDate() };
  };
  let defaultHour = DEFAULT_HOUR;
  const strip = (re: RegExp) => {
    const m = rest.match(re);
    if (m) rest = rest.replace(m[0], " ");
    return m;
  };
  if (dur) {
    day = addDays(dur.amount * (dur.unit === "week" ? 7 : 1));
    rest = rest.replace(/\b(?:tra|fra|in)\s+\S+\s+\S+/, " ");
    named = true;
  } else if (strip(/\b(dopodomani|day after tomorrow)\b/)) {
    day = addDays(2);
    named = true;
  } else if (strip(/\b(domani|tomorrow)\b/)) {
    day = addDays(1);
    named = true;
  } else if (strip(/\b(ieri|yesterday)\b/)) {
    return fail("past", "that day has passed");
  } else if (
    strip(
      /\b(oggi|today|stasera|stanotte|tonight|stamattina|this morning|this evening|this afternoon)\b/,
    )
  ) {
    day = addDays(0);
    named = true;
    if (/\b(stasera|tonight|this evening)\b/.test(s)) defaultHour = 20;
    else if (/\b(this afternoon)\b/.test(s)) defaultHour = 15;
  }
  // «domani mattina / pomeriggio / sera» with no hour.
  if (/\b(pomeriggio|afternoon)\b/.test(s)) defaultHour = 15;
  else if (/\b(sera|evening)\b/.test(s)) defaultHour = 20;
  // A date: «25 dicembre», «december 25», «25/12».
  const dm =
    rest.match(
      /\b(\d{1,2})(?:\s*(?:\/|-)\s*(\d{1,2})(?:\s*(?:\/|-)\s*(\d{2,4}))?|\s+(?:of\s+)?([a-z]+)(?:\s+(\d{4}))?)\b/,
    ) ?? rest.match(/\b([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b/);
  if (dm && !day) {
    let d: number | undefined;
    let mo: number | undefined;
    let y: number | undefined;
    if (/^\d/.test(dm[1] ?? "") && dm[2] !== undefined && /^\d/.test(dm[2])) {
      d = Number(dm[1]);
      mo = Number(dm[2]);
      y = dm[3] ? Number(dm[3].length === 2 ? `20${dm[3]}` : dm[3]) : undefined;
    } else if (/^\d/.test(dm[1] ?? "") && dm[4] !== undefined && MONTHS[dm[4]]) {
      d = Number(dm[1]);
      mo = MONTHS[dm[4]];
      y = dm[5] ? Number(dm[5]) : undefined;
    } else if (MONTHS[dm[1] ?? ""] && dm[2] !== undefined) {
      mo = MONTHS[dm[1] ?? ""];
      d = Number(dm[2]);
      y = dm[3] ? Number(dm[3]) : undefined;
    }
    if (d !== undefined && mo !== undefined && d >= 1 && d <= 31 && mo >= 1 && mo <= 12) {
      let year = y ?? here.y;
      let t = localToInstant(year, mo, d, c.clock?.h ?? defaultHour, c.clock?.mi ?? 0, offsetAt);
      if (y === undefined && t <= now) {
        year += 1;
        t = localToInstant(year, mo, d, c.clock?.h ?? defaultHour, c.clock?.mi ?? 0, offsetAt);
      }
      const back = localOf(t, offsetAt(t));
      if (back.d !== d) return fail("unparsed", "that date does not exist");
      day = { y: year, mo, d };
      named = true;
      rest = rest.replace(dm[0], " ");
    }
  }
  // A weekday, alone or with «next»/«prossimo».
  if (!day) {
    const wd = rest.match(
      /\b(domenica|lunedi|martedi|mercoledi|giovedi|venerdi|sabato|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/,
    );
    if (wd) {
      const target = WEEKDAYS[wd[1] ?? ""] ?? 0;
      const next = /\b(prossim[oa]|next)\b/.test(s);
      let ahead = (target - here.dow + 7) % 7;
      if (ahead === 0 && !next) {
        // Said on that very day: today or in a week?
        const sameDay =
          c.clock && localToInstant(here.y, here.mo, here.d, c.clock.h, c.clock.mi, offsetAt) > now;
        if (!sameDay)
          return fail("ambiguous", "is it today or next week? say «today» or «next week»");
      }
      if (ahead === 0 && next) ahead = 7;
      day = addDays(ahead);
      named = true;
    }
  }
  if (named || day) {
    // «domani alle 3» is as open as «alle 3»: three in the night or the afternoon.
    if (c.clock?.open)
      return fail(
        "ambiguous",
        `at ${c.clock.h}: morning or afternoon? say «${c.clock.h} am» or «${c.clock.h + 12}:00»`,
      );
    const h = c.clock?.h ?? defaultHour;
    const mi = c.clock?.mi ?? 0;
    const d = day as { y: number; mo: number; d: number };
    return atLocal(d.y, d.mo, d.d, h, mi, c.clock !== undefined, now, offsetAt);
  }
  // Only a clock time: today if it is still ahead, else tomorrow, unless the other half of the day is.
  if (c.clock) {
    if (c.clock.open)
      return fail(
        "ambiguous",
        `at ${c.clock.h}: morning or afternoon? say «${c.clock.h} am» or «${c.clock.h + 12}:00»`,
      );
    const today = localToInstant(here.y, here.mo, here.d, c.clock.h, c.clock.mi, offsetAt);
    if (today > now) return { ok: true, at: today, explicitTime: true };
    // Gone for today. If the same hour in the afternoon is still ahead the person may have meant it.
    if (c.clock.h < 12) {
      const pm = localToInstant(here.y, here.mo, here.d, c.clock.h + 12, c.clock.mi, offsetAt);
      if (pm > now)
        return fail(
          "ambiguous",
          `${c.clock.h}:${String(c.clock.mi).padStart(2, "0")} has passed: today in the afternoon or tomorrow morning?`,
        );
    }
    const t = addDays(1);
    return atLocal(t.y, t.mo, t.d, c.clock.h, c.clock.mi, true, now, offsetAt);
  }
  return fail("unparsed", "say when, for example «tomorrow at 10», «in 2 hours», «Friday at 9:30»");
}

function atLocal(
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  explicit: boolean,
  now: number,
  offsetAt: (ms: number) => number,
): WhenResult {
  const at = localToInstant(y, mo, d, h, mi, offsetAt);
  // The day must exist («31 February» rolls over in Date.UTC).
  const back = localOf(at, offsetAt(at));
  if (back.d !== d || back.mo !== mo) return fail("unparsed", "that date does not exist");
  return at > now ? { ok: true, at, explicitTime: explicit } : fail("past", "that time has passed");
}

/** A moment in words, on the person's clock («Friday 18 December, 10:00»). */
export function whenLabel(at: number, offsetMin: number, lang: string): string {
  const it = lang.toLowerCase().startsWith("it");
  const d = new Date(at + offsetMin * MIN);
  const date = d.toLocaleDateString(it ? "it-IT" : "en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
  const time = `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  return `${date}, ${time}`;
}
