import type { ChatMessage, ImagePart, UserPart } from "@redgiant/protocol";

/**
 * Pictures out of memory (p3.20.9). A conversation's history keeps a picture only as a reference
 * (its bytes sit in the blob store, `rg_blobs`); the bytes come back right before each model
 * request, through a bounded cache, so the request is byte for byte what it was with the bytes in
 * the history. The log itself is never touched.
 *
 * In memory a picture without its bytes is an `ImagePart` with empty `data` and a hidden
 * (symbol) key naming its blob: it never reaches JSON, a provider or the wire.
 */

export const IMAGE_BLOB: unique symbol = Symbol("redgiant.imageBlob");

export interface BlobRef {
  ownerId: string;
  blob: string;
}

type Light = ImagePart & { [IMAGE_BLOB]?: BlobRef };

/** The blob store as the history needs it (`EventStore` has all of it). */
export interface ImageSource {
  blob(ownerId: string, blob: string): Promise<{ bytes: Buffer } | undefined>;
  putImage(ownerId: string, mediaType: string, data: string): Promise<string | undefined>;
}

/** A picture without its bytes, naming where they are. Key order is the picture's own. */
export function lightImage(
  im: { type: "image"; mediaType: ImagePart["mediaType"]; name?: string | undefined },
  ref: BlobRef,
): ImagePart {
  const part: Light = {
    type: "image",
    mediaType: im.mediaType,
    data: "",
    ...(im.name !== undefined && { name: im.name }),
  };
  part[IMAGE_BLOB] = ref;
  return part;
}

export const blobOf = (p: UserPart): BlobRef | undefined =>
  p.type === "image" ? (p as Light)[IMAGE_BLOB] : undefined;

/** Pictures' bytes kept for the next requests: bounded (default 256 MB), least recently used out. */
export class ImageBytesCache {
  private map = new Map<string, Buffer>();
  private used = 0;
  constructor(public maxBytes: number) {}

  private key = (r: BlobRef) => `${r.ownerId}\u0000${r.blob}`;

  get(r: BlobRef): Buffer | undefined {
    const k = this.key(r);
    const b = this.map.get(k);
    if (b) {
      this.map.delete(k);
      this.map.set(k, b);
    }
    return b;
  }

  set(r: BlobRef, bytes: Buffer): void {
    const k = this.key(r);
    const old = this.map.get(k);
    if (old) {
      this.used -= old.length;
      this.map.delete(k);
    }
    if (bytes.length > this.maxBytes) return;
    this.map.set(k, bytes);
    this.used += bytes.length;
    for (const [key, v] of this.map) {
      if (this.used <= this.maxBytes) break;
      this.map.delete(key);
      this.used -= v.length;
    }
  }

  get size(): number {
    return this.used;
  }

  clear(): void {
    this.map.clear();
    this.used = 0;
  }
}

const envMb = Number(process.env.REDGIANT_IMAGE_CACHE_MB);
/** The process-wide cache of picture bytes (`REDGIANT_IMAGE_CACHE_MB`, default 256). */
export const imageCache = new ImageBytesCache(
  (Number.isFinite(envMb) && envMb > 0 ? envMb : 256) * 1024 * 1024,
);

const gone = (): UserPart => ({ type: "text", text: "[a picture that is no longer available]" });

/**
 * Moves the bytes of every picture still inline in the history to the blob store and keeps only
 * the reference (one that would not round-trip stays inline). Returns how many it moved.
 */
export async function lightenHistory(
  source: ImageSource,
  ownerId: string,
  history: { message: ChatMessage }[],
  cache: ImageBytesCache = imageCache,
): Promise<number> {
  let moved = 0;
  for (const h of history) {
    const m = h.message;
    if (m.role !== "user") continue;
    if (!m.parts.some((p) => p.type === "image" && p.data.length > 0 && !blobOf(p))) continue;
    const parts: UserPart[] = [];
    for (const p of m.parts) {
      if (p.type !== "image" || p.data.length === 0 || blobOf(p)) {
        parts.push(p);
        continue;
      }
      let blob: string | undefined;
      try {
        blob = await source.putImage(ownerId, p.mediaType, p.data);
      } catch {
        blob = undefined; // the store failed: the picture stays where it is
      }
      if (!blob) {
        parts.push(p);
        continue;
      }
      const ref = { ownerId, blob };
      cache.set(ref, Buffer.from(p.data, "base64"));
      parts.push(lightImage(p, ref));
      moved++;
    }
    h.message = { ...m, parts };
  }
  return moved;
}

/** The messages with every light picture's bytes put back (the request's form). */
export async function hydrateMessages(
  source: ImageSource,
  messages: readonly ChatMessage[],
  cache: ImageBytesCache = imageCache,
): Promise<ChatMessage[]> {
  const out: ChatMessage[] = [];
  for (const m of messages) {
    if (m.role !== "user" || !m.parts.some((p) => blobOf(p))) {
      out.push(m);
      continue;
    }
    const parts: UserPart[] = [];
    for (const p of m.parts) {
      const ref = blobOf(p);
      if (!ref || p.type !== "image") {
        parts.push(p);
        continue;
      }
      let bytes = cache.get(ref);
      if (!bytes) {
        bytes = (await source.blob(ref.ownerId, ref.blob))?.bytes;
        if (bytes) cache.set(ref, bytes);
      }
      if (!bytes) {
        parts.push(gone());
        continue;
      }
      // `data` keeps its place among the keys; the hidden reference does not travel.
      const full = { ...p, data: bytes.toString("base64") } as Light;
      delete full[IMAGE_BLOB];
      parts.push(full);
    }
    out.push({ ...m, parts });
  }
  return out;
}
