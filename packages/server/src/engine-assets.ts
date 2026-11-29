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
  "llama-b12679-bin-macos-arm64.tar.gz":
    "4641893fccfdb786647e2c6264d516d3f28449dcb4adb4ef3e3cde70fc2b172f",
  "llama-b12679-bin-macos-x64.tar.gz":
    "af84bb30e32e5e793e7ba228d087338038273e51908296ac8c1fe3f110091d99",
};
