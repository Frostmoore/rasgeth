// The outside programs conversions need (G34.3), found on this computer or downloaded only when a
// conversion needs them, with their bar (bytes, speed, time left), like ffmpeg and Git. They are
// separate programs started with execFile (no shell), never part of RedGiant's own bundle. The
// user's rule (2026-11-07): «Niente deve perdere l'impaginazione. Se c'è da scaricare qualcosa si
// scaricherà la prima volta e via».
//   - LibreOffice (MPL-2.0): Office, Apple iWork, Visio, Publisher, CorelDRAW → OpenDocument;
//     PDF → ODG/SVG; ODG → PDF. One pinned version of The Document Foundation's "still" branch:
//     Linux .deb packages unpacked with dpkg-deb (nothing installed); Windows MSI (administrative
//     install: files only, no registry), macOS DMG (the app copied).
//   - Scribus (GPL-2.0-or-later): InDesign IDML → Scribus .sla + PDF, with its own IDML importer.
//     Linux AppImage (everything inside, even its libc: it only needs a display, Xvfb on a
//     server, and one font); Windows NSIS installer, unpacked by 7-Zip (LGPL, 1.9 MB, itself
//     unpacked from its MSI) without installing; macOS DMG.
//   - Blender (GPL-2.0-or-later): 3D files the browser cannot open → glTF; renders; the agents'
//     `blender` tool. Official portable builds: Linux tar.xz, Windows zip, macOS DMG.
//   - Godot (MIT, G41.10): the game engine, standard edition (GDScript). The official builds from
//     Godot's GitHub releases (zip with one program), checked with the SHA512 of the release's
//     `SHA512-SUMS.txt` (pinned here for GODOT_VERSION; for another version, set with
//     REDGIANT_GODOT_VERSION, the list is read from the release itself). A `._sc_` file beside the
//     program makes it self-contained: its data and export templates stay in `editor_data/`.
//   - Pixelorama (MIT, G41.11): the pixel-art editor, made with Godot. The official builds from its
//     GitHub releases (Linux tar.gz, Windows zip, macOS DMG), checked with the sha256 that GitHub
//     itself publishes for each asset (the release has no checksum file; read from the release API's
//     `digest` field on 2026-12-01). Its command line exports the PNGs the Canvas shows. Aseprite
//     (proprietary EULA) is never downloaded, only used if it is already on the computer.
//   - Ghostscript (AGPL-3.0): EPS, PostScript and old Illustrator files → PDF. Used only when it
//     is already on the computer: its builds are installers (Windows, admin rights) or a snap
//     (Linux), and it is AGPL, so RedGiant tells the person how to install it instead.
//   - ffmpeg (GPL/LGPL build): media, see ffmpeg.ts.
// Every download is checked against a sha256 pinned in this file (2026-11-29): a file that does not
// match is deleted and the download fails; it is never used. Update the pins from docs/MAINTENANCE.md.
// Closed desktop apps (Affinity, InDesign) are never downloaded: RedGiant only finds them, to
// offer «Open in…» when no free program can read their files.

