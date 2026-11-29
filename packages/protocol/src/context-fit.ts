// How much context a local model can keep with all of it in the graphics card (3.12.10, plan_contesto.md). The
// context is booked whole when the engine starts; when model, context and the engine's scratch do not fit, llama.cpp
// moves part of the model to the processor without saying so and writing gets 3-5 times slower (Inkling 2 Mini on an
// RTX 4080 SUPER: 50 t/s at 32 768 tokens, 10 t/s at 65 536). One pure rule, tested as a table on what Rig measured.

/** What the rule needs: the model's file and header, the card, and how the engine keeps the context. */
export interface ContextFitInput {
  /** The model's file(s), in GiB. */
  fileGb: number;
  /** The card's memory, in GiB. */
  vramGb: number;
  /** Left free for the desktop and the other programs (Windows moves memory out when it runs short). */
  marginGb: number;
  /** Keys and values a token of context takes at 16 bits, every layer (`GgufMeta.kvBytesPerToken`). */
  kvBytesPerToken: number;
  /** Without `--swa-full`: what a token adds when the sliding-window layers keep only their window. */
  kvGrowBytesPerToken?: number | undefined;
  slidingWindow?: number | undefined;
  /** Attention with relative positions: scratch bytes for each pair of tokens (reading pass x context). */
  pairBytes?: number | undefined;
  /** The engine keeps the whole conversation in the sliding-window layers too. */
  swaFull: boolean;
  /** Keys and values at 8 bits (q8_0) or 16. */
  kvBits: 8 | 16;
  /** Tokens of a reading pass (`-ub`, llama.cpp's default 512), or the pass for each context. */
  ubatch: number | ((ctx: number) => number);
}

const GIB = 1024 ** 3;
/** The engine's own scratch beyond the context (measured about 0.3 GiB with flash attention). */
const BASE_GB = 0.3;

/** GiB the engine needs with `ctx` tokens of context. */
export function contextNeedGb(i: ContextFitInput, ctx: number): number {
  const scale = i.kvBits === 8 ? 0.5 : 1;
  const grows = !i.swaFull && i.kvGrowBytesPerToken !== undefined;
  const perToken = (grows ? (i.kvGrowBytesPerToken as number) : i.kvBytesPerToken) * scale;
  // Without --swa-full the window layers keep only their window, a fixed size.
  const window = grows
    ? (i.kvBytesPerToken - (i.kvGrowBytesPerToken as number)) *
      scale *
      Math.min(ctx, i.slidingWindow ?? 0)
    : 0;
  const ubatch = typeof i.ubatch === "function" ? i.ubatch(ctx) : i.ubatch;
  const scratch = (i.pairBytes ?? 0) * ubatch * ctx;
  return i.fileGb + (perToken * ctx + window + scratch) / GIB + BASE_GB;
}

/**
 * The longest context (a multiple of 1024, at least 1024, at most `max`) that keeps the model, its context and the
 * engine's scratch in the card with the margin free; 0 when the model alone does not fit.
 */
export function contextInCard(i: ContextFitInput, max: number): number {
  const room = i.vramGb - i.marginGb;
  // From the longest down: with a pass that shrinks as the context grows the need is not monotonic.
  for (let ctx = Math.max(1024, Math.floor(max / 1024) * 1024); ctx >= 1024; ctx -= 1024)
    if (contextNeedGb(i, ctx) <= room) return ctx;
  return 0;
}

/**
 * RedGiant's long context (C.4, plan_contesto.md, engine patch 0003): the full-context layers keep their cache in RAM
 * and the card a copy of their first cells; up to there the card attends at full speed, past it the processor reads
 * the rest. How many cells the card keeps, from what Rig measured (RTX 4080 SUPER 16 GB, Windows, Inkling 2 Mini
 * UD-IQ3_XXS, 10.86 GB file): 32 768 cells took the card to 13.4 GB, 49 152 to 14.3 GB with no stalls, 65 536 to
 * 15.6 GB and Windows started moving memory out. A cell costs about 3.25 times its copy at 8 bits (q8_0's 34 bytes
 * for 32): the hot part of the mask is built in the card for every layer and the whole prompt batch. The copy may
 * use a little of the margin kept for Windows: 49 152 cells measured fine inside it.
 */
export function hotCells(
  i: { fileGb: number; vramGb: number; marginGb: number; kvGrowBytesPerToken: number },
  ctx: number,
): number {
  if (i.kvGrowBytesPerToken <= 0) return 0;
  const perCell = (i.kvGrowBytesPerToken / 2) * (34 / 32) * HOT_CELL_FACTOR;
  const room = i.vramGb - Math.max(0, i.marginGb - HOT_MARGIN_USED_GB) - i.fileGb - HOT_BASE_GB;
  if (room <= 0) return 0;
  const cells = Math.floor((room * GIB) / perCell / 256) * 256;
  return Math.max(0, Math.min(cells, Math.floor(ctx / 256) * 256));
}

/** Measured on Rig: what a hot cell costs over its 8-bit copy, the engine beyond the model and the cells, and how
 * much of the margin the copy may take. */
const HOT_CELL_FACTOR = 3.25;
const HOT_BASE_GB = 0.81;
const HOT_MARGIN_USED_GB = 0.7;
