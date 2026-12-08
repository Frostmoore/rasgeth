import type { TestedResult } from "./improvements.js";
import { type RecommendedEngine, recommendedFor, testedFor } from "./tested-improvements.js";

/**
 * Models suggested for this computer (G24.3), from the smallest to the largest: well known,
 * good with RedGiant's tools, from publishers who keep their files tidy. The wizard picks the
 * best quantisation that fits; what each one is good at is in the UI's words (`lm_<id>`).
 * Checked on Hugging Face on 2026-11-03.
 *
 * Scores (2026-11-03, the person's request: "stars or a bar, not ambiguous words") are 1 to 5
 * and compare these models with each other, not with the big hosted ones: how well each one
 * reasons, writes code, uses tools and writes languages other than English. Speed depends on the computer and is
 * estimated by `estimatedSpeed`.
 */
export interface LocalModel {
  id: string;
  name: string;
  repo: string;
  /** Billions of parameters in all, and those working on each token (mixture of experts). */
  totalB: number;
  activeB: number;
  scores: { smart: number; code: number; tools: number; languages: number };
  /**
   * A small model of the same family (same vocabulary) for speculative decoding (2026-11-04):
   * it proposes a few tokens, the big one checks them all in one pass. Its file is the one with
   * this quantisation in the repository.
   */
  draft?: { repo: string; quant: string };
  /**
   * The GGUF has the model's own MTP heads (multi-token prediction, `<arch>.nextn_predict_layers`
   * above 0): speculative decoding with no second model, `--spec-type draft-mtp`. Set only when
   * the header of the catalogue's file says so.
   */
  mtp?: true;
  /**
   * The GGUF has sliding-window layers beside full-context ones (Gemma, Inkling): only their full-context cache grows
   * with the context, so «Long context» can keep it in RAM. Set only for families whose header says so.
   */
  slidingWindow?: true;
  /**
   * Its full-context layers have heads wider than 128 (Gemma 4: 256): Rasgeth's fast part of «Long context» (the hot
   * cells in the card, its own CPU attention) takes heads of 128 only, and with llama.cpp's own CPU attention the
   * cache in RAM is a bad trade on every card measured (Rig, 2026-11-30, 128k booked, a 17.7k message: on a simulated
   * 8 GB card Gemma 4 12B wrote a short chat at 40 instead of 17 t/s but read the message in 6 minutes instead of
   * 10 s and then wrote 11.7 instead of 15.3 t/s; on 12 GB stock was better everywhere). Off until those heads are
   * supported.
   */
  wideHeads?: true;
  /** The licence the weights come under (shown on the card). */
  license?: string;
  /**
   * Only these quantisations are offered (the ones we measured and pinned), instead of every good one in the
   * repository. Names as `quantOf` gives them ("UD-Q4_K_XL").
   */
  onlyQuants?: readonly string[];
  /**
   * Pinned downloads (p3.15.11, MAINTENANCE.md §1): the repository's revision and, for every file of the quantisations
   * offered, its size and sha256, taken from Hugging Face's own listing. A pinned file comes down from that revision
   * and is checked against this digest, not against what the server answers at download time.
   */
  pinned?: PinnedRepo;
  /**
   * A table the engine reads on demand and that does not count as the model's weights when it sits on a solid-state
   * disk (Qwen4's per-layer token embeddings, GB): the model runs with less RAM than its file size; on a mechanical
   * disk it is loaded whole (`decideLoad`).
   */
  lazyGb?: number;
  /** What we measured ourselves with an improvement on this model (p3.12.6). */
  tested?: TestedResult[];
  /** An engine set up for this model that we measured faster (3.12.10, tested-improvements.ts). */
  recommended?: RecommendedEngine | undefined;
}

/**
 * The image projector of a model (3.12.10, the user: «se un utente sceglie quel modello deve scaricare tutto quello
 * che serve per farlo girare»): downloaded with the model when its repository has one, kept beside it as
 * `<model>.mmproj.gguf`; every engine (Docker, Windows, Mac) passes it with `--mmproj` when it is there, and the
 * model reads pictures. A split model's projector is named after its first part.
 */
export function projectorFile(model: string): string {
  return model.replace(/\.gguf$/i, "") + ".mmproj.gguf";
}