import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { chmod, mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { delimiter, dirname, join, posix, relative, win32 } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { agentEnv, shareProgramDir } from "@redgiant/tools";
import { ensureFfmpeg, ensureFfprobe, ffmpegBuild, findFfmpeg } from "./ffmpeg.js";
import { JobFailure, type JobHandle, type Jobs } from "./jobs.js";
import { installOfficeLaunchers } from "./lo-agents.js";

export type ProgramId =
  | "libreoffice"
  | "scribus"
  | "blender"
  | "godot"
  | "pixelorama"
  | "ghostscript"
  | "ffmpeg";

/** Programs RedGiant downloads and unpacks by itself (each in `<data>/tools/<id>`). */
export type Downloadable = "libreoffice" | "scribus" | "blender" | "godot" | "pixelorama";
const DOWNLOADABLE: ProgramId[] = ["libreoffice", "scribus", "blender", "godot", "pixelorama"];

export interface RunResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

/** Starts a program without a shell (tests pass a fake that records the arguments). */
export type Runner = (
  file: string,
  args: string[],
  o: {
    cwd?: string;
    timeoutMs: number;
    signal?: AbortSignal | undefined;
    /** Added to the agents' environment (never the server's secrets). */
    env?: Record<string, string>;
  },
) => Promise<RunResult>;

/** The real runner: execFile, the agents' environment (never the server's secrets). */
export const execRunner: Runner = (file, args, o) =>
  new Promise((done) => {
    execFile(
      file,
      args,
      {
        ...(o.cwd && { cwd: o.cwd }),
        timeout: o.timeoutMs,
        ...(o.signal && { signal: o.signal }),
        env: { ...agentEnv(), ...o.env },
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
      },
      (err, stdout, stderr) => {
        const code = err ? (typeof err.code === "number" ? err.code : null) : 0;
        done({
          stdout: String(stdout),
          stderr: String(stderr || (err && code === null ? err.message : "")),
          exitCode: code,
        });
      },
    );
  });

/** What the person reads about each program (the rapport's and the docs' table too). */
export const PROGRAMS: Record<
  ProgramId,
  { name: string; license: string; size: string; install: Record<string, string> }
> = {
  libreoffice: {
    name: "LibreOffice",
    license: "MPL-2.0",
    size: "about 290-380 MB (downloaded once, only when needed)",
    install: {
      win32: "it downloads by itself; or install LibreOffice from libreoffice.org",
      darwin: "it downloads by itself; or install LibreOffice from libreoffice.org",
      linux: "it downloads by itself (x86-64); or: sudo apt install libreoffice-core-nogui",
    },
  },
  scribus: {
    name: "Scribus",
    license: "GPL-2.0-or-later",
    size: "about 125-185 MB (downloaded once, only when needed)",
    install: {
      win32: "it downloads by itself; or install Scribus from scribus.net",
      darwin: "it downloads by itself; or install Scribus from scribus.net",
      linux:
        "it downloads by itself (x86-64; on a server it needs a display: sudo apt install xvfb xauth fonts-dejavu-core); or: sudo apt install scribus",
    },
  },
  blender: {
    name: "Blender",
    license: "GPL-2.0-or-later",
    size: "about 275-410 MB (downloaded once, only when needed)",
    install: {
      win32: "it downloads by itself; or install Blender from blender.org",
      darwin: "it downloads by itself; or install Blender from blender.org",
      linux: "it downloads by itself (x86-64); or install Blender from blender.org",
    },
  },
  godot: {
    name: "Godot",
    license: "MIT",
    size: "about 78-170 MB (downloaded once, only when needed); the export templates, 1.3 GB, only at the first export, asking first",
    install: {
      win32: "it downloads by itself; or install Godot from godotengine.org",
      darwin: "it downloads by itself; or install Godot from godotengine.org",
      linux: "it downloads by itself (x86-64, arm64); or install Godot from godotengine.org",
    },
  },
  pixelorama: {
    name: "Pixelorama",
    license: "MIT",
    size: "about 30-75 MB (downloaded once, only when needed)",
    install: {
      win32:
        "it downloads by itself; or install Pixelorama from orama-interactive.itch.io/pixelorama",
      darwin:
        "it downloads by itself; or install Pixelorama from orama-interactive.itch.io/pixelorama",
      linux:
        "it downloads by itself (x86-64, arm64); or install Pixelorama from orama-interactive.itch.io/pixelorama",
    },
  },
  ghostscript: {
    name: "Ghostscript",
    license: "AGPL-3.0",
    size: "about 20-65 MB",
    install: {
      win32: "winget install ArtifexSoftware.GhostScript (or the installer from ghostscript.com)",
      darwin: "brew install ghostscript",
      linux: "sudo apt install ghostscript (or your distribution's package)",
    },
  },
  ffmpeg: {
    name: "ffmpeg",
    license: "GPL-3.0 (static build, with ffprobe)",
    size: "about 60-200 MB",
    install: {
      win32: "it downloads by itself",
      darwin: "it downloads by itself",
      linux: "it downloads by itself",
    },
  },
};

const isWin = (p: string) => p === "win32";

export const programDir = (dataDir: string, id: Downloadable) => join(dataDir, "tools", id);
export const libreOfficeDir = (dataDir: string) => programDir(dataDir, "libreoffice");

/** Where our own download keeps the path of its program (relative to its folder). */
const MARK: Record<Downloadable, string> = {
  libreoffice: "soffice.path",
  scribus: "scribus.path",
  blender: "blender.path",
  godot: "godot.path",
  pixelorama: "pixelorama.path",
};

const listDir = (d: string) => {
  try {
    return readdirSync(d);
  } catch {
    return [];
  }
};

/** Where people install each program: names on the PATH and the usual folders. */
function usualPlaces(
  id: Downloadable,
  env: NodeJS.ProcessEnv,
  platform: string,
  list: (dir: string) => string[],
): { names: string[]; usual: string[] } {
  const pf = [
    env.ProgramFiles ?? env.PROGRAMFILES ?? "C:\\Program Files",
    env["ProgramFiles(x86)"] ?? "",
  ].filter(Boolean);
  // C:\Program Files\<prefix><version>\<exe>, the newest first.
  const versioned = (prefix: string, exe: string[]) =>
    pf.flatMap((root) =>
      list(root)
        .filter((n) => n.startsWith(prefix))
        .sort()
        .reverse()
        .flatMap((n) => exe.map((e) => win32.join(root, n, e))),
    );
  if (id === "libreoffice")
    return {
      names: isWin(platform) ? ["soffice.com", "soffice.exe"] : ["soffice", "libreoffice"],
      usual: isWin(platform)
        ? pf.flatMap((d) => [
            win32.join(d, "LibreOffice", "program", "soffice.com"),
            win32.join(d, "LibreOffice", "program", "soffice.exe"),
          ])
        : platform === "darwin"
          ? ["/Applications/LibreOffice.app/Contents/MacOS/soffice"]
          : [
              "/usr/bin/soffice",
              "/usr/lib/libreoffice/program/soffice",
              "/opt/libreoffice/program/soffice",
            ],
    };
  if (id === "scribus")
    return {
      names: isWin(platform) ? ["Scribus.exe"] : ["scribus", "scribus-ng"],
      usual: isWin(platform)
        ? versioned("Scribus", ["Scribus.exe"])
        : platform === "darwin"
          ? ["/Applications/Scribus.app/Contents/MacOS/Scribus"]
          : ["/usr/bin/scribus", "/usr/local/bin/scribus"],
    };
  if (id === "godot")
    return {
      names: isWin(platform) ? ["godot.exe"] : ["godot", "godot4"],
      usual: isWin(platform)
        ? pf.flatMap((root) =>
            list(win32.join(root, "Godot"))
              .sort()
              .reverse()
              .map((n) => win32.join(root, "Godot", n)),
          )
        : platform === "darwin"
          ? ["/Applications/Godot.app/Contents/MacOS/Godot"]
          : ["/usr/bin/godot", "/usr/local/bin/godot", "/snap/bin/godot"],
    };
  if (id === "pixelorama")
    return {
      names: isWin(platform) ? ["Pixelorama.exe"] : ["pixelorama", "Pixelorama"],
      usual: isWin(platform)
        ? versioned("Pixelorama", ["Pixelorama.exe"])
        : platform === "darwin"
          ? ["/Applications/Pixelorama.app/Contents/MacOS/Pixelorama"]
          : ["/usr/bin/pixelorama", "/usr/local/bin/pixelorama", "/opt/Pixelorama/Pixelorama"],
    };
  return {
    names: isWin(platform) ? ["blender.exe"] : ["blender"],
    usual: isWin(platform)
      ? pf.flatMap((root) =>
          list(win32.join(root, "Blender Foundation"))
            .sort()
            .reverse()
            .map((n) => win32.join(root, "Blender Foundation", n, "blender.exe")),
        )
      : platform === "darwin"
        ? ["/Applications/Blender.app/Contents/MacOS/Blender"]
        : ["/usr/bin/blender", "/snap/bin/blender", "/usr/local/bin/blender"],
  };
}

const ENV_NAME: Record<Downloadable, string> = {
  libreoffice: "REDGIANT_LIBREOFFICE",
  scribus: "REDGIANT_SCRIBUS",
  blender: "REDGIANT_BLENDER",
  godot: "REDGIANT_GODOT",
  pixelorama: "REDGIANT_PIXELORAMA",
};

/** A program: its REDGIANT_* variable, our download, the PATH, then the usual install folders. */
export function findProgram(
  id: Downloadable,
  dataDir: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
  exists: (p: string) => boolean = existsSync,
  list: (dir: string) => string[] = listDir,
): string | undefined {
  const own = env[ENV_NAME[id]];
  if (own && exists(own)) return own;
  const dir = programDir(dataDir, id);
  const mark = join(dir, MARK[id]);
  if (exists(mark)) {
    const p = join(dir, readFileSync(mark, "utf8").trim());
    if (exists(p)) return p;
  }
  const { names, usual } = usualPlaces(id, env, platform, list);
  const path = env.PATH ?? env.Path ?? "";
  for (const d of path.split(delimiter))
    for (const n of names) {
      const p = d && join(d, n);
      if (p && exists(p)) return p;
    }
  return usual.find((p) => exists(p));
}

/** soffice: REDGIANT_LIBREOFFICE, our download, the PATH, then the usual install folders. */
export const findLibreOffice = (
  dataDir: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
  exists: (p: string) => boolean = existsSync,
) => findProgram("libreoffice", dataDir, env, platform, exists);

/** gs: REDGIANT_GHOSTSCRIPT, the PATH, then the usual install folders. Never downloaded. */
export function findGhostscript(
  env: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
  exists: (p: string) => boolean = existsSync,
  list: (dir: string) => string[] = listDir,
): string | undefined {
  const own = env.REDGIANT_GHOSTSCRIPT;
  if (own && exists(own)) return own;
  const path = env.PATH ?? env.Path ?? "";
  const names = isWin(platform) ? ["gswin64c.exe", "gswin32c.exe"] : ["gs"];
  for (const d of path.split(delimiter))
    for (const n of names) {
      const p = d && join(d, n);
      if (p && exists(p)) return p;
    }
  if (isWin(platform)) {
    for (const root of [env.ProgramFiles ?? "C:\\Program Files", env["ProgramFiles(x86)"] ?? ""]) {
      if (!root) continue;
      // C:\Program Files\gs\gs10.08.0\bin\gswin64c.exe — the newest first.
      for (const v of list(win32.join(root, "gs")).sort().reverse())
        for (const n of names) {
          const p = win32.join(root, "gs", v, "bin", n);
          if (exists(p)) return p;
        }
    }
    return undefined;
  }
  return ["/opt/homebrew/bin/gs", "/usr/local/bin/gs", "/usr/bin/gs"].find((p) => exists(p));
}

/** Xvfb's wrapper, for Scribus on a Linux without a display. */
export function findXvfbRun(
  env: NodeJS.ProcessEnv = process.env,
  exists: (p: string) => boolean = existsSync,
): string | undefined {
  for (const d of (env.PATH ?? "").split(delimiter)) {
    const p = d && join(d, "xvfb-run");
    if (p && exists(p)) return p;
  }
  return ["/usr/bin/xvfb-run"].find((p) => exists(p));
}

// ---------------------------------------------------------------- What to download

export type PackageKind =
  | "appimage"
  | "debtar"
  | "targz"
  | "msi"
  | "dmg"
  | "nsis"
  | "tarxz"
  | "zip";

export interface ProgramAsset {
  url: string;
  kind: PackageKind;
  /** Checked before the file is used (a mismatch deletes it): sha256, or sha512 (Godot). */
  sha256?: string;
  sha512?: string;
  size?: number;
  /** The .app inside a DMG. */
  app?: string;
}
/** Kept for the LibreOffice tests and callers. */
export type LibreOfficeAsset = ProgramAsset;

const TDF = () =>
  process.env.REDGIANT_LIBREOFFICE_MIRROR ??
  "https://download.documentfoundation.org/libreoffice/stable";

/**
 * The LibreOffice we download: one pinned version of the "still" branch for every system (checked
 * 2026-11-29; 26.8.3 is the "fresh" one). Each file's sha256 is TDF's own `<file>.sha256`, and
 * was checked again by downloading the file once. Linux takes TDF's .deb packages (the libreitalia
 * AppImage's host failed its certificate on 2026-11-26 and floats with "still").
 */
export const LIBREOFFICE_VERSION = "26.2.7";

/** A file to download: its checksum and size are checked before anything is unpacked. */
export interface Pinned {
  /** One of the two: the hash the bytes must have (Godot publishes SHA512, the others SHA256). */
  sha256?: string;
  sha512?: string;
  size?: number;
}

const LO_FILES: Record<string, { path: string; sha256: string; size: number }> = {
  "linux x64": {
    path: `deb/x86_64/LibreOffice_${LIBREOFFICE_VERSION}_Linux_x86-64_deb.tar.gz`,
    sha256: "8cd04a88396a9230264ff784ec89cc090cbfd0960c192483ba2b80fa53939416",
    size: 218569368,
  },
  "win32 x64": {
    path: `win/x86_64/LibreOffice_${LIBREOFFICE_VERSION}_Win_x86-64.msi`,
    sha256: "480fecf759fc6393bd614fbf43753eb95a8198fc1a065d41b727e3b664cd1e59",
    size: 373121024,
  },
  "win32 arm64": {
    path: `win/aarch64/LibreOffice_${LIBREOFFICE_VERSION}_Win_aarch64.msi`,
    sha256: "2dde2f3564a0df375070395b7bf3a93c65b144100f2892eb112082ac1476cab2",
    size: 359571456,
  },
  "darwin arm64": {
    path: `mac/aarch64/LibreOffice_${LIBREOFFICE_VERSION}_MacOS_aarch64.dmg`,
    sha256: "58601808ae2b919c82dc7c4d6a26389de0e167f344ca48e5b6c9189218eb95ae",
    size: 297813809,
  },
  "darwin x64": {
    path: `mac/x86_64/LibreOffice_${LIBREOFFICE_VERSION}_MacOS_x86-64.dmg`,
    sha256: "26a830205c617cc624b2a83783ef46434a4d6c337c3a873f79c43012171f83de",
    size: 308070986,
  },
};

/** The pinned LibreOffice package for a system, if The Document Foundation builds one. */
export function libreOfficeAsset(
  platform: string = process.platform,
  arch: string = process.arch,
): ProgramAsset | undefined {
  const f = LO_FILES[`${platform} ${arch}`];
  if (!f) return undefined;
  const kind: PackageKind = platform === "linux" ? "debtar" : platform === "win32" ? "msi" : "dmg";
  return {
    url: `${TDF()}/${LIBREOFFICE_VERSION}/${f.path}`,
    kind,
    sha256: f.sha256,
    size: f.size,
    ...(kind === "dmg" && { app: "LibreOffice.app" }),
  };
}

/** Scribus's stable release (checked 2026-11-29 on SourceForge; sha256 computed by downloading each file). */
export const SCRIBUS_VERSION = "1.6.7";
const SCRIBUS = () =>
  process.env.REDGIANT_SCRIBUS_MIRROR ??
  "https://downloads.sourceforge.net/project/scribus/scribus";

const SCRIBUS_FILES: Record<
  string,
  { file: string; kind: PackageKind; sha256: string; size?: number }
> = {
  "linux x64": {
    file: `scribus-${SCRIBUS_VERSION}-linux-x86_64.AppImage`,
    kind: "appimage",
    sha256: "aa2c175b7ff6676f5e94460635d16b233da11c11ec1a37648359808684df2fc2",
    size: 133274104,
  },
  // The x64 build also runs on Windows on Arm (emulated).
  "win32 x64": {
    file: `scribus-${SCRIBUS_VERSION}-windows-x64.exe`,
    kind: "nsis",
    sha256: "e16c0d5efbbc03e48bba0ef9add204b6a4cd65e5854bab9574af81a6b7026d5c",
    size: 124740316,
  },
  "win32 arm64": {
    file: `scribus-${SCRIBUS_VERSION}-windows-x64.exe`,
    kind: "nsis",
    sha256: "e16c0d5efbbc03e48bba0ef9add204b6a4cd65e5854bab9574af81a6b7026d5c",
    size: 124740316,
  },
  "darwin arm64": {
    file: `scribus-${SCRIBUS_VERSION}-arm64.dmg`,
    kind: "dmg",
    sha256: "46729a3bdc0e432bd3cfbae508da401aeb9f7a0159a7a03f3fef1de631557ac6",
    size: 186093678,
  },
  "darwin x64": {
    file: `scribus-${SCRIBUS_VERSION}.dmg`,
    kind: "dmg",
    sha256: "b059b246abf27c7a6ca6c5c0ad16e7e2df5303a0c62447935f2f155bae73e150",
    size: 181468198,
  },
};

export function scribusAsset(
  platform: string = process.platform,
  arch: string = process.arch,
): ProgramAsset | undefined {
  const f = SCRIBUS_FILES[`${platform} ${arch}`];
  if (!f) return undefined;
  return {
    url: `${SCRIBUS()}/${SCRIBUS_VERSION}/${f.file}`,
    kind: f.kind,
    sha256: f.sha256,
    ...(f.size && { size: f.size }),
    ...(f.kind === "dmg" && { app: "Scribus.app" }),
  };
}

/**
 * Blender's builds (download.blender.org, checked 2026-11-29): 5.2.3 for Linux x64 (tar.xz,
 * 385 MB), Windows x64/arm64 (zip, 406/274 MB), macOS arm64 (DMG, 346 MB); Intel Macs stop at
 * the 4.5 LTS (4.5.15, DMG 340 MB). sha256 from blender.org's `blender-<v>.sha256` files.
 */
export const BLENDER_VERSION = "5.2.3";
export const BLENDER_INTEL_MAC = "4.5.15";
const BLENDER = () => process.env.REDGIANT_BLENDER_MIRROR ?? "https://download.blender.org/release";

const BLENDER_FILES: Record<
  string,
  { version: string; file: string; kind: PackageKind; sha256: string; size: number }
> = {
  "linux x64": {
    version: BLENDER_VERSION,
    file: "linux-x64.tar.xz",
    kind: "tarxz",
    sha256: "78486c018b4443efe5e75ab54c290ed8c15abafd249b862c2c9ce2530a918eec",
    size: 385331224,
  },
  "win32 x64": {
    version: BLENDER_VERSION,
    file: "windows-x64.zip",
    kind: "zip",
    sha256: "723f08a4401502561eb763cdeacf8745b31e5f3f154d287d3830d97cf75dc2fb",
    size: 405839452,
  },
  "win32 arm64": {
    version: BLENDER_VERSION,
    file: "windows-arm64.zip",
    kind: "zip",
    sha256: "a539e484b1200e4a2e463560eb1672b60de846850af0e867b52a08607b910698",
    size: 274053356,
  },
  "darwin arm64": {
    version: BLENDER_VERSION,
    file: "macos-arm64.dmg",
    kind: "dmg",
    sha256: "acc05374485a272342d4b323c15ac01953e7f697da2f1bad8af9c3bf087267a4",
    size: 346295881,
  },
  "darwin x64": {
    version: BLENDER_INTEL_MAC,
    file: "macos-x64.dmg",
    kind: "dmg",
    sha256: "3801a97619292a012ede0e855ee705ae872a680474845297b777254f7f21ed78",
    size: 340111721,
  },
};

export function blenderAsset(
  platform: string = process.platform,
  arch: string = process.arch,
): ProgramAsset | undefined {
  const f = BLENDER_FILES[`${platform} ${arch}`];
  if (!f) return undefined;
  const folder = `Blender${f.version.split(".").slice(0, 2).join(".")}`;
  return {
    url: `${BLENDER()}/${folder}/blender-${f.version}-${f.file}`,
    kind: f.kind,
    sha256: f.sha256,
    size: f.size,
    ...(f.kind === "dmg" && { app: "Blender.app" }),
  };
}

/**
 * Godot's standard builds (github.com/godotengine/godot/releases, checked 2026-12-01: 4.7.2-stable,
 * the latest stable, published 2026-08-18). The SHA512 of each zip is the one in the release's own
 * `SHA512-SUMS.txt`; sizes from the release's asset list. No .NET (mono) build: GDScript only.
 */
export const GODOT_VERSION = "4.7.2";
const GODOT = () =>
  process.env.REDGIANT_GODOT_MIRROR ?? "https://github.com/godotengine/godot/releases/download";

/** The version in use: REDGIANT_GODOT_VERSION ("4.6.1") when it looks like one, else the pinned. */
export const godotVersion = (env: NodeJS.ProcessEnv = process.env): string => {
  const v = env.REDGIANT_GODOT_VERSION?.trim();
  return v && /^\d+\.\d+(\.\d+)?$/.test(v) ? v : GODOT_VERSION;
};

/** The part of the zip's name that tells the system: `Godot_v<v>-stable_<part>.zip`. */
const GODOT_PARTS: Record<string, string> = {
  "linux x64": "linux.x86_64",
  "linux arm64": "linux.arm64",
  "win32 x64": "win64.exe",
  "win32 arm64": "windows_arm64.exe",
  "darwin x64": "macos.universal",
  "darwin arm64": "macos.universal",
};

/** The pinned SHA512 and size of each build of GODOT_VERSION. */
const GODOT_PINS: Record<string, { sha512: string; size: number }> = {
  "linux.x86_64": {
    sha512:
      "9aa00f7a605200940bce3027a567b782f49bd8e940dd06ae9e987bd65aee1b1467edd56ed84fcdcbdd44354bf613bdbb4e5d2913e925850368e150c59ed54c65",
    size: 77860424,
  },
  "linux.arm64": {
    sha512:
      "dd59918da086bd49bde2f5450b5e567ff8650cbde9abbd7b8f4ca1197ff8c609baa38834666d032deafb47099078d7822279e2a0e06e5665745468f26533e7e2",
    size: 77008699,
  },
  "win64.exe": {
    sha512:
      "83decd58fdf67b9d657958a1ae6bf1929c20785315a81effe245874cdc57acb709bf868e00778a96984338c1b29dafdb453c6847747694621c6ecf5da2259993",
    size: 86013866,
  },
  "windows_arm64.exe": {
    sha512:
      "683f8dd9fb087db79dfbbc52d5b2209df98218a4fef0d10d8478ec2230ae8db6032a36929677479b9f9c5a6aa0c51ee359d7e57eb5abbcb6cef4998526dec5a6",
    size: 84263370,
  },
  "macos.universal": {
    sha512:
      "38aa16e5bba2083941fc5b3e54be0089bd4cc35e32415f5b9fd9a8a6a7b9818255d44532ea8ef94b5aef56c4b407c2d634fa4f657e4ebe681ebbf59b7bac69ca",
    size: 170622178,
  },
};

/** The export templates' pinned SHA512 and size (one file for every platform, 1.28 GB). */
export const GODOT_TEMPLATES_PIN = {
  sha512:
    "ca4d71c4d7b81dfc15d1a98baa07534aa95b03fdda78a0075b06672e1648d2e5f40980c9adc28d23e1b92e732ee7bf3461997aa804af74ec2fcd7a93ccb84079",
  size: 1281349702,
};

/** Godot's tag and file names for a version ("4.7.2" → "4.7.2-stable"). */
export const godotTag = (version: string) => `${version}-stable`;
export const godotFileName = (version: string, part: string) =>
  `Godot_v${godotTag(version)}_${part}.zip`;
export const godotTemplatesName = (version: string) =>
  `Godot_v${godotTag(version)}_export_templates.tpz`;

/**
 * Reads a `SHA512-SUMS.txt` («<128 hex>  <file>» per line; a `*` before the name marks binary
 * mode): the hash of each file, in lower case. Lines that are not one are ignored.
 */
export function parseSha512Sums(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^([0-9a-fA-F]{128})\s+\*?(\S.*?)\s*$/);
    if (m) out[m[2] as string] = (m[1] as string).toLowerCase();
  }
  return out;
}

