// @vitest-environment jsdom
// 3.15.0 (G41.11): a `.pxo`, `.aseprite` or `.ase` file is the `pixel` kind; in the Canvas it shows
// the sheet of its frames (made by the server's program), with «Apri in Pixelorama» only where the
// server has a screen, «Esporta i fotogrammi» and «Atlante per Godot»; the first time Pixelorama
// downloads, with its bar; Aseprite is only found. The Extensions page has Pixelorama's entry.
// Both languages, only our drawn controls, no emoji.
import { cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PixelStatus } from "../src/api.js";
import { lang } from "../src/i18n.js";
import { tabIconFor, viewerFor } from "../src/viewers/kind.js";

const calls: [string, unknown[]][] = [];
const opened: { title: string; target: unknown }[] = [];
let status: PixelStatus;
let previewFails: string | undefined;
let atlasFails = false;
let job: Record<string, unknown>;

const PNG = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" });

const fakeApi = new Proxy(
  {},
  {
    get: (_t, name: string) => {
      if (name === "then") return undefined;
      return (...args: unknown[]) => {
        calls.push([name, args]);
        if (name === "pixelStatus") return Promise.resolve(status);
        if (name === "pixelPreview")
          return previewFails ? Promise.reject(new Error(previewFails)) : Promise.resolve(PNG);
        if (name === "pixelInstall") return Promise.resolve({ id: "j2" });
        if (name === "openInPixel")
          return Promise.resolve({
            opened: true,
            program: status.aseprite ? "aseprite" : "pixelorama",
          });
        if (name === "pixelFrames")
          return Promise.resolve({
            folder: "hero-frames",
            files: ["hero-frames/hero_1.png", "hero-frames/hero_2.png", "hero-frames/hero_3.png"],
          });
        if (name === "pixelAtlas")
          return atlasFails
            ? Promise.reject(new Error("There are no PNG files in art"))
            : Promise.resolve({
                png: "sprites/hero.png",
                json: "sprites/hero.json",
                tres: "sprites/hero.tres",
                width: 12,
                height: 4,
                frameCount: 3,
                animations: ["hero"],
              });
        if (name === "job") return Promise.resolve(job);
        return Promise.resolve({});
      };
    },
  },
);
vi.mock("../src/state.js", async (orig) => ({
  ...(await orig<typeof import("../src/state.js")>()),
  getApi: () => fakeApi,
  openCanvas: (title: string, target: unknown) => {
    opened.push({ title, target });
    return "tab";
  },
}));
// jsdom has no Image loading: the sheet's size comes from here.
class FakeImage {
  width = 16;
  height = 16;
  onload: (() => void) | undefined;
  set src(_v: string) {
    queueMicrotask(() => this.onload?.());
  }
}
vi.stubGlobal("Image", FakeImage);
vi.stubGlobal(
  "URL",
  Object.assign(URL, { createObjectURL: () => "blob:sheet", revokeObjectURL: () => {} }),
);

const { PixelView, canRead, editorOf, zoomFor } = await import(
  "../src/components/viewers/PixelView.js"
);
const { PixeloramaTile } = await import("../src/components/Extensions.js");
const { VIEWERS } = await import("../src/components/viewers/FileViewer.js");

const base: PixelStatus = {
  pixelorama: {
    wanted: "1.2.4",
    pinned: "1.2.4",
    found: true,
    version: "1.2.4",
    canDownload: true,
    size: "30-75 MB",
  },
  aseprite: false,
  display: false,
};

beforeEach(() => {
  lang.value = "it";
  calls.length = 0;
  opened.length = 0;
  previewFails = undefined;
  atlasFails = false;
  status = { ...base };
  job = { id: "j2", kind: "pixelorama_install", state: "running", steps: [] };
});
afterEach(() => cleanup());

describe("the pixel kind", () => {
  it("is the kind of Pixelorama's and Aseprite's files, by name and whatever their bytes", () => {
    const table: [string, string][] = [
      ["hero.pxo", "pixel"],
      ["art/Hero.ASEPRITE", "pixel"],
      ["x.ase", "pixel"],
      ["hero.png", "image"],
      ["hero.pxo.txt", "text"],
    ];
    for (const [name, kind] of table) expect(viewerFor(name).kind, name).toBe(kind);
    // A pxo is a ZIP and an Aseprite file has its own header: the name decides.
    expect(viewerFor("hero.pxo", new Uint8Array([0x50, 0x4b, 0x03, 0x04])).kind).toBe("pixel");
    expect(viewerFor("hero.aseprite", new Uint8Array([0xe0, 0xa5, 0x00, 0x00])).kind).toBe("pixel");
    expect(tabIconFor("hero.pxo")).toBe("image");
  });

  it("has a viewer for every place a file opens (an archive's file is its card)", async () => {
    expect(typeof VIEWERS.pixel).toBe("function");
    expect((await VIEWERS.pixel()).name).toBe("UnknownView");
  });

  it("picks the editor and the zoom as a table", () => {
    const withAse = { ...base, aseprite: true };
    const table: [string, PixelStatus | undefined, string, boolean][] = [
      ["a.pxo", withAse, "Pixelorama", true],
      ["a.aseprite", withAse, "Aseprite", true],
      ["a.ase", base, "Pixelorama", true],
      ["a.pxo", { ...base, pixelorama: { ...base.pixelorama, found: false } }, "Pixelorama", false],
      [
        "a.aseprite",
        { ...base, aseprite: true, pixelorama: { ...base.pixelorama, found: false } },
        "Aseprite",
        true,
      ],
      ["a.pxo", undefined, "Pixelorama", false],
    ];
    for (const [path, s, editor, readable] of table) {
      expect(editorOf(path, s), path).toBe(editor);
      expect(canRead(path, s), path).toBe(readable);
    }
    const zooms: [number, number][] = [
      [16, 16],
      [32, 15],
      [64, 7],
      [480, 1],
      [1000, 1],
      [0, 16],
    ];
    for (const [w, z] of zooms) expect(zoomFor(w), String(w)).toBe(z);
  });
});

