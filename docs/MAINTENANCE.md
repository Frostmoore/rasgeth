# Maintenance: what to check when we update

Rasgeth leans on many things that move outside it: llama.cpp builds, open models, cloud models and their prices, API
versions, runtimes, tools downloaded at run time, CI actions. This page lists all of them, where each is pinned, how to
see whether upstream moved, and what an update involves. Inventory made on 2026-11-29 (Rasgeth 3.14.0); keep it true:
whoever adds a new external pin adds its row here in the same commit.

## When

| Moment | What |
| --- | --- |
| Before every release | §1 (llama.cpp) and §3 (cloud catalogs, prices, deprecations) quickly; §8 (open risks) for anything due |
| Every month | Everything in §1–§7 whose "checked" date is more than a month old |
| When a big model or engine release is announced | §1 and §2 at once, with the measurements of §2.3 |
| When a CI job breaks on its own | §7 first (an action, a runner image or a floating tag moved) |

After a check, even when nothing changed, update the `checked YYYY-MM-DD` comment next to the constant, so the next
person knows how old the information is. Record what changed in §9.

## How an update goes

1. Read upstream's release notes between our pin and the new version (breaking changes, renamed flags or assets).
2. Change the pin (constant, Dockerfile `ARG`, workflow `env`) **and its checksum** in the same commit. Never pin
   something downloaded at run time without a sha256 (see §8 for the places that still miss one).
3. Run the tests named in the row, then the full suite (`~/.claude/bin/suite.sh`) and the preflight.
4. For engines and models: measure on Rig (RTX 4080 SUPER, Ryzen 9 9900X, Windows) before and after, with the same
   prompt, and keep the numbers in the plan and in the release notes (speeds in t/s).
5. Update `memory/codebase_reference.md` (and the roadmap there if a step opens or closes).

## 1. llama.cpp and the local engines

| Item | Pinned | Where | Check upstream | Updating means |
| --- | --- | --- | --- | --- |
| Chat engine (Windows, macOS) | b12679 | `WIN_ENGINE_BUILD` in `packages/server/src/win-engine.ts`; CI reads it with a regex (`ci.yml`) | github.com/ggml-org/llama.cpp/releases | Check that asset names did not change (`-bin-win-vulkan-x64.zip`, `-bin-win-cuda-12.4-x64.zip`, `cudart-…`, `-bin-macos-<arch>.tar.gz`; the CUDA one is hard-coded in `Rasgeth.cs`). **Fill the sha256 of every asset** (GitHub's `digest`: `api.github.com/repos/ggml-org/llama.cpp/releases/tags/<build>`) in both `WIN_ENGINE_ASSETS` (`server/src/engine-assets.ts`, also the Mac's) and `EngineSha256` in `Rasgeth.cs`; `engine-assets.test.ts` compares them, and a build without a row is refused before any download. Check the flags we pass (`stream.ts`: speculative/MTP, `--swa-full` choices, `--fit`, `--ctx-checkpoints`, `--slot-save-path`). Rebase the patches (next row). Re-measure §2.3 |
| Our engine patches | 0001 teal, 0002 moe-prefetch, 0003 kv-host on b12679 | `engine/llama-patches/` (`apply.sh`, `apply.ps1`) | — | Apply on the new tag in a scratch tree (`rg-test/c4/stack`: base = tag + 0001 + 0002 committed), fix conflicts, regenerate with `git diff`. Run the C++ tests `rg-test/c4/test-rg-attn.cpp` (96 cases) and `test-rg-select.cpp`, on Severino (plain kernel, `build-test.sh`, `build-select.sh`) and on Rig (AVX-512, `build-rgtest.bat`, `build-rgselect.bat`); then the long-context runs (`inkrig14`/`20.py`) |
| Patched build inputs | `LLAMA_BUILD` b12679, `CUDA_VERSION` 12.8.1, `CUDA_ARCHS` 75–120 | `release.yml` env, `docker/engine-prefetch.Dockerfile`, `engine/fingerprint.sh` example | developer.download.nvidia.com/compute/cuda/redist | Keep the three in step; the fingerprint decides the rebuild (CUDA job ~4 h without cache). The zip name carries `cuda12.8` in three places (`release.yml` ZIP, `Rasgeth.cs` PrefetchZip, `MOE_PREFETCH_ASSET`). `release.yml` publishes `<zip>.sha256` next to the zip (both the build and the reuse job) and the launcher checks the zip against it; a release without that file is refused |
| CUDA redist for the Windows build | 12.8.1 | `engine/llama-patches/cuda-redist.ps1` | NVIDIA redist manifest | Component list (nvcc, cudart, cccl, cublas, profiler_api, nvtx, nvml_dev); sha256 come from NVIDIA's manifest |
| Knowledge engine (embeddings, rerank, OCR) | b12034, older than the chat one | `LLAMA_EMBED_BUILD`, `LLAMA_ASSETS` (10 sha256) in `knowledge/local-embed.ts` | same releases | Move it towards the chat build when convenient; fill every asset's sha256 from GitHub's digest; check the OCR model still loads (`rg-test/ocr/voto.py`, 44/44) |
| Docker engine images | `ghcr.io/ggml-org/llama.cpp:server*` floating | `docker/engine.Dockerfile`, `images.yml` | — | Floating: not tied to b12679 (see §8) |