/** Godot's zip for this system and version, with the pinned hash (only for GODOT_VERSION). */
export function godotAsset(
  platform: string = process.platform,
  arch: string = process.arch,
  version: string = GODOT_VERSION,
): ProgramAsset | undefined {
  const part = GODOT_PARTS[`${platform} ${arch}`];
  if (!part) return undefined;
  const pin = version === GODOT_VERSION ? GODOT_PINS[part] : undefined;
  return {
    url: `${GODOT()}/${godotTag(version)}/${godotFileName(version, part)}`,
    kind: "zip",
    ...(pin && { sha512: pin.sha512, size: pin.size }),
  };
}

/**
 * The asset with a hash to check: the pinned one, or (another version, REDGIANT_GODOT_VERSION)
 * the hash in that release's own `SHA512-SUMS.txt`. Without a hash there is no download.
 */
export async function godotAssetChecked(
  platform: string,
  arch: string,
  version: string,
  fetchFn: typeof fetch,
  signal?: AbortSignal,
): Promise<ProgramAsset | undefined> {
  const a = godotAsset(platform, arch, version);
  if (!a || a.sha512) return a;
  const sums = `${GODOT()}/${godotTag(version)}/SHA512-SUMS.txt`;
  const r = await fetchFn(sums, { ...(signal && { signal }) });
  if (!r.ok) throw new Error(`${new URL(sums).host} answered ${r.status} for SHA512-SUMS.txt`);
  const part = GODOT_PARTS[`${platform} ${arch}`] as string;
  const sha512 = parseSha512Sums(await r.text())[godotFileName(version, part)];
  if (!sha512) throw new Error(`SHA512-SUMS.txt of Godot ${version} does not list ${part}`);
  return { ...a, sha512 };
}

