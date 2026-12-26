import { z } from "zod";

/** A picture the user attached (base64, already resized by the client). */
export const ImagePart = z.object({
  type: z.literal("image"),
  mediaType: z.enum(["image/jpeg", "image/png", "image/gif", "image/webp"]),
  data: z.string(),
  name: z.string().optional(),
  /**
   * A picture left out of what a follower is sent (p3.15.15): `data` is empty and `ref`
   * (`<seq>/<index>`) names it for `GET /api/sessions/:id/images/:seq/:index`. The log itself
   * always keeps the real bytes.
   */
  ref: z.string().optional(),
  /** The size of the picture's base64 text, set together with `ref`. */
  bytes: z.number().int().optional(),
});
export type ImagePart = z.infer<typeof ImagePart>;

/**
 * A picture as the event log keeps it (p3.20.7): the bytes live in the owner's blob store
 * (`rg_blobs`, content-addressed) and the event holds only this reference. `ref` (`<seq>/<index>`)
 * is written with it, so every client draws it through `GET /api/sessions/:id/images/:ref` exactly as
 * it draws a picture a follower was sent without data. Events written before keep `data` forever.
 */
export const BlobImagePart = z.object({
  type: z.literal("image"),
  mediaType: z.enum(["image/jpeg", "image/png", "image/gif", "image/webp"]),
  /** `sha256:<hex>` of the picture's bytes. */
  blob: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  /** The picture's size in bytes. */
  size: z.number().int(),
  name: z.string().optional(),
  ref: z.string().optional(),
});
export type BlobImagePart = z.infer<typeof BlobImagePart>;

/** A picture in a stored event: with its bytes (the old form) or by reference (the new one). */
export const StoredImagePart = z.union([ImagePart, BlobImagePart]);
export type StoredImagePart = z.infer<typeof StoredImagePart>;

export const UserPart = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  ImagePart,
  z.object({
    type: z.literal("tool_result"),
    callId: z.string(),
    content: z.string(),
    isError: z.boolean().optional(),
    /** Deferred tools this result surfaces by name (3.9.4): see `tool.result`'s `refs`. */
    refs: z.array(z.string()).optional(),
  }),
]);
export type UserPart = z.infer<typeof UserPart>;

export const AssistantPart = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({ type: z.literal("thinking"), text: z.string() }),
  z.object({
    type: z.literal("tool_call"),
    callId: z.string(),
    name: z.string(),
    /** Parsed arguments, or `undefined` when the model produced invalid JSON. */
    input: z.unknown(),
    /** The raw argument string as produced by the model. */
    rawInput: z.string(),
  }),
]);
export type AssistantPart = z.infer<typeof AssistantPart>;

/**
 * Provider-native content of an assistant turn. Replayed verbatim to the same provider
 * (some providers bind thinking blocks to the model that produced them); other providers
 * rebuild the turn from the neutral parts.
 */
export const NativeContent = z.object({
  provider: z.string(),
  model: z.string(),
  content: z.unknown(),
});
export type NativeContent = z.infer<typeof NativeContent>;

export const StopReason = z.enum([
  "end_turn",
  "tool_use",
  "max_tokens",
  "refusal",
  "pause",
  "aborted",
  "other",
]);
export type StopReason = z.infer<typeof StopReason>;

export const ChatMessage = z.discriminatedUnion("role", [
  z.object({ role: z.literal("user"), parts: z.array(UserPart) }),
  z.object({
    role: z.literal("assistant"),
    parts: z.array(AssistantPart),
    native: NativeContent.optional(),
  }),
]);
export type ChatMessage = z.infer<typeof ChatMessage>;
