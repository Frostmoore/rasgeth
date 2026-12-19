// p3.15.11: the engine a model gets (patched or plain upstream build), the flags each build is given, and the
// mechanical-disk rule, through the real start path with a fake Docker, a fake Windows launcher and a fake disk probe.
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Hardware } from "../src/hardware.js";

let hw: Hardware;
vi.mock("../src/hardware.js", async (orig) => ({
  ...(await orig<typeof import("../src/hardware.js")>()),
  detectHardware: async () => hw,
}));

import { UPSTREAM_ENGINE_IMAGES } from "../src/engine-assets.js";
import { runtimeHooks } from "../src/runtime.js";

/** A GGUF header with these keys (strings and unsigned 32-bit numbers). */
function gguf(kv: [string, string | number][]): Buffer {
  const parts: Buffer[] = [Buffer.from("GGUF")];
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n);
    parts.push(b);
  };
  const u64 = (n: number) => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(BigInt(n));
    parts.push(b);
  };
  const str = (s: string) => {
    u64(Buffer.byteLength(s));
    parts.push(Buffer.from(s));
  };
  u32(3);
  u64(0);
  u64(kv.length);
  for (const [k, v] of kv) {
    str(k);
    if (typeof v === "string") {
      u32(8);
      str(v);
    } else {
      u32(4);
      u32(v);
    }
  }
  return Buffer.concat(parts);
}

const hardware = (o: Partial<Hardware> & { kind: "gpu" | "igpu" | "cpu"; vramGb: number }) =>
  ({
    os: "linux",
    cpu: "x",
    cores: 16,
    ramGb: 64,
    freeRamGb: 50,
    diskFreeGb: 500,
    disks: [],
    modelDisk: {},
    gpus: [],
    dockerGpu: false,
    gpuAccess: "",
    windowsEngine: false,
    onWindows: false,
    suggestion: { engine: "cpu", maxModelGb: 10, kind: o.kind, vramGb: o.vramGb },
    ...o,
  }) as unknown as Hardware;

async function setup(arch: string, rotational: boolean | undefined) {
  const modelsDir = await mkdtemp(join(tmpdir(), "rg-up-"));
  await mkdir(modelsDir, { recursive: true });
  await writeFile(
    join(modelsDir, "m.gguf"),
    gguf([
      ["general.architecture", arch],
      [`${arch}.block_count`, 4],
      [`${arch}.nextn_predict_layers`, 1],
    ]),
  );
  const created: { Image: string; Cmd: string[]; Entrypoint?: string[]; Env: string[] }[] = [];
  const docker = {
    info: async () => ({ Runtimes: {} }),
    getContainer: () => ({ remove: async () => {} }),
    getImage: () => ({ inspect: async () => ({}) }),
    createContainer: async (o: (typeof created)[number]) => {
      created.push(o);
      return {
        start: async () => {},
        inspect: async () => ({ Config: { Cmd: o.Cmd } }),
        logs: async () => ({ on() {}, destroy() {} }),
      };
    },
  };
  const asked: {
    args: string[];
    preload: boolean;
    spec: unknown;
    flavor: string;
    upstream: boolean;
  }[] = [];
  const windows = {
    modelsDir,
    dir: modelsDir,
    stop: async () => {},
    start: async (
      _m: string,
      _h: unknown,
      plan: { args: string[] },
      preload: boolean,
      spec: unknown,
      flavor: string,
      _t: unknown,
      _p: unknown,
      _k: unknown,
      upstream: boolean,
    ) => {
      asked.push({ args: plan.args, preload, spec, flavor, upstream });
      return "http://127.0.0.1:1";
    },
    kvDir: modelsDir,
  };
  const registered: unknown[] = [];
  const hooks = runtimeHooks({
    core: {} as never,
    providers: {
      register: (p: unknown) => registered.push(p),
      remove: () => {},
      has: () => false,
    } as never,
    db: {} as never,
    redactor: {} as never,
    telegram: {} as never,
    diskProbe: { rotational: async () => rotational },
    cores: async () => 12,
    // The suites below are about Linux (Docker) and Windows; a Mac keeps the generic path.
    platform: "linux",
    // The free RAM the loading rules see: the fake hardware's, never this computer's.
    freeRamGb: async () => hw.freeRamGb ?? 0,
    engine: {
      docker: docker as never,
      image: { cpu: "patched:cpu", cuda: "patched:cuda", vulkan: "patched:vulkan" },
      windows: windows as never,
      network: "n",
      modelsDir,
      modelsVolume: "v",
      kvVolume: "k",
      kvDir: modelsDir,
    },
  } as never);
  const jobHandle = {
    signal: new AbortController().signal,
    step: () => {},
    skip: () => {},
    progress: () => {},
    info: () => {},
  };
  return { hooks, created, asked, jobHandle, registered };
}