/**
 * Pixelorama's builds (github.com/Orama-Interactive/Pixelorama/releases, checked 2026-12-01: v1.2.4,
 * the latest stable, published 2026-11-03). The sha256 and size of each asset are the `digest` and
 * `size` the GitHub release API publishes (the release carries no checksum file). Linux and Windows
 * 64-bit, Linux ARM64, Windows 32-bit, macOS (one DMG for both chips).
 */
export const PIXELORAMA_VERSION = "1.2.4";
const PIXELORAMA = () =>
  process.env.REDGIANT_PIXELORAMA_MIRROR ??
  "https://github.com/Orama-Interactive/Pixelorama/releases/download";

/** The version in use: REDGIANT_PIXELORAMA_VERSION ("1.2.3", no hash: refused) else the pinned. */
export const pixeloramaVersion = (env: NodeJS.ProcessEnv = process.env): string => {
  const v = env.REDGIANT_PIXELORAMA_VERSION?.trim();
  return v && /^\d+\.\d+(\.\d+)?$/.test(v) ? v : PIXELORAMA_VERSION;
};

const PIXELORAMA_FILES: Record<
  string,
  { file: string; kind: PackageKind; sha256: string; size: number }
> = {
  "linux x64": {
    file: "Pixelorama-Linux-64bit.tar.gz",
    kind: "targz",
    sha256: "692473e44fe90ea02de49048343d6b3cb86749b7beb166286dbc3a308c568e0b",
    size: 32360991,
  },
  "linux arm64": {
    file: "Pixelorama-Linux-ARM64.tar.gz",
    kind: "targz",
    sha256: "277a22a3a9058e29f35f507b6cd6fe9b7929180ff06f5d18b3aaa4826ae9350b",
    size: 31535567,
  },
  "win32 x64": {
    file: "Pixelorama-Windows-64bit.zip",
    kind: "zip",
    sha256: "8ce63c264338b88fd36527f8edb3b7f6bba614d92451efc406ef7ce45b41da85",
    size: 41983957,
  },
  "win32 ia32": {
    file: "Pixelorama-Windows-32bit.zip",
    kind: "zip",
    sha256: "1a771a222515a71804837b586de05469c8ad40866c563e99f152bd0bdc036c47",
    size: 43567998,
  },
  "darwin arm64": {
    file: "Pixelorama-Mac.dmg",
    kind: "dmg",
    sha256: "aef909572cb008174e758fbc36998823363e44d9eaffa974b156d4284c549ce7",
    size: 72186942,
  },
  "darwin x64": {
    file: "Pixelorama-Mac.dmg",
    kind: "dmg",
    sha256: "aef909572cb008174e758fbc36998823363e44d9eaffa974b156d4284c549ce7",
    size: 72186942,
  },
};

