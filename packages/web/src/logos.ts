// Real logos in the capability pages (decision 2026-12-02): only where the licence allows it,
// verified one by one on the official source (assets/logos/NOTICE.md). The table below is the
// whole list: an id with `licensed: true` has its logo drawn; every other id keeps our drawn icon.
export interface LogoRule {
  /** The program or service id as the pages name it. */
  id: string;
  licensed: boolean;
  /** Licensed: the file in `assets/logos/` (and the app's). */
  file?: string;
  licence?: string;
  source?: string;
}

export const LOGOS: readonly LogoRule[] = [
  {
    id: "godot",
    licensed: true,
    file: "godot.svg",
    licence: "CC BY 4.0",
    source: "https://github.com/godotengine/godot/blob/4.4/icon.svg",
  },
  { id: "pixelorama", licensed: false },
  { id: "blender", licensed: false },
  { id: "libreoffice", licensed: false },
  { id: "ffmpeg", licensed: false },
  { id: "scribus", licensed: false },
  { id: "krita", licensed: false },
  { id: "inkscape", licensed: false },
  { id: "gimp", licensed: false },
  { id: "fal", licensed: false },
  { id: "meshy", licensed: false },
  { id: "tripo", licensed: false },
  { id: "openai", licensed: false },
  { id: "elevenlabs", licensed: false },
];

export const hasLicensedLogo = (id: string): boolean =>
  LOGOS.some((l) => l.id === id && l.licensed);