/** A file of the models folder that is a projector, not a model to start. */
export function isProjectorFile(name: string): boolean {
  return /\.mmproj\.gguf(\.part)?$/i.test(name);
}

/** A repository pinned to one revision, with the size and sha256 of each file we download from it. */
export interface PinnedRepo {
  /** The commit of the repository the digests were read at (40 hex digits). */
  revision: string;
  files: Readonly<Record<string, { bytes: number; sha256: string }>>;
}

/** The pin of a catalogue file (`repo` and the path inside it), when the catalogue has one. */
export function pinnedFile(
  repo: string,
  file: string,
): { revision: string; bytes: number; sha256: string } | undefined {
  const m = LOCAL_MODELS.find((x) => x.repo === repo && x.pinned);
  const f = m?.pinned?.files[file];
  return m?.pinned && f ? { revision: m.pinned.revision, ...f } : undefined;
}

/** The revision a catalogue repository is read at: its pin, else `main`. */
export function revisionOf(repo: string): string {
  return LOCAL_MODELS.find((x) => x.repo === repo && x.pinned)?.pinned?.revision ?? "main";
}

/** What a computer needs to know to advise a quantisation. */
export interface QuantHardware {
  kind: "gpu" | "gpu-unknown" | "igpu" | "cpu";
  vramGb: number;
  /** The computer's RAM in all, GB. */
  ramGb: number;
}

/** Why a quantisation of Qwen4 is advised, for the card's words. */
export type QuantReason = "gpu_16" | "gpu_small" | "cpu_ram" | "too_small";

/** The RAM, in GB, a processor-only computer needs for the small quantisation (Coder's 23 GB reads as 22.x). */
export const QWEN4_MIN_RAM_GB = 22;
/** The card's memory from which the 4-bit quantisation is the one to take. */
export const QWEN4_BIG_QUANT_VRAM_GB = 16;

/**
 * Which quantisation of Qwen4-35B-A3B suits this computer (p3.15.11): a card of 16 GB or more takes UD-Q4_K_XL; a
 * smaller card, or the processor alone (a graphics unit built into it counts as the processor), takes UD-IQ3_XXS when
 * the RAM is 22 GB or more (the experts live in RAM). Less than that: none, the model does not fit. A pure rule,
 * tested as a table.
 */
export function qwen4QuantAdvice(hw: QuantHardware): { quant: string | null; reason: QuantReason } {
  if (hw.kind === "gpu" && hw.vramGb >= QWEN4_BIG_QUANT_VRAM_GB)
    return { quant: "UD-Q4_K_XL", reason: "gpu_16" };
  if (hw.ramGb < QWEN4_MIN_RAM_GB) return { quant: null, reason: "too_small" };
  return { quant: "UD-IQ3_XXS", reason: hw.kind === "gpu" ? "gpu_small" : "cpu_ram" };
}