/** Pixelorama's asset for this system, with the pinned hash (only for the pinned version). */
export function pixeloramaAsset(
  platform: string = process.platform,
  arch: string = process.arch,
  version: string = pixeloramaVersion(),
): ProgramAsset | undefined {
  const f = PIXELORAMA_FILES[`${platform} ${arch}`];
  // Another version has no hash we trust: there is no download (the person installs it).
  if (!f || version !== PIXELORAMA_VERSION) return undefined;
  return {
    url: `${PIXELORAMA()}/v${version}/${f.file}`,
    kind: f.kind,
    sha256: f.sha256,
    size: f.size,
    ...(f.kind === "dmg" && { app: "Pixelorama.app" }),
  };
}

/** 7-Zip's MSI (LGPL-2.1, 1.9 MB): only to unpack Scribus's NSIS installer on Windows (7-Zip 25.01, checked 2026-11-29). */
export const SEVEN_ZIP_MSI = () =>
  process.env.REDGIANT_7ZIP_MSI ?? "https://www.7-zip.org/a/7z2501-x64.msi";
export const SEVEN_ZIP_PINNED: Pinned = {
  sha256: "e7eb0b7ed5efa4e087b7b17f191797f7af5b7f442d1290c66f3a21777005ef57",
  size: 1996800,
};

/** A download whose bytes are not the pinned ones: the file is already deleted. */
export class ChecksumError extends Error {
  constructor(
    readonly url: string,
    readonly expected: string,
    readonly got: string,
    what = "sha256",
  ) {
    super(
      `${new URL(url).host}: ${url.split("/").pop()} does not match the ${what} pinned in Rasgeth (expected ${expected}, got ${got}); the file was deleted and not used`,
    );
    this.name = "ChecksumError";
  }
}

/** The newest version in a download site's folder list ("26.8.2/"…); no longer used to download (the version is pinned). */
export function newestVersion(listing: string): string | undefined {
  const versions = [...listing.matchAll(/href="(\d+(?:\.\d+){1,3})\/"/g)].map(
    (m) => m[1] as string,
  );
  const key = (v: string) => v.split(".").map((n) => Number(n));
  return versions.sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    for (let i = 0; i < Math.max(x.length, y.length); i++)
      if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
    return 0;
  })[versions.length - 1];
}

/**
 * Downloads a file, telling how much came down (the job's bar). With `want` the bytes are hashed
 * on the way and must have the pinned sha256 (and size): otherwise the file is deleted and the
 * download fails with a `ChecksumError`; a file that does not match is never kept.
 */
export async function downloadFile(
  url: string,
  file: string,
  progress: (done: number, total: number | null) => void,
  signal: AbortSignal,
  fetchFn: typeof fetch = fetch,
  want?: Pinned,
): Promise<void> {
  const host = new URL(url).host;
  const r = await fetchFn(url, { signal }).catch((err: unknown) => {
    if (signal.aborted) throw err;
    // «fetch failed» says nothing: the site and the cause (CERT_HAS_EXPIRED, ENOTFOUND…).
    const e = err as Error & { cause?: { code?: string; message?: string } };
    throw new Error(`${host}: ${e.cause?.code ?? e.cause?.message ?? e.message}`);
  });
  if (!r.ok || !r.body) throw new Error(`${host} answered ${r.status}`);
  const total = Number(r.headers.get("content-length")) || null;
  const part = `${file}.part`;
  let done = 0;
  const algo = want?.sha512 ? "sha512" : "sha256";
  const hash = createHash(algo);
  const count = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      done += chunk.length;
      hash.update(chunk);
      progress(done, total);
      cb(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(r.body as never), count, createWriteStream(part));
    if (want) {
      const got = hash.digest("hex");
      const pinned = (want.sha512 ?? want.sha256 ?? "").toLowerCase();
      if (got !== pinned) throw new ChecksumError(url, pinned, got, algo);
      if (want.size !== undefined && want.size !== done)
        throw new ChecksumError(url, `${want.size} bytes`, `${done} bytes`, "size");
    }
    await rename(part, file);
  } finally {
    await rm(part, { force: true });
  }
}

