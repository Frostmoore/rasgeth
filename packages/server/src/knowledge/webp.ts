// WebP pictures for the document reader (3.14.0): llama.cpp's image loader (stb_image) reads PNG, JPEG, BMP and PNM
// but not WebP, so a WebP page is decoded here (libwebp built for WebAssembly, @jsquash/webp, Apache 2.0) and handed to
// the model as a PNG. Tesseract reads WebP itself and does not need this.

import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { pngOf } from "./extract.js";

/** A WebP file starts with «RIFF», four bytes of length, then «WEBP». */
export function isWebp(b: Uint8Array): boolean {
  return (
    b.length >= 12 &&
    Buffer.from(b.subarray(0, 4)).toString("latin1") === "RIFF" &&
    Buffer.from(b.subarray(8, 12)).toString("latin1") === "WEBP"
  );
}

type Decode = (
  data: ArrayBuffer,
) => Promise<{ width: number; height: number; data: Uint8ClampedArray }>;
let decoder: Promise<Decode> | undefined;

/** The decoder, loaded once: its WebAssembly is read from the package's own folder (no network). */
function webpDecoder(): Promise<Decode> {
  decoder ??= (async () => {
    // The codec builds its result with `new ImageData(...)`, which Node does not have.
    (globalThis as { ImageData?: unknown }).ImageData ??= class {
      constructor(
        readonly data: Uint8ClampedArray,
        readonly width: number,
        readonly height: number,
      ) {}
    };
    const require = createRequire(import.meta.url);
    const entry = require.resolve("@jsquash/webp/decode.js");
    const mod = (await import(pathToFileURL(entry).href)) as {
      init: (m: unknown) => Promise<void>;
      default: Decode;
    };
    const wasm = await readFile(entry.replace(/decode\.js$/, "codec/dec/webp_dec.wasm"));
    const { WebAssembly: wa } = globalThis as unknown as {
      WebAssembly: { compile(bytes: Uint8Array): Promise<unknown> };
    };
    await mod.init(await wa.compile(wasm));
    return mod.default;
  })();
  decoder.catch(() => {
    decoder = undefined;
  });
  return decoder;
}

/** The picture as a PNG when it is a WebP, as it is otherwise. A WebP that does not decode throws. */
export async function readableByLlama(image: Uint8Array): Promise<Uint8Array> {
  if (!isWebp(image)) return image;
  const decode = await webpDecoder();
  const copy = image.buffer.slice(
    image.byteOffset,
    image.byteOffset + image.byteLength,
  ) as ArrayBuffer;
  const px = await decode(copy);
  return pngOf({ width: px.width, height: px.height, kind: 3, data: px.data });
}