export const LOCAL_MODELS: readonly LocalModel[] = [
  // The catalogue renewed on 2026-11-05 (the person approved the list): the newest open models
  // as unsloth publishes them, by size. Scores are estimates from published benchmarks, not
  // measured here; speeds are the page's estimates until a model is started.
  // Small: up to about 6 GB, laptops and small cards, the processor alone too.
  {
    id: "gemma-4-e2b",
    slidingWindow: true,
    wideHeads: true,
    name: "Gemma 4 E2B",
    repo: "unsloth/gemma-4-E2B-it-GGUF",
    totalB: 5,
    activeB: 2,
    scores: { smart: 1, code: 1, tools: 2, languages: 3 },
  },
  {
    id: "qwen3.5-4b",
    name: "Qwen3.5 4B",
    repo: "unsloth/Qwen3.5-4B-GGUF",
    totalB: 4.2,
    activeB: 4.2,
    scores: { smart: 2, code: 2, tools: 3, languages: 3 },
  },
  {
    id: "gemma-4-e4b",
    slidingWindow: true,
    wideHeads: true,
    name: "Gemma 4 E4B",
    repo: "unsloth/gemma-4-E4B-it-GGUF",
    totalB: 8,
    activeB: 4,
    scores: { smart: 2, code: 2, tools: 3, languages: 4 },
  },
  {
    id: "nemotron-3.5-bolt-e4b",
    name: "Nemotron 3.5 Bolt E4B",
    repo: "unsloth/NVIDIA-Nemotron-3.5-Bolt-E4B-GGUF",
    totalB: 8,
    activeB: 4,
    scores: { smart: 2, code: 2, tools: 4, languages: 3 },
  },
  {
    id: "lfm2.5-8b-a1b",
    name: "LFM2.5 8B A1B",
    repo: "unsloth/LFM2.5-8B-A1B-GGUF",
    totalB: 8.5,
    activeB: 1,
    scores: { smart: 2, code: 2, tools: 3, languages: 2 },
  },
  {
    id: "qwen3.5-9b",
    name: "Qwen3.5 9B",
    repo: "unsloth/Qwen3.5-9B-GGUF",
    totalB: 9,
    activeB: 9,
    scores: { smart: 3, code: 3, tools: 4, languages: 3 },
  },
  {
    id: "gemma-4-12b",
    slidingWindow: true,
    wideHeads: true,
    name: "Gemma 4 12B",
    repo: "unsloth/gemma-4-12b-it-GGUF",
    totalB: 12,
    activeB: 12,
    scores: { smart: 3, code: 3, tools: 3, languages: 4 },
  },
  // Medium mixtures of experts: 14-24 GB, one card of 16-24 GB, or card and RAM.
  {
    id: "lfm2.5-24b-a2b",
    name: "LFM2.5 24B A2B",
    repo: "unsloth/LFM2.5-24B-A2B-GGUF",
    totalB: 24,
    activeB: 2,
    scores: { smart: 3, code: 3, tools: 3, languages: 2 },
  },
  {
    id: "gemma-4-26b",
    slidingWindow: true,
    wideHeads: true,
    name: "Gemma 4 26B A4B",
    repo: "unsloth/gemma-4-26B-A4B-it-GGUF",
    totalB: 26,
    activeB: 4,
    scores: { smart: 4, code: 3, tools: 4, languages: 4 },
  },
  // Thinking Machines (2026-11-27, the user: «proviamo inkling 2 mini»): looped mixture of experts, 128 experts with
  // 8 at work, layers 6-18 run three times; text and pictures (its projector comes down with it). Header checked:
  // `inkling2_loop`, no MTP heads. Tried on an i5-12500H at UD-IQ3_XXS (10.8 GB): 7.3 t/s writing, 28 t/s reading.
  {
    id: "inkling-2-mini",
    slidingWindow: true,
    name: "Inkling 2 Mini",
    repo: "unsloth/Inkling-2-Mini-GGUF",
    totalB: 26,
    activeB: 3.4,
    scores: { smart: 4, code: 4, tools: 4, languages: 4 },
    tested: testedFor("inkling-2-mini"),
    recommended: recommendedFor("inkling-2-mini"),
  },
  {
    id: "glm-4.7-flash",
    name: "GLM-4.7 Flash 30B A3B",
    repo: "unsloth/GLM-4.7-Flash-GGUF",
    totalB: 30,
    activeB: 3,
    scores: { smart: 4, code: 5, tools: 4, languages: 3 },
  },
  {
    id: "nemotron-3.5-lightning-30b",
    name: "Nemotron 3.5 Lightning 30B A3B",
    repo: "unsloth/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-GGUF",
    totalB: 33,
    activeB: 3,
    scores: { smart: 4, code: 4, tools: 4, languages: 3 },
  },
  {
    id: "qwen3.6-35b-a3b",
    name: "Qwen3.6 35B A3B",
    repo: "unsloth/Qwen3.6-35B-A3B-GGUF",
    totalB: 35,
    activeB: 3,
    scores: { smart: 4, code: 4, tools: 5, languages: 3 },
  },
  {
    id: "qwen4-35b-a3b",
    name: "Qwen4 35B A3B",
    repo: "unsloth/Qwen4-35B-A3B-GGUF",
    totalB: 35,
    activeB: 3,
    scores: { smart: 4, code: 4, tools: 5, languages: 4 },
    license: "Apache-2.0",
    // Measured on Rig and Coder (2026-12-08, memory/study_qwen4.md). Header checked: `qwen4exp` (10 full-attention layers
    // of 40, the others recurrent), `nextn_predict_layers` 1 (read from the pinned file 2026-12-08). Needs llama.cpp b13043 or newer: the engine's upstream build.
    mtp: true,
    onlyQuants: ["UD-Q4_K_XL", "UD-IQ3_XXS"],
    // Every quantisation ships the same second part: the 11.5 GB per-layer token table (`per_layer_token_embd`).
    lazyGb: 11.5,
    pinned: {
      revision: "252c8a4e6592fd0e6e9a603f0230eb55eddcbe5c",
      files: {
        "UD-Q4_K_XL/Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf": {
          bytes: 24719106144,
          sha256: "df7f699db92f4950ec820c89925eb40d912ea6a4c3f0388610b37ffe8a9421e6",
        },
        "UD-Q4_K_XL/Qwen4-35B-A3B-UD-Q4_K_XL-00002-of-00002.gguf": {
          bytes: 11520258240,
          sha256: "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4",
        },
        "UD-IQ3_XXS/Qwen4-35B-A3B-UD-IQ3_XXS-00001-of-00002.gguf": {
          bytes: 17214963808,
          sha256: "baf836c679dd4613b4a91948a70e9aa7ca7ce4f5195083f9e46b60b6c0cd9f30",
        },
        "UD-IQ3_XXS/Qwen4-35B-A3B-UD-IQ3_XXS-00002-of-00002.gguf": {
          bytes: 11520258240,
          sha256: "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4",
        },
      },
    },
  },
  // Dense, for safety: every token reads all their weights.
  {
    id: "qwen3.8-27b",
    name: "Qwen3.8 27B",
    repo: "unsloth/Qwen3.8-27B-GGUF",
    totalB: 27,
    activeB: 27,
    scores: { smart: 5, code: 4, tools: 5, languages: 3 },
    // Header checked 2026-11-25: `qwen35.nextn_predict_layers = 1`.
    mtp: true,
    // What we measured ourselves: tested-improvements.ts.
    tested: testedFor("qwen3.8-27b"),
  },
  {
    id: "gemma-4-31b",
    slidingWindow: true,
    wideHeads: true,
    name: "Gemma 4 31B",
    repo: "unsloth/gemma-4-31B-it-GGUF",
    totalB: 31,
    activeB: 31,
    scores: { smart: 4, code: 4, tools: 4, languages: 5 },
  },
  // Large mixtures of experts: 45-81 GB, card and RAM, or SSD stream.
  {
    id: "nemotron-3.5-bolt-74b",
    name: "Nemotron 3.5 Bolt 74B A9B",
    repo: "unsloth/NVIDIA-Nemotron-3.5-Bolt-74B-A9B-GGUF",
    totalB: 74,
    activeB: 9,
    scores: { smart: 4, code: 4, tools: 5, languages: 3 },
  },
  {
    id: "qwen3-coder-next",
    name: "Qwen3 Coder Next 80B A3B",
    repo: "unsloth/Qwen3-Coder-Next-GGUF",
    totalB: 80,
    activeB: 3,
    scores: { smart: 4, code: 5, tools: 5, languages: 2 },
  },
  {
    id: "glm-4.5-air",
    name: "GLM-4.5 Air 106B A12B",
    repo: "unsloth/GLM-4.5-Air-GGUF",
    totalB: 106,
    activeB: 12,
    scores: { smart: 5, code: 5, tools: 5, languages: 3 },
  },
  {
    id: "mistral-small-4",
    name: "Mistral Small 4 119B A6.5B",
    repo: "unsloth/Mistral-Small-4-119B-2603-GGUF",
    totalB: 119,
    activeB: 6.5,
    scores: { smart: 4, code: 4, tools: 4, languages: 5 },
  },
  {
    id: "nemotron-3.5-super-120b",
    name: "Nemotron 3.5 Super 120B A12B",
    repo: "unsloth/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-GGUF",
    totalB: 120,
    activeB: 12,
    scores: { smart: 5, code: 5, tools: 5, languages: 3 },
  },
  {
    id: "qwen3.5-122b",
    name: "Qwen3.5 122B A10B",
    repo: "unsloth/Qwen3.5-122B-A10B-GGUF",
    totalB: 122,
    activeB: 10,
    scores: { smart: 5, code: 5, tools: 5, languages: 4 },
    draft: { repo: "unsloth/Qwen3.5-0.8B-GGUF", quant: "Q8_0" },
  },
  // A large dense model, to compare: slow beyond the card, with speculative decoding.
  {
    id: "mistral-medium-3.5",
    name: "Mistral Medium 3.5 128B",
    repo: "unsloth/Mistral-Medium-3.5-128B-GGUF",
    totalB: 125,
    activeB: 125,
    scores: { smart: 5, code: 4, tools: 4, languages: 5 },
  },
];