/** The first file with one of these names under `dir` (a few levels down). */
export function findUnder(dir: string, names: string[], depth = 6): string | undefined {
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  for (const e of entries) if (e.isFile() && names.includes(e.name)) return join(dir, e.name);
  if (depth === 0) return undefined;
  for (const e of entries)
    if (e.isDirectory()) {
      const got = findUnder(join(dir, e.name), names, depth - 1);
      if (got) return got;
    }
  return undefined;
}

export interface DownloadDeps {
  fetch?: typeof fetch;
  run?: Runner;
  platform?: string;
  arch?: string;
  /** Tests only: the pin of a fake download (the real ones come from the tables above). */
  pinned?: (url: string) => Pinned;
  /** The folder under `<data>/tools` (default: the program's id): Godot for the sandbox has its own. */
  folder?: string;
}

const check = (r: RunResult, what: string) => {
  if (r.exitCode !== 0)
    throw new Error(`${what} failed (${r.exitCode}): ${(r.stderr || r.stdout).slice(-400)}`);
};

/** 7-Zip unpacked from its MSI into `<data>/tools/7zip` (Windows only), for NSIS installers. */
async function sevenZip(dataDir: string, signal: AbortSignal, d: DownloadDeps): Promise<string> {
  const dir = join(dataDir, "tools", "7zip");
  const have = findUnder(dir, ["7z.exe"]);
  if (have) return have;
  await mkdir(dir, { recursive: true });
  const msi = join(dir, "7zip.msi");
  await downloadFile(
    SEVEN_ZIP_MSI(),
    msi,
    () => {},
    signal,
    d.fetch ?? fetch,
    d.pinned?.(SEVEN_ZIP_MSI()) ?? SEVEN_ZIP_PINNED,
  );
  check(
    await (d.run ?? execRunner)("msiexec", ["/a", msi, "/qn", `TARGETDIR=${join(dir, "app")}`], {
      timeoutMs: 5 * 60_000,
      signal,
    }),
    "Unpacking 7-Zip",
  );
  await rm(msi, { force: true });
  const exe = findUnder(dir, ["7z.exe"]);
  if (!exe) throw new Error("7-Zip was unpacked but 7z.exe was not found");
  return exe;
}

/**
 * Unpacks a zip: Windows 10 and later and macOS carry bsdtar, which reads zip; on Linux `tar` is
 * GNU's and does not, so `unzip`, then Python's zipfile, then bsdtar (`bsdtar`), whichever is there.
 */
export async function unzip(
  run: Runner,
  pkg: string,
  dir: string,
  o: { timeoutMs: number; signal?: AbortSignal },
  platform: string,
): Promise<void> {
  if (platform !== "linux") {
    check(await run("tar", ["-xf", pkg, "-C", dir], o), "Unpacking the zip");
    return;
  }
  const tries: [string, string[]][] = [
    ["unzip", ["-q", "-o", pkg, "-d", dir]],
    ["python3", ["-I", "-m", "zipfile", "-e", pkg, dir]],
    ["bsdtar", ["-xf", pkg, "-C", dir]],
  ];
  let last = "";
  for (const [file, args] of tries) {
    const r = await run(file, args, o);
    if (r.exitCode === 0) return;
    last = `${file}: ${(r.stderr || r.stdout).slice(-200)}`;
  }
  throw new Error(`Unpacking the zip failed (${last}); install unzip`);
}

/** Unpacks a downloaded package into `dir` without installing anything in the system. */
async function unpack(
  asset: ProgramAsset,
  pkg: string,
  dir: string,
  dataDir: string,
  signal: AbortSignal,
  d: DownloadDeps,
): Promise<void> {
  const run = d.run ?? execRunner;
  const long = { timeoutMs: 20 * 60_000, signal };
  switch (asset.kind) {
    case "appimage":
      await chmod(pkg, 0o755);
      check(
        await run(pkg, ["--appimage-extract"], { ...long, cwd: dir }),
        "Unpacking the AppImage",
      );
      return;
    case "msi":
      // An administrative install only unpacks the files: nothing in the registry, no admin rights.
      check(
        await run("msiexec", ["/a", pkg, "/qn", `TARGETDIR=${join(dir, "app")}`], long),
        "Unpacking the MSI",
      );
      return;
    case "nsis": {
      const z = await sevenZip(dataDir, signal, d);
      check(
        await run(z, ["x", "-y", `-o${join(dir, "app")}`, pkg], long),
        "Unpacking the installer",
      );
      return;
    }
    case "targz":
      check(await run("tar", ["-xzf", pkg, "-C", dir], long), "Unpacking the archive");
      return;
    case "tarxz":
      check(await run("tar", ["-xJf", pkg, "-C", dir], long), "Unpacking the archive");
      return;
    case "debtar": {
      // LibreOffice_<v>_Linux_x86-64_deb/DEBS/*.deb, each unpacked into app/ (opt/libreoffice…).
      const debs = join(dir, "debs");
      await mkdir(debs, { recursive: true });
      check(await run("tar", ["-xzf", pkg, "-C", debs], long), "Unpacking the archive");
      const files = (await readdir(debs, { recursive: true })).filter((f) => f.endsWith(".deb"));
      if (files.length === 0) throw new Error("The archive held no .deb packages");
      for (const f of files.sort())
        check(
          await run("dpkg-deb", ["-x", join(debs, f), join(dir, "app")], long),
          `Unpacking ${f}`,
        );
      await rm(debs, { recursive: true, force: true });
      return;
    }
    case "zip":
      await unzip(run, pkg, dir, long, d.platform ?? process.platform);
      return;
    case "dmg": {
      const mount = join(dir, "mnt");
      const app = asset.app ?? "App.app";
      await mkdir(mount, { recursive: true });
      check(
        await run(
          "hdiutil",
          ["attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount, pkg],
          long,
        ),
        "Opening the DMG",
      );
      try {
        check(await run("ditto", [join(mount, app), join(dir, app)], long), `Copying ${app}`);
      } finally {
        await run("hdiutil", ["detach", mount, "-force"], { timeoutMs: 60_000 });
      }
    }
  }
}

/** The program's file once unpacked. */
function unpackedProgram(id: Downloadable, dir: string, platform: string): string | undefined {
  const win = isWin(platform);
  if (id === "libreoffice")
    return platform === "darwin"
      ? join(dir, "LibreOffice.app", "Contents", "MacOS", "soffice")
      : findUnder(dir, win ? ["soffice.com", "soffice.exe"] : ["soffice"]);
  if (id === "scribus")
    return platform === "darwin"
      ? join(dir, "Scribus.app", "Contents", "MacOS", "Scribus")
      : win
        ? findUnder(dir, ["Scribus.exe"])
        : // The AppImage's own starter sets its libraries and Python up.
          findUnder(dir, ["AppRun"], 1);
  if (id === "godot") return findGodotIn(dir, platform);
  if (id === "pixelorama") return findPixeloramaIn(dir, platform);
  return platform === "darwin"
    ? join(dir, "Blender.app", "Contents", "MacOS", "Blender")
    : findUnder(dir, [win ? "blender.exe" : "blender"], 2);
}

/**
 * Godot's program in an unpacked zip: `Godot.app` on macOS, `Godot_v…_win64_console.exe` (the one
 * that prints to the console, so headless runs can be read) on Windows, `Godot_v…_linux.…`.
 */
export function findGodotIn(dir: string, platform: string): string | undefined {
  if (platform === "darwin") return join(dir, "Godot.app", "Contents", "MacOS", "Godot");
  const names = listDir(dir);
  const win = isWin(platform);
  const pick = win
    ? names.find((n) => /^Godot_v.*_console\.exe$/i.test(n))
    : names.find((n) => /^Godot_v.*_linux\.(x86_64|arm64)$/.test(n));
  return pick ? join(dir, pick) : undefined;
}

/**
 * Pixelorama's program in an unpacked build: `Pixelorama.app` on macOS, `Pixelorama.exe` on
 * Windows (the console build, if there is one, is preferred so its output can be read), and on
 * Linux the executable called `Pixelorama…` (not the `.pck` data file beside it).
 */
export function findPixeloramaIn(dir: string, platform: string): string | undefined {
  if (platform === "darwin") return join(dir, "Pixelorama.app", "Contents", "MacOS", "Pixelorama");
  if (isWin(platform)) {
    const exes = ["Pixelorama.console.exe", "Pixelorama.exe"];
    for (const n of exes) {
      const p = findUnder(dir, [n], 2);
      if (p) return p;
    }
    return undefined;
  }
  return findUnder(dir, ["Pixelorama.x86_64", "Pixelorama.arm64", "Pixelorama"], 2);
}

/** Empties a folder but keeps it (a sandbox may have it mounted: its inode must stay). */
async function emptyDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  for (const n of await readdir(dir)) await rm(join(dir, n), { recursive: true, force: true });
}

