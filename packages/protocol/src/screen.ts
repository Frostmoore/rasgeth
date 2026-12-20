// The screen of a computer or phone that an app node offers (3.19, phase 0): looking at it and
// driving its mouse and keyboard (or, on a phone, its gestures). Like `DeviceInput` (emulators.ts)
// the coordinates are fractions of the screen (0 to 1), so they do not depend on its resolution.
import { z } from "zod";

const frac = z.number().min(0).max(1);
const point = z.object({ x: frac, y: frac });

/** Keys that are held while another key is pressed. */
export const SCREEN_MODIFIERS = ["ctrl", "alt", "shift", "meta"] as const;
export type ScreenModifier = (typeof SCREEN_MODIFIERS)[number];

/** A phone's global keys, besides the keys of a keyboard (`Enter`, `Tab`, `a`, `F5`…). */
export const SCREEN_GLOBAL_KEYS = ["back", "home", "recents"] as const;

/** One thing done with the mouse and keyboard of a screen (or a phone's gestures). */
export const ScreenInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("move"), x: frac, y: frac }),
  z.object({
    kind: z.literal("click"),
    x: frac,
    y: frac,
    button: z.enum(["left", "right", "middle"]).default("left"),
    double: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("drag"), from: point, to: point }),
  z.object({
    kind: z.literal("scroll"),
    x: frac.optional(),
    y: frac.optional(),
    /** Wheel steps: positive dx right, positive dy down. */
    dx: z.number().int().min(-100).max(100).default(0),
    dy: z.number().int().min(-100).max(100).default(0),
  }),
  z.object({ kind: z.literal("type"), text: z.string().min(1).max(4000) }),
  z.object({
    kind: z.literal("key"),
    /** A key's name (`Enter`, `Escape`, `a`, `F5`) or a phone's `back`, `home`, `recents`. */
    key: z.string().trim().min(1).max(40),
    modifiers: z.array(z.enum(SCREEN_MODIFIERS)).max(4).default([]),
  }),
]);
export type ScreenInput = z.infer<typeof ScreenInput>;

/** The body of the `screen` operation of the node protocol. */
export const ScreenOpBody = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("look"),
    maxWidth: z.number().int().min(160).max(4096).optional(),
    agent: z.string().max(80).optional(),
  }),
  // `agent`: who asks, named on the app's «<agent> is using the computer» banner (p3.19.0).
  z.object({
    action: z.literal("input"),
    input: ScreenInput,
    agent: z.string().max(80).optional(),
  }),
]);
export type ScreenOpBody = z.infer<typeof ScreenOpBody>;

/** What `look` answers: a JPEG and the screen's real size in pixels. */
export const ScreenLook = z.object({
  jpegBase64: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type ScreenLook = z.infer<typeof ScreenLook>;
