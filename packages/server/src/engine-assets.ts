// sha256 of every llama.cpp file the chat engine downloads (p3.14.0, MAINTENANCE.md §1). The Windows launcher
// (`packaging/windows/launcher/Rasgeth.cs`, `EngineSha256`) keeps the same Windows rows; a test compares the two
// tables. Moving WIN_ENGINE_BUILD means filling this table (and the C# one) first: GitHub's release API gives each
// asset's `digest` ("sha256:…"), `https://api.github.com/repos/ggml-org/llama.cpp/releases/tags/<build>`.
//
// Two builds are pinned (p3.15.11): the one our patches sit on (`WIN_ENGINE_BUILD`, b12679) and the plain upstream one
// (`UPSTREAM_ENGINE_BUILD`, b13504) for the models the patched one does not know (`engine-build.ts`). Same table for
// both: the file names carry the build (the cudart ones do not, and are the same file in both releases).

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
  // b13504, the upstream build (checked 2026-12-19).
  "llama-b13504-bin-win-vulkan-x64.zip":
    "f3901a2d52d93a5f22b30925da3c676938cd695b7c7534fba349d97ea161a608",
  "llama-b13504-bin-win-cpu-x64.zip":
    "f8647c89d4667cfcde779ac2b748cf200972604cb6e3ecda672c04af958f2226",
  "llama-b13504-bin-win-cuda-12.4-x64.zip":
    "7da8b889eac4ea99722437f7d22ac5e3cb30c0084da8a0d907fa46b0dfe9ebde",
  "llama-b13504-bin-win-cuda-13.5-x64.zip":
    "f4bca873d38ab2526401fc087399d6053eda474a241fdd9f01226f148743ee97",
  "llama-b13504-bin-macos-arm64.tar.gz":
    "70aa1778291e8538a2fbb70ab7a932dcee59a0c060bea39b1ffe02efb0b0bc8b",
  // b13070 for an Intel Mac only: b13504 publishes no macos-x64 package.
  "llama-b13070-bin-macos-x64.tar.gz":
    "6a3590eb050a32489004fe7069cbc1b1645e029ce6e89d50f439ad62e194031e",
};

/**
 * The plain upstream build (p3.15.11): llama.cpp b13504 since p3.18.2, the one Qwen4 was measured on with the experts'
 * cache (`--moe-cache-mib`, Rig, 2026-12-19: 52 -> 96 t/s at 128K). It knows `qwen4exp` and its MTP heads (b13043 and
 * newer; MTP fix #33778). Checked 2026-12-19 against GitHub's `digest`.
 */
export const UPSTREAM_ENGINE_BUILD = "b13504";

/** The upstream build of a system: an Intel Mac keeps b13070, the last with a macos-x64 package (no experts' cache). */
export function upstreamBuildFor(
  platform: NodeJS.Platform = process.platform,
  arch: NodeJS.Architecture = process.arch,
): string {
  return platform === "darwin" && arch === "x64" ? "b13070" : UPSTREAM_ENGINE_BUILD;
}

/**
 * Official images of that family for Docker (Linux, Mac with Docker). ggml-org publishes images for some builds only:
 * the nearest one to b13070 is b13043, the first with Qwen4 and its MTP heads, the one Coder was measured on
 * (2026-12-08). Pinned by the index digest, tag in the comment: `server-b13043`, `server-cuda-b13043` (CUDA 12),
 * `server-vulkan-b13043`, checked 2026-12-08 on ghcr.io/ggml-org/llama.cpp.
 */
export const UPSTREAM_ENGINE_IMAGE_BUILD = "b13043";
export const UPSTREAM_ENGINE_IMAGES: Readonly<Record<"cpu" | "cuda" | "vulkan", string>> = {
  cpu: "ghcr.io/ggml-org/llama.cpp@sha256:fd349ea1bebb5b2eb1e31987260d955261d6c9f2d72bf7768d7922e76f0dcb1a",
  cuda: "ghcr.io/ggml-org/llama.cpp@sha256:6bbf1bd33f7f5e12bbeb6d6f08c1df30367bb03727521bc222e286ee083eb5e3",
  vulkan:
    "ghcr.io/ggml-org/llama.cpp@sha256:03f40a5a8ad74c8e6e477db85b7a8688ec8a1d53e3a188fb7751dc0366554e13",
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
