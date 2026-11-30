import { signal } from "@preact/signals";

/**
 * The text size (3.14.2), chosen in Settings > General and in the simple interface's settings: four
 * steps that scale every size in the page through `--text-scale` on `:root` (styles.css: `html`'s
 * font size for rem, `calc(Npx * var(--text-scale))` for the px sizes). Kept per device like the
 * accent and theme (`rg.textSize`); mirrored in the app's `RgTextSize`.
 */
export const TEXT_SIZES = ["small", "normal", "large", "xlarge"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

export const TEXT_SCALE: Record<TextSize, number> = {
  small: 0.9,
  normal: 1,
  large: 1.15,
  xlarge: 1.3,
};

export function isTextSize(v: unknown): v is TextSize {
  return typeof v === "string" && (TEXT_SIZES as readonly string[]).includes(v);
}

const saved = typeof localStorage !== "undefined" ? localStorage.getItem("rg.textSize") : null;
export const textSize = signal<TextSize>(isTextSize(saved) ? saved : "normal");

export function applyTextSize(): void {
  const root = document.documentElement;
  // Normal is `:root`'s own (the variable's fallback of 1): no property, nothing to override.
  if (textSize.value === "normal") root.style.removeProperty("--text-scale");
  else root.style.setProperty("--text-scale", String(TEXT_SCALE[textSize.value]));
}

export function setTextSize(s: TextSize): void {
  textSize.value = s;
  localStorage.setItem("rg.textSize", s);
  applyTextSize();
}
