// A turn that cannot start because its model does not answer (2026-12-05: God's model was
// Anthropic's, the key gave no models, and the turn died without a word). Pure functions, tested
// as tables: what is wrong (`classifyModelFailure`) and which model may take the turn instead
// (`pickBackup`). Nothing here asks a provider.
import type { ModelSpec, TurnFailureWhy } from "@redgiant/protocol";
import { ProviderError } from "@redgiant/providers";

export interface ModelFailure {
  why: TurnFailureWhy;
  /** The provider's own words, short. */
  detail: string;
}

const same = (a: { provider: string; model: string }, b: { provider: string; model: string }) =>
  a.provider === b.provider && a.model === b.model;

/**
 * Why a model call died. `listsModels`: whether the provider listed any model for the person (a
 * refused key lists none). Only a refused key, a model the provider does not have and a provider
 * that is not set up are about the model itself: the others (a 500, a stall) are `error`.
 */
export function classifyModelFailure(
  err: unknown,
  o: { providerKnown: boolean; listsModels: boolean },
): ModelFailure {
  const detail = (err instanceof Error ? err.message : String(err)).slice(0, 400);
  if (!o.providerKnown || (err instanceof Error && /^Unknown provider /.test(err.message)))
    return { why: "provider_missing", detail };
  const found = [err, (err as { cause?: unknown } | undefined)?.cause].find(
    (e): e is ProviderError => e instanceof ProviderError,
  );
  // A refused key is always the key, whatever the provider lists: the provider's words may echo
  // part of it (OpenAI: «Incorrect API key provided: sk-...abcd»), so only the status stays.
  if (found?.rejectedKey) return { why: "key_rejected", detail: keyRefusedDetail(found) };
  if (found && found.status === 404)
    return { why: o.listsModels ? "model_missing" : "no_models", detail };
  return { why: "error", detail };
}

/** What is kept of a refused key's error: never the provider's text (G36.20), only the status. */
export function keyRefusedDetail(err: { status?: number | undefined }): string {
  return `HTTP ${err.status ?? 401}`;
}

/** Failures that another model can answer for: the model itself is unusable, not the moment. */
export const swappable = (why: TurnFailureWhy): boolean => why !== "error";

/**
 * The model that takes the turn: the person's backup model, else the default model, the first that
 * is not the failed one and that `usable` accepts (its provider is configured, its key not
 * refused). Undefined when none is: the turn then says it stopped.
 */
export function pickBackup(o: {
  failed: ModelSpec;
  backup?: ModelSpec | undefined;
  fallbackDefault?: ModelSpec | undefined;
  usable: (m: ModelSpec) => boolean;
}): { model: ModelSpec; via: "backup" | "default" } | undefined {
  const candidates: { model: ModelSpec | undefined; via: "backup" | "default" }[] = [
    { model: o.backup, via: "backup" },
    { model: o.fallbackDefault, via: "default" },
  ];
  for (const c of candidates) {
    if (!c.model || same(c.model, o.failed) || !o.usable(c.model)) continue;
    return { model: c.model, via: c.via };
  }
  return undefined;
}
