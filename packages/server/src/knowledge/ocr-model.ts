// The document reader with a model (3.14.0): LightOnOCR-2-1B served by llama.cpp (the `ocr` role
// of `LocalEmbedServers`). One page picture in, the page's text out as Markdown (tables as HTML
// `<table>`, form fields kept with their values). It never answers silently empty on a failure:
// an error is thrown as `OcrFailure` and the document stays `needs_ocr` with the reason.

import { OCR_MODEL } from "@redgiant/protocol";
import type { LocalEmbedServers } from "./local-embed.js";
import type { OcrEngine } from "./service.js";
import { readableByLlama } from "./webp.js";

/** The reader could not read a page: the document waits (`needs_ocr`) and the person is told why. */
export class OcrFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OcrFailure";
  }
}

/** A page that takes longer than this is given up (a CPU needs 7-17 s, a slow one a minute or two). */
const PAGE_MS = 10 * 60_000;

/** The picture's type from its first bytes (llama.cpp reads PNG, JPEG, BMP and PNM). */
export function imageMime(b: Uint8Array): string {
  const [a = 0, c = 0] = b;
  if (a === 0x89 && c === 0x50) return "image/png";
  if (a === 0xff && c === 0xd8) return "image/jpeg";
  if (a === 0x42 && c === 0x4d) return "image/bmp";
  if (a === 0x52 && c === 0x49) return "image/webp";
  if (a === 0x50 && c >= 0x31 && c <= 0x36) return "image/x-portable-anymap";
  return "image/png";
}

export class ModelOcr implements OcrEngine {
  /** The graphics card for the model (the person's choice for the other local models). */
  gpu = false;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly local: LocalEmbedServers) {}

  useGpu(gpu: boolean) {
    this.gpu = gpu;
  }

  downloading(): boolean {
    return this.local.downloading("ocr");
  }

  ready(): Promise<boolean> {
    return this.local.ready("ocr", OCR_MODEL.id, this.gpu);
  }

  ensure(owner: string): Promise<void> {
    return this.local.ensure(owner, "ocr", OCR_MODEL.id, this.gpu);
  }

  /** Pages wait their turn: one at a time, so a CPU is never asked for two. */
  recognize(image: Uint8Array, _languages: string[], signal?: AbortSignal): Promise<string> {
    const run = () => this.read(image, signal);
    const out = this.queue.then(run, run);
    this.queue = out.catch(() => {});
    return out;
  }

  private async read(image: Uint8Array, signal?: AbortSignal): Promise<string> {
    if (signal?.aborted) throw signal.reason ?? new Error("aborted");
    try {
      // llama.cpp does not read WebP: such a page goes over as a PNG.
      const picture = await readableByLlama(image);
      const base = await this.local.url("ocr", OCR_MODEL.id, this.gpu);
      const r = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // What worked in the trial: the picture alone (no text), temperature 0.
        body: JSON.stringify({
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "image_url",
                  image_url: {
                    url: `data:${imageMime(picture)};base64,${Buffer.from(picture).toString("base64")}`,
                  },
                },
              ],
            },
          ],
          max_tokens: 2048,
          temperature: 0,
        }),
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(PAGE_MS)])
          : AbortSignal.timeout(PAGE_MS),
      });
      this.local.touch("ocr");
      if (!r.ok)
        throw new Error(`the reader answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
      const d = (await r.json()) as { choices?: { message?: { content?: string | null } }[] };
      return d.choices?.[0]?.message?.content ?? "";
    } catch (err) {
      if (signal?.aborted) throw signal.reason ?? err;
      throw new OcrFailure(err instanceof Error ? err.message : String(err));
    }
  }

  /** The model's files are counted with the knowledge's models folder. */
  async bytes(): Promise<number> {
    return 0;
  }

  async stop(): Promise<void> {
    this.local.stop("ocr");
  }
}
