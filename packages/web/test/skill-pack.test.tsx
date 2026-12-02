// @vitest-environment jsdom
// 3.15.0 (G41.12): the Design pack in the Skills page: a card with its state, a window with what is inside,
// install with one click, remove after our dialog.
import { cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SkillPackState } from "../src/api.js";
import { lang } from "../src/i18n.js";

const NAMES = [
  "design-md",
  "design-deck",
  "design-landing",
  "design-dashboard",
  "design-social",
  "design-email",
  "design-critique",
  "design-motion",
];
const calls: [string, unknown[]][] = [];
let installed: string[] = [];
const pack = (): SkillPackState => ({
  id: "design",
  skills: NAMES,
  installed,
  descriptions: Object.fromEntries(NAMES.map((n) => [n, `About ${n}`])),
});
const fakeApi = new Proxy(
  {},
  {
    get: (_t, name: string) => {
      if (name === "then") return undefined;
      return (...args: unknown[]) => {
        calls.push([name, args]);
        if (name === "setup" || name === "godotStatus" || name === "pixelStatus")
          return Promise.reject(new Error("not here"));
        if (name === "skillPacks") return Promise.resolve([pack()]);
        if (name === "installSkillPack") {
          installed = NAMES;
          return Promise.resolve({ installed: NAMES, kept: [] });
        }
        if (name === "removeSkillPack") {
          installed = [];
          return Promise.resolve({ removed: NAMES });
        }
        if (["proposals", "installed", "mcpServers", "mcpStatus", "magicExts"].includes(name))
          return Promise.resolve([]);
        return Promise.resolve({});
      };
    },
  },
);
vi.mock("../src/state.js", async (orig) => ({
  ...(await orig<typeof import("../src/state.js")>()),
  getApi: () => fakeApi,
}));

const { SkillsPage } = await import("../src/components/CapPages.js");
const { asking } = await import("../src/components/dialogs.js");

beforeEach(() => {
  lang.value = "en";
  calls.length = 0;
  installed = [];
  asking.value = [];
});
afterEach(() => cleanup());

describe("the Design pack (G41.12)", () => {
  it("shows a card, installs with one click and shows it installed", async () => {
    const r = render(<SkillsPage />);
    await waitFor(() => expect(r.getByText("Not installed")).toBeTruthy());
    expect(r.getByText("8 skills")).toBeTruthy();
    fireEvent.click(r.getByText("Not installed"));
    await waitFor(() => expect(r.getByText("design-landing")).toBeTruthy());
    expect(r.getByText("About design-md")).toBeTruthy();
    expect(r.queryByText("Remove the pack")).toBeNull();
    fireEvent.click(r.getByText("Install the pack"));
    await waitFor(() =>
      expect(r.getByText("8 skills installed. They apply from new conversations.")).toBeTruthy(),
    );
    expect(calls.find(([n]) => n === "installSkillPack")?.[1]).toEqual(["design"]);
    await waitFor(() => expect(r.getByText("Remove the pack")).toBeTruthy());
    expect(r.queryByText("Install the pack")).toBeNull();
  });

  it("removes only after the person says yes in our dialog", async () => {
    installed = NAMES;
    const r = render(<SkillsPage />);
    await waitFor(() => expect(r.getByText("Installed · 8 of 8")).toBeTruthy());
    fireEvent.click(r.getByText("Installed · 8 of 8"));
    await waitFor(() => expect(r.getByText("Remove the pack")).toBeTruthy());
    fireEvent.click(r.getByText("Remove the pack"));
    await waitFor(() => expect(asking.value.length).toBe(1));
    expect(calls.some(([n]) => n === "removeSkillPack")).toBe(false);
    asking.value[0]?.done(true as never);
    await waitFor(() => expect(r.getByText("The pack was removed.")).toBeTruthy());
    expect(calls.find(([n]) => n === "removeSkillPack")?.[1]).toEqual(["design"]);
  });

  it("speaks Italian too", async () => {
    lang.value = "it";
    const r = render(<SkillsPage />);
    await waitFor(() => expect(r.getByText("Non installato")).toBeTruthy());
    expect(r.getByText("Pacchetti")).toBeTruthy();
    expect(r.getByText("8 skill")).toBeTruthy();
  });
});
