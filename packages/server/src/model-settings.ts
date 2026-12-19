// Settings for models that were measured one by one (p3.15.11): what llama-server is given for this model on this
// computer, a pure function tested as a table. Today only Qwen4-35B-A3B (`qwen4exp`), measured on 2026-12-08
// (memory/study_qwen4.md): Rig (RTX 4080 SUPER 16 GB, Ryzen 9 9900X) and Coder (i5-12500H, 23 GB, no card); the
// experts' cache on Rig on 2026-12-19 (llama.cpp b13504).

export interface ModelSettingsHardware {
  /** The engine's kind of computer: a card of its own, or the processor (a graphics unit built into it does not count). */
  kind: "gpu" | "gpu-unknown" | "igpu" | "cpu";
  vramGb: number;
  /** The computer's RAM in all, GB. */
  ramGb: number;
  /** Physical cores of the processor (not threads). */
  physicalCores: number;
}

export interface ModelSettings {
  /** The engine runs on the card, or on the processor alone (the integrated GPU is never used for this model). */
  device: "gpu" | "cpu";
  /** Tokens of context booked when the person has not chosen one. */
  ctx: number;
  /** Flags for llama-server (the context, `--kv-unified-per-slot` and the load mode are added by the caller). */
  args: string[];
  /** `-t`, the processor threads (physical cores, 12 at most); absent on a card. */
  threads?: number;
  /** The model's own MTP heads propose tokens: only where it was measured to help (the processor). */
  mtp?: { depth: number };
}

/** Threads never above this: more only fought over the memory bus (Coder: 4, 8 and 12 threads wrote the same). */
export const MAX_THREADS = 12;

/**
 * Context booked by default on a 16 GB card (128K): 96-107 t/s at 8-128K on Rig with the experts' cache (52-65 without,
 * 2026-12-08); 256K reserved costs a third.
 */
export const QWEN4_GPU_CTX = 131072;
/** On a smaller card, and on the processor: reading 25-44 t/s makes a long context slow to fill. */
export const QWEN4_SMALL_GPU_CTX = 65536;
export const QWEN4_CPU_CTX_MIN = 32768;
export const QWEN4_CPU_CTX_MAX = 65536;

/** The experts' cache measured on a 16 GB card (Rig, 2026-12-19: 6 GB 96/107/96 t/s at 8/32/128K, llama.cpp's own pick 83/107/88). */
export const QWEN4_MOE_CACHE_MIB_16GB = 6144;

/**
 * Qwen4-35B-A3B (arch `qwen4exp`). Card of its own: `--fit on` (the experts that do not fit go to RAM), flash attention
 * and 8-bit keys and values, passes of 2048, and since p3.18.2 a cache on the card for the experts kept in RAM: 6 GB on
 * a 16 GB card (measured), sized by llama.cpp on any other (`--moe-cache-fit`), with MTP proposing 2 tokens (how it was
 * measured with the cache; without it MTP changed nothing on the card). Processor alone: threads =
 * physical cores (at most 12), the same passes and cache, flash attention (needed with the 8-bit cache), MTP with one
 * token proposed (Coder: 11.9 t/s against 10.9 with two). A built-in graphics unit is not used: it was slower than the
 * processor (Iris Xe through Vulkan, 22-37 t/s reading against 40) and its automatic loading once filled the host's RAM.
 */
export function qwen4Settings(hw: ModelSettingsHardware): ModelSettings {
  const base = ["-fa", "on", "-ctk", "q8_0", "-ctv", "q8_0", "-b", "2048", "-ub", "2048"];
  if (hw.kind === "gpu" && hw.vramGb > 0) {
    return {
      device: "gpu",
      ctx: hw.vramGb >= 16 ? QWEN4_GPU_CTX : QWEN4_SMALL_GPU_CTX,
      // The image encoder on the processor (Rig, 2026-12-08: its 0.8 GB on the card pushed experts out; with it on the
      // processor and the table in RAM 47 -> 51 t/s, reading 1.2k -> 1.6k): pictures still work, a little slower.
      args: [
        "--fit",
        "on",
        ...base,
        "--no-mmproj-offload",
        ...(hw.vramGb >= 16 && hw.vramGb < 20
          ? ["--moe-cache-mib", String(QWEN4_MOE_CACHE_MIB_16GB)]
          : ["--moe-cache-fit"]),
      ],
      mtp: { depth: 2 },
    };
  }
  const threads = Math.max(1, Math.min(MAX_THREADS, Math.floor(hw.physicalCores) || 1));
  return {
    device: "cpu",
    // 64K when the RAM has room for its cache beside the model, else 32K.
    ctx: hw.ramGb >= 32 ? QWEN4_CPU_CTX_MAX : QWEN4_CPU_CTX_MIN,
    args: base,
    threads,
    mtp: { depth: 1 },
  };
}

/**
 * The flags without the experts' cache: the official Docker images (Linux) stop at b13043, which does not know it
 * (no b13504 image, 2026-12-19); there the engine runs as before the cache.
 */
export function withoutExpertsCache(args: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === "--moe-cache-fit") continue;
    if (a === "--moe-cache-mib") {
      i++;
      continue;
    }
    out.push(a);
  }
  return out;
}

/** The settings of an architecture that has measured ones, or undefined (the generic path decides). */
export function modelSettingsFor(
  architecture: string | undefined,
  hw: ModelSettingsHardware,
): ModelSettings | undefined {
  return architecture === "qwen4exp" ? qwen4Settings(hw) : undefined;
}
