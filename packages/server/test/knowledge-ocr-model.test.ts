// 3.14.0: the document reader with a model. Never a real model: the arguments of the `ocr` role,
// the download job with its sha256 (a fake fetch), and `ModelOcr` against a fake llama server.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { KnowledgeOcr, OCR_MODEL, ocrModelUrl } from "@redgiant/protocol";
import { decode as decodePng } from "fast-png";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Jobs } from "../src/jobs.js";
import { LocalEmbedServers, llamaArgs } from "../src/knowledge/local-embed.js";
import { imageMime, ModelOcr, OcrFailure } from "../src/knowledge/ocr-model.js";
import { isWebp, readableByLlama } from "../src/knowledge/webp.js";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "knowledge");

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "rg-ocrm-"));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});

const sha = (b: string) => createHash("sha256").update(b).digest("hex");

describe("the document reader's model", () => {
  it("is pinned to one revision with both files' sha256", () => {
    expect(OCR_MODEL.license).toBe("Apache-2.0");
    expect(OCR_MODEL.model.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(OCR_MODEL.projector.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(ocrModelUrl(OCR_MODEL.model.file)).toBe(
      "https://huggingface.co/ggml-org/LightOnOCR-2-1B-GGUF/resolve/7d4daf70c2856a155b1413def00f4ae59843a9cf/LightOnOCR-2-1B-Q8_0.gguf",
    );
    expect(OCR_MODEL.model.bytes + OCR_MODEL.projector.bytes).toBeLessThan(1.2e9);
  });

  it("keeps the simple reader for installs that never chose", () => {
    expect(KnowledgeOcr.parse({})).toEqual({ on: false, engine: "simple", languages: ["eng"] });
    expect(KnowledgeOcr.parse({ on: true, engine: "model" }).engine).toBe("model");
    expect(() => KnowledgeOcr.parse({ engine: "magic" })).toThrow();
  });

  it("starts llama.cpp with the projector, a page of room and no embedding mode", () => {
    const a = llamaArgs({
      model: "/m/l.gguf",
      role: "ocr",
      projector: "/m/mm.gguf",
      port: 5003,
      threads: 3,
      gpu: true,
    });
    expect(a.slice(0, 4)).toEqual(["-m", "/m/l.gguf", "--mmproj", "/m/mm.gguf"]);
    expect(a[a.indexOf("-c") + 1]).toBe("8192");
    expect(a).toContain("--jinja");
    expect(a).not.toContain("--embedding");
    expect(a).not.toContain("--reranking");
    expect(a[a.indexOf("--n-gpu-layers") + 1]).toBe("999");
    expect(a[a.indexOf("--port") + 1]).toBe("5003");
  });
});

describe("downloading the reader", () => {
  const files = {
    model: { file: "m.gguf", bytes: 5, sha256: sha("model") },
    projector: { file: "p.gguf", bytes: 4, sha256: sha("proj") },
  };
  const small = { ...OCR_MODEL, ...files };

  async function servers(bodies: Record<string, string>) {
    const jobs = new Jobs();
    const dataDir = join(dir, "data");
    // The program is here already (a stand-in file): only the model comes down.
    const prog = join(dataDir, "tools", "llama", "b12034");
    await mkdir(prog, { recursive: true });
    await writeFile(join(prog, "llama-server"), "x");
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      const body = bodies[url.split("/").pop() as string];
      if (body === undefined) return new Response("no", { status: 404 });
      return new Response(body, { headers: { "content-length": String(body.length) } });
    });
    const s = new LocalEmbedServers({
      dataDir,
      jobs,
      platform: "linux",
      ocrModel: small,
      ocrUrl: (f) => `https://hf.test/${f}`,
    });
    return { s, jobs, dataDir, asked };
  }

  it("downloads both files in one job, checks them and says when it is ready", async () => {
    const { s, jobs, asked } = await servers({ "m.gguf": "model", "p.gguf": "proj" });
    expect(await s.ready("ocr", OCR_MODEL.id, false)).toBe(false);
    const going = s.ensure("me", "ocr", OCR_MODEL.id, false);
    expect(s.downloading("ocr")).toBe(true);
    await going;
    expect(s.downloading("ocr")).toBe(false);
    expect(asked).toEqual(["https://hf.test/m.gguf", "https://hf.test/p.gguf"]);
    expect(await s.ready("ocr", OCR_MODEL.id, false)).toBe(true);
    const job = jobs.list("me").find((j) => j.kind === "download_ocr_model");
    expect(job?.state).toBe("done");
    expect(job?.steps.map((x) => x.id)).toEqual(["tool_download", "model_download"]);
    // Ready: a second call downloads nothing.
    await s.ensure("me", "ocr", OCR_MODEL.id, false);
    expect(asked).toHaveLength(2);
  });

  it("refuses a file whose sha256 is wrong and keeps nothing of it", async () => {
    const { s, jobs, dataDir } = await servers({ "m.gguf": "tampered", "p.gguf": "proj" });
    await expect(s.ensure("me", "ocr", OCR_MODEL.id, false)).rejects.toThrow(/sha256/);
    expect(jobs.list("me").find((j) => j.kind === "download_ocr_model")?.state).toBe("failed");
    expect(existsSync(join(dataDir, "models", "knowledge", "m.gguf"))).toBe(false);
    expect(existsSync(join(dataDir, "models", "knowledge", "m.gguf.part"))).toBe(false);
    expect(await s.ready("ocr", OCR_MODEL.id, false)).toBe(false);
  });
});

