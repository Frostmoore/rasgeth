// sha256 of every llama.cpp file the chat engine downloads (p3.14.0, MAINTENANCE.md §1). The Windows launcher
// (`packaging/windows/launcher/Rasgeth.cs`, `EngineSha256`) keeps the same Windows rows; a test compares the two
// tables. Moving WIN_ENGINE_BUILD means filling this table (and the C# one) first: GitHub's release API gives each
// asset's `digest` ("sha256:…"), `https://api.github.com/repos/ggml-org/llama.cpp/releases/tags/<build>`.

/**
 * Build b12679, checked 2026-11-29 against GitHub's `digest` of each asset. The file names are the keys; the
 * cudart one carries no build in its name (llama.cpp re-uploads it with each release).
 */
export const WIN_ENGINE_ASSETS: Readonly<Record<string, string>> = {
  "llama-b12679-bin-win-vulkan-x64.zip":
    "a44d7d2544ec96aa9ad9d73074c6bed6a804e8c8ee0b50d041734948d04ed29e",
  "llama-b12679-bin-win-cuda-12.4-x64.zip":
    "da2f18eb6f4ee69d118c4f2ea09d6de255151da129e5fedc6c07726296ddeaf1",
  "cudart-llama-bin-win-cuda-12.4-x64.zip":
    "8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6",
  "llama-b12679-bin-win-cuda-13.5-x64.zip":
    "862bcba05b6683444c6ba6cce7f4fd689d0275b0fba9e99587431927b5b42ab1",
  "cudart-llama-bin-win-cuda-13.5-x64.zip":
    "c2bf4cc202bfbaaa7a0b75f5082457c3811326947bb216059b72839d844e9cba",
  "llama-b12679-bin-macos-arm64.tar.gz":
    "4641893fccfdb786647e2c6264d516d3f28449dcb4adb4ef3e3cde70fc2b172f",
  "llama-b12679-bin-macos-x64.tar.gz":
    "af84bb30e32e5e793e7ba228d087338038273e51908296ac8c1fe3f110091d99",
};

/** The two official CUDA packages of llama.cpp for Windows. */
export type CudaFlavour = "13.5" | "12.4";

/** Oldest NVIDIA driver and card CUDA 13 runs on: driver 580, Turing (compute capability 7.5). */
export const CUDA13_MIN_DRIVER = 580;
export const CUDA13_MIN_COMPUTE_CAP = 7.5;

/**
 * Which official CUDA package a machine gets (p3.14.5, MAINTENANCE.md §8 item 5): 13.5 when the driver is 580 or newer
 * AND the card is Turing or newer (CUDA 13 drops older cards; it also has native kernels for RTX 50); 12.4 in every
 * other case, an unreadable fact included. `Rasgeth.cs` (`CudaFlavourFor`) mirrors this rule; change both together.
 * `driver` is nvidia-smi's "581.42", `computeCap` its "8.9" (the lowest one when there are several cards).
 */
export function cudaFlavourFor(f: {
  driver?: string | null | undefined;
  computeCap?: string | null | undefined;
}): CudaFlavour {
  const driver = /^(\d+)(\.\d+)*$/.exec((f.driver ?? "").trim());
  const cap = /^(\d+)\.(\d+)$/.exec((f.computeCap ?? "").trim());
  if (!driver || !cap) return "12.4";
  const cc = Number(cap[1]) + Number(cap[2]) / 10;
  return Number(driver[1]) >= CUDA13_MIN_DRIVER && cc >= CUDA13_MIN_COMPUTE_CAP ? "13.5" : "12.4";
}

/**
 * Reads `nvidia-smi --query-gpu=driver_version,compute_cap --format=csv,noheader`: the first card's driver and the
 * lowest compute capability of all (llama.cpp may use every card). A column that is missing (older drivers have no
 * compute_cap) or odd gives null, which means 12.4.
 */
export function parseNvidiaSmiCuda(csv: string): {
  driver: string | null;
  computeCap: string | null;
} {
  const rows = csv
    .split(/\r?\n/)
    .map((l) => l.split(",").map((x) => x.trim()))
    .filter((c) => c[0] !== "");
  if (rows.length === 0) return { driver: null, computeCap: null };
  const caps = rows.map((c) => /^\d+\.\d+$/.exec(c[1] ?? "")?.[0] ?? null);
  const lowest = caps.some((c) => c === null)
    ? null
    : (caps as string[]).reduce((a, b) => (Number(a) <= Number(b) ? a : b));
  return { driver: rows[0]?.[0] ?? null, computeCap: lowest };
}

/** The file names of a flavour's two archives, for build `build`. */
export function cudaAssets(
  build: string,
  flavour: CudaFlavour,
): { engine: string; cudart: string } {
  return {
    engine: `llama-${build}-bin-win-cuda-${flavour}-x64.zip`,
    cudart: `cudart-llama-bin-win-cuda-${flavour}-x64.zip`,
  };
}
