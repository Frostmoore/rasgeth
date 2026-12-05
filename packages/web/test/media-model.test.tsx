// @vitest-environment jsdom
// G41.8: Settings › Media, the 3D engine: one choice among the cloud ones, each with its key,
// the estimated cost with its date and the licence of the result; both languages; our own controls.
import { MEDIA_KINDS } from "@redgiant/protocol";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dictionaries, lang } from "../src/i18n.js";

const calls: { what: string; args: unknown[] }[] = [];
let tri: Record<string, unknown> = {
  offered: true,
  gpu: "RTX 4080 SUPER",
  vramGb: 16,
  minVramGb: 6,
  installed: false,
  size: { download: 5, disk: 10 },
};
let jobState = "running";
const fakeApi = {
  triposrStatus: async () => tri,
  triposrInstall: async () => {
    calls.push({ what: "triposr-install", args: [] });
    return { id: "j1" };
  },
  job: async () => ({
    id: "j1",
    kind: "triposr_install",
    vars: {},
    state: jobState,
    steps: [
      { id: "triposr_uv", state: "done" },
      {
        id: "triposr_weights",
        state: "running",
        progress: { done: 1_000_000, total: 5_000_000, rate: 1_000_000 },
      },
    ],
    startedAt: new Date().toISOString(),
  }),
  setupMedia: async (...args: unknown[]) => void calls.push({ what: "media", args }),
  setupMediaKey: async (...args: unknown[]) => void calls.push({ what: "key", args }),
  mediaVoices: async () => [],
};
vi.mock("../src/state.js", async (orig) => ({
  ...(await orig<typeof import("../src/state.js")>()),
  getApi: () => fakeApi,
}));

const { KindRow } = await import("../src/components/Media.js");

const state = (media: Record<string, unknown>, keys: string[]) =>
  ({ config: { media }, secretsSet: { media: keys } }) as never;

beforeEach(() => {
  lang.value = "en";
  calls.length = 0;
});
afterEach(cleanup);

describe("Settings › Media › 3D models", () => {
  it("is a media kind with its words in both languages", () => {
    expect(MEDIA_KINDS).toContain("model");
    for (const l of ["en", "it"] as const) {
      expect(dictionaries[l].media_model).toBeTruthy();
      expect(dictionaries[l].media_model_help).toBeTruthy();
      expect(dictionaries[l].tool_model_generation).toBeTruthy();
    }
  });

  it("has a tile icon for every kind, the 3D one too (the page draws one per kind)", async () => {
    const { MEDIA_ICON } = await import("../src/components/Extensions.js");
    for (const k of MEDIA_KINDS) expect(typeof MEDIA_ICON[k]).toBe("function");
  });

  it("offers fal, Meshy and Tripo, and saves the first model of the one picked", async () => {
    const { getByText, container } = render(
      <KindRow kind="model" s={state({}, [])} onChange={() => {}} />,
    );
    for (const name of ["fal", "Meshy", "Tripo"]) expect(container.textContent).toContain(name);
    fireEvent.click(getByText("Meshy", { selector: "strong" }));
    await waitFor(() =>
      expect(calls[0]).toEqual({
        what: "media",
        args: ["model", { provider: "meshy", model: "meshy-latest" }],
      }),
    );
    expect(container.querySelector('input[type="checkbox"], input[type="radio"]')).toBeNull();
  });

  it("asks for the key of a chosen engine without one, then shows cost with its date and the licence", () => {
    const choice = { model: { provider: "fal", model: "fal-ai/trellis" } };
    const needs = render(<KindRow kind="model" s={state(choice, [])} onChange={() => {}} />);
    expect(needs.container.querySelector('input[type="password"]')).not.toBeNull();
    cleanup();
    const ready = render(<KindRow kind="model" s={state(choice, ["fal"])} onChange={() => {}} />);
    const info = ready.getByTestId("media-model-info").textContent ?? "";
    expect(info).toContain("$0.02");
    expect(info).toContain("2026\u201112\u201101");
    expect(info).toContain("commercial use");
    expect(info).toContain(dictionaries.en.mediaModelTakes_image);
  });

  it("has no English descriptive words in the Italian dialog", () => {
    lang.value = "it";
    const choice = { model: { provider: "fal", model: "fal-ai/trellis" } };
    const { container } = render(
      <KindRow kind="model" s={state(choice, ["fal"])} onChange={() => {}} />,
    );
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/picture to 3D|Commercial use|commercial use|model page/);
    expect(text).toContain("TRELLIS");
    expect(text).toContain("uso commerciale");
  });

  it("says when the provider gives no price and sends the Italian words", () => {
    lang.value = "it";
    const choice = { model: { provider: "meshy", model: "meshy-latest" } };
    const { getByTestId, container } = render(
      <KindRow kind="model" s={state(choice, ["meshy"])} onChange={() => {}} />,
    );
    const info = getByTestId("media-model-info").textContent ?? "";
    expect(info).toContain(dictionaries.it.mediaModelCostUnknown);
    expect(info).toContain(dictionaries.it.mediaModelLicenceUnknown);
    expect(container.textContent).toContain(dictionaries.it.media_model);
  });
});

