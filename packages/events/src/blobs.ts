import { createHash } from "node:crypto";
import type { ImagePart } from "@redgiant/protocol";
import type { SqlClient } from "./sql.js";

/**
 * Pictures out of the log (p3.20.7). An event that carries a picture's bytes (`images[].data`)
 * is written with a reference instead (`{ type: "image", mediaType, blob: "sha256:<hex>", size,
 * ref }`); the bytes sit in `rg_blobs`, content-addressed and per owner, in the same database
 * (so a database backup holds them). Events written before keep `data` for good: both forms are
 * valid, and `inlineImages` turns a reference back into the same bytes for whatever needs them.
 */

const PREFIX = "sha256:";

type Json = Record<string, unknown>;

const isJson = (v: unknown): v is Json => v !== null && typeof v === "object" && !Array.isArray(v);

/** The `images` list of a payload, when it has one. */
function imagesList(payload: unknown): unknown[] | undefined {
  return isJson(payload) && Array.isArray(payload.images) ? payload.images : undefined;
}

const hasData = (im: unknown): im is Json & { data: string } =>
  isJson(im) && im.type === "image" && typeof im.data === "string" && im.data.length > 0;

const hasBlob = (im: unknown): im is Json & { blob: string } =>
  isJson(im) &&
  im.type === "image" &&
  typeof im.blob === "string" &&
  im.blob.startsWith(PREFIX) &&
  !(typeof im.data === "string" && im.data.length > 0);

/** True when the payload carries a picture's bytes (a candidate for the blob store). */
export function carriesImageBytes(payload: unknown): boolean {
  return imagesList(payload)?.some(hasData) ?? false;
}

/** True when the payload holds a reference to a stored picture. */
export function carriesImageBlob(payload: unknown): boolean {
  return imagesList(payload)?.some(hasBlob) ?? false;
}

export function blobHash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Writes one picture (once: the same bytes of the same owner are one row). Returns its reference. */
export async function putBlob(
  db: SqlClient,
  ownerId: string,
  mediaType: string,
  bytes: Buffer,
): Promise<string> {
  const hash = blobHash(bytes);
  await db.query(
    `INSERT INTO rg_blobs (owner_id, hash, media_type, size, bytes, created_at)
     VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (owner_id, hash) DO NOTHING`,
    [ownerId, hash, mediaType, bytes.length, bytes, new Date().toISOString()],
  );
  return `${PREFIX}${hash}`;
}

/** The bytes of a stored picture, or undefined (not this owner's, or unknown). */
export async function getBlob(
  db: SqlClient,
  ownerId: string,
  blob: string,
): Promise<{ mediaType: string; bytes: Buffer } | undefined> {
  if (!blob.startsWith(PREFIX)) return undefined;
  const [row] = await db.query<{ media_type: string; bytes: Uint8Array }>(
    "SELECT media_type, bytes FROM rg_blobs WHERE owner_id = $1 AND hash = $2",
    [ownerId, blob.slice(PREFIX.length)],
  );
  return row ? { mediaType: row.media_type, bytes: Buffer.from(row.bytes) } : undefined;
}

/**
 * The payload with every picture's bytes moved to the blob store (written first). Returns the
 * payload as it is when it carries no bytes. `withRefs` adds the `ref` once the event's number
 * is known.
 */
export async function externalizeImages(
  db: SqlClient,
  ownerId: string,
  payload: unknown,
): Promise<unknown> {
  const list = imagesList(payload);
  if (!list || !list.some(hasData) || !isJson(payload)) return payload;
  const images: unknown[] = [];
  for (const im of list) {
    if (!hasData(im)) {
      images.push(im);
      continue;
    }
    const bytes = Buffer.from(im.data, "base64");
    // Base64 that would not come back letter for letter (line breaks, no padding) stays in the
    // event: the request must be byte-identical to what it was.
    if (bytes.toString("base64") !== im.data) {
      images.push(im);
      continue;
    }
    const blob = await putBlob(db, ownerId, String(im.mediaType), bytes);
    const { data: _data, ref: _ref, bytes: _bytes, ...rest } = im;
    images.push({ ...rest, blob, size: bytes.length });
  }
  return { ...payload, images };
}

/** Names every stored picture of the payload for the image route (`<seq>/<index>`). */
export function withRefs(payload: unknown, seq: number): unknown {
  const list = imagesList(payload);
  if (!list || !list.some(hasBlob) || !isJson(payload)) return payload;
  return {
    ...payload,
    images: list.map((im, i) => (hasBlob(im) ? { ...im, ref: `${seq}/${i}` } : im)),
  };
}

/**
 * The payload with every reference back to its bytes (`data`, base64), the form the model request
 * is built from: exactly the bytes that were put in. A reference whose blob is missing is left as
 * it is.
 */
export async function inlineImages(
  db: SqlClient,
  ownerId: string,
  payload: unknown,
): Promise<unknown> {
  const list = imagesList(payload);
  if (!list || !list.some(hasBlob) || !isJson(payload)) return payload;
  const images: unknown[] = [];
  for (const im of list) {
    if (!hasBlob(im)) {
      images.push(im);
      continue;
    }
    const found = await getBlob(db, ownerId, im.blob);
    if (!found) {
      images.push(im);
      continue;
    }
    // The old form's own key order: type, mediaType, data, name.
    const { type, mediaType, blob: _blob, size: _size, ref: _ref, name, ...rest } = im;
    images.push({
      type,
      mediaType,
      data: found.bytes.toString("base64"),
      ...(name !== undefined && { name }),
      ...rest,
    });
  }
  return { ...payload, images };
}

/** The pictures of an event (after `withImageBytes`) that carry their bytes, ready to send on. */
export function imagesWithBytes(payload: unknown): ImagePart[] {
  return (imagesList(payload) ?? []).filter(hasData) as unknown as ImagePart[];
}
