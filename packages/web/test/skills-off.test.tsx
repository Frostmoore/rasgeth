// @vitest-environment jsdom
// 2026-12-02: each installed skill on the Skills page has a real switch; it saves the list of skills
// switched off (they leave new conversations only).
import { cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lang } from "../src/i18n.js";

const calls: [string, unknown[]][] = [];
let off: string[] = [];
const fakeApi = new Proxy(
  {},
  {
    get: (_t, name: string) => {
      if (name === "then") return undefined;
      return (...args: unknown[]) => {
        calls.push([name, args]);
        if (name === "setup" || name === "godotStatus" || name === "pixelStatus")
          return Promise.reject(new Error("not here"));
        if (name === "installed")
          return Promise.resolve([
            {
              kind: "skill",
              name: "invoice-pdf",
              description: "Invoices",
              scope: "platform",
              path: "p",
            },
          ]);
        if (name === "skillsOff") return Promise.resolve({ off });
        if (name === "setSkillsOff") {
          off = args[0] as string[];
          return Promise.resolve({ off });
        }
        if (["proposals", "mcpServers", "mcpStatus", "magicExts", "skillPacks"].includes(name))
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

beforeEach(() => {
  lang.value = "en";
  calls.length = 0;
  off = [];
});
afterEach(() => cleanup());

describe("a switch for each skill", () => {
  it("switches a skill off and on, saving the list", async () => {
    const r = render(<SkillsPage />);
    const sw = await waitFor(() => r.getByRole("switch", { name: "Skill on or off: invoice-pdf" }));
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(r.getByText("Active")).toBeTruthy();
    fireEvent.click(sw);
    await waitFor(() => expect(r.getByText("Switched off")).toBeTruthy());
    expect(calls.find(([n]) => n === "setSkillsOff")?.[1]).toEqual([["invoice-pdf"]]);
    expect(sw.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(sw);
    await waitFor(() => expect(sw.getAttribute("aria-checked")).toBe("true"));
    expect(off).toEqual([]);
  });
});
