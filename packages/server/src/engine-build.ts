// Which llama.cpp a model runs on (p3.15.11). Rasgeth's own engine is llama.cpp b12679 with our patches (teal, moe-prefetch,
// kv-host); it does not know architectures newer than that build. For those the engine is the plain upstream build
// (`UPSTREAM_ENGINE_BUILD`, no patches: no «next layer ahead», no Long context), downloaded only when a model needs it.
// The architecture is the GGUF header's `general.architecture` (`readLocalGgufMeta`). Pure functions, tested as tables.

export type EngineBuildKind = "patched" | "upstream";

/**
 * The architectures the patched build does not know and the upstream one does. Add one here when a model needs a newer
 * llama.cpp than b12679; remove it when the patched build is rebased past it.
 */
export const UPSTREAM_ARCHITECTURES: readonly string[] = ["qwen4exp"];

/** The build a model of this architecture runs on; an unknown or unreadable architecture runs on the patched one. */
export function engineBuildFor(architecture: string | undefined): EngineBuildKind {
  return architecture && UPSTREAM_ARCHITECTURES.includes(architecture) ? "upstream" : "patched";
}

/**
 * How the weights are brought in, as each build spells it (b12679 knows `-lm none` and no `--lazy-mode`; b13043 and
 * newer know both):
 * - `ram`: read whole into memory at start (no mmap, nothing read on demand);
 * - `mmap`: today's behaviour, the file mapped; `lazyTable` adds the on-demand reading of the per-layer table
 *   (`--lazy-mode on`, upstream only: the patched build has no such table).
 */
export function loadArgs(kind: EngineBuildKind, mode: "ram" | "mmap", lazyTable = false): string[] {
  if (mode === "ram")
    return kind === "upstream" ? ["--load-mode", "none", "--lazy-mode", "off"] : ["-lm", "none"];
  return kind === "upstream" && lazyTable ? ["--lazy-mode", "on"] : [];
}

/** Whether a list of flags already chooses how the weights load (so the disk rule does not add a second choice). */
export function choosesLoadMode(args: readonly string[]): boolean {
  return args.some(
    (a) => a === "-lm" || a === "--load-mode" || a === "--no-mmap" || a === "--mmap",
  );
}
