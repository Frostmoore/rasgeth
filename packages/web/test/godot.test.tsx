// @vitest-environment jsdom
// 3.15.0 (G41.10): a Godot project in the Canvas has «Prova il gioco» (the web export, opened in the
// Canvas) and «Apri in Godot» (only where the server has a screen); the first export asks before the
// 1.3 GB of export templates; a project made with another Godot is warned about; the Extensions page
// has Godot's entry with its download. Both languages, only our drawn controls.
import { cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GodotInfo, GodotStatus } from "../src/api.js";
import { lang } from "../src/i18n.js";

const calls: [string, unknown[]][] = [];
const opened: { title: string; target: unknown }[] = [];
let info: GodotInfo;
let previews: unknown[] = [];
let previewFails = false;
let job: Record<string, unknown>;

const fakeApi = new Proxy(
  {},
  {
    get: (_t, name: string) => {
      if (name === "then") return undefined;
      return (...args: unknown[]) => {
        calls.push([name, args]);
        if (name === "godotInfo") return Promise.resolve(info);
        if (name === "godotStatus") return Promise.resolve(info);
        if (name === "godotPreview")
          return previewFails
            ? Promise.reject(new Error("The web export failed: no templates"))
            : Promise.resolve(previews.shift());
        if (name === "godotInstall") return Promise.resolve({ id: "j2" });
        if (name === "openInGodot") return Promise.resolve({ opened: true });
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

const { GameBar, isGameProject } = await import("../src/components/viewers/GameBar.js");
const { GodotTile } = await import("../src/components/Extensions.js");
const { asking } = await import("../src/components/dialogs.js");

const base: GodotInfo = {
  wanted: "4.7.2",
  pinned: "4.7.2",
  found: true,
  version: "4.7.2",
  canDownload: true,
  size: "78-170 MB",
  templates: true,
  templatesSize: "1.3 GB",
  display: false,
  name: "Pong",
};

beforeEach(() => {
  lang.value = "it";
  calls.length = 0;
  opened.length = 0;
  asking.value = [];
  previews = [];
  previewFails = false;
  info = { ...base };
  job = {
    id: "j1",
    kind: "godot_preview",
    state: "done",
    steps: [],
    result: { path: "build/web/index.html" },
  };
});
afterEach(() => cleanup());

describe("«Prova il gioco» (3.15.0)", () => {
  it("knows a Godot project by its file", () => {
    expect(isGameProject("project.godot")).toBe(true);
    expect(isGameProject("games/pong/project.godot")).toBe(true);
    expect(isGameProject("games/pong/main.gd")).toBe(false);
    expect(isGameProject("project.godot.bak")).toBe(false);
  });

  it("says its words in both languages, with no emoji and no native control", async () => {
    for (const [l, tryWord] of [
      ["it", "Prova il gioco"],
      ["en", "Try the game"],
    ] as const) {
      lang.value = l;
      const r = render(<GameBar scope="project:p" path="project.godot" />);
      await waitFor(() => expect(r.getByText(tryWord)).toBeTruthy());
      expect(r.container.querySelector("input, select, textarea")).toBeNull();
      expect(r.container.textContent ?? "").not.toMatch(/\p{Extended_Pictographic}/u);
      cleanup();
    }
  });

  it("offers «Apri in Godot» only where the server has a screen", async () => {
    let r = render(<GameBar scope="project:p" path="project.godot" />);
    await waitFor(() => expect(r.getByText("Prova il gioco")).toBeTruthy());
    expect(r.queryByText("Apri in Godot")).toBeNull();
    cleanup();
    info = { ...base, display: true };
    r = render(<GameBar scope="project:p" path="game/project.godot" />);
    await waitFor(() => expect(r.getByText("Apri in Godot")).toBeTruthy());
    fireEvent.click(r.getByText("Apri in Godot"));
    await waitFor(() =>
      expect(calls.find(([n]) => n === "openInGodot")?.[1]).toEqual([
        "project:p",
        "game/project.godot",
      ]),
    );
    await waitFor(() => expect(r.getByText(/Godot si sta aprendo/)).toBeTruthy());
  });

  it("starts the export and opens its page in the Canvas when it is done", async () => {
    previews = [{ id: "j1", state: "running" }];
    const r = render(<GameBar scope="project:p" path="project.godot" />);
    await waitFor(() => expect(r.getByText("Prova il gioco")).toBeTruthy());
    fireEvent.click(r.getByText("Prova il gioco"));
    await waitFor(() => expect(opened).toHaveLength(1));
    expect(calls.find(([n]) => n === "godotPreview")?.[1]).toEqual([
      "project:p",
      "project.godot",
      false,
    ]);
    expect(opened[0]).toEqual({
      title: "Pong",
      target: { kind: "file", scope: "project:p", path: "build/web/index.html" },
    });
    expect(asking.value).toEqual([]);
  });

  it("asks before the 1.3 GB of templates, and does nothing on a no", async () => {
    info = { ...base, templates: false };
    previews = [{ needs: "templates", size: "1.3 GB" }];
    const r = render(<GameBar scope="project:p" path="project.godot" />);
    await waitFor(() => expect(r.getByText("Prova il gioco")).toBeTruthy());
    fireEvent.click(r.getByText("Prova il gioco"));
    await waitFor(() => expect(asking.value).toHaveLength(1));
    const ask = asking.value[0] as unknown as {
      title: string;
      text: string;
      yes: string;
      done: (y: boolean) => void;
    };
    expect(ask.title).toBe("Scaricare i modelli di esportazione?");
    expect(ask.text).toContain("1,3 GB");
    ask.done(false);
    // The dialog's own window removes it; the bar is free again.
    await waitFor(() =>
      expect((r.getByText("Prova il gioco").closest("button") as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    expect(calls.filter(([n]) => n === "godotPreview")).toHaveLength(1);
    expect(opened).toEqual([]);
  });

  it("with a yes it asks again with templates:true and follows the job", async () => {
    info = { ...base, templates: false };
    previews = [
      { needs: "templates", size: "1.3 GB" },
      { id: "j1", state: "running" },
    ];
    lang.value = "en";
    const r = render(<GameBar scope="project:p" path="project.godot" />);
    await waitFor(() => expect(r.getByText("Try the game")).toBeTruthy());
    fireEvent.click(r.getByText("Try the game"));
    await waitFor(() => expect(asking.value).toHaveLength(1));
    const ask = asking.value[0] as unknown as { yes: string; done: (y: boolean) => void };
    expect(ask.yes).toBe("Download (1.3 GB)");
    ask.done(true);
    await waitFor(() => expect(opened).toHaveLength(1));
    expect(calls.filter(([n]) => n === "godotPreview").map(([, a]) => a)).toEqual([
      ["project:p", "project.godot", false],
      ["project:p", "project.godot", true],
    ]);
  });

  it("warns when the project asks for another Godot, and says Godot comes down the first time", async () => {
    info = {
      ...base,
      found: false,
      version: undefined as never,
      projectVersion: "4.3",
      advice: "made with 4.3",
    };
    const r = render(<GameBar scope="project:p" path="project.godot" />);
    await waitFor(() =>
      expect(r.getByText(/fatto con Godot 4\.3 e questo è Godot 4\.7\.2/)).toBeTruthy(),
    );
    expect(r.getByText(/La prima volta si scarica Godot \(circa 78-170 MB\)/)).toBeTruthy();
    // Without a build for this computer there is nothing to try.
    cleanup();
    info = { ...base, found: false, canDownload: false };
    const r2 = render(<GameBar scope="project:p" path="project.godot" />);
    await waitFor(() => expect(r2.getByText(/Non c'è un Godot pronto/)).toBeTruthy());
    expect((r2.getByText("Prova il gioco").closest("button") as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("shows the server's error, not a silence", async () => {
    previewFails = true;
    const r = render(<GameBar scope="project:p" path="project.godot" />);
    await waitFor(() => expect(r.getByText("Prova il gioco")).toBeTruthy());
    fireEvent.click(r.getByText("Prova il gioco"));
    await waitFor(() => expect(r.getByText(/The web export failed/)).toBeTruthy());
  });
});

describe("Godot in the Connections page (3.15.0)", () => {
  const status = (o: Partial<GodotStatus>): GodotStatus => ({ ...base, ...o });

  it("«Scarica e collega» on its card starts the download", async () => {
    info = status({ found: false, templates: false });
    const r = render(<GodotTile />);
    await waitFor(() => expect(r.getByText("Godot")).toBeTruthy());
    fireEvent.click(r.getByText(/Scarica e collega · 78-170 MB/));
    await waitFor(() => expect(calls.some(([n]) => n === "godotInstall")).toBe(true));
  });

  it("its card opens a window with the download and the templates", async () => {
    info = status({ found: false, templates: false });
    const r = render(<GodotTile />);
    await waitFor(() => expect(r.getByText("Godot")).toBeTruthy());
    fireEvent.click(r.getByText("Godot"));
    await waitFor(() => expect(r.getByText(/Scarica Godot \(circa 78-170 MB\)/)).toBeTruthy());
    expect(r.getByText(/Modelli di esportazione: non ancora \(1,3 GB/)).toBeTruthy();
  });

  it("when Godot is there it says which version, in English too", async () => {
    lang.value = "en";
    info = status({});
    const r = render(<GodotTile />);
    await waitFor(() => expect(r.getByText("Connected · 4.7.2")).toBeTruthy());
    fireEvent.click(r.getByText("Godot"));
    await waitFor(() => expect(r.getByText("Export templates: downloaded")).toBeTruthy());
    expect(r.queryByText(/Download Godot/)).toBeNull();
  });
});