/** What the computer has, as the setup describes it. */
export interface SpeedHardware {
  kind: "gpu" | "gpu-unknown" | "igpu" | "cpu";
  vramGb: number;
  /** For SSD stream: the RAM free now (not the total); what does not fit is read from the SSD. */
  ramGb?: number;
}

/**
 * What each place gives to a model's reads at each token, in GB a second, as llama.cpp really
 * reaches it (2026-11-04, measured: Qwen3 Next 80B A3B, 39.7 GB, on a 16 GB RTX 4080 Super with
 * 64 GB of RAM writes 22 tokens a second): the card, the computer's memory, a GPU in the
 * processor, the processor alone, and an NVMe SSD (spread reads, not one long file).
 */
const BANDWIDTH = { card: 500, ram: 30, igpu: 60, cpu: 40, unknown: 120, ssd: 3 } as const;

/**
 * About how many tokens a second a model writes here, and that as 1 to 5. Writing one token
 * reads the working part of the model once (all of it for a dense model, the active experts
 * and the shared part for a mixture of experts). The model fills the card first, then the RAM,
 * then (SSD stream) the SSD: each part of the reads goes at its place's speed. A rough
 * estimate, said as such.
 */
export function estimatedSpeed(
  m: Pick<LocalModel, "totalB" | "activeB">,
  fileGb: number,
  hw: SpeedHardware,
): { tokensPerSec: number; stars: number; range?: [number, number] } {
  const perToken = Math.max(0.2, (fileGb * m.activeB) / m.totalB);
  const size = Math.max(fileGb, 0.1);
  const card = hw.kind === "gpu" ? hw.vramGb * 0.8 : 0;
  const memory = (hw.ramGb ?? 16) * 0.9;
  const inCard = Math.min(size, card);
  const inRam = Math.min(size - inCard, memory);
  // A mixture of experts reads few of its experts at each token and the ones used most stay in
  // the system's cache: a tenth of its SSD share is really read (measured 2026-11-04: gpt-oss
  // 120B, 58 GB, 13-15 tokens/s on a 16 GB card with about 27 GB of RAM free). A dense model
  // reads all of it at every token.
  const moe = m.activeB < m.totalB * 0.5;
  const beyond = size - inCard - inRam;
  const onSsd = beyond * (moe ? 0.1 : 1);
  const ramSpeed =
    hw.kind === "gpu"
      ? BANDWIDTH.ram
      : hw.kind === "igpu"
        ? BANDWIDTH.igpu
        : hw.kind === "gpu-unknown"
          ? BANDWIDTH.unknown
          : BANDWIDTH.cpu;
  const speedWith = (ssd: number) => {
    const seconds =
      (perToken / size) *
      (inCard / BANDWIDTH.card + (size - inCard - ssd) / ramSpeed + ssd / BANDWIDTH.ssd);
    return Math.max(0, Math.round(1 / Math.max(seconds, 0.001)));
  };
  const tokensPerSec = speedWith(onSsd);
  // How much really comes from the SSD depends on the model (2026-11-05): gpt-oss 120B reuses
  // its experts and wrote 13-15 tokens/s, GLM-4.5 Air spreads them and wrote 1.3-3.2 where one
  // number said 4. A mixture of experts beyond memory is said as a range: all of it cached to
  // all of it read; the measured speed replaces it once the model ran.
  const range: [number, number] | undefined =
    moe && beyond > 0 ? [speedWith(beyond), speedWith(0)] : undefined;
  return { tokensPerSec, stars: starsFor(tokensPerSec), ...(range && { range }) };
}

const starsFor = (n: number) => (n >= 80 ? 5 : n >= 40 ? 4 : n >= 20 ? 3 : n >= 10 ? 2 : 1);
