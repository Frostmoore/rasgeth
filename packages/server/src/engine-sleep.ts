// The local engine sleeps when nobody uses it (p3.18.2; the person, 2026-12-19: «non vorrei che il modello risiedesse
// in ram sempre, solo quando gli sto scrivendo»). The local provider is wrapped: every call marks it used; after the
// chosen minutes without a call the engine stops and frees the RAM and the card, and the wrapper stays registered with
// what it knew of its models (a node keeps offering them). The first call after that wakes it (the same start as the
// person's own «on», the saved contexts read back from the disk) and then goes through. Tested with a fake clock.
import type { CompletionRequest, ModelInfo, Provider, StreamEvent } from "@redgiant/providers";

export const LOCAL_ID = "local";

export interface EngineSleepHost {
  providers: {
    has(id: string): boolean;
    get(id: string): Provider;
    register(p: Provider): unknown;
  };
  /** Minutes without a call before the engine sleeps; undefined or 0: never. */
  minutes(): number | undefined;
  /** Stops the engine and frees its memory, keeping the person's choice as it is (not «off»). */
  sleep(): Promise<void>;
  /** Starts it again as it was and resolves once its provider is registered (it may throw). */
  wake(): Promise<void>;
  now?: () => number;
}

/** The local provider as the rest of the server sees it: the real one, or what it knew while the engine sleeps. */
export class SleepyProvider implements Provider {
  readonly id = LOCAL_ID;
  private infos = new Map<string, ModelInfo>();
  private known: string[] | undefined;

  constructor(
    private readonly owner: EngineSleep,
    public real: Provider | undefined,
  ) {}

  get stall() {
    return this.real?.stall;
  }

  modelInfo(model: string): ModelInfo {
    if (this.real) {
      const info = this.real.modelInfo(model);
      this.infos.set(model, info);
      return info;
    }
    const kept = this.infos.get(model) ?? this.infos.values().next().value;
    if (!kept) throw new Error("The local engine sleeps and was never asked about this model");
    return kept;
  }

  async models(signal?: AbortSignal): Promise<string[]> {
    if (this.real?.models) this.known = await this.real.models(signal);
    return this.known ?? [...this.infos.keys()];
  }

  deferredTools(model: string): boolean {
    return this.real?.deferredTools?.(model) ?? false;
  }

  async *stream(request: CompletionRequest, signal?: AbortSignal): AsyncIterable<StreamEvent> {
    const real = await this.owner.awake();
    this.owner.began();
    try {
      yield* real.stream(request, signal);
    } finally {
      this.owner.ended();
    }
  }
}

export class EngineSleep {
  private wrapper: SleepyProvider | undefined;
  private lastUse: number;
  private inFlight = 0;
  private waking: Promise<Provider> | undefined;
  private asleep = false;
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly o: EngineSleepHost) {
    this.lastUse = this.now();
  }

  private now(): number {
    return this.o.now?.() ?? Date.now();
  }

  /** Whether the engine sleeps now (the page says so on the local model's card). */
  get sleeping(): boolean {
    return this.asleep;
  }

  /** Wraps a newly registered real local provider (any start: the person's, a wake, the server's own). */
  adopt(): void {
    if (!this.o.providers.has(LOCAL_ID)) {
      // Turned off or never chosen: nothing to keep (a sleeping wrapper stays registered by itself).
      if (!this.asleep) this.wrapper = undefined;
      return;
    }
    const p = this.o.providers.get(LOCAL_ID);
    if (p instanceof SleepyProvider) return;
    if (!this.wrapper) this.wrapper = new SleepyProvider(this, p);
    else this.wrapper.real = p;
    this.asleep = false;
    this.lastUse = this.now();
    this.o.providers.register(this.wrapper);
  }

  began(): void {
    this.inFlight++;
    this.lastUse = this.now();
  }

  ended(): void {
    this.inFlight = Math.max(0, this.inFlight - 1);
    this.lastUse = this.now();
  }

  /** The real provider, waking the engine first when it sleeps (one wake for every caller). */
  async awake(): Promise<Provider> {
    if (!this.asleep && this.wrapper?.real) return this.wrapper.real;
    this.waking ??= (async () => {
      try {
        await this.o.wake();
        this.adopt();
        const real = this.wrapper?.real;
        if (!real || this.asleep) throw new Error("The local engine did not wake up");
        return real;
      } finally {
        this.waking = undefined;
      }
    })();
    return this.waking;
  }

  /** One look: asleep after the chosen minutes without a call; never while a call runs or a wake is under way. */
  async check(): Promise<boolean> {
    this.adopt();
    const minutes = this.o.minutes();
    if (!minutes || this.asleep || this.waking || this.inFlight > 0 || !this.wrapper?.real)
      return false;
    if (this.now() - this.lastUse < minutes * 60_000) return false;
    // What the models were is kept on the wrapper: a sleeping engine still shows (and lends) its model.
    const models = await this.wrapper.models().catch(() => [] as string[]);
    for (const m of models) {
      try {
        this.wrapper.modelInfo(m);
      } catch {
        // A model the engine cannot describe is simply not kept.
      }
    }
    this.asleep = true;
    this.wrapper.real = undefined;
    await this.o.sleep();
    // Stopping removed the local provider: the wrapper stays in its place.
    this.o.providers.register(this.wrapper);
    return true;
  }

  start(everyMs = 60_000): void {
    this.timer = setInterval(() => void this.check().catch(() => {}), everyMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
