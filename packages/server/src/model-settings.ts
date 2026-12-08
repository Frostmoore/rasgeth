// Settings for models that were measured one by one (p3.15.11): what llama-server is given for this model on this
// computer, a pure function tested as a table. Today only Qwen4-35B-A3B (`qwen4exp`), measured on 2026-12-08
// (memory/study_qwen4.md): Rig (RTX 4080 SUPER 16 GB, Ryzen 9 9900X) and Coder (i5-12500H, 23 GB, no card).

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

/** Context booked by default on a 16 GB card (128K): about 52-65 t/s at 8-128K on Rig; 256K reserved costs a third. */
export const QWEN4_GPU_CTX = 131072;
/** On a smaller card, and on the processor: reading 25-44 t/s makes a long context slow to fill. */
export const QWEN4_SMALL_GPU_CTX = 65536;
export const QWEN4_CPU_CTX_MIN = 32768;
export const QWEN4_CPU_CTX_MAX = 65536;

/**
 * Qwen4-35B-A3B (arch `qwen4exp`). Card of its own: `--fit on` (the experts that do not fit go to RAM), flash attention
 * and 8-bit keys and values, passes of 2048; MTP off (same speed with and without on Rig). Processor alone: threads =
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
      args: ["--fit", "on", ...base, "--no-mmproj-offload"],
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

/** The settings of an architecture that has measured ones, or undefined (the generic path decides). */
export function modelSettingsFor(
  architecture: string | undefined,
  hw: ModelSettingsHardware,
): ModelSettings | undefined {
  return architecture === "qwen4exp" ? qwen4Settings(hw) : undefined;
}
