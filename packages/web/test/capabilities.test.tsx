// @vitest-environment jsdom
// «What your agents can do» (2026-12-02): the Connections page (filters, programs, MCP at the
// bottom, the strip of proposals), the Generation page (the voice tile is «Synthetic voice»), the
// Tools page's filter chips and provenance tags, and the old Extensions section landing on Connections.
import { cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lang } from "../src/i18n.js";

const calls: [string, unknown[]][] = [];
const mcp = [
  { name: "github", project_id: null, transport: { type: "http", url: "https://x.test/mcp" } },
  { name: "filesystem-nas", project_id: null, transport: { type: "stdio", command: "npx" } },
];
const fakeApi = new Proxy(
  {},
  {
    get: (_t, name: string) => {
      if (name === "then") return undefined;
      return (...args: unknown[]) => {
        calls.push([name, args]);
        if (name === "godotStatus")
          return Promise.resolve({
            found: false,
            wanted: "4.7.2",
            size: "78-170 MB",
            templatesSize: "1.3 GB",
            templates: false,
            canDownload: true,
          });
        if (name === "pixelStatus") return Promise.reject(new Error("no"));
        if (name === "programs")
          return Promise.resolve([
            {
              id: "blender",
              name: "Blender",
              found: true,
              version: "5.2.3",
              where: "/opt/blender/blender",
              size: "275-410 MB",
              canDownload: true,
            },
            {
              id: "libreoffice",
              name: "LibreOffice",
              found: false,
              size: "290-380 MB",
              canDownload: true,
            },
            { id: "ffmpeg", name: "ffmpeg", found: false, size: "60-200 MB", canDownload: true },
            {
              id: "scribus",
              name: "Scribus",
              found: false,
              size: "125-185 MB",
              canDownload: false,
            },
          ]);
        if (name === "installProgram") return Promise.resolve({ id: "job1", state: "running" });
        if (name === "mcpServers") return Promise.resolve(mcp);
        if (name === "mcpStatus")
          return Promise.resolve([
            { name: "github", projectId: null, state: "connected", tools: 12 },
            { name: "filesystem-nas", projectId: null, state: "error", tools: 0 },
          ]);
        if (name === "proposals") return Promise.resolve([]);
        if (name === "installed" || name === "skillPacks") return Promise.resolve([]);
        if (name === "magicExts")
          return Promise.resolve([
            {
              id: "m1",
              kind: "integration",
              title: "smp-gest",
              request: "x",
              agentId: "god",
              status: "ready",
              canApprove: true,
              proposal: { parts: [] },
            },
          ]);
        if (name === "setup")
          return Promise.resolve({
            config: { media: { speech: { provider: "elevenlabs", model: "x" } } },
            secretsSet: { media: [] },
          });
        return Promise.resolve({});
      };
    },
  },
);
vi.mock("../src/state.js", async (orig) => ({
  ...(await orig<typeof import("../src/state.js")>()),
  getApi: () => fakeApi,
}));

const { ConnectionsPage, GenerationPage } = await import("../src/components/CapPages.js");
const { Settings, GROUPS } = await import("../src/components/Settings.js");

beforeEach(() => {
  lang.value = "en";
  calls.length = 0;
});
afterEach(() => cleanup());

describe("Connections", () => {
  it("renders its sections: the strip, the magic card, the filters, the programs and MCP", async () => {
    const r = render(<ConnectionsPage />);
    await waitFor(() => expect(r.getByText("Connected · 12 tools")).toBeTruthy());
    expect(r.getByText("god proposes smp-gest")).toBeTruthy();
    expect(r.getByText("To approve")).toBeTruthy();
    expect(r.getByText("Connect a service")).toBeTruthy();
    for (const chip of ["All", "Connected", "Online", "On the computer", "MCP"])
      expect(r.getByRole("button", { name: chip })).toBeTruthy();
    expect(r.getByText("MCP servers")).toBeTruthy();
    expect(r.getByText("Add an MCP server")).toBeTruthy();
    expect(r.getAllByText("Not working").length).toBeGreaterThan(0);
    // The program card is among the connections, and its button starts the download.
    await waitFor(() => expect(r.getByTestId("godot-tile")).toBeTruthy());
    fireEvent.click(r.getByText(/Download and connect · 78-170 MB/));
    await waitFor(() => expect(calls.some(([n]) => n === "godotInstall")).toBe(true));
  });

  it("the «On the computer» filter keeps the programs only", async () => {
    const r = render(<ConnectionsPage />);
    await waitFor(() => expect(r.getByTestId("godot-tile")).toBeTruthy());
    fireEvent.click(r.getByRole("button", { name: "On the computer" }));
    expect(r.getByTestId("godot-tile")).toBeTruthy();
    expect(r.queryByText("Connected · 12 tools")).toBeNull();
  });
});

