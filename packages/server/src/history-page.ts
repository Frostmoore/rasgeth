// What a follower is sent of a conversation's log (p3.15.15): the newest events within a size
// budget, in pages, with pictures left out (the log itself is never changed). Pure functions.
import type { Event, ImagePart, StoredImagePart } from "@redgiant/protocol";

/** The size of a page of history, in bytes of JSON: the last few turns (a phone link takes it at once). */
export const HISTORY_BUDGET = 150_000;

/** A tool call's input or result's output longer than this is cut for a follower. */
export const CUT_FIELD = 4_096;
/** A message's text longer than this is cut for a follower. */
export const CUT_TEXT = 32_768;

/** A picture's reference: `<seq>/<index>` in the event's `images` list. */
export function imageRef(seq: number, index: number): string {
  return `${seq}/${index}`;
}

/** The `images` list of an event's payload, when it has one. */
export function imagesOf(e: Event): StoredImagePart[] | undefined {
  const p = e.payload as { images?: unknown } | null | undefined;
  return p && Array.isArray(p.images) ? (p.images as StoredImagePart[]) : undefined;
}

const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}\n…` : s);

/** Every string longer than `max` cut, in any nested value; `hit` is set when one was. */
function cutDeep(v: unknown, max: number, hit: { cut: boolean }): unknown {
  if (typeof v === "string") {
    if (v.length <= max) return v;
    hit.cut = true;
    return cut(v, max);
  }
  if (Array.isArray(v)) return v.map((x) => cutDeep(x, max, hit));
  if (v && typeof v === "object")
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cutDeep(x, max, hit)]));
  return v;
}

/**
 * What a follower reads of an event (p3.15.15): pictures as references (no `data`), no
 * provider-native copy of an answer (`native`, only for the model's own replay), long tool inputs
 * and outputs and long texts cut (`truncated: true`; the whole event comes from
 * `GET /api/sessions/:id/events/:seq`). Events with nothing to change come back as they are.
 */
export function slimEvent(e: Event): Event {
  const p = e.payload as Record<string, unknown> | null | undefined;
  if (!p) return e;
  const images = imagesOf(e);
  const hasImages = images?.some(
    (i) => "data" in i && typeof i.data === "string" && i.data.length > 0,
  );
  const hasNative = e.type === "message.assistant" && "native" in p;
  const out: Record<string, unknown> = { ...p };
  const hit = { cut: false };
  if (e.type === "tool.call") out.input = cutDeep(p.input, CUT_FIELD, hit);
  else if (e.type === "tool.result" && typeof p.output === "string")
    out.output = cutDeep(p.output, CUT_FIELD, hit);
  else if (e.type === "message.user" && typeof p.text === "string")
    out.text = cutDeep(p.text, CUT_TEXT, hit);
  else if (e.type === "message.assistant" && Array.isArray(p.parts))
    out.parts = (p.parts as Record<string, unknown>[]).map((part) =>
      part.type === "text" || part.type === "thinking"
        ? { ...part, text: cutDeep(part.text, CUT_TEXT, hit) }
        : part.type === "tool_call"
          ? cutDeep(part, CUT_FIELD, hit)
          : part,
    );
  if (!hasImages && !hasNative && !hit.cut) return e;
  if (hit.cut) out.truncated = true;
  if (hasNative) delete out.native;
  if (hasImages)
    out.images = (images as StoredImagePart[]).map((im, i) => {
      if (!("data" in im) || typeof im.data !== "string" || im.data.length === 0) return im;
      const { data: _data, ...rest } = im;
      return { ...rest, data: "", ref: imageRef(e.seq, i), bytes: im.data.length };
    });
  return { ...e, payload: out } as Event;
}

/**
 * Picture `index` of the event with `seq`, as the log keeps it (never a slim copy): its bytes
 * (the old form), or the blob they sit in (p3.20.7).
 */
export function pictureOf(
  log: readonly Event[],
  seq: number,
  index: number,
):
  | { mediaType: ImagePart["mediaType"]; bytes: Buffer }
  | { mediaType: ImagePart["mediaType"]; blob: string }
  | undefined {
  const e = log.find((x) => x.seq === seq);
  const im = e ? imagesOf(e)?.[index] : undefined;
  if (im && "blob" in im && typeof im.blob === "string")
    return { mediaType: im.mediaType, blob: im.blob };
  if (!im || !("data" in im) || typeof im.data !== "string" || im.data.length === 0)
    return undefined;
  return { mediaType: im.mediaType, bytes: Buffer.from(im.data, "base64") };
}

/** Events that open something another one closes: a page never starts between the two. */
const PAIRS: Record<string, { closes: readonly string[]; key: (e: Event) => string | undefined }> =
  {
    "tool.call": { closes: ["tool.result"], key: (e) => str(e, "callId") },
    "question.asked": { closes: ["question.answered"], key: (e) => str(e, "requestId") },
    "permission.requested": {
      closes: ["permission.granted", "permission.resolved"],
      key: (e) => str(e, "requestId"),
    },
    "subagent.started": { closes: ["subagent.ended"], key: (e) => str(e, "childSessionId") },
    "variants.proposed": { closes: ["variants.answered"], key: (e) => str(e, "proposalId") },
  };

function str(e: Event, k: string): string | undefined {
  const v = (e.payload as Record<string, unknown> | null | undefined)?.[k];
  return typeof v === "string" ? v : undefined;
}

/** True when the event at `i` is the person's own message (a steering one joins a turn). */
function startsTurn(e: Event): boolean {
  return e.type === "message.user" && (e.payload as { steer?: unknown } | null)?.steer !== true;
}

/**
 * The first index a page of `log` may start at, never before `from`: not between an event and the
 * one that closes it (a tool call and its result, a question and its answer…), so what is drawn
 * from the page alone has no orphan.
 */
function blocked(log: readonly Event[]): boolean[] {
  const bad = new Array<boolean>(log.length).fill(false);
  const open = new Map<string, number>();
  log.forEach((e, i) => {
    const pair = PAIRS[e.type];
    if (pair) {
      const k = pair.key(e);
      if (k !== undefined) open.set(`${e.type}\u0000${k}`, i);
    }
    for (const [opener, p] of Object.entries(PAIRS)) {
      if (!p.closes.includes(e.type)) continue;
      const k = p.key(e);
      if (k === undefined) continue;
      const at = open.get(`${opener}\u0000${k}`);
      if (at === undefined) continue;
      // A page cannot start at an index in (at, i]: it would hold the closing without the opening.
      for (let j = at + 1; j <= i; j++) bad[j] = true;
      open.delete(`${opener}\u0000${k}`);
    }
  });
  return bad;
}

/**
 * A page of the log ending just before index `end` (exclusive): the newest events fitting `budget`
 * bytes of JSON (at least one), starting where the page can be drawn on its own. It starts at the
 * person's own message (a turn's beginning) just before the budget's cut when that keeps the page
 * within twice the budget, else at the first one after the cut, else at the nearest event that is
 * not between a call and its result (the budget gives way to that). `hasMore` is true when events remain before the page.
 */
export function pageBefore(
  log: readonly Event[],
  end: number,
  budget = HISTORY_BUDGET,
): { events: Event[]; hasMore: boolean } {
  if (end <= 0) return { events: [], hasMore: false };
  const size = (i: number) => JSON.stringify(slimEvent(log[i] as Event)).length;
  let total = 0;
  let cut = end;
  while (cut > 0) {
    const n = size(cut - 1);
    if (cut < end && total + n > budget) break;
    total += n;
    cut--;
  }
  let start = cut;
  if (cut > 0) {
    const bad = blocked(log.slice(0, end));
    const turn = (i: number) => startsTurn(log[i] as Event) && !bad[i];
    start = -1;
    // A turn's beginning before the cut, while the page stays within twice the budget.
    let grown = total;
    for (let i = cut - 1; i >= 0 && grown <= 2 * budget; i--) {
      grown += size(i);
      if (turn(i)) {
        start = i;
        break;
      }
    }
    // Else the first one after it, else the first event that is not inside a pair.
    if (start < 0) for (let i = cut; i < end; i++) if (turn(i)) return done(log, i, end);
    if (start < 0)
      for (let i = cut; i < end; i++)
        if (!bad[i] && log[i]?.type !== "tool.result") return done(log, i, end);
    // Nothing fits (a pair as long as the budget): the nearest start before, never inside a pair.
    if (start < 0) {
      start = cut - 1;
      while (start > 0 && (bad[start] || log[start]?.type === "tool.result")) start--;
    }
  }
  return done(log, start, end);
}

function done(log: readonly Event[], start: number, end: number) {
  return { events: log.slice(start, end).map(slimEvent), hasMore: start > 0 };
}

/**
 * The index of the first event with `seq` at least `beforeSeq`: the page before it ends there.
 * The log is in order (a fork's origin first, then its own events).
 */
export function indexBefore(log: readonly Event[], beforeSeq: number): number {
  const i = log.findIndex((e) => e.seq >= beforeSeq);
  return i < 0 ? log.length : i;
}