describe("a pixel file in the Canvas", () => {
  it("shows the sheet the server made, whole pixels, and where it came from", async () => {
    const r = render(<PixelView scope="project:p" path="art/hero.pxo" />);
    const img = (await waitFor(() => {
      const i = r.container.querySelector("img.px-sheet");
      expect(i).toBeTruthy();
      return i;
    })) as HTMLImageElement;
    expect(calls.find(([n]) => n === "pixelPreview")?.[1]).toEqual(["project:p", "art/hero.pxo"]);
    // A 16-pixel picture is blown up 16 times, never smoothed.
    expect([img.getAttribute("width"), img.getAttribute("height")]).toEqual(["256", "256"]);
    expect(img.alt).toBe("I fotogrammi di hero.pxo, uno accanto all'altro");
    expect(r.getByText("Pixelorama 1.2.4")).toBeTruthy();
  });

  it("says its words in both languages, with no emoji and no native control", async () => {
    for (const [l, words] of [
      ["it", ["Esporta i fotogrammi", "Atlante per Godot"]],
      ["en", ["Export the frames", "Atlas for Godot"]],
    ] as const) {
      lang.value = l;
      const r = render(<PixelView scope="project:p" path="hero.pxo" />);
      for (const w of words) await waitFor(() => expect(r.getByText(w)).toBeTruthy());
      expect(r.container.querySelector("input, select, textarea")).toBeNull();
      expect(r.container.textContent ?? "").not.toMatch(/\p{Extended_Pictographic}/u);
      cleanup();
    }
  });

  it("offers «Apri in Pixelorama» only where the server has a screen, and opens it", async () => {
    let r = render(<PixelView scope="project:p" path="hero.pxo" />);
    await waitFor(() => expect(r.getByText("Atlante per Godot")).toBeTruthy());
    expect(r.queryByText("Apri in Pixelorama")).toBeNull();
    cleanup();
    status = { ...base, display: true };
    r = render(<PixelView scope="project:p" path="art/hero.pxo" />);
    await waitFor(() => expect(r.getByText("Apri in Pixelorama")).toBeTruthy());
    fireEvent.click(r.getByText("Apri in Pixelorama"));
    await waitFor(() =>
      expect(calls.find(([n]) => n === "openInPixel")?.[1]).toEqual(["project:p", "art/hero.pxo"]),
    );
    await waitFor(() => expect(r.getByText(/Pixelorama si sta aprendo/)).toBeTruthy());
  });

  it("an Aseprite file opens in the person's Aseprite when they have it", async () => {
    status = { ...base, display: true, aseprite: true };
    const r = render(<PixelView scope="project:p" path="hero.aseprite" />);
    await waitFor(() => expect(r.getByText("Apri in Aseprite")).toBeTruthy());
    fireEvent.click(r.getByText("Apri in Aseprite"));
    await waitFor(() => expect(r.getByText(/Aseprite si sta aprendo/)).toBeTruthy());
  });

  it("exports the frames and opens the first one as an ordinary picture", async () => {
    const r = render(<PixelView scope="project:p" path="hero.pxo" />);
    await waitFor(() => expect(r.getByText("Esporta i fotogrammi")).toBeTruthy());
    fireEvent.click(r.getByText("Esporta i fotogrammi"));
    await waitFor(() => expect(r.getByText(/3 fotogrammi salvati in hero-frames/)).toBeTruthy());
    expect(calls.find(([n]) => n === "pixelFrames")?.[1]).toEqual(["project:p", "hero.pxo"]);
    fireEvent.click(r.getByText("Apri il primo fotogramma"));
    expect(opened).toEqual([
      {
        title: "hero_1.png",
        target: { kind: "file", scope: "project:p", path: "hero-frames/hero_1.png" },
      },
    ]);
  });

  it("makes the atlas for Godot and says what to give the AnimatedSprite2D", async () => {
    const r = render(<PixelView scope="project:p" path="hero.pxo" />);
    await waitFor(() => expect(r.getByText("Atlante per Godot")).toBeTruthy());
    fireEvent.click(r.getByText("Atlante per Godot"));
    await waitFor(() =>
      expect(
        r.getByText(/Atlante pronto \(3 fotogrammi, 12×4\).*sprites\/hero\.tres/),
      ).toBeTruthy(),
    );
    expect(calls.find(([n]) => n === "pixelAtlas")?.[1]).toEqual(["project:p", "hero.pxo"]);
    fireEvent.click(r.getByText("Apri l'atlante"));
    expect(opened[0]?.target).toEqual({
      kind: "file",
      scope: "project:p",
      path: "sprites/hero.png",
    });
  });

  it("without Pixelorama it says the first time it is downloaded, and downloads with its bar", async () => {
    status = { ...base, pixelorama: { ...base.pixelorama, found: false } };
    const r = render(<PixelView scope="project:p" path="hero.pxo" />);
    await waitFor(() =>
      expect(r.getByText(/La prima volta si scarica Pixelorama \(circa 30-75 MB\)/)).toBeTruthy(),
    );
    // Nothing is asked of the server until a program can read the file.
    expect(calls.some(([n]) => n === "pixelPreview")).toBe(false);
    expect((r.getByText("Atlante per Godot").closest("button") as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(r.getByText(/hero\.pxo si vede con Pixelorama/)).toBeTruthy();
    fireEvent.click(r.getByText(/Scarica Pixelorama \(30-75 MB\)/));
    await waitFor(() => expect(calls.some(([n]) => n === "pixelInstall")).toBe(true));
    await waitFor(() => expect(r.getByText("Scarico Pixelorama…")).toBeTruthy());
  });

  it("with no build for this computer it says where to get Pixelorama", async () => {
    status = { ...base, pixelorama: { ...base.pixelorama, found: false, canDownload: false } };
    const r = render(<PixelView scope="project:p" path="hero.pxo" />);
    await waitFor(() => expect(r.getByText(/Non c'è un Pixelorama pronto/)).toBeTruthy());
    expect(r.queryByText(/Scarica Pixelorama/)).toBeNull();
  });

  it("shows why a file could not be read, not a silence", async () => {
    previewFails = "Pixelorama could not export the file (1): bad";
    const r = render(<PixelView scope="project:p" path="hero.pxo" />);
    await waitFor(() => expect(r.getByText("Non riesco a leggere il file.")).toBeTruthy());
    expect(r.getByText(/Pixelorama could not export the file/)).toBeTruthy();
  });

  it("shows server errors from the buttons", async () => {
    const r = render(<PixelView scope="project:p" path="hero.pxo" />);
    await waitFor(() => expect(r.getByText("Atlante per Godot")).toBeTruthy());
    atlasFails = true;
    fireEvent.click(r.getByText("Atlante per Godot"));
    await waitFor(() => expect(r.getByText(/There are no PNG files in art/)).toBeTruthy());
  });
});

describe("Pixelorama in the Connections page", () => {
  it("shows its card; «Scarica e collega» starts the download without opening a window", async () => {
    status = { ...base, pixelorama: { ...base.pixelorama, found: false } };
    const r = render(<PixeloramaTile />);
    await waitFor(() => expect(r.getByText("Pixelorama")).toBeTruthy());
    fireEvent.click(r.getByText(/Scarica e collega · 30-75 MB/));
    await waitFor(() => expect(calls.some(([n]) => n === "pixelInstall")).toBe(true));
  });

  it("the card opens a window with the download and the Aseprite note", async () => {
    status = { ...base, pixelorama: { ...base.pixelorama, found: false } };
    const r = render(<PixeloramaTile />);
    await waitFor(() => expect(r.getByText("Pixelorama")).toBeTruthy());
    fireEvent.click(r.getByText("Pixelorama"));
    await waitFor(() => expect(r.getByText(/Scarica Pixelorama \(30-75 MB\)/)).toBeTruthy());
    expect(r.getByText("Aseprite non trovato (non si scarica mai)")).toBeTruthy();
  });

  it("when it is there it says which version, and Aseprite when found, in English too", async () => {
    lang.value = "en";
    status = { ...base, aseprite: true };
    const r = render(<PixeloramaTile />);
    await waitFor(() => expect(r.getByText("Connected · 1.2.4")).toBeTruthy());
    fireEvent.click(r.getByText("Pixelorama"));
    await waitFor(() =>
      expect(r.getByText("Aseprite found: used for .aseprite and .ase files")).toBeTruthy(),
    );
    expect(r.queryByText(/Download Pixelorama/)).toBeNull();
  });

  it("is hidden when the filter asks for something else", async () => {
    const r = render(<PixeloramaTile show={() => false} />);
    await waitFor(() => expect(calls.some(([n]) => n === "pixelStatus")).toBe(true));
    expect(r.queryByText("Pixelorama")).toBeNull();
  });
});