describe("ModelOcr", () => {
  let server: Server | undefined;
  afterEach(() => server?.close());

  async function fakeLlama(answer: (body: unknown) => { status: number; json: unknown }) {
    const seen: unknown[] = [];
    const srv = createServer((req, res) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        const body = JSON.parse(raw);
        seen.push(body);
        const a = answer(body);
        res.writeHead(a.status, { "content-type": "application/json" });
        res.end(JSON.stringify(a.json));
      });
    });
    server = srv;
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/v1`;
    const local = {
      url: async () => url,
      touch: () => {},
      stop: vi.fn(),
      ready: async () => true,
      ensure: async () => {},
      downloading: () => false,
    } as unknown as LocalEmbedServers;
    return { seen, ocr: new ModelOcr(local), local };
  }

  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

  it("sends the page picture alone and returns the Markdown", async () => {
    const md = "| Voce | Importo |\n|---|---|\n| Consulenza | 1.200,00 |";
    const { seen, ocr } = await fakeLlama(() => ({
      status: 200,
      json: { choices: [{ message: { content: md } }] },
    }));
    expect(await ocr.recognize(png, ["ita"])).toBe(md);
    const body = seen[0] as {
      messages: { role: string; content: { type: string; image_url: { url: string } }[] }[];
      temperature: number;
      max_tokens: number;
    };
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0]?.content).toHaveLength(1);
    expect(body.messages[0]?.content[0]?.image_url.url).toBe(
      `data:image/png;base64,${Buffer.from(png).toString("base64")}`,
    );
    expect(body.temperature).toBe(0);
    expect(body.max_tokens).toBe(2048);
  });

  it("turns a WebP page into a PNG first: llama.cpp does not read WebP", async () => {
    const webp = new Uint8Array(await readFile(join(fixtures, "pixels-6x4.webp")));
    expect(isWebp(webp)).toBe(true);
    const { seen, ocr } = await fakeLlama(() => ({
      status: 200,
      json: { choices: [{ message: { content: "testo" } }] },
    }));
    expect(await ocr.recognize(webp, ["ita"])).toBe("testo");
    const url = (seen[0] as { messages: { content: { image_url: { url: string } }[] }[] })
      .messages[0]?.content[0]?.image_url.url as string;
    expect(url.startsWith("data:image/png;base64,")).toBe(true);
    const png = decodePng(Buffer.from(url.split(",")[1] as string, "base64"));
    expect([png.width, png.height]).toEqual([6, 4]);
    // lossless: every pixel as it was made (pixel i = [10i, 255-10i, 37i mod 256, 255])
    const rgba = Array.from(png.data as Uint8Array);
    for (let i = 0; i < 24; i++)
      expect(rgba.slice(i * 4, i * 4 + 4)).toEqual([i * 10, 255 - i * 10, (i * 37) % 256, 255]);
    // anything else goes as it is
    expect(await readableByLlama(png.data as Uint8Array)).toBe(png.data);
  });

  it("fails loudly, never with an empty text, when the server answers an error", async () => {
    const { ocr } = await fakeLlama(() => ({ status: 500, json: { error: "out of memory" } }));
    const err = await ocr.recognize(png, []).catch((e) => e);
    expect(err).toBeInstanceOf(OcrFailure);
    expect((err as Error).message).toMatch(/500/);
  });

  it("knows the picture types and passes the readiness and the stop through", async () => {
    expect(imageMime(new Uint8Array([0xff, 0xd8, 0xff]))).toBe("image/jpeg");
    expect(imageMime(new Uint8Array([0x42, 0x4d]))).toBe("image/bmp");
    const { ocr, local } = await fakeLlama(() => ({ status: 200, json: {} }));
    expect(await ocr.ready()).toBe(true);
    await ocr.stop();
    expect(local.stop).toHaveBeenCalledWith("ocr");
  });
});