/**
 * Downloads a program for this computer into `<data>/tools/<id>` and unpacks it there, without
 * installing anything in the system. Returns the program's path.
 */
export async function downloadProgram(
  id: Downloadable,
  dataDir: string,
  progress: (done: number, total: number | null) => void,
  signal: AbortSignal,
  unpacking: () => void = () => {},
  d: DownloadDeps = {},
): Promise<string> {
  const platform = d.platform ?? process.platform;
  const arch = d.arch ?? process.arch;
  const f = d.fetch ?? fetch;
  const p = PROGRAMS[id];
  let asset: ProgramAsset | undefined;
  try {
    asset =
      id === "libreoffice"
        ? libreOfficeAsset(platform, arch)
        : id === "scribus"
          ? scribusAsset(platform, arch)
          : id === "godot"
            ? await godotAssetChecked(platform, arch, godotVersion(), f, signal)
            : id === "pixelorama"
              ? pixeloramaAsset(platform, arch)
              : blenderAsset(platform, arch);
  } catch (err) {
    if (signal.aborted) throw err;
    throw new JobFailure(
      `${id}_download`,
      `Could not download ${p.name}: ${(err as Error).message}`,
    );
  }
  if (!asset)
    throw new Error(
      `There is no ready ${p.name} for ${platform} ${arch}: ${p.install[platform] ?? `install ${p.name}`}`,
    );
  const dir = d.folder ? join(dataDir, "tools", d.folder) : programDir(dataDir, id);
  if (id === "godot") await emptyDir(dir);
  else {
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
  }
  const pkgOf = (a: ProgramAsset) =>
    join(
      dir,
      `package.${a.kind === "tarxz" ? "tar.xz" : a.kind === "debtar" || a.kind === "targz" ? "tar.gz" : a.kind === "nsis" ? "exe" : a.kind}`,
    );
  const pkg = pkgOf(asset);
  try {
    await downloadFile(asset.url, pkg, progress, signal, f, d.pinned?.(asset.url) ?? asset);
  } catch (err) {
    if (signal.aborted) throw err;
    throw new JobFailure(
      `${id}_download`,
      `Could not download ${p.name}: ${(err as Error).message}`,
    );
  }
  unpacking();
  await unpack(asset, pkg, dir, dataDir, signal, d);
  await rm(pkg, { force: true });
  const exe = unpackedProgram(id, dir, platform);
  if (!exe || !existsSync(exe))
    throw new Error(`${p.name} was unpacked but its program was not found`);
  if (id === "pixelorama" && !isWin(platform)) await chmod(exe, 0o755);
  if (id === "godot") {
    if (!isWin(platform)) await chmod(exe, 0o755);
    // Self-contained mode: its settings and export templates stay in `editor_data/` beside it,
    // never in the person's home. On macOS the file goes beside the .app.
    await writeFile(join(platform === "darwin" ? dir : dirname(exe), "._sc_"), "");
  }
  await writeFile(join(dir, MARK[id]), relative(dir, exe));
  return exe;
}

/** LibreOffice for this computer (see downloadProgram). */
export const downloadLibreOffice = (
  dataDir: string,
  progress: (done: number, total: number | null) => void,
  signal: AbortSignal,
  unpacking: () => void = () => {},
  d: DownloadDeps = {},
) => downloadProgram("libreoffice", dataDir, progress, signal, unpacking, d);

/** Thrown when a program is missing and RedGiant cannot get it by itself. */
export class MissingProgramError extends Error {
  constructor(
    readonly program: ProgramId,
    platform: string = process.platform,
  ) {
    const p = PROGRAMS[program];
    super(
      `${p.name} (${p.license}) is needed for this conversion and is not on this computer. To install it: ${p.install[platform] ?? p.install.linux}. Then try again.`,
    );
  }
}

/** The soffice the agents' launchers were last written for. */
let launchersFor: string | undefined;
/**
 * A program's folder on the agents' PATH, through links (a WinGet link refuses to start from
 * Git's bash: «Permission denied»). ffmpeg's goes first, so the agents get the one RedGiant
 * uses; the others go last (LibreOffice's folder also holds a python.exe). LibreOffice itself is
 * reached through RedGiant's launchers, which go first.
 */
function shareProgram(id: ProgramId, exe: string, dataDir: string): void {
  // LibreOffice through RedGiant's launchers (p3.5.3): a profile of its own for each command.
  if (id === "libreoffice" && launchersFor !== `${dataDir}\0${exe}`) {
    const bin = installOfficeLaunchers(dataDir, exe);
    if (bin) {
      shareProgramDir(bin, "first");
      launchersFor = `${dataDir}\0${exe}`;
    }
  }
  let real = exe;
  try {
    real = realpathSync(exe);
  } catch {}
  // Already reachable as it is (a system program on the PATH): nothing to add.
  const path = (process.env.PATH ?? process.env.Path ?? "").split(delimiter);
  if (real === exe && path.includes(dirname(exe))) return;
  shareProgramDir(dirname(real), id === "ffmpeg" ? "first" : "last");
}

/** Finds and, if needed, downloads the programs (one download at a time per program). */
export class Programs {
  private readonly pending = new Map<string, Promise<string>>();

  /** How ffmpeg's download runs here (tests: the fake fetch and runner). */
  private ffmpegOptions(into?: JobHandle) {
    const d = this.o.download;
    return {
      ...(into && { into }),
      ...(d && {
        deps: {
          ...(d.fetch && { fetch: d.fetch }),
          ...(d.run && { run: d.run }),
          ...(d.platform && { platform: d.platform }),
          ...(d.arch && { arch: d.arch }),
        },
      }),
    };
  }

  /**
   * ffprobe, the one beside the ffmpeg found or RedGiant's own (downloaded with ffmpeg, as one
   * job): the video editor reads durations, streams and rotation with it (G41.1).
   */
  async ffprobe(owner: string, into?: JobHandle): Promise<string> {
    const p = await ensureFfprobe(this.o.jobs, owner, this.o.dataDir, this.ffmpegOptions(into));
    if (!p) throw new MissingProgramError("ffmpeg", this.platform);
    if (this.o.share) shareProgram("ffmpeg", p, this.o.dataDir);
    return p;
  }