## 2. Local models

### 2.1 Catalogs

| Item | Pinned | Where | Check | Updating means |
| --- | --- | --- | --- | --- |
| Chat models (GGUF, unsloth) | 25 repos, no revision; sha256 (HF's LFS oid, `paths-info`) read at download time, retried, the download refused if it cannot be had or does not match (`hf.ts`, `verified-download.ts`) | `LOCAL_MODELS` in `packages/protocol/src/local-models.ts` ("checked 2026-11-03") | Hugging Face trending / the families' announcements | New families or sizes; drop the outdated; sliding-window and MTP flags right; header fields the context fit reads |
| Draft model | Qwen3.5-0.8B Q8_0 | same file | — | A smaller or newer draft of the same tokenizer family |
| Embedding models | 6 entries | `LOCAL_EMBEDDING_MODELS` in `protocol/src/knowledge.ts` ("checked 2026-11-07") | MTEB, the families | sha256 is read from HF at download time (retried; if the lookup fails nothing is downloaded) |
| Rerank models | 2 entries | `LOCAL_RERANK_MODELS`, same file | — | same |
| Document reader (OCR) | LightOnOCR-2-1B Q8_0 @ 7d4daf70, sha256 and sizes | `OCR_MODEL` in `protocol/src/knowledge.ts` | ggml-org/ocr-models collection; OmniDocBench | Re-run `rg-test/ocr` (`ocrrig.py`, `voto.py`) on the same three Italian scans: facts read (44), table, form pairs and ticks, s/page with and without a card. Pin the new revision and both sha256 |
| Tesseract core and languages | tesseract.js-core 7.0.0; data 4.0.0_best_int | `OCR_CORE` (`knowledge/ocr.ts`), `OCR_LANGUAGES` ("checked 2026-11-08") | jsDelivr | Keep `OCR_CORE` and npm `tesseract.js` on the same version |
| Whisper program, binding, model | b5130 (3 sha256, GitHub digest); @fugood/node-whisper 1.1.3 (npm sha512 integrity of the two Mac builds); large-v3-turbo q5_0 @ 5359861c, sha256 394221709c… (checked 2026-11-29) | `WHISPER_BUILD`, `WHISPER_ASSET_SHA256`, `WHISPER_NODE_INTEGRITY`, `WHISPER_MODEL_REVISION`, `WHISPER_MODEL_SHA256` in `local-voice.ts` | whisper.cpp releases (later tags often lack binaries) | Fill every checksum with the new pin: a file with none is refused |
| Wake word | vosk small it 0.22, en-us 0.15 (zip sha256, computed by downloading each once, checked 2026-11-29) | `WAKE_MODELS`, `WAKE_MODEL_SHA256` (`wake-models.ts`); the app's `wake.dart` only asks Rasgeth for the file | alphacephei.com/vosk/models (publishes no checksum) | Download the new zip once, put its sha256 in; Vosk libraries: desktop 0.3.45 (sha256), Android 0.3.47, web vosk-browser 0.0.8 |

### 2.2 Measured tunings

`TESTED_IMPROVEMENTS` and `RECOMMENDED_ENGINES` (`protocol/src/tested-improvements.ts`) and the hot cells of Long
context (`hotCells` in `protocol/src/context-fit.ts`, calibrated on Rig) hold numbers measured on b12679. After an
engine or model change they must be measured again or removed: a gold border that is no longer true is worse than none.

### 2.3 The measurements to repeat

On Rig, same prompts: short chat and long prompt at 32k / 1M booked (stock vs Long context), the turns run
(`inkrig14.py`), the needle runs (`inkrig18/19/20.py`), Qwen 3.8 27B and Inkling with the recommended engine. Results in
`plan_contesto.md` / `plan_motore_locale.md`, then in `docs/LONG-CONTEXT.md` if they change.

## 3. Cloud providers

| Item | Pinned | Where | Check | Updating means |
| --- | --- | --- | --- | --- |
| Model catalog (built in + signed live) | version 2, updatedAt 2026-11-21 | `BUILTIN_CATALOG` (`providers/src/catalog-data.ts`), `packaging/models/catalog.json` | providers' model and pricing pages | New models, prices, release dates (the "new" badge lasts `NEW_FOR_DAYS` 30), legacy ones; bump `version`; publish with `models-catalog.yml` (signed, installs fetch it daily) |
| Anthropic | SDK ^1.3.0, beta `server-side-fallback-2026-07-01` | `providers/src/anthropic.ts` (`FALLBACK_BETA`) | Anthropic API release notes | Betas that went GA or changed; model ids; context windows |
| OpenAI | Responses API for `openai`, Chat Completions for compatibles | `openai-responses.ts`, `openai-compat.ts` | OpenAI changelog | Item formats (`store:false`, encrypted reasoning, ids not replayed) |
| Other key providers | base URLs and assumed windows | `KEY_PROVIDERS` (`protocol/src/providers.ts`) | each provider | URLs, window sizes |
| Subscriptions | claude-agent-sdk ^0.3.316, @openai/codex ^0.166.0 | `packages/subscriptions/package.json`, `subscriptions/src/tools.ts` | npm | Login flow (`claude auth login --claudeai`), native builds (npm `dist.integrity` sha512 checked before unpacking; sha1 `shasum` only if no integrity; refused and removed on mismatch or unreadable metadata), limit headers (`subscription.ts`) |
| Media models (image, video, music, speech) | "checked 2026-11-02" | `protocol/src/media.ts`, `server/src/images.ts` (`IMAGE_MODEL`), endpoints in `server/src/media.ts` | providers | **Shutdown dates in code**: gpt-4o-mini-tts closes 2027-01-06 and is the default speech model (§8) |
| Voice STT/TTS | "checked 2026-11-14" | `protocol/src/voice.ts`; copies in the app's generated `voice_catalog.g.dart`, `general_words.g.dart` | providers | `closes:` dates 2027-01-06 and 2027-02-26; regenerate the app copies |
| Cloud embeddings | 9 models | `CLOUD_EMBEDDING_MODELS`, `EMBEDDING_API_URLS` | providers | dims, names |
| Web search APIs | Exa, Brave, Tavily, Serper | `packages/tools/src/web.ts` | — | endpoints and parameters |
| Messaging APIs | WhatsApp Graph v21.0, Discord v10, Teams manifest 1.17 | `packages/gateway/src/*`, `server/src/secretary/whatsapp.ts` | Meta's version calendar (Graph versions expire), Discord, Microsoft | Move to the current Graph version before ours expires |
| ACP agents | claude-code, gemini --acp, qwen, kimi | `protocol/src/acp.ts` | — | command names and flags |
| MCP catalog | ~40 remote endpoints, 3 stdio servers unpinned | `MCP_CATALOG` (`protocol/src/mcp-catalog.ts`, "checked 2026-11-02/03"), app copy `ext_catalog.g.dart` | each service | endpoints alive; pin the stdio ones (§8) |

## 4. Runtimes and platforms

| Item | Pinned | Where | Updating means |
| --- | --- | --- | --- |
| Node | engines >=22; Docker `node:24-trixie-slim`; CI 22/24; Windows and macOS bundle the runner's Node | root `package.json`, `docker/` Dockerfile, `release.yml`, `packaging/mac/build.sh` | The bundled node.exe is checked against nodejs.org `SHASUMS256.txt` in `release.yml` and `ci.yml` (job fails on mismatch) |
| pnpm | 12.16.1 | `packageManager` | `corepack` reads it |
| Embedded Postgres | embedded-postgres 18.6.0-beta.19 (a beta) | `packages/server/package.json`; `PG_VERSION` in `engine/pgvector/versions.env`; `PGVECTOR_PG_MAJOR` 18 | Move to a non-beta when there is one; the three must agree; a major change needs a data migration test |
| pgvector | 0.8.7 | `versions.env`, `knowledge/pgvector.ts`, `docker/postgres.Dockerfile` | Rebuild with `pgvector.yml`; fill `PGVECTOR_SHA256` for the four built systems (done 0.8.7; a new version needs new hashes) |
| Docker Postgres | postgres:17-alpine (stays on 17 on purpose) | `docker/postgres.Dockerfile`, `compose.yaml` | — |
| PGlite | ^0.5.13, pgvector 0.0.14 | server package.json | tests only |
| Flutter / Dart | 3.47.3 stable; sdk ^3.13.0 | `companion.yml`, `apps/companion/pubspec.yaml` | `flutter analyze`, the app suite, a build per platform |
| Android toolchain | AGP 9.1.0, Kotlin 2.4.0, Gradle 9.3.1, Java 17 | `apps/companion/android/` | — |
| Android emulators | cmdline-tools 22.0 (sha1 and size), API 35 google_apis, pixel_6 | `emulators/install-plan.ts` ("read 2026-11-22") | dl.google.com repository XML |
| iOS bridge | serve-sim 0.1.49 (npm sha512) | `IOS_BRIDGE_VERSION` (`protocol/src/emulators.ts`) | — |
| Playwright | image v1.64.1-noble; playwright-core 1.64.1 | `server/src/browser.ts`, packages | image and package move together |
| Other images | sandbox and OS on Debian trixie; uv 0.13.6 in the image vs 0.13.7 at run time; gitea 28.3-rootless; pihole 2026.10.1; `:latest`/`:stable`: searxng, whisper-asr, cloudflared, tailscale | Dockerfiles, `runtime.ts`, `remote.ts`, `compose.yaml` | Pin the floating ones (§8) |
| Rasgeth OS | Debian 13 trixie (mmdebstrap), Debian's caddy, docker, kernel, firmware | `packaging/os/build.sh`, `installer/build-iso.sh` | Debian point releases; next stable |
| TLS on the OS | local CA 10 years, server certificate 397 days (renewed 30 days before), HSTS 30 days | `redgiant-tls`, `lan-https.ts` | — |
| Windows packaging | Inno Setup 6 via choco (unpinned), .NET Framework 4 csc, MinVersion 10.0.17763 | `release.yml`, `ci.yml`, `Rasgeth.iss` | — |
| Store manifests | winget 1.12.0 | `packaging/stores/stores.mjs` | — |
| Browser extension | MV3, Chrome ≥116, Firefox ≥121 | `browser-extension/scripts/build.mjs` | — |

## 5. Tools downloaded at run time

| Item | Pinned | Where | Verified |
| --- | --- | --- | --- |
| ffmpeg | 9.0.2 (BtbN autobuild 2026-10-31, Riedl for macOS) | `server/src/ffmpeg.ts` | sha256 and size |
| LibreOffice | Linux: libreitalia "still" AppImage, fallback TDF .deb; Windows/macOS: newest from the TDF listing | `server/src/convert-programs.ts` | nothing (§8). The .deb fallback exists because libreitalia's certificate expired on 2026-11-26 |
| Scribus | 1.6.7 | same file | nothing |
| Blender | 5.2.3 (Intel Mac 4.5.15) | same file | nothing |
| 7-Zip | 25.01 MSI | same file | nothing |
| Git for Windows | `releases/latest` | `server/src/portable-git.ts` | nothing |
| SearXNG local | commit 3e95f6cd…, uv 0.13.7, unpinned requirements | `server/src/searxng-local.ts` | nothing |
| ZetaOffice | zeta-24-2-2025-05-13, own cache then `zetaoffice_latest` | `server/src/editor/zeta.ts` | sha256 and size |
| Univer | 1.4.0, must match @univerjs/* | `server/src/editor/sheet/engine.ts` | npm |
| WebP decoder | @jsquash/webp 1.5.0 (bundled npm, not downloaded) | `server/src/knowledge/webp.ts` | npm lock |

## 6. Our own release channels

Update checks (server `updates.ts`, Windows launcher `Updates.cs`, app `updater.dart`, OS `redgiant-os-update`), the
signed `release.json` and manifests, the caches published as pre-releases (`engine-cache`, `pgvector-cache`,
`zetaoffice-cache`, `models-catalog`), and the one RSA update key embedded in four places (`release-key.ts`,
`UpdateKey.cs`, the app's `signature.dart`, the Proxmox script; on the OS `/usr/share/…/release-key.pem`). A key
rotation must change all four in one release and keep the old key accepted for one more.

## 7. CI

Actions are pinned by major tag (checkout, setup-node, upload/download-artifact, cache, setup-java @v4; docker actions
@v3/@v6; action-gh-release @v2; flutter-action @v2; msvc-dev-cmd @v1); runners `ubuntu-latest`, `ubuntu-24.04(-arm)`,
`windows-latest`, `macos-latest`. When a job breaks without a code change, look at a runner image or action release
first. Every few weeks delete the `ci-…` and `…-dryrun` images on ghcr.

## 8. Open risks found on 2026-11-29

To fix in a coming version (each one: add the checksum or pin, and a test that a wrong checksum is refused):

1. **Downloads without a checksum**: LibreOffice, Scribus, Blender, 7-Zip, Git for Windows, uv, SearXNG. (Done
   2026-11-29: the llama.cpp chat engines and our patched zip, the chat GGUF and embedding/rerank models, whisper, the
   wake models, the bundled node.exe, the subscriptions' native builds.) Left over from those: the chat GGUF models
   still follow `main` of their repositories (the digest is read from the same revision at download time, so a
   repository that changes between the lookup and the download fails the check rather than slipping through; no
   revision is pinned), and the patched zip's `.sha256` comes from the same release as the zip, so it protects
   against a damaged or swapped download, not against someone who can write the release itself.
2. **`PGVECTOR_SHA256`** is filled for 0.8.7 (linux x64/arm64, windows x64, macOS universal). Windows arm64 is not
   built: it gets `pgvector_unavailable`. A new pgvector version needs the workflow with `publish`, then new hashes.
3. **The default speech model closes on 2027-01-06** (gpt-4o-mini-tts, `media.ts`): move the default before then.
4. **Floating tags**: ggml-org `:server*` engine images, searxng, whisper-asr, cloudflared (`:latest`), tailscale
   (`:stable`), `releases/latest` (Git for Windows), `@latest` (Shopify MCP), `zetaoffice_latest`, LibreOffice "still",
   Inno Setup from choco. Each can change under us without a commit.
5. **Pins that drift apart**: llama.cpp b12034 (knowledge) vs b12679 (chat); CUDA 12.4 asset names (official flavour)
   vs 12.8.1 (patched); uv 0.13.6 (image) vs 0.13.7 (run time).
6. **Expiring API versions**: WhatsApp Graph v21.0, Teams manifest 1.17, Anthropic beta `server-side-fallback-2026-07-01`.
7. **embedded-postgres is a beta** (18.6.0-beta.19).

## 9. Log

| Date | Version | Checked | Changed |
| --- | --- | --- | --- |
| 2026-11-29 | 3.14.0 | Full inventory (this page) | OCR model added (LightOnOCR-2 @ 7d4daf70); WebP decoder @jsquash/webp 1.5.0; hot cells recalibrated on Rig |
