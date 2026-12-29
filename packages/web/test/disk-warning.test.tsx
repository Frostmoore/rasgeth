// @vitest-environment jsdom
// p3.20.9: a project's size is shown (page: Settings > Projects and the project's team), and the person chooses when
// they are told (two sliders of ours, saved a moment after the last step; never a native control).
import { cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lang } from "../src/i18n.js";

const calls: [string, unknown[]][] = [];
const fakeApi = new Proxy(
  {},
  {
    get: (_t, name: string) => {
      if (name === "then") return undefined;
      return (...args: unknown[]) => {
        calls.push([name, args]);
        return Promise.resolve(name === "diskWarning" ? { projectGb: 50, diskPct: 85 } : args[0]);
      };
    },
  },
);
vi.mock("../src/state.js", async (orig) => ({
  ...(await orig<typeof import("../src/state.js")>()),
  getApi: () => fakeApi,
  refreshProjects: () => Promise.resolve(),
}));

const { DiskWarningControl, ProjectSize, sizeWord } = await import(
  "../src/components/DiskWarning.js"
);
const { ProjectsPage } = await import("../src/components/ProjectArchive.js");
const { projects } = await import("../src/state.js");

const base = { path: "/w/jrpg", createdAt: "2026-12-29T00:00:00Z", git: true };
const GB = 1024 ** 3;

beforeEach(() => {
  calls.length = 0;
  lang.value = "en";
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("a project's size and the disk warning", () => {
  it("says sizes in words", () => {
    expect(sizeWord(73 * GB)).toBe("73 GB");
    expect(sizeWord(2.4 * GB)).toBe("2.4 GB");
    expect(sizeWord(5 * 1024 ** 2)).toBe("5 MB");
  });

  it("shows the size and the biggest folders in Settings > Projects; nothing before it is measured", () => {
    projects.value = [
      {
        ...base,
        id: "jrpg",
        name: "Jrpg",
        sizeBytes: 205 * GB,
        sizeTop: [{ path: ".worktrees/agent_x/target", bytes: 73 * GB }],
      },
      { ...base, id: "blog", name: "Blog" },
    ];
    const r = render(<ProjectsPage />);
    const shown = r.container.querySelectorAll("[data-project-size]");
    expect(shown).toHaveLength(1);
    expect(shown[0]?.textContent).toBe(
      "Takes 205 GB of disk · Biggest: .worktrees/agent_x/target 73 GB",
    );
    expect(r.container.querySelector('input[type="checkbox"], input[type="radio"]')).toBeNull();
  });

  it("in Italian too", () => {
    lang.value = "it";
    const r = render(<ProjectSize project={{ ...base, id: "j", name: "J", sizeBytes: 3 * GB }} />);
    expect(r.container.textContent).toBe("Occupa 3.0 GB di disco");
  });

  it("the thresholds are sliders, saved once after the last step", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const r = render(<DiskWarningControl />);
    await vi.waitFor(() => r.getByLabelText("Tell me when a project takes more than"));
    const project = r.getByLabelText("Tell me when a project takes more than") as HTMLInputElement;
    expect([project.type, project.min, project.max, project.value]).toEqual([
      "range",
      "10",
      "500",
      "50",
    ]);
    for (const v of ["60", "80", "100"]) fireEvent.input(project, { target: { value: v } });
    expect(calls.filter(([n]) => n === "setDiskWarning")).toEqual([]);
    vi.advanceTimersByTime(800);
    expect(calls.filter(([n]) => n === "setDiskWarning")).toEqual([
      ["setDiskWarning", [{ projectGb: 100, diskPct: 85 }]],
    ]);
    vi.useRealTimers();
    await waitFor(() => expect(r.container.textContent).toContain("Saved."));
  });
});
