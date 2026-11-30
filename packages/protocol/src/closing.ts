/**
 * Models their provider is about to close (voice and media). The first model of a provider's list
 * is what the page selects when the person picks that provider, so it must not be one that closes
 * soon (docs/MAINTENANCE.md, §3). Pure, so a test can run it with a fixed day.
 */
import { MEDIA_KINDS, MEDIA_PROVIDERS, type MediaKind } from "./media.js";
import { VOICE_PROVIDERS } from "./voice.js";

const DAY = 86_400_000;

/** True when `closes` (yyyy-mm-dd) is within `days` of `today` (yyyy-mm-dd), or already past. */
export function closesWithin(closes: string | undefined, today: string, days: number): boolean {
  if (!closes) return false;
  return Date.parse(closes) - Date.parse(today) <= days * DAY;
}

/** The models that have not closed yet on `today` (a closed one is hidden from the pickers). */
export function stillOpen<T extends { closes?: string }>(
  models: readonly T[],
  today: string = new Date().toISOString().slice(0, 10),
): T[] {
  return models.filter((m) => !m.closes || Date.parse(m.closes) > Date.parse(today));
}

/** Providers whose first model for a kind does not close soon go first; the order is otherwise kept. */
export function providersByDefault<T>(
  providers: readonly T[],
  firstOf: (p: T) => { closes?: string } | undefined,
  today: string = new Date().toISOString().slice(0, 10),
  days = 90,
): T[] {
  const bad = (p: T) => closesWithin(firstOf(p)?.closes, today, days);
  return [...providers.filter((p) => !bad(p)), ...providers.filter(bad)];
}

export interface ClosingDefault {
  /** `stt`, `tts` or a media kind. */
  kind: string;
  provider: string;
  model: string;
  closes: string;
  /** True when no provider with a safe default exists, so the page must show this one first. */
  firstOffered: boolean;
}

/**
 * Every default (the first model of each provider's list) that closes within `days` of `today`.
 * `firstOffered` is set when the page would have to show it first for the kind: it must never be.
 */
export function closingDefaults(today: string, days = 90): ClosingDefault[] {
  const out: ClosingDefault[] = [];
  const scan = (
    kind: string,
    list: { id: string; first?: { id: string; closes?: string } | undefined }[],
  ) => {
    const ordered = providersByDefault(list, (p) => p.first, today, days);
    for (const p of list) {
      if (p.first?.closes && closesWithin(p.first.closes, today, days))
        out.push({
          kind,
          provider: p.id,
          model: p.first.id,
          closes: p.first.closes,
          firstOffered: ordered[0]?.id === p.id,
        });
    }
  };
  scan(
    "stt",
    VOICE_PROVIDERS.filter((p) => p.stt?.length).map((p) => ({ id: p.id, first: p.stt?.[0] })),
  );
  scan(
    "tts",
    VOICE_PROVIDERS.filter((p) => p.tts?.length).map((p) => ({ id: p.id, first: p.tts?.[0] })),
  );
  for (const k of MEDIA_KINDS as readonly MediaKind[])
    scan(
      `media:${k}`,
      MEDIA_PROVIDERS.filter((p) => p.models[k]?.length).map((p) => ({
        id: p.id,
        first: p.models[k]?.[0],
      })),
    );
  return out;
}