  constructor(
    private readonly o: {
      jobs: Jobs;
      dataDir: string;
      /** Tests: what is "on this computer", and the download itself. */
      find?: (id: ProgramId) => string | undefined;
      download?: DownloadDeps;
      /** Put each program found on the PATH of the agents' commands (the server: p3.3.1). */
      share?: boolean;
    },
  ) {}

  /** The program, without downloading. */
  find(id: ProgramId): string | undefined {
    const p = this.o.find
      ? this.o.find(id)
      : id === "ghostscript"
        ? findGhostscript()
        : id === "ffmpeg"
          ? findFfmpeg(this.o.dataDir)
          : findProgram(id, this.o.dataDir);
    if (p && this.o.share) shareProgram(id, p, this.o.dataDir);
    return p;
  }

  /** Every program already here, on the agents' PATH (at start; downloads add theirs). */
  shareFound(): void {
    for (const id of [
      "ffmpeg",
      "blender",
      "godot",
      "pixelorama",
      "libreoffice",
      "scribus",
      "ghostscript",
    ] as const)
      this.find(id);
  }

  /** Whether RedGiant can get it by itself on this computer. */
  /** The system the programs are for (tests: the download's). */
  get platform(): string {
    return this.o.download?.platform ?? process.platform;
  }

  canDownload(id: ProgramId): boolean {
    if (id === "ghostscript") return false;
    const platform = this.platform;
    const arch = this.o.download?.arch ?? process.arch;
    if (id === "ffmpeg") return ffmpegBuild(platform, arch) !== undefined;
    if (id === "libreoffice") return libreOfficeAsset(platform, arch) !== undefined;
    if (id === "scribus") return scribusAsset(platform, arch) !== undefined;
    if (id === "godot") return godotAsset(platform, arch) !== undefined;
    if (id === "pixelorama") return pixeloramaAsset(platform, arch) !== undefined;
    return blenderAsset(platform, arch) !== undefined;
  }

  /**
   * The program, downloaded now if it is not here: as a job with its bar, or inside the job
   * `into` (its `tool_download` and `tool_unpack` steps) when one is given.
   */
  ensure(
    owner: string,
    id: ProgramId,
    into?: JobHandle,
    /** Godot's Linux build for the sandboxes (its own folder, mounted read-only there). */
    opts: { sandbox?: boolean } = {},
  ): Promise<string> {
    const sandbox = opts.sandbox === true && id === "godot";
    const here = sandbox
      ? findGodotIn(join(this.o.dataDir, "tools", "godot-linux"), "linux")
      : this.find(id);
    if (here) return Promise.resolve(here);
    if (id === "ghostscript")
      return Promise.reject(new MissingProgramError("ghostscript", this.platform));
    if (id === "ffmpeg")
      return ensureFfmpeg(this.o.jobs, owner, this.o.dataDir, this.ffmpegOptions(into)).then(
        (p) => {
          if (!p) throw new MissingProgramError("ffmpeg", this.platform);
          if (this.o.share) shareProgram(id, p, this.o.dataDir);
          return p;
        },
      );
    if (!DOWNLOADABLE.includes(id) || !this.canDownload(id))
      return Promise.reject(new MissingProgramError(id, this.platform));
    // The sandbox's is always a Linux build, for the architecture of the machine's Docker.
    const deps: DownloadDeps | undefined = sandbox
      ? {
          ...this.o.download,
          platform: "linux",
          arch: (this.o.download?.arch ?? process.arch) === "arm64" ? "arm64" : "x64",
          folder: "godot-linux",
        }
      : this.o.download;
    const key = sandbox ? "godot-sandbox" : id;
    const running = this.pending.get(key);
    if (running) return running;
    const fetchInto = async (h: JobHandle) => {
      h.step("tool_download");
      return downloadProgram(
        id as Downloadable,
        this.o.dataDir,
        (d, t) => h.progress(d, t),
        h.signal,
        () => h.step("tool_unpack"),
        deps,
      );
    };
    const p = (async () => {
      if (into) return fetchInto(into);
      let exe = "";
      const job = this.o.jobs.start(
        owner,
        `download_${id}`,
        ["tool_download", "tool_unpack"],
        async (h) => {
          exe = await fetchInto(h);
        },
      );
      const end = await this.o.jobs.settled(job.id, 500);
      if (end?.state !== "done") {
        const message = end?.error?.message ?? `${PROGRAMS[id].name} did not download`;
        throw end?.error?.code ? new JobFailure(end.error.code, message) : new Error(message);
      }
      return exe;
    })()
      .then((exe) => {
        if (this.o.share && !sandbox) shareProgram(id, exe, this.o.dataDir);
        return exe;
      })
      .finally(() => this.pending.delete(key));
    this.pending.set(key, p);
    return p;
  }
}

// ---------------------------------------------------------------- Closed desktop apps

/** Closed apps RedGiant never downloads, only finds, for formats no free program can read. */
export type DesktopApp = "affinity" | "indesign";

/** Where Affinity (the free one by Canva, or the v1/v2 apps) and InDesign usually are. */
export function findDesktopApp(
  app: DesktopApp,
  platform: string = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: (p: string) => boolean = existsSync,
  list: (dir: string) => string[] = listDir,
): string | undefined {
  if (platform === "darwin") {
    const apps = list("/Applications");
    const names =
      app === "affinity"
        ? [
            "Affinity.app",
            ...apps
              .filter((n) => /^Affinity (Designer|Photo|Publisher)( 2)?\.app$/.test(n))
              .sort()
              .reverse(),
          ]
        : apps
            .filter((n) => /^Adobe InDesign/.test(n))
            .sort()
            .reverse()
            .map((d) => posix.join(d, `${d.replace(/\.app$/, "")}.app`));
    return names.map((n) => posix.join("/Applications", n)).find((p) => exists(p));
  }
  if (!isWin(platform)) return undefined;
  const pf = env.ProgramFiles ?? env.PROGRAMFILES ?? "C:\\Program Files";
  if (app === "affinity") {
    const candidates = [
      win32.join(pf, "Affinity", "Affinity", "Affinity.exe"),
      ...["Designer 2", "Photo 2", "Publisher 2", "Designer", "Photo", "Publisher"].map((n) =>
        win32.join(pf, "Affinity", n, `${n.split(" ")[0]}.exe`),
      ),
    ];
    return candidates.find((p) => exists(p));
  }
  return list(win32.join(pf, "Adobe"))
    .filter((n) => /^Adobe InDesign/.test(n))
    .sort()
    .reverse()
    .map((n) => win32.join(pf, "Adobe", n, "InDesign.exe"))
    .find((p) => exists(p));
}

/** Starts a desktop app and lets it live on its own (tests pass a fake). */
export type Launcher = (file: string, args: string[]) => void;
export const detached: Launcher = (file, args) => {
  const child = spawn(file, args, { detached: true, stdio: "ignore", env: agentEnv() });
  child.on("error", () => {});
  child.unref();
};

/**
 * Opens a file with a closed app on this computer (the person's «Open in Affinity»), never with a
 * shell: the app's program with the file (Windows), `open -a` (macOS).
 */
export function openInApp(
  appPath: string,
  file: string,
  platform: string = process.platform,
  launch: Launcher = detached,
): void {
  if (platform === "darwin") launch("open", ["-a", appPath, file]);
  else launch(appPath, [file]);
}