// The Docker path's provider.connect() fails in a test (no engine answers): the start itself is what is looked at.
const start = async (s: Awaited<ReturnType<typeof setup>>, cfg: Record<string, unknown>) => {
  await Promise.resolve(s.hooks.engine?.({ model: "m.gguf", ...cfg } as never, undefined)).catch(
    () => {},
  );
};

describe("Docker: the engine image and flags a model gets", () => {
  it("a qwen4exp model on a processor: the pinned upstream image, its own entrypoint, tuned flags, MTP depth 1, lazy table", async () => {
    // No room in RAM for the whole model (Coder: 23 GB for 29 GB): the table stays read on demand.
    hw = hardware({ kind: "cpu", vramGb: 0, ramGb: 23, freeRamGb: 1 });
    const s = await setup("qwen4exp", false);
    await start(s, { variant: "cpu" });
    const c = s.created[0];
    expect(c?.Image).toBe(UPSTREAM_ENGINE_IMAGES.cpu);
    expect(c?.Entrypoint).toEqual(["/app/llama-server", "--slot-save-path", "/kv"]);
    const cmd = c?.Cmd.join(" ") ?? "";
    expect(cmd).toContain("-c 32768 -fa on -ctk q8_0 -ctv q8_0 -b 2048 -ub 2048");
    expect(cmd).toContain("-t 12");
    expect(cmd).toMatch(/--kv-unified --kv-unified-per-slot \d+/);
    expect(cmd).toContain("--lazy-mode on");
    expect(cmd).not.toContain("--load-mode");
    expect(cmd).toContain("--spec-type draft-mtp --spec-draft-n-max 1");
    expect(c?.Env).toContain("LLAMA_ARG_JINJA=1");
  });

  it("the integrated graphics unit is not used: Vulkan asked for, the processor image given", async () => {
    hw = hardware({ kind: "igpu", vramGb: 0, ramGb: 24 });
    const s = await setup("qwen4exp", false);
    await start(s, { variant: "vulkan" });
    expect(s.created[0]?.Image).toBe(UPSTREAM_ENGINE_IMAGES.cpu);
    expect(
      (s.created[0] as { HostConfig?: { Devices?: unknown } }).HostConfig?.Devices,
    ).toBeUndefined();
  });

  it("a 16 GB card: the CUDA upstream image, --fit on, 128K, no MTP, no threads", async () => {
    hw = hardware({ kind: "gpu", vramGb: 16, ramGb: 64, dockerGpu: true });
    const s = await setup("qwen4exp", false);
    await start(s, { variant: "cuda" });
    expect(s.created[0]?.Image).toBe(UPSTREAM_ENGINE_IMAGES.cuda);
    const cmd = s.created[0]?.Cmd.join(" ") ?? "";
    expect(cmd).toContain("-c 131072 --fit on -fa on -ctk q8_0 -ctv q8_0 -b 2048 -ub 2048");
    expect(cmd).not.toContain("draft-mtp");
    expect(cmd).not.toMatch(/ -t \d/);
  });

  it("on a mechanical disk with room in RAM: whole into RAM, the right flags for each build, no reading beforehand", async () => {
    hw = hardware({ kind: "cpu", vramGb: 0, ramGb: 64, freeRamGb: 50 });
    const up = await setup("qwen4exp", true);
    await start(up, { variant: "cpu" });
    const upCmd = up.created[0]?.Cmd.join(" ") ?? "";
    expect(upCmd).toContain("--load-mode none --lazy-mode off");
    expect(upCmd).not.toContain("--lazy-mode on");
    const old = await setup("qwen3moe", true);
    await start(old, { variant: "cpu" });
    expect(old.created[0]?.Image).toBe("patched:cpu");
    const oldCmd = old.created[0]?.Cmd.join(" ") ?? "";
    expect(oldCmd).toContain("-lm none");
    expect(oldCmd).not.toContain("lazy");
    expect(old.created[0]?.Entrypoint).toBeUndefined();
  });

  it("on a solid-state or unknown disk the model stays mapped, as before", async () => {
    hw = hardware({ kind: "cpu", vramGb: 0, ramGb: 64, freeRamGb: 50 });
    for (const rotational of [false, undefined]) {
      const old = await setup("qwen3moe", rotational);
      await start(old, { variant: "cpu" });
      const cmd = old.created[0]?.Cmd.join(" ") ?? "";
      expect(cmd).not.toContain("-lm none");
      expect(cmd).not.toContain("--load-mode");
    }
  });
});

