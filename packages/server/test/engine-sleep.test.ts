// The local engine's sleep (p3.18.2): asleep after the chosen minutes without a call, woken by the next call, never
// asleep while a call runs or when the person chose 0. A fake registry, a fake engine and a fake clock.
import type { CompletionRequest, ModelInfo, Provider, StreamEvent } from "@redgiant/providers";
import { describe, expect, it } from "vitest";
import { EngineSleep, LOCAL_ID, SleepyProvider } from "../src/engine-sleep.js";

const INFO = { contextWindow: 131072 } as ModelInfo;
const REQ = { model: "Qwen4", system: "", tools: [], messages: [] } as unknown as CompletionRequest;

/** A real local provider: answers «ok», or waits for `release` before ending. */
function engine(name: string) {
  let release: (() => void) | undefined;
  const p: Provider & { calls: number; hold(): void; letGo(): void } = {
    id: LOCAL_ID,
    calls: 0,
    modelInfo: () => INFO,
    models: async () => ["Qwen4"],
    async *stream(): AsyncIterable<StreamEvent> {
      p.calls++;
      if (release === null) await new Promise<void>((r) => (release = r));
      yield { type: "text", text: name } as StreamEvent;
    },
    hold() {
      release = null as never;
    },
    letGo() {
      release?.();
    },
  };
  return p;
}

function setup(chosen: number | null = 10) {
  const minutes = chosen ?? undefined;
  const map = new Map<string, Provider>();
  const registry = {
    has: (id: string) => map.has(id),
    get: (id: string) => map.get(id) as Provider,
    register: (p: Provider) => map.set(p.id, p),
  };
  let now = 0;
  let generation = 0;
  const log: string[] = [];
  const s = new EngineSleep({
    providers: registry,
    minutes: () => minutes,
    now: () => now,
    sleep: async () => {
      log.push("sleep");
      map.delete(LOCAL_ID);
    },
    wake: async () => {
      log.push("wake");
      registry.register(engine(`gen${++generation}`));
    },
  });
  registry.register(engine(`gen${generation}`));
  s.adopt();
  const call = async () => {
    let text = "";
    for await (const e of registry.get(LOCAL_ID).stream(REQ)) text += (e as { text: string }).text;
    return text;
  };
  return { s, registry, log, call, at: (min: number) => (now = min * 60_000) };
}

describe("the local engine's sleep", () => {
  it("sleeps after the chosen minutes without a call, and the next call wakes it", async () => {
    const t = setup(10);
    expect(t.registry.get(LOCAL_ID)).toBeInstanceOf(SleepyProvider);
    expect(await t.call()).toBe("gen0");
    t.at(9);
    expect(await t.s.check()).toBe(false);
    t.at(10.5);
    expect(await t.s.check()).toBe(true);
    expect(t.s.sleeping).toBe(true);
    // Still listed while asleep, with what it knew.
    expect(t.registry.has(LOCAL_ID)).toBe(true);
    expect(t.registry.get(LOCAL_ID).modelInfo("Qwen4")).toBe(INFO);
    expect(await t.registry.get(LOCAL_ID).models?.()).toEqual(["Qwen4"]);
    // The next call wakes it, once, and goes through.
    const [a, b] = await Promise.all([t.call(), t.call()]);
    expect([a, b]).toEqual(["gen1", "gen1"]);
    expect(t.log).toEqual(["sleep", "wake"]);
    expect(t.s.sleeping).toBe(false);
  });

  it("never sleeps while a call runs; the minutes count from its end", async () => {
    const t = setup(10);
    const real = (t.registry.get(LOCAL_ID) as SleepyProvider).real as ReturnType<typeof engine>;
    real.hold();
    const running = t.call();
    await new Promise((r) => setTimeout(r, 0));
    t.at(30);
    expect(await t.s.check()).toBe(false);
    real.letGo();
    await running;
    t.at(39);
    expect(await t.s.check()).toBe(false);
    t.at(41);
    expect(await t.s.check()).toBe(true);
  });

  it("0 minutes, or no local model chosen: never", async () => {
    const t = setup(0);
    t.at(600);
    expect(await t.s.check()).toBe(false);
    const u = setup(null);
    u.at(600);
    expect(await u.s.check()).toBe(false);
    expect(u.log).toEqual([]);
  });

  it("a wake that fails says why to the call that waited, and the next call tries again", async () => {
    const t = setup(10);
    t.at(11);
    await t.s.check();
    let fail = true;
    const s2 = t.s as unknown as { o: { wake: () => Promise<void> } };
    const wake = s2.o.wake;
    s2.o.wake = async () => {
      if (fail) throw new Error("no card");
      return wake();
    };
    await expect(t.call()).rejects.toThrow("no card");
    fail = false;
    expect(await t.call()).toBe("gen1");
  });
});