describe("Connections: programs on the computer", () => {
  it("puts Blender, LibreOffice, ffmpeg and Scribus next to Godot, under Connected and To connect", async () => {
    const r = render(<ConnectionsPage />);
    await waitFor(() => expect(r.getByTestId("program-blender")).toBeTruthy());
    const under = (heading: string) =>
      r.getByRole("heading", { name: heading }).nextElementSibling as HTMLElement;
    const linked = under("Connected");
    const toLink = under("To connect");
    expect(linked.contains(r.getByTestId("program-blender"))).toBe(true);
    expect(linked.textContent).toContain("Connected · 5.2.3");
    await waitFor(() => expect(r.getByTestId("godot-tile")).toBeTruthy());
    expect(linked.contains(r.getByTestId("godot-tile"))).toBe(false);
    for (const id of ["godot-tile", "program-libreoffice", "program-ffmpeg", "program-scribus"])
      expect(toLink.contains(r.getByTestId(id))).toBe(true);
    // The size on the button, and «Not available» where it cannot be downloaded here.
    expect(r.getByText("Download and connect · 290-380 MB")).toBeTruthy();
    expect(r.getByTestId("program-scribus").textContent).toContain(
      "Not available on this computer",
    );
    expect(r.getByTestId("program-scribus").textContent).not.toContain("Download and connect");
    // The filter «On the computer» keeps them, and drops the online services.
    fireEvent.click(r.getByRole("button", { name: "On the computer" }));
    expect(r.getByTestId("program-blender")).toBeTruthy();
    expect(r.queryByTestId("program-ffmpeg")).toBeTruthy();
    expect(r.queryByText("Connected · 12 tools")).toBeNull();
  });

  it("downloads a program with its card's button", async () => {
    const r = render(<ConnectionsPage />);
    await waitFor(() => expect(r.getByTestId("program-ffmpeg")).toBeTruthy());
    fireEvent.click(r.getByText("Download and connect · 60-200 MB"));
    await waitFor(() =>
      expect(calls.find(([n]) => n === "installProgram")?.[1]).toEqual(["ffmpeg"]),
    );
  });
});

describe("Generation", () => {
  it("names the voice tile «Synthetic voice», in Italian «Voce sintetica»", async () => {
    const r = render(<GenerationPage />);
    await waitFor(() => expect(r.getByText("Synthetic voice")).toBeTruthy());
    expect(r.getByText("Pictures")).toBeTruthy();
    expect(r.getByText("3D models")).toBeTruthy();
    cleanup();
    lang.value = "it";
    const it = render(<GenerationPage />);
    await waitFor(() => expect(it.getByText("Voce sintetica")).toBeTruthy());
  });
});

describe("The group in Settings", () => {
  it("has the four pages in order, and the old Extensions entry is gone", () => {
    const g = GROUPS.find((x) => x.sections.some((s) => s.id === "tools"));
    expect(g?.sections.map((s) => s.id)).toEqual(["tools", "skills", "connections", "generation"]);
    expect(GROUPS.flatMap((x) => x.sections).some((s) => s.id === ("extensions" as never))).toBe(
      false,
    );
  });

  it("a tab saved with «extensions» opens Connections", async () => {
    const r = render(<Settings section={"extensions" as never} />);
    await waitFor(() => expect(r.getByText("Connect a service")).toBeTruthy());
  });
});
