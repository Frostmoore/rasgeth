// The services' own logos (2026-11-07, the person: «i vari servizi devono avere le loro vere
// icone»), from simple-icons (CC0 for the SVG data; each logo is still its owner's trademark).
// Checked one by one against the owners' brand guidelines on 2026-12-11: see
// src/assets/logos/NOTICE.md, which has a row for every brand (test/brands.test.ts). Three kinds:
// official colour (the guidelines allow it), monochrome only (allowed in black or white, or the
// guidelines could not be read: the safe option), and removed (permission needed or logo not for
// third parties: the generic drawn icon stays, as for OpenAI, Slack, Microsoft). Nothing is
// loaded from outside; only the icons named here are bundled.
import type { JSX } from "preact";
import {
  type SimpleIcon,
  siAirtable,
  siAnthropic,
  siAsana,
  siAtlassian,
  siBinance,
  siBitwarden,
  siBrave,
  siClaude,
  siClickup,
  siCoinbase,
  siDeepseek,
  siDiscord,
  siDropbox,
  siGithub,
  siGitlab,
  siHomeassistant,
  siHuggingface,
  siIntercom,
  siLinear,
  siMatrix,
  siMistralai,
  siN26,
  siNeon,
  siNetflix,
  siNotion,
  siOllama,
  siOpenrouter,
  siPaypal,
  siPerplexity,
  siPostgresql,
  siProtonmail,
  siRevolut,
  siSearxng,
  siSentry,
  siSignal,
  siSpotify,
  siSquare,
  siStripe,
  siSupabase,
  siTelegram,
  siTodoist,
  siTrello,
  siWise,
  siX,
  siZapier,
} from "simple-icons";

/** Brands whose guidelines allow the official colour; every other logo is monochrome only. */
const COLOUR_OK = new Set(["asana", "discord", "huggingface", "neon", "postgresql"]);

/** Brands taken out because their owners require permission (see NOTICE.md); kept for the notice test. */
export const REMOVED_BRANDS: readonly string[] = [
  "apple",
  "icloud",
  "imessage",
  "google",
  "gmail",
  "googlecalendar",
  "googledrive",
  "googlemaps",
  "googlegemini",
  "facebook",
  "instagram",
  "whatsapp",
  "cloudflare",
  "hubspot",
  "shopify",
  "wordpress",
];

/** Our ids (catalog entries, chat platforms, model and search providers) to their logos. */
const BRANDS: Record<string, SimpleIcon> = {
  // the extensions' catalog
  airtable: siAirtable,
  asana: siAsana,
  atlassian: siAtlassian,
  clickup: siClickup,
  dropbox: siDropbox,
  github: siGithub,
  gitlab: siGitlab,
  "home-assistant": siHomeassistant,
  "hugging-face": siHuggingface,
  intercom: siIntercom,
  linear: siLinear,
  neon: siNeon,
  notion: siNotion,
  paypal: siPaypal,
  perplexity: siPerplexity,
  postgres: siPostgresql,
  sentry: siSentry,
  square: siSquare,
  stripe: siStripe,
  supabase: siSupabase,
  todoist: siTodoist,
  trello: siTrello,
  zapier: siZapier,
  // chats on other apps
  telegram: siTelegram,
  discord: siDiscord,
  signal: siSignal,
  matrix: siMatrix,
  // model providers and ways to connect a model
  anthropic: siAnthropic,
  claude: siClaude,
  mistral: siMistralai,
  deepseek: siDeepseek,
  openrouter: siOpenrouter,
  ollama: siOllama,
  huggingface: siHuggingface,
  // web search
  searxng: siSearxng,
  brave: siBrave,
  // the keychain's services (G33.4)
  binance: siBinance,
  bitwarden: siBitwarden,
  coinbase: siCoinbase,
  n26: siN26,
  netflix: siNetflix,
  proton: siProtonmail,
  revolut: siRevolut,
  spotify: siSpotify,
  wise: siWise,
  x: siX,
};

/** A service's name or address to one of the logos above ("Revolut Business" → revolut). */
export function brandFor(service: string, url = ""): string | undefined {
  const words = `${service} ${url}`.toLowerCase();
  return Object.keys(BRANDS).find((id) =>
    id.length <= 2
      ? new RegExp(`(^|[\\s./])${id}(\\.com)?($|[\\s/])`).test(words)
      : words.includes(id),
  );
}

export type Rgb = [number, number, number];
const rgb = (hex: string): Rgb =>
  [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const lum = ([r, g, b]: Rgb) => {
  const c = (v: number) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
};
const contrast = (a: Rgb, b: Rgb) => {
  const [x, y] = [lum(a), lum(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const hex = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
/**
 * The fill of a logo on a panel: the official colour when the guidelines allow it and it stands
 * 3:1 against the panel (WCAG, graphics), otherwise plain monochrome, `mono` (white on dark, black
 * on light). Never a tint in between: owners allow only their colour or black/white.
 */
export function brandFill(brand: string, bg: Rgb, mono: Rgb, colourOk: boolean): string {
  const c = rgb(brand);
  return colourOk && contrast(c, bg) >= 3 ? hex(c) : hex(mono);
}
// The panels' colours of the two themes (styles.css: --panel-2, where icons sit on tiles).
export const LIGHT_BG: Rgb = [238, 240, 244];
export const DARK_BG: Rgb = [37, 41, 50];
const fills = new Map<string, { light: string; dark: string }>();
const fillOf = (i: SimpleIcon) => {
  let f = fills.get(i.slug);
  if (!f) {
    f = {
      light: brandFill(i.hex, LIGHT_BG, [0, 0, 0], COLOUR_OK.has(i.slug)),
      dark: brandFill(i.hex, DARK_BG, [255, 255, 255], COLOUR_OK.has(i.slug)),
    };
    fills.set(i.slug, f);
  }
  return f;
};

/** The simple-icons slugs of the logos shown (one per brand). */
export const brandSlugs = (): string[] =>
  [...new Set(Object.values(BRANDS).map((i) => i.slug))].sort();

/** Whether a logo may show in its official colour (otherwise monochrome). */
export const brandInColour = (slug: string): boolean => COLOUR_OK.has(slug);

export const hasBrand = (id: string): boolean => id in BRANDS;

/** The service's logo, or nothing when there is none. */
export function BrandIcon({ id, size = 22 }: { id: string; size?: number }): JSX.Element | null {
  const i = BRANDS[id];
  if (!i) return null;
  const f = fillOf(i);
  return (
    <svg
      class="brand-ico"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      style={{ "--b-l": f.light, "--b-d": f.dark }}
    >
      <path d={i.path} />
    </svg>
  );
}

/** The logo when there is one, otherwise the drawn icon given. */
export const brandOr = (id: string, fallback: JSX.Element, size?: number): JSX.Element =>
  hasBrand(id) ? <BrandIcon id={id} {...(size !== undefined && { size })} /> : fallback;
