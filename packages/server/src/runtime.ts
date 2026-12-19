import { randomBytes } from "node:crypto";
import { Resolver } from "node:dns/promises";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat, statfs } from "node:fs/promises";
import { join } from "node:path";
import { Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { KvStore, LocalEngineProvider, readLocalGgufMeta } from "@redgiant/engine-local";
import type { Redactor, SqlClient } from "@redgiant/events";
import {
  hotCells,
  keyProvider,
  OWN_SERVER_ID,
  PRODUCT_NAME,
  projectorFile,
  SELECTIVE_READING_PAGES,
} from "@redgiant/protocol";
import {
  AnthropicProvider,
  LOCAL_STALL,
  OpenAICompatProvider,
  OpenAIResponsesProvider,
  type ProviderRegistry,
} from "@redgiant/providers";
import {
  ChatgptSubscriptionProvider,
  ClaudeSubscriptionProvider,
  downloadTool,
  existingLogin,
  locateTool,
  pruneTools,
  type ToolLocation,
  type ToolName,
} from "@redgiant/subscriptions";
import { migrateTelegram, TelegramGateway } from "@redgiant/telegram";
import { searchProvider } from "@redgiant/tools";
import type Docker from "dockerode";
import type { AppOptions } from "./app.js";
import { installTemplate, templateFor } from "./chat-templates.js";
import type { ChatHub, Outlets } from "./chats.js";
import type { RedGiantCore } from "./core.js";
import { physicalCores } from "./cpu-cores.js";
import { debugLog } from "./debug-log.js";
import { createDiskProbe, type DiskProbe, decideLoad, MECHANICAL_DISK_LINE } from "./disk-kind.js";
import { freePort } from "./embedded-db.js";
import { UPSTREAM_ENGINE_IMAGES } from "./engine-assets.js";
import { choosesLoadMode, engineBuildFor, loadArgs } from "./engine-build.js";
import { engineError } from "./engine-errors.js";
import { detectHardware, type GpuAccess } from "./hardware.js";
import { JobFailure, type JobHandle, type Jobs } from "./jobs.js";
import { readLinuxMemory, readWindowsMemory, usableRamGb } from "./memory.js";
import { modelSettingsFor, withoutExpertsCache } from "./model-settings.js";
import {
  engineContainerEnv,
  MOE_PREFETCH_IMAGE,
  type MoePrefetchState,
  moePrefetchApplies,
  moePrefetchChecker,
  moePrefetchImage,
  moePrefetchImageChecker,
  moePrefetchRelease,
} from "./moe-prefetch.js";
import { modelGb, modelParts, preloadFiles } from "./preload.js";
import { startRemote, stopRemote } from "./remote.js";
import { LocalSearxng } from "./searxng-local.js";
import type { EngineConfig, SetupHooks } from "./setup.js";
import {
  bigBatches,
  contextArgs,
  type EnginePlan,
  noRepackArgs,
  speculativeArgs,
  streamPlan,
  threadArgs,
} from "./stream.js";
import type { WinEngine } from "./win-engine.js";

export interface RuntimeOptions {
  /** Whether a file sits on a spinning disk (default: the system's, `createDiskProbe`); tests give a fake one. */
  diskProbe?: DiskProbe;
  /** The processor's physical cores (default: the system's, `physicalCores`); tests give a number. */
  cores?: () => Promise<number>;
  /** The free RAM in GB the loading rules see (default: measured on this computer); tests give a number. */
  freeRamGb?: () => Promise<number>;
  /** The operating system the engine runs on (default: `process.platform`); tests pin it (CI runs on a Mac too). */
  platform?: NodeJS.Platform;
  core: RedGiantCore;
  providers: ProviderRegistry;
  db: SqlClient;
  redactor: Redactor;
  /** Shared with the HTTP app: the bot can start after the server. */
  telegram: NonNullable<AppOptions["telegram"]>;
  /** Where the core's messages for the person go: every chat platform (G29.5). */
  outlets?: Outlets;
  /** Discord, Slack, Signal, WhatsApp (G29.5). */
  chats?: ChatHub;
  /** Whose jobs RedGiant's own downloads are (the installation's owner). */
  owner?: () => string;
  /** Where the subscription engines keep their own state (`$DATA/engines/…`). */
  dataDir?: string;
  /** RedGiant's released version (the installer's, `REDGIANT_VERSION`): its release's binaries. */
  version?: string | undefined;
  /** The local engine, when the wizard starts it (Docker installs). */
  engine?: {
    /** Absent on Windows' native install (G30.1): the engine there needs no Docker. */
    docker?: Docker | undefined;
    /** `cudaPrefetch`: the CUDA engine with «next layer ahead» (G32.2), default MOE_PREFETCH_IMAGE. */
    image: { cpu: string; cuda: string; vulkan: string; cudaPrefetch?: string };
    /** The plain upstream images for models the patched engine does not know (default `UPSTREAM_ENGINE_IMAGES`). */
    upstreamImage?: { cpu: string; cuda: string; vulkan: string };
    /** How the engine reaches a GPU that is not NVIDIA's (Vulkan): Linux's /dev/dri. */
    gpuAccess?: GpuAccess;
    /** The engine on Windows itself, driven through RedGiant.exe (G24.3b). */
    windows?: WinEngine;
    /** Gitea, when the user wants a code server of their own (G24.5). */
    gitea?: {
      image?: string;
      port?: number;
      bind?: string;
      /** How this server reaches Gitea (default `http://redgiant-gitea:3000`, inside Docker). */
      internalUrl?: string;
      /** Volumes' prefix (tests use their own). */
      volumePrefix?: string;
      /** The container's name (tests use their own). */
      name?: string;
    };
    /** Pi-hole, the home's DNS by choice (G24.14c). */
    pihole?: {
      image?: string;
      name?: string;
      volumePrefix?: string;
      /** "" publishes nothing (tests share a network instead); else ports on the home address. */
      bind?: string;
      /** Where the check asks it (tests: 127.0.0.1); default its address on `network`. */
      checkAt?: string;
      /** Its admin page's port inside (tests change it when sharing a network). */
      webPort?: number;
    };
    network: string;
    /** Where this server sees the models (to read a file's header). */
    modelsDir?: string;
    modelsVolume: string;
    kvVolume: string;
    /** Where this server sees the KV volume. */
    kvDir: string;
  };
}

const ENGINE = "redgiant-engine";
const PIHOLE = "redgiant-pihole";
const SEARXNG = "redgiant-searxng";
/** The search engine RedGiant runs for models that cannot search themselves (2026-11-03). */
// Pinned by tag and digest, checked 2026-11-29 (docker.io/searxng/searxng, `latest` that day).
export const SEARXNG_IMAGE =
  "searxng/searxng:2026.11.29-254cb8159@sha256:ed612bcab7f48e67f0bb70c8aa0b9a8741cc2fa5d3b1ec21ad220441d7187c3f";

/** A tar archive with one file: what Docker takes to put a file into a container. */
export function tarFile(name: string, content: string): Buffer {
  const body = Buffer.from(content);
  const header = Buffer.alloc(512);
  const put = (s: string, at: number, len: number) => header.write(s, at, len, "ascii");
  const octal = (n: number, len: number) => `${n.toString(8).padStart(len - 1, "0")}\0`;
  put(name, 0, 100);
  put(octal(0o644, 8), 100, 8);
  put(octal(0, 8), 108, 8);
  put(octal(0, 8), 116, 8);
  put(octal(body.length, 12), 124, 12);
  put(octal(Math.floor(Date.now() / 1000), 12), 136, 12);
  put("        ", 148, 8);
  put("0", 156, 1);
  put("ustar\0", 257, 6);
  put("00", 263, 2);
  let sum = 0;
  for (const b of header) sum += b;
  put(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8);
  const pad = Buffer.alloc((512 - (body.length % 512)) % 512);
  return Buffer.concat([header, body, pad, Buffer.alloc(1024)]);
}
const GITEA = "redgiant-gitea";

/**
 * Debug mode (2026-11-04): the engine's own log, line by line, while it runs (what it puts on
 * the card, how long each part takes). Only while debug mode is on.
 */
function followEngineLogs(container: Docker.Container): void {
  if (!debugLog.enabled) return;
  void container
    .logs({ follow: true, stdout: true, stderr: true })
    .then((stream) => {
      const sink = new Writable({
        write(chunk: Buffer, _enc, done) {
          debugLog.raw("engine", chunk.toString("utf8"));
          done();
        },
      });
      container.modem.demuxStream(stream, sink, sink);
    })
    .catch((err: unknown) =>
      debugLog.write("engine", "engine log not followed", { error: String(err) }),
    );
}

/** How the wizard's choices take effect while the server runs (G17). */
export function runtimeHooks(o: RuntimeOptions): SetupHooks {
  /** SearXNG on this computer, when there is no Docker (2026-11-05). */
  let localSearch: LocalSearxng | undefined;
  // The subscriptions' programs (2026-11-05): found here or downloaded when first needed.
  const toolsDir = join(o.dataDir ?? ".", "tools");
  const getting = new Map<ToolName, Promise<ToolLocation>>();
  const ensureTool = (name: ToolName): Promise<ToolLocation> => {
    const found = locateTool(name, toolsDir);
    if (found) return Promise.resolve(found);
    let p = getting.get(name);
    if (!p) {
      p = (async () => {
        const job = o.core.jobs.start(
          o.owner?.() ?? "local",
          `download_${name}`,
          ["tool_download"],
          async (h) => {
            h.step("tool_download");
            await downloadTool(name, toolsDir, (d, t) => h.progress(d, t), h.signal);
            await pruneTools(name, toolsDir).catch(() => {});
          },
        );
        const end = await o.core.jobs.settled(job.id, 500);
        if (end?.state !== "done")
          throw new Error(
            end?.error?.message ?? `Cannot download ${name === "codex" ? "Codex" : "Claude Code"}`,
          );
        const got = locateTool(name, toolsDir);
        if (!got) throw new Error(`${name} was downloaded but cannot be found`);
        return got;
      })().finally(() => getting.delete(name));
      getting.set(name, p);
    }
    return p;
  };
  /**
   * Where a subscription keeps its sign-in: RedGiant's own folder when it has one, otherwise the
   * person's own Codex or Claude Code login, used as it is (no second sign-in).
   */
  const signInDir = (name: ToolName, own: string, file: string) =>
    existsSync(join(own, file)) ? own : (existingLogin(name) ?? own);
  /**
   * This computer as the engine sees it, Docker's NVIDIA runtime included (2026-11-04: without
   * it the plan thought there was no card at all when Windows' address was missing, and the
   * streamed experts got no cache on the card, no long reading passes and no tuning).
   */
  const hardware = () =>
    detectHardware({
      dataDir: o.dataDir ?? ".",
      dockerRuntimes: async () => {
        if (!o.engine?.docker) return [];
        const info = (await o.engine.docker.info()) as { Runtimes?: Record<string, unknown> };
        return Object.keys(info.Runtimes ?? {});
      },
    });
  /** «Next layer ahead» (G32.2): whether this version's release has the patched build. */
  const version = o.version ?? process.env.REDGIANT_VERSION;
  const prefetchZip = moePrefetchChecker(version);
  const moePrefetchBinaries = async (): Promise<MoePrefetchState> => {
    if (!o.engine?.windows || !moePrefetchApplies(await hardware())) return null;
    return prefetchZip();
  };
  /** The same for the engines in Docker (Linux, NVIDIA runtime): whether the patched image is there. */
  const prefetchImageName = o.engine?.image.cudaPrefetch ?? MOE_PREFETCH_IMAGE;
  const prefetchImage = o.engine?.docker
    ? moePrefetchImageChecker(prefetchImageName, o.engine.docker)
    : undefined;
  const moePrefetchImageState = async (): Promise<MoePrefetchState> => {
    if (!prefetchImage || !moePrefetchApplies(await hardware(), "docker")) return null;
    return prefetchImage();
  };
  /** The RAM a model may use now on this engine: free, not total (2026-11-04). */
  const ramNow = async (cfg: EngineConfig, totalGb: number) => {
    const [linux, windows] = await Promise.all([
      cfg.variant === "windows" ? undefined : readLinuxMemory(),
      readWindowsMemory(o.engine?.windows?.dir),
    ]);
    return usableRamGb({ windowsEngine: cfg.variant === "windows", totalGb, linux, windows });
  };
  /**
   * Whether the whole model is read once before the engine starts (2026-11-04): only when it
   * fits in the free RAM, or the reading would push out its own first part.
   */
  const preloadable = async (cfg: EngineConfig) => {
    const dir = cfg.variant === "windows" ? o.engine?.windows?.modelsDir : o.engine?.modelsDir;
    const gb = await modelGb(dir ?? "/models", cfg.model).catch(() => Number.POSITIVE_INFINITY);
    const ram = o.freeRamGb
      ? { gb: await o.freeRamGb(), measured: true }
      : await ramNow(cfg, (await hardware()).ramGb);
    debugLog.write("engine", "preload decision", {
      model: cfg.model,
      modelGb: Math.round(gb * 10) / 10,
      freeRamGb: ram.gb,
      measured: ram.measured,
      fits: gb <= ram.gb,
    });
    return { dir: dir ?? "/models", fits: gb <= ram.gb, gb, freeRamGb: ram.gb };
  };
  const diskProbe = o.diskProbe ?? createDiskProbe();
  /**
   * The mechanical-disk rule (p3.15.11): a model on a spinning disk that the free RAM can hold is read whole into
   * RAM; on a solid-state or unknown disk it stays as it is (mapped).
   */
  const loadChoice = async (
    cfg: EngineConfig,
    pre: { dir: string; gb: number; freeRamGb: number },
    lazyTable = false,
  ) => {
    const first = modelParts(pre.dir, cfg.model)[0] ?? join(pre.dir, cfg.model);
    const rotational = await diskProbe.rotational(first).catch(() => undefined);
    const choice = decideLoad({ rotational, modelGb: pre.gb, freeRamGb: pre.freeRamGb, lazyTable });
    debugLog.write(
      "engine",
      choice.reason === "mechanical_disk" ? MECHANICAL_DISK_LINE : "model disk checked",
      {
        model: cfg.model,
        rotational: rotational ?? null,
        modelGb: Math.round(pre.gb * 10) / 10,
        freeRamGb: pre.freeRamGb,
        mode: choice.mode,
        reason: choice.reason,
      },
    );
    return choice;
  };
  /**
   * Long context (p3.13.0): the cells of the context booked the card keeps (`hotCells`), from the model's header, its
   * size, the card's memory and the margin left free (2.5 GB on Windows, 1 elsewhere, as the context bar's).
   * Undefined when it cannot work: no card of its own, no sliding-window layers, or no room.
   */
  const kvHotFor = async (cfg: EngineConfig): Promise<number | undefined> => {
    const dir = cfg.variant === "windows" ? o.engine?.windows?.modelsDir : o.engine?.modelsDir;
    const [meta, fileGb, hw] = await Promise.all([
      readLocalGgufMeta(join(dir ?? "/models", cfg.model)).catch(() => undefined),
      modelGb(dir ?? "/models", cfg.model).catch(() => 0),
      hardware(),
    ]);
    if (!meta?.slidingWindow || !meta.kvGrowBytesPerToken) return undefined;
    // Heads other than 128 (Gemma 4: 256): the cache would go to RAM with none of our attention to read it, and the
    // engine's own reads it far slower (Rig, 2026-11-30: 25 against 2085 t/s on a 115k message). Left as it is.
    if (meta.keyLength !== undefined && meta.keyLength !== 128) return undefined;
    if (hw.suggestion.kind !== "gpu" || hw.suggestion.vramGb <= 0) return undefined;
    const hot = hotCells(
      {
        fileGb,
        vramGb: hw.suggestion.vramGb,
        marginGb: cfg.variant === "windows" ? 2.5 : 1,
        kvGrowBytesPerToken: meta.kvGrowBytesPerToken,
      },
      contextArgs(cfg, undefined, true).ctx,
    );
    return hot > 0 ? hot : undefined;
  };
  /** The streaming plan for a model file, from its header and this computer's memory. */
  const planFor = async (cfg: EngineConfig, prefetch = false): Promise<EnginePlan> => {
    const dir = cfg.variant === "windows" ? o.engine?.windows?.modelsDir : o.engine?.modelsDir;
    const path = join(dir ?? "/models", cfg.model);
    const [meta, size, hw] = await Promise.all([
      readLocalGgufMeta(path),
      // A model in parts: its size is all the parts together.
      modelGb(dir ?? "/models", cfg.model),
      hardware(),
    ]);
    // The RAM free now, not the total (2026-11-04): other programs may hold half of it.
    const ram = await ramNow(cfg, hw.ramGb);
    const draftGb =
      cfg.speculative === "draft" && cfg.draftModel
        ? await modelGb(dir ?? "/models", cfg.draftModel).catch(() => 0)
        : 0;
    // An engine for a card was chosen: there is a card, even when it could not be seen here.
    const kind =
      cfg.variant !== "cpu" && (hw.suggestion.kind === "cpu" || hw.suggestion.kind === "igpu")
        ? "gpu-unknown"
        : hw.suggestion.kind;
    debugLog.write("engine", "plan inputs", {
      kind,
      vramGb: hw.suggestion.vramGb,
      freeRamGb: ram.gb,
      modelGb: Math.round(size * 10) / 10,
      dockerGpu: hw.dockerGpu,
      gpus: hw.gpus.map((g) => `${g.name} ${g.vramGb} GB`),
    });
    const streamHw = { kind, vramGb: hw.suggestion.vramGb, ramGb: ram.gb };
    // Bigger passes only when the person turned them on (G32.1): without, always 4096.
    const { batch, ...tuning } = cfg.tuning ?? {};
    const plan = streamPlan(meta, size, streamHw, {
      ...tuning,
      ...(cfg.bigChunks && batch !== undefined && { batch }),
      // Weights in RAM when they fit (-lm none): the experts reach the card faster, and with the
      // next layer ahead (G32.2) the copies it hides are the faster ones (×1.70 measured on Rig).
      ...((cfg.bigChunks || prefetch) && { loadInRam: true }),
      draftGb,
    });
    if (!cfg.bigChunks) return plan;
    // The bigger passes the tuning may try, those whose buffers fit in the card.
    return {
      ...plan,
      bigBatches: bigBatches(meta, size, streamHw, { ...tuning, loadInRam: true, draftGb }),
    };
  };
  let gateway: TelegramGateway | undefined;
  return {
    async key(id, key) {
      const entry = keyProvider(id);
      if (!entry) throw new Error(`Unknown provider "${id}"`);
      if (!key) {
        o.providers.remove(id);
        return [];
      }
      // Checked before anything is kept: a wrong key fails here.
      let models: string[];
      if (entry.kind === "anthropic") {
        const p = new AnthropicProvider({ apiKey: key });
        await p.checkKey(AbortSignal.timeout(20_000));
        models = await p.models();
        o.providers.register(p);
      } else {
        // OpenAI itself speaks the Responses API (function tools plus reasoning effort).
        const Impl = id === "openai" ? OpenAIResponsesProvider : OpenAICompatProvider;
        const p = new Impl({
          id,
          baseURL: entry.baseUrl ?? "",
          apiKey: key,
          effortStyle: entry.effortStyle,
          defaultContextWindow: entry.contextWindow,
          // Cloud APIs do not take back the reasoning they sent (some reject it).
          replayReasoning: false,
          sendCacheKey: id === "openai",
        });
        models = (await p.discover(AbortSignal.timeout(20_000))).map((m) => m.id);
        o.providers.register(p);
      }
      o.redactor.addSecret(id, key);
      o.core.clearKeyProblem(id);
      return models;
    },

    async server(cfg) {
      if (!cfg) {
        o.providers.remove(OWN_SERVER_ID);
        return [];
      }
      const p = new OpenAICompatProvider({
        id: OWN_SERVER_ID,
        baseURL: cfg.baseUrl,
        ...(cfg.key && { apiKey: cfg.key }),
        // One's own server (LM Studio, Ollama, vLLM...): local limits (3.5.4).
        stall: LOCAL_STALL,
      });
      const models = await p.discover(AbortSignal.timeout(20_000));
      if (cfg.key) o.redactor.addSecret(OWN_SERVER_ID, cfg.key);
      o.providers.register(p);
      o.core.clearKeyProblem(OWN_SERVER_ID);
      return models.map((m) => m.id);
    },

    async telegram(token) {
      await gateway?.stop();
      gateway = undefined;
      delete o.telegram.gateway;
      if (!token) return null;
      const g = new TelegramGateway({ token, db: o.db, host: o.core });
      const me = await g.init(); // a wrong token fails here, before anything is kept
      o.redactor.addSecret("telegram-bot", token);
      await migrateTelegram(o.db);
      const outlet = {
        notify: (ownerId: string, text: string) => g.notify(ownerId, text),
        sendPhoto: (ownerId: string, png: Buffer, caption: string) =>
          g.sendPhoto(ownerId, png, caption),
        sendFile: (ownerId: string, data: Buffer, name: string, mime: string, caption?: string) =>
          g.sendFile(ownerId, data, name, mime, caption ?? ""),
      };
      if (o.outlets) o.outlets.set("telegram", outlet);
      else {
        o.core.notify = outlet.notify;
        o.core.sendPhoto = outlet.sendPhoto;
        o.core.sendFile = outlet.sendFile;
      }
      if (!o.telegram.webhookSecret) await g.startPolling();
      gateway = g;
      o.telegram.gateway = g;
      return me;
    },

    async chat(platform, settings) {
      if (!o.chats) throw new Error("Chat platforms are not available here");
      // Its tokens are hidden from what agents and logs show (G29.5).
      // G36.9: Teams' appPassword and BlueBubbles' password too.
      for (const [k, v] of Object.entries(settings ?? {}))
        if (/token|secret|password/i.test(k)) o.redactor.addSecret(`${platform}-${k}`, v);
      await o.chats.set(platform, settings as never);
    },

    async claudeSubscription(token) {
      o.providers.remove("claude-subscription");
      if (token === null) return;
      if (token) o.redactor.addSecret("claude-subscription", token);
      const own = join(o.dataDir ?? ".", "engines", "claude");
      await mkdir(join(own, "work"), { recursive: true });
      const tool = await ensureTool("claude");
      const configDir = token ? own : signInDir("claude", own, ".credentials.json");
      // Where its transcripts are, for «Cancella per sempre» (3.9.8).
      o.core.engineHomes.set("claude-subscription", configDir);
      const claude = new ClaudeSubscriptionProvider({
        token,
        configDir,
        cwd: join(own, "work"),
        ...(tool.source !== "bundled" && { executable: tool.file }),
        // The plan's limits without waiting for a turn, and kept over a restart (3.9.8).
        readPlan: true,
        limitsFile: join(own, "plan-limits.json"),
      });
      o.providers.register(claude);
      // The header has them by the time someone looks.
      void claude.limits().catch(() => {});
      o.core.clearKeyProblem("claude-subscription");
    },

    claudeAuth() {
      const own = join(o.dataDir ?? ".", "engines", "claude");
      const tool = locateTool("claude", toolsDir);
      return {
        configDir: signInDir("claude", own, ".credentials.json"),
        ...(tool && tool.source !== "bundled" && { command: [tool.file, ...tool.args] }),
      };
    },

    async prepareTool(name) {
      await ensureTool(name);
    },

    toolStatus(name) {
      const own = join(o.dataDir ?? ".", "engines", name);
      const file = name === "codex" ? "auth.json" : ".credentials.json";
      return {
        program: locateTool(name, toolsDir)?.source ?? null,
        sharedLogin: !existsSync(join(own, file)) && existingLogin(name) !== undefined,
      };
    },

    async chatgptSubscription(on) {
      const old = o.providers.has("chatgpt-subscription")
        ? (o.providers.get("chatgpt-subscription") as ChatgptSubscriptionProvider)
        : undefined;
      old?.stop();
      o.providers.remove("chatgpt-subscription");
      if (!on) return;
      const own = join(o.dataDir ?? ".", "engines", "codex");
      const tool = await ensureTool("codex");
      const home = signInDir("codex", own, "auth.json");
      o.core.engineHomes.set("chatgpt-subscription", home);
      o.providers.register(
        new ChatgptSubscriptionProvider({
          home,
          cwd: join(own, "work"),
          ...(tool.source !== "bundled" && {
            command: { file: tool.file, args: [...tool.args, "app-server"] },
          }),
          ...(tool.path && { pathPrefix: tool.path }),
        }),
      );
      o.core.clearKeyProblem("chatgpt-subscription");
    },

    async search(c) {
      o.core.setSearch(c ? searchProvider(c) : undefined);
    },

    async engine(cfg, h) {
      const e = o.engine;
      if (!e) throw new Error("The local engine is not available in this installation");
      await e.docker
        ?.getContainer(ENGINE)
        .remove({ force: true })
        .catch(() => {});
      if (!cfg || cfg.variant !== "windows") await e.windows?.stop().catch(() => {});
      if (!cfg) {
        o.providers.remove("local");
        return;
      }
      // MTP needs the model's own MTP heads: a model without them starts without it (the page offers
      // MTP only for models that have them; a file chosen by hand may not).
      if (cfg.speculative === "mtp") {
        const dir = cfg.variant === "windows" ? e.windows?.modelsDir : e.modelsDir;
        const meta = await readLocalGgufMeta(join(dir ?? "/models", cfg.model)).catch(
          () => undefined,
        );
        if (!meta?.mtpLayers) {
          debugLog.write("engine", "no MTP heads: started without MTP", { model: cfg.model });
          cfg = { ...cfg, speculative: undefined };
        }
      }
      // «Next layer ahead» (G32.2): the patched build of this version's release, when there.
      // The same patched build serves Long context (p3.13.0, without SSD stream).
      const prefetchAsked =
        cfg.variant === "windows"
          ? moePrefetchRelease(cfg, await moePrefetchBinaries(), version)
          : undefined;
      // In Docker (Linux, NVIDIA): the patched image, when there (G32.2).
      const prefetchImgAsked =
        cfg.variant === "cuda"
          ? moePrefetchImage(cfg, await moePrefetchImageState(), prefetchImageName)
          : undefined;
      // The engine for this model's architecture (p3.15.11): the patched build, or the plain upstream one for
      // architectures the patched one does not know. The patches' features (prefetch, Long context) are not in it.
      const modelDir = cfg.variant === "windows" ? e.windows?.modelsDir : e.modelsDir;
      const header = await readLocalGgufMeta(join(modelDir ?? "/models", cfg.model)).catch(
        () => undefined,
      );
      const buildKind = engineBuildFor(header?.architecture);
      const upstream = buildKind === "upstream";
      const patched = !upstream && (prefetchAsked !== undefined || prefetchImgAsked !== undefined);
      // «Next layer ahead» is the patch's own switch: only with the option, never for Long context alone.
      const prefetchOn = patched && Boolean(cfg.moePrefetch && cfg.stream);
      // Long context: the cells the card keeps; none (and the usual engine path) where it cannot work.
      const kvHot = patched && cfg.longContext && !cfg.stream ? await kvHotFor(cfg) : undefined;
      // Selective reading (experimental): only together with Long context working.
      const kvSelect =
        kvHot !== undefined && cfg.selectiveReading ? SELECTIVE_READING_PAGES : undefined;
      // Long context alone that cannot work (no room, no sliding window): the official engine, not the patched one.
      const usePatch = prefetchOn || kvHot !== undefined;
      const prefetch = usePatch ? prefetchAsked : undefined;
      const prefetchImg = usePatch ? prefetchImgAsked : undefined;
      // SSD stream (2026-11-03): the numbers come from the model's file and this computer.
      const plan = cfg.stream ? await planFor(cfg, prefetchOn) : undefined;
      // Settings measured for this model on this computer (Qwen4: model-settings.ts); a Mac keeps the generic path.
      const settings = await (async () => {
        if (plan || (o.platform ?? process.platform) === "darwin") return undefined;
        const hw = await hardware();
        const kind = cfg.variant === "cpu" ? "cpu" : hw.suggestion.kind;
        return modelSettingsFor(header?.architecture, {
          kind,
          vramGb: hw.suggestion.vramGb,
          ramGb: hw.ramGb,
          physicalCores: await (o.cores ?? physicalCores)(),
        });
      })();
      // This model's own tuning (the context, the passes, the threads) unless the person chose otherwise.
      const tunedContext = (gpu: boolean) =>
        settings
          ? {
              ctx: cfg.ctx ?? settings.ctx,
              args: ["-c", String(cfg.ctx ?? settings.ctx), ...settings.args],
            }
          : contextArgs(cfg, plan, gpu);
      const tunedThreads = () =>
        cfg.threads || cfg.threadsBatch
          ? threadArgs(cfg)
          : settings?.threads
            ? ["-t", String(settings.threads)]
            : [];
      // «none» (p3.18.2): the person turned off even this model's own MTP.
      const tunedSpeculative: {
        type: "draft" | "ngram" | "mtp" | undefined;
        depth?: number | undefined;
      } = {
        type:
          cfg.speculative === "none"
            ? undefined
            : (cfg.speculative ?? (settings?.mtp && header?.mtpLayers ? "mtp" : undefined)),
        depth: cfg.speculative ? undefined : settings?.mtp?.depth,
      };
      debugLog.write("engine", "start asked", {
        variant: cfg.variant,
        model: cfg.model,
        stream: cfg.stream ?? false,
        bigChunks: cfg.bigChunks ?? false,
        moePrefetch: cfg.moePrefetch ? (prefetchAsked ?? prefetchImgAsked ?? "no binaries") : false,
        speculative: cfg.speculative ?? null,
        noRepack: cfg.noRepack ?? false,
        longContext: cfg.longContext ? (kvHot ?? "off") : false,
        selectiveReading: kvSelect ?? false,
        draftModel: cfg.draftModel ?? null,
        tuning: cfg.tuning ?? null,
        plan: plan ?? null,
        followed: Boolean(h),
      });
      if (cfg.variant === "windows") {
        const win = e.windows;
        if (!win)
          throw new JobFailure(
            "start",
            `The Windows engine exists only in ${PRODUCT_NAME}'s Windows install`,
          );
        const pre = await preloadable(cfg);
        const disk = await loadChoice(cfg, pre, settings !== undefined);
        const started = async () => {
          // CUDA for an NVIDIA card, natively (2026-11-04: in WSL the card sat behind a layer of
          // virtualisation); Vulkan for the others.
          const gpus = (await hardware()).gpus;
          const flavor = settings
            ? settings.device === "cpu"
              ? "cpu"
              : gpus.some((g) => g.vendor === "nvidia" && !g.integrated)
                ? "cuda"
                : "vulkan"
            : gpus.some((g) => g.vendor === "nvidia" && !g.integrated)
              ? "cuda"
              : "vulkan";
          // A template of ours where the model's own changes past turns (gpt-oss, 2026-11-05).
          const template = templateFor(cfg.model);
          if (template) await installTemplate(template, join(win.dir, "templates"));
          // Without SSD stream: the context booked and how, as a plan of its own (3.12.10).
          const context = tunedContext(true);
          // How the weights load: whole into RAM on a spinning disk, else as before (p3.15.11).
          const load = loadArgs(buildKind, disk.mode, settings !== undefined);
          const winPlan = plan
            ? {
                ...plan,
                args: [
                  ...plan.args,
                  ...threadArgs(cfg),
                  ...(choosesLoadMode(plan.args) ? [] : load),
                ],
              }
            : {
                ctx: context.ctx,
                args: [
                  ...context.args.filter((_, i, a) => a[i] !== "-c" && a[i - 1] !== "-c"),
                  ...tunedThreads(),
                  ...load,
                ],
                fit: true,
              };
          if (disk.reason === "mechanical_disk") h?.info({ disk: MECHANICAL_DISK_LINE });
          const baseURL = await win.start(
            cfg.model,
            h,
            winPlan,
            // Read whole into RAM by the engine itself: no second reading first.
            pre.fits && disk.mode !== "ram",
            {
              speculative: tunedSpeculative.type,
              draft: cfg.draftModel,
              noRepack: cfg.noRepack,
              mtpDepth: tunedSpeculative.depth,
            },
            flavor,
            template,
            prefetch,
            kvHot !== undefined
              ? { hot: kvHot, prefetch: prefetchOn, select: kvSelect }
              : undefined,
            upstream,
          );
          const provider = new LocalEngineProvider({
            id: "local",
            baseURL,
            kv: new KvStore(win.kvDir),
          });
          await provider.connect();
          o.providers.register(provider);
        };
        if (h) {
          await started();
          return plan;
        }
        // At startup nobody waits: the launcher may still be starting.
        void started().catch((err) => console.warn(`engine (Windows): ${(err as Error).message}`));
        return plan;
      }
      // The engine in a container (Linux, Mac): Docker is needed from here on.
      const docker = e.docker;
      if (!docker) throw new JobFailure("start", "The local engine needs Docker on this computer");
      // The processor alone for a model tuned for it, even where a graphics unit exists (never the integrated one).
      const imageKind = settings?.device === "cpu" ? "cpu" : cfg.variant;
      const image = upstream
        ? (e.upstreamImage ?? UPSTREAM_ENGINE_IMAGES)[imageKind]
        : (prefetchImg ?? e.image[cfg.variant]);
      const present = await docker
        .getImage(image)
        .inspect()
        .then(() => true)
        .catch(() => false);
      if (present) h?.skip("image");
      else {
        h?.step("image");
        await pullWithProgress(docker, image, h);
      }
      // The model read once into the system's cache, so the first message does not wait for
      // the disk (2026-11-04). At startup nobody waits: it reads while the engine loads.
      const pre = await preloadable(cfg);
      const disk = await loadChoice(cfg, pre, settings !== undefined);
      if (disk.reason === "mechanical_disk") h?.info({ disk: MECHANICAL_DISK_LINE });
      // On a spinning disk the engine reads the model whole itself: no reading beforehand (p3.15.11).
      if (!pre.fits || disk.mode === "ram") h?.skip("preload");
      else if (h) {
        h.step("preload");
        const t0 = Date.now();
        const gbs = await preloadFiles(modelParts(pre.dir, cfg.model), h);
        h.info({ preloadGbs: String(gbs) });
        debugLog.write("engine", "preload done", { gbPerSecond: gbs, ms: Date.now() - t0 });
      } else {
        const t0 = Date.now();
        debugLog.write("engine", "preload in the background (startup)", { model: cfg.model });
        void preloadFiles(modelParts(pre.dir, cfg.model)).then(
          (gbs) =>
            debugLog.write("engine", "background preload done", {
              gbPerSecond: gbs,
              ms: Date.now() - t0,
            }),
          (err: unknown) =>
            debugLog.write("engine", "background preload failed", { error: String(err) }),
        );
      }
      h?.step("start");
      const gpu = cfg.variant !== "cpu" && imageKind !== "cpu";
      let container: Docker.Container;
      try {
        // The model's own template changes past turns (gpt-oss): ours, in the models volume.
        const template = templateFor(cfg.model);
        if (template && e.modelsDir)
          await installTemplate(template, join(e.modelsDir, ".redgiant"));
        // The context booked, the recommended engine's pass, keys and values at 8 bits on a card (3.12.10).
        // The official images do not know the experts' cache yet: the engine in a container runs without it.
        const tuned = tunedContext(gpu);
        const context = { ...tuned, args: withoutExpertsCache(tuned.args) };
        const load = loadArgs(buildKind, disk.mode, settings !== undefined);
        // The image projector downloaded with the model (3.12.10): the model reads pictures.
        const projector =
          e.modelsDir && existsSync(join(e.modelsDir, projectorFile(cfg.model)))
            ? ["--mmproj", `/models/${projectorFile(cfg.model)}`]
            : [];
        container = await docker.createContainer({
          name: ENGINE,
          Image: image,
          Cmd: [
            "-m",
            `/models/${cfg.model}`,
            // llama.cpp fits the layers to the card's free memory itself (--fit, its default):
            // forcing them all in (--n-gpu-layers 999) let a 12 GB model on a 16 GB card spill
            // into shared memory at the first long read, minutes instead of seconds (2026-11-04).
            ...(plan ? ["-c", String(plan.ctx), ...plan.args] : context.args),
            // The processor threads chosen on the model's card (3.12.10), or this model's own (p3.15.11).
            ...tunedThreads(),
            // How the weights load: whole into RAM on a spinning disk, else as before (p3.15.11).
            ...(plan && choosesLoadMode(plan.args) ? [] : load),
            // Speculative decoding, when the person turned it on (2026-11-04), or this model's own MTP.
            // On a card the MTP goes with the experts' cache, which the images lack: as before there, no MTP.
            ...(settings?.device === "gpu" && !cfg.speculative
              ? []
              : speculativeArgs(
                  tunedSpeculative.type,
                  cfg.draftModel && `/models/${cfg.draftModel}`,
                  tunedSpeculative.depth,
                )),
            ...noRepackArgs(cfg.noRepack),
            ...projector,
            ...(template ? ["--chat-template-file", `/models/.redgiant/${template}`] : []),
            // One pool shared by the slots, and each conversation may use all of it: without
            // this llama.cpp gives each slot a quarter (16k of 65k, seen 2026-11-04; again with b13504
            // and the limit alone, 32K of 128K on 2026-12-19: --kv-unified says it in every build).
            "--kv-unified",
            "--kv-unified-per-slot",
            String(context.ctx),
          ],
          Labels: { "io.redgiant.engine": "1" },
          // CUDA's kernel cache in the KV volume; LLAMA_MOE_PREFETCH=1 and Long context's variables for the patched image.
          // The upstream image has none of our image's defaults: its entrypoint and variables are set here (p3.15.11).
          ...(upstream && { Entrypoint: ["/app/llama-server", "--slot-save-path", "/kv"] }),
          Env: [
            ...engineContainerEnv({ prefetch: prefetchOn, hotCells: kvHot, select: kvSelect }),
            ...(upstream
              ? ["LLAMA_ARG_N_PARALLEL=4", "LLAMA_ARG_JINJA=1", "LLAMA_ARG_KV_UNIFIED=1"]
              : []),
          ],
          HostConfig: {
            RestartPolicy: { Name: "unless-stopped" },
            NetworkMode: e.network,
            Mounts: [
              { Type: "volume", Source: e.modelsVolume, Target: "/models", ReadOnly: true },
              { Type: "volume", Source: e.kvVolume, Target: "/kv" },
            ],
            ...(cfg.variant === "cuda" &&
              imageKind === "cuda" && {
                DeviceRequests: [{ Driver: "nvidia", Count: -1, Capabilities: [["gpu"]] }],
              }),
            ...(cfg.variant === "vulkan" &&
              imageKind === "vulkan" && {
                Devices: [
                  { PathOnHost: "/dev/dri", PathInContainer: "/dev/dri", CgroupPermissions: "rwm" },
                ],
              }),
          },
        });
        await container.start();
        debugLog.write("engine", "container started", {
          image,
          cmd: (await container.inspect().catch(() => undefined))?.Config?.Cmd ?? null,
        });
        followEngineLogs(container);
      } catch (err) {
        throw new JobFailure(
          engineError(String((err as Error).message)) ?? "start",
          (err as Error).message,
        );
      }
      const provider = new LocalEngineProvider({
        id: "local",
        baseURL: `http://${ENGINE}:8080`,
        kv: new KvStore(e.kvDir),
      });
      o.providers.register(provider);
      const connect = () =>
        provider.connect().then(
          () => true,
          () => false,
        );
      if (!h) {
        // At startup nobody waits: connect in the background.
        void (async () => {
          const t0 = Date.now();
          for (let i = 0; i < 120; i++) {
            if (await connect()) {
              debugLog.write("engine", "engine answers (startup)", { loadMs: Date.now() - t0 });
              return;
            }
            await new Promise((r) => setTimeout(r, 5000));
          }
          debugLog.write("engine", "engine did not answer within 10 minutes (startup)");
          console.warn("engine: the local engine did not answer within 10 minutes");
        })();
        return plan;
      }
      // Loading a model takes from seconds to minutes; a container that stops tells why.
      h.step("load");
      const loadStarted = Date.now();
      const deadline = Date.now() + 15 * 60_000;
      while (!(await connect())) {
        if (h.signal.aborted) throw new Error("cancelled");
        const state = await container.inspect().catch(() => undefined);
        if (state && (!state.State.Running || state.RestartCount > 0)) {
          const logs = await engineLogs(container);
          o.providers.remove("local");
          await container.remove({ force: true }).catch(() => {});
          throw new JobFailure(engineError(logs) ?? "engine_stopped", logs.slice(-1500));
        }
        if (Date.now() > deadline) {
          o.providers.remove("local");
          throw new JobFailure("load_timeout", "The model did not load within 15 minutes");
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      debugLog.write("engine", "engine answers", { loadMs: Date.now() - loadStarted });
      // llama.cpp falls back to the CPU when it finds no GPU, saying so only in its log.
      if (gpu && /no usable GPU found/i.test(await engineLogs(container))) {
        o.providers.remove("local");
        await container.remove({ force: true }).catch(() => {});
        throw new JobFailure("no_gpu", "llama.cpp found no usable GPU and would run on the CPU");
      }
      return plan;
    },

    async releaseMemory() {
      await o.engine?.windows?.releaseMemory();
    },

    moePrefetchBinaries,
    moePrefetchImage: moePrefetchImageState,

    async checkUpdate() {
      return (await o.engine?.windows?.checkUpdate()) ?? null;
    },

    async moveModels(kind, to, h) {
      const win = o.engine?.windows;
      if (!win)
        throw new Error(`Models can be moved only in ${PRODUCT_NAME}'s Windows installation`);
      await win.move(kind, to, h);
    },

    async searxng(on, h) {
      const e = o.engine;
      const docker = e?.docker;
      // Without Docker, on Windows and on a Mac (2026-11-05): SearXNG run on this computer.
      if (!docker && (process.platform === "win32" || process.platform === "darwin")) {
        localSearch ??= new LocalSearxng(o.dataDir ?? ".");
        if (!on) {
          localSearch.stop();
          return null;
        }
        if (localSearch.ready()) h?.skip("searxng_image");
        else {
          h?.step("searxng_image");
          await localSearch.install(h);
        }
        return { url: await localSearch.start(await freePort(), h) };
      }
      if (!e || !docker) throw new Error("The search engine needs Docker on this computer");
      const name = SEARXNG;
      const old = docker.getContainer(name);
      if (!on) {
        await old.remove({ force: true }).catch(() => {});
        return null;
      }
      const url = `http://${name}:8080`;
      const running = await old
        .inspect()
        .then((x) => x.State.Running)
        .catch(() => false);
      if (!running) {
        await old.remove({ force: true }).catch(() => {});
        const present = await docker
          .getImage(SEARXNG_IMAGE)
          .inspect()
          .then(() => true)
          .catch(() => false);
        if (present) h?.skip("searxng_image");
        else {
          h?.step("searxng_image");
          await pullWithProgress(docker, SEARXNG_IMAGE, h);
        }
        h?.step("searxng_start");
        const c = await docker.createContainer({
          name,
          Image: SEARXNG_IMAGE,
          Labels: { "io.redgiant.searxng": "1" },
          HostConfig: { RestartPolicy: { Name: "unless-stopped" }, NetworkMode: e.network },
        });
        // Its settings: JSON answers for RedGiant, no rate limiter (only RedGiant asks it).
        await c.putArchive(
          tarFile(
            "settings.yml",
            [
              "use_default_settings: true",
              "server:",
              `  secret_key: "${randomBytes(24).toString("hex")}"`,
              "  limiter: false",
              "  image_proxy: false",
              "search:",
              "  formats: [html, json]",
              "",
            ].join("\n"),
          ),
          { path: "/etc/searxng" },
        );
        await c.start();
      } else {
        h?.skip("searxng_image");
        h?.skip("searxng_start");
      }
      h?.step("searxng_check");
      for (let i = 0; ; i++) {
        const ok = await fetch(`${url}/search?q=redgiant&format=json`, {
          signal: AbortSignal.timeout(5000),
        })
          .then((r) => r.ok)
          .catch(() => false);
        if (ok) break;
        if (i > 30)
          throw new JobFailure(
            "searxng_silent",
            "The search engine did not answer within a minute",
          );
        await new Promise((r) => setTimeout(r, 2000));
      }
      return { url };
    },

    async pihole(cfg, h) {
      const e = o.engine;
      const docker = e?.docker;
      if (!e || !docker) throw new Error("Pi-hole needs Docker on this computer");
      const p = e.pihole ?? {};
      const name = p.name ?? PIHOLE;
      const old = docker.getContainer(name);
      // Settings may have changed: it is always started anew (its data stay in the volume).
      await old.remove({ force: true }).catch(() => {});
      if (!cfg) return null;
      const image = p.image ?? "pihole/pihole:2026.10.1";
      const present = await docker
        .getImage(image)
        .inspect()
        .then(() => true)
        .catch(() => false);
      if (present) h?.skip("pihole_image");
      else {
        h?.step("pihole_image");
        await pullWithProgress(docker, image, h);
      }
      h?.step("pihole_start");
      const webPort = p.webPort ?? 80;
      const publish = p.bind !== "";
      const c = await docker.createContainer({
        name,
        Image: image,
        Labels: { "io.redgiant.pihole": "1" },
        Env: [
          `TZ=${Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"}`,
          `FTLCONF_webserver_api_password=${cfg.password}`,
          "FTLCONF_dns_listeningMode=all",
          `FTLCONF_webserver_port=${webPort}`,
          ...(cfg.domain ? [`FTLCONF_dns_hosts=${cfg.lanIp} ${cfg.domain}`] : []),
        ],
        ...(publish && {
          ExposedPorts: { "53/tcp": {}, "53/udp": {}, [`${webPort}/tcp`]: {} },
        }),
        HostConfig: {
          RestartPolicy: { Name: "unless-stopped" },
          NetworkMode: e.network,
          // DNS only on the server's home address: never on the whole internet.
          ...(publish && {
            PortBindings: {
              "53/tcp": [{ HostIp: cfg.lanIp, HostPort: "53" }],
              "53/udp": [{ HostIp: cfg.lanIp, HostPort: "53" }],
              [`${webPort}/tcp`]: [{ HostIp: cfg.lanIp, HostPort: "8053" }],
            },
          }),
          Mounts: [
            {
              Type: "volume",
              Source: `${p.volumePrefix ?? "redgiant-pihole"}-etc`,
              Target: "/etc/pihole",
            },
          ],
        },
      });
      try {
        await c.start();
      } catch (err) {
        await c.remove({ force: true }).catch(() => {});
        const m = (err as Error).message;
        if (/address already in use|port is already allocated/i.test(m))
          throw new JobFailure(
            "port_busy",
            `Port 53 on ${cfg.lanIp} is already used by another DNS (often the system's own)`,
          );
        if (/cannot assign requested address/i.test(m))
          throw new JobFailure("wrong_address", `${cfg.lanIp} is not an address of this computer`);
        throw err;
      }
      h?.step("pihole_check");
      const at =
        p.checkAt ??
        (await c.inspect()).NetworkSettings.Networks[e.network]?.IPAddress ??
        cfg.lanIp;
      const resolver = new Resolver({ timeout: 2000, tries: 1 });
      resolver.setServers([at]);
      for (let i = 0; ; i++) {
        const ok = await resolver
          .resolve4(cfg.domain ?? "pi.hole")
          .then((a) => !cfg.domain || a.includes(cfg.lanIp))
          .catch(() => false);
        if (ok) break;
        if (i > 45)
          throw new JobFailure("pihole_silent", "Pi-hole did not answer within 90 seconds");
        await new Promise((r) => setTimeout(r, 2000));
      }
      return { adminUrl: `http://${cfg.lanIp}:8053/admin/` };
    },

    async gitea(cfg, h) {
      const e = o.engine;
      const docker = e?.docker;
      if (!e || !docker) throw new Error("Gitea needs Docker on this computer");
      const name = e.gitea?.name ?? GITEA;
      const volumes = e.gitea?.volumePrefix ?? "redgiant-gitea";
      const old = docker.getContainer(name);
      if (!cfg) {
        // Off: the container goes, the repositories stay in their volume.
        await old.remove({ force: true }).catch(() => {});
        return null;
      }
      const image = e.gitea?.image ?? "gitea/gitea:28.3-rootless";
      const port = e.gitea?.port ?? 3000;
      const running = await old
        .inspect()
        .then((x) => x.State.Running)
        .catch(() => false);
      if (running) {
        h?.skip("gitea_image");
        h?.skip("gitea_start");
      } else {
        await old.remove({ force: true }).catch(() => {});
        const present = await docker
          .getImage(image)
          .inspect()
          .then(() => true)
          .catch(() => false);
        if (present) h?.skip("gitea_image");
        else {
          h?.step("gitea_image");
          await pullWithProgress(docker, image, h);
        }
        h?.step("gitea_start");
        const c = await docker.createContainer({
          name,
          Image: image,
          Labels: { "io.redgiant.gitea": "1" },
          Env: [
            "GITEA__security__INSTALL_LOCK=true",
            "GITEA__database__DB_TYPE=sqlite3",
            "GITEA__service__DISABLE_REGISTRATION=true",
            `GITEA__server__ROOT_URL=http://localhost:${port}/`,
            // Routines on repository events (G24.14c): Gitea may call RedGiant inside Docker.
            "GITEA__webhook__ALLOWED_HOST_LIST=external,redgiant",
          ],
          ...(e.gitea?.bind !== "" && { ExposedPorts: { "3000/tcp": {} } }),
          HostConfig: {
            RestartPolicy: { Name: "unless-stopped" },
            NetworkMode: e.network,
            // An empty bind publishes nothing (tests share a network instead).
            ...(e.gitea?.bind !== "" && {
              PortBindings: {
                "3000/tcp": [{ HostIp: e.gitea?.bind ?? "127.0.0.1", HostPort: String(port) }],
              },
            }),
            Mounts: [
              { Type: "volume", Source: `${volumes}-data`, Target: "/var/lib/gitea" },
              { Type: "volume", Source: `${volumes}-config`, Target: "/etc/gitea" },
            ],
          },
        });
        await c.start();
      }
      h?.step("account");
      const url = `${e.gitea?.internalUrl ?? `http://${GITEA}:3000`}/api/healthz`;
      for (let i = 0; ; i++) {
        if (
          await fetch(url).then(
            (r) => r.ok,
            () => false,
          )
        )
          break;
        if (i > 90) throw new JobFailure("start", "Gitea did not start within 3 minutes");
        await new Promise((r) => setTimeout(r, 2000));
      }
      const c = docker.getContainer(name);
      const made = await dockerExec(c, [
        "gitea",
        "admin",
        "user",
        "create",
        "--admin",
        "--username",
        cfg.user,
        "--password",
        cfg.password,
        "--email",
        `${cfg.user}@rasgeth.local`,
        "--must-change-password=false",
      ]);
      if (made.code !== 0 && !/already exists/i.test(made.out))
        throw new JobFailure("account", made.out.slice(-500));
      const token = await dockerExec(c, [
        "gitea",
        "admin",
        "user",
        "generate-access-token",
        "--username",
        cfg.user,
        "--token-name",
        `rasgeth-${Date.now()}`,
        "--scopes",
        "all",
        "--raw",
      ]);
      const value = token.out.trim().split(/\s+/).at(-1) ?? "";
      if (token.code !== 0 || !/^[0-9a-f]{20,}$/.test(value))
        throw new JobFailure("account", token.out.slice(-500));
      o.redactor.addSecret("gitea", value);
      return { token: value, publicUrl: `http://localhost:${port}` };
    },

    async remote(req, h) {
      const e = o.engine;
      const docker = e?.docker;
      if (!e || !docker) throw new Error("Access from outside needs Docker on this computer");
      const ro = {
        docker: docker,
        network: e.network,
        pull: (image: string, jh?: JobHandle) => pullWithProgress(docker, image, jh),
        exec: dockerExec,
        hide: (name: string, value: string) => o.redactor.addSecret(name, value),
      };
      if (!req) {
        await stopRemote(ro);
        return null;
      }
      return startRemote(ro, req, h);
    },

    async dockerRuntimes() {
      if (!o.engine?.docker) return [];
      const info = (await o.engine.docker.info()) as { Runtimes?: Record<string, unknown> };
      return Object.keys(info.Runtimes ?? {});
    },
  };
}

/** The last lines the engine wrote. */
async function engineLogs(container: Docker.Container): Promise<string> {
  const raw = (await container
    .logs({ stdout: true, stderr: true, tail: 60 })
    .catch(() => Buffer.from(""))) as unknown as Buffer;
  // Docker multiplexes stdout and stderr with an 8-byte header per frame.
  let out = "";
  for (let i = 0; i + 8 <= raw.length; ) {
    const size = raw.readUInt32BE(i + 4);
    out += raw.subarray(i + 8, i + 8 + size).toString("utf8");
    i += 8 + size;
  }
  return out || raw.toString("utf8");
}

/** Registry, repository and tag of an image reference. */
export function splitImage(full: string): { registry: string; repo: string; tag: string } {
  // `repo:tag@sha256:…` names the image by its digest: the registry is asked for the digest.
  const [ref = full, digest] = full.split("@");
  const at = ref.lastIndexOf(":");
  const tagged = at > ref.lastIndexOf("/");
  const name = tagged ? ref.slice(0, at) : ref;
  const tag = digest ?? (tagged ? ref.slice(at + 1) : "latest");
  const first = name.split("/")[0] ?? "";
  if (name.includes("/") && (first.includes(".") || first.includes(":")))
    return { registry: first, repo: name.slice(first.length + 1), tag };
  return {
    registry: "registry-1.docker.io",
    repo: name.includes("/") ? name : `library/${name}`,
    tag,
  };
}

const MANIFESTS = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(",");

/**
 * The size of every layer of an image for this machine, from its registry (anonymous pull), keyed
 * by the 12-character id Docker reports: so a download shows its true total from the start.
 * Empty when the registry cannot tell (private image, no network): the bar then grows as it goes.
 */
export async function layerSizes(image: string, fetcher = fetch): Promise<Map<string, number>> {
  const sizes = new Map<string, number>();
  try {
    const { registry, repo, tag } = splitImage(image);
    const auth =
      registry === "registry-1.docker.io"
        ? `https://auth.docker.io/token?service=registry.docker.io&scope=repository:${repo}:pull`
        : `https://${registry}/token?scope=repository:${repo}:pull`;
    const { token } = (await (await fetcher(auth)).json()) as { token?: string };
    const get = async (ref: string) =>
      (await (
        await fetcher(`https://${registry}/v2/${repo}/manifests/${ref}`, {
          headers: { Accept: MANIFESTS, ...(token && { Authorization: `Bearer ${token}` }) },
        })
      ).json()) as {
        manifests?: { digest: string; platform?: { os?: string; architecture?: string } }[];
        layers?: { digest: string; size: number }[];
      };
    let m = await get(tag);
    const arch = process.arch === "arm64" ? "arm64" : "amd64";
    const own = m.manifests?.find(
      (x) => x.platform?.os === "linux" && x.platform.architecture === arch,
    );
    if (own) m = await get(own.digest);
    for (const l of m.layers ?? []) sizes.set(l.digest.slice(7, 19), l.size);
  } catch {
    sizes.clear();
  }
  return sizes;
}

/** Pulls an image, reporting the bytes of all its layers: their sizes from the registry first. */
export async function pullWithProgress(
  docker: Docker,
  image: string,
  h?: JobHandle,
  sizes: (image: string) => Promise<Map<string, number>> = layerSizes,
): Promise<void> {
  const known = h ? await sizes(image) : new Map<string, number>();
  let stream: NodeJS.ReadableStream;
  try {
    stream = await docker.pull(image);
  } catch (err) {
    throw new JobFailure("image_download", (err as Error).message);
  }
  const layers = new Map<string, { current: number; total: number }>();
  for (const [id, size] of known) layers.set(id, { current: 0, total: size });
  h?.signal.addEventListener("abort", () => (stream as unknown as { destroy(): void }).destroy());
  await new Promise<void>((resolve, reject) =>
    docker.modem.followProgress(
      stream,
      (err) => (err ? reject(new JobFailure("image_download", err.message)) : resolve()),
      (ev: {
        id?: string;
        status?: string;
        progressDetail?: { current?: number; total?: number };
      }) => {
        if (!ev.id || !h) return;
        const l = layers.get(ev.id) ?? { current: 0, total: 0 };
        if (ev.status === "Downloading") {
          if (ev.progressDetail?.total) l.total = ev.progressDetail.total;
          l.current = ev.progressDetail?.current ?? l.current;
        } else if (
          ev.status === "Download complete" ||
          ev.status === "Pull complete" ||
          ev.status === "Already exists" ||
          ev.status === "Extracting" ||
          ev.status === "Verifying Checksum"
        ) {
          l.current = l.total;
        } else if (!layers.has(ev.id)) return;
        layers.set(ev.id, l);
        let done = 0;
        let total = 0;
        for (const x of layers.values()) {
          done += Math.min(x.current, x.total || x.current);
          total += x.total;
        }
        if (total > 0) h.progress(Math.min(done, total), total);
      },
    ),
  );
}

/**
 * Pulls an image RedGiant needs on its own (the agents' computer, their browser) as a job, so
 * the person sees a bar with the speed and the time left (decision 2026-11-02: every download
 * shows its progress). One job per image at a time; an image already there is not pulled.
 */
export function backgroundPuller(
  docker: Docker,
  jobs: Jobs,
  owner: () => string,
  sizes: (image: string) => Promise<Map<string, number>> = layerSizes,
): (image: string, what: "sandbox" | "browser") => Promise<void> {
  const running = new Map<string, Promise<void>>();
  return (image, what) => {
    let p = running.get(image);
    if (!p) {
      p = (async () => {
        const present = await docker
          .getImage(image)
          .inspect()
          .then(() => true)
          .catch(() => false);
        if (present) return;
        const job = jobs.start(
          owner(),
          `download_${what}`,
          ["image_download"],
          async (h) => {
            h.step("image_download");
            await pullWithProgress(docker, image, h, sizes);
          },
          { image },
        );
        const end = await jobs.settled(job.id, 500);
        if (end?.state !== "done") throw new Error(end?.error?.message ?? `Cannot pull ${image}`);
      })().finally(() => running.delete(image));
      running.set(image, p);
    }
    return p;
  };
}

/** Runs a command in a container (arguments, never a shell); its exit code and output. */
async function dockerExec(
  c: Docker.Container,
  cmd: string[],
): Promise<{ code: number; out: string }> {
  const ex = await c.exec({ Cmd: cmd, AttachStdout: true, AttachStderr: true });
  const stream = await ex.start({});
  const chunks: Buffer[] = [];
  await new Promise<void>((resolve) => {
    stream.on("data", (d: Buffer) => chunks.push(d));
    stream.on("end", resolve);
    stream.on("error", () => resolve());
  });
  const raw = Buffer.concat(chunks);
  // Multiplexed: an 8-byte header per frame.
  let out = "";
  for (let i = 0; i + 8 <= raw.length; ) {
    const size = raw.readUInt32BE(i + 4);
    out += raw.subarray(i + 8, i + 8 + size).toString("utf8");
    i += 8 + size;
  }
  const info = await ex.inspect();
  return { code: info.ExitCode ?? 1, out: out || raw.toString("utf8") };
}