describe("Windows: the request the launcher gets", () => {
  it("a qwen4exp model on a card: upstream, CUDA, the tuned flags, and the whole model into RAM from a mechanical disk", async () => {
    hw = hardware({
      kind: "gpu",
      vramGb: 16,
      ramGb: 64,
      windowsEngine: true,
      gpus: [{ name: "RTX 4080 SUPER", vramGb: 16, vendor: "nvidia", integrated: false }],
    });
    const s = await setup("qwen4exp", true);
    await start(s, { variant: "windows" });
    const a = s.asked[0];
    expect(a?.upstream).toBe(true);
    expect(a?.flavor).toBe("cuda");
    expect(a?.args.join(" ")).toContain("--fit on -fa on -ctk q8_0 -ctv q8_0 -b 2048 -ub 2048");
    expect(a?.args.join(" ")).toContain("--load-mode none --lazy-mode off");
    expect(a?.preload).toBe(false);
  });

  it("an integrated graphics unit only: the processor package, threads, MTP depth 1, the table read on demand from an SSD", async () => {
    hw = hardware({
      kind: "igpu",
      vramGb: 0,
      ramGb: 24,
      // No room in RAM for the whole model: the table stays read on demand.
      freeRamGb: 1,
      windowsEngine: true,
      gpus: [{ name: "Intel Iris Xe", vramGb: 0, vendor: "intel", integrated: true }],
    });
    const s = await setup("qwen4exp", false);
    await start(s, { variant: "windows" });
    const a = s.asked[0];
    expect(a?.flavor).toBe("cpu");
    expect(a?.upstream).toBe(true);
    expect(a?.args.join(" ")).toContain("-t 12");
    expect(a?.args.join(" ")).toContain("--lazy-mode on");
    expect(a?.spec).toMatchObject({ speculative: "mtp", mtpDepth: 1 });
  });

  it("a model the patched build knows: no upstream, no tuned flags, `-lm none` on a mechanical disk", async () => {
    hw = hardware({
      kind: "gpu",
      vramGb: 16,
      ramGb: 64,
      windowsEngine: true,
      gpus: [{ name: "RTX 4080 SUPER", vramGb: 16, vendor: "nvidia", integrated: false }],
    });
    const s = await setup("qwen3moe", true);
    await start(s, { variant: "windows" });
    const a = s.asked[0];
    expect(a?.upstream).toBe(false);
    expect(a?.args.join(" ")).toContain("-lm none");
    expect(a?.args.join(" ")).not.toContain("--fit on");
    expect(a?.preload).toBe(false);
  });
});