describe("Settings › Media › 3D models › TripoSR, the local engine (G41.14)", () => {
  beforeEach(() => {
    tri = {
      offered: true,
      gpu: "RTX 4080 SUPER",
      vramGb: 16,
      minVramGb: 6,
      installed: false,
      size: { download: 5, disk: 10 },
    };
    jobState = "running";
  });

  it("is in the same list as the cloud ones, marked local, with its size", async () => {
    const { container } = render(<KindRow kind="model" s={state({}, [])} onChange={() => {}} />);
    await waitFor(() => expect(container.textContent).toContain("TripoSR (local)"));
    expect(container.textContent).toContain("Free and private");
    expect(container.textContent).toContain("5 GB");
    for (const name of ["fal", "Meshy", "Tripo"]) expect(container.textContent).toContain(name);
  });

  it("picking it saves the choice; its download asks no key, shows the bar and starts the job", async () => {
    const choice = { model: { provider: "triposr", model: "triposr" } };
    const { getByText, getByTestId, container } = render(
      <KindRow kind="model" s={state(choice, [])} onChange={() => {}} />,
    );
    await waitFor(() => getByTestId("triposr-engine"));
    expect(container.querySelector('input[type="password"]')).toBeNull();
    fireEvent.click(getByText(dictionaries.en.triposrDownload.replace("{download}", "5")));
    await waitFor(() => expect(calls.some((c) => c.what === "triposr-install")).toBe(true));
    await waitFor(() => expect(container.querySelector(".ui-job")).not.toBeNull());
    expect(container.textContent).toContain(dictionaries.en.job_step_triposr_weights);
    expect(container.textContent).toContain(dictionaries.en.job_triposr_install);
    expect(container.querySelector('input[type="checkbox"], input[type="radio"]')).toBeNull();
  });

  it("where it cannot run it says why and is not chosen", async () => {
    tri = { ...tri, offered: false, why: "vram", vramGb: 4 };
    const { getByText, container } = render(
      <KindRow kind="model" s={state({}, [])} onChange={() => {}} />,
    );
    await waitFor(() => expect(container.textContent).toContain("4 GB of memory"));
    fireEvent.click(getByText("TripoSR (local)", { selector: "strong" }));
    await waitFor(() => expect(container.querySelector(".notice.error")).not.toBeNull());
    expect(calls.filter((c) => c.what === "media")).toEqual([]);
  });

  it("downloaded: ready, free and private, no key field", async () => {
    tri = { ...tri, installed: true };
    const choice = { model: { provider: "triposr", model: "triposr" } };
    const { getByTestId, container } = render(
      <KindRow kind="model" s={state(choice, ["triposr"])} onChange={() => {}} />,
    );
    await waitFor(() =>
      expect(container.textContent).toContain("Ready on this computer (RTX 4080 SUPER)"),
    );
    expect(getByTestId("media-model-info").textContent).toContain("never leaves this computer");
    expect(container.querySelector('input[type="password"]')).toBeNull();
  });

  it("every word exists in both languages", () => {
    for (const k of Object.keys(dictionaries.en).filter((k) =>
      /^(triposr|job_step_triposr|job_triposr)/.test(k),
    ))
      expect(dictionaries.it[k as keyof typeof dictionaries.it], k).toBeTruthy();
    for (const why of ["os", "arch", "no_nvidia", "vram"] as const)
      for (const l of ["en", "it"] as const)
        expect(dictionaries[l][`triposrWhy_${why}`]).toBeTruthy();
  });
});
