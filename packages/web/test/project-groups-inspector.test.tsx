// @vitest-environment jsdom
// p3.17.2: the left bar's project groups (closed by default, remembered, a badge for what hides in
// a closed one) and «Ask the Inspector» in an agent's context menu, floating over the page.
import { cleanup, fireEvent, render } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Agent } from "../src/api.js";
import { lang } from "../src/i18n.js";
import { loadOpenProjects, projectBadge, saveOpenProjects } from "../src/project-bar.js";

vi.mock("../src/components/DailyChat.js", () => ({
  DailyChat: ({ projectId }: { projectId?: string }) => (
    <div data-testid="daily-chat">{`inspector of ${projectId}`}</div>
  ),
}));

const { AgentMenuLayer, agentMenu, agentContext, canAskInspector, inspectorFloats } = await import(
  "../src/components/AgentMenu.js"
);

const agent = (over: Partial<Agent>): Agent =>
  ({
    id: "a1",
    name: "Coder",
    kind: "agent",
    projectId: "demo",
    status: "active",
    ...over,
  }) as Agent;

beforeEach(() => {
  lang.value = "en";
  agentMenu.value = null;
  inspectorFloats.value = [];
  localStorage.clear();
});
afterEach(cleanup);

describe("project groups", () => {
  it("start closed and remember the open ones, per project", () => {
    expect([...loadOpenProjects()]).toEqual([]);
    saveOpenProjects(new Set(["god", "p:b", "p:a", "s:x"]));
    expect([...loadOpenProjects()].sort()).toEqual(["a", "b"]);
    localStorage.setItem("rg.openProjects", "not json");
    expect([...loadOpenProjects()]).toEqual([]);
  });

  it("the badge counts the requests waiting and the agents at work, even when closed", () => {
    const agents = [
      { id: "o", projectId: "demo" },
      { id: "c", projectId: "demo" },
      { id: "z", projectId: "other" },
    ];
    const rows = [
      { agentId: "o", projectId: "demo", running: true },
      { agentId: "c", projectId: "demo", running: true },
      { agentId: "o", projectId: "demo", running: true },
      { agentId: "z", projectId: "other", running: true },
    ];
    expect(projectBadge("demo", agents, [{ agentId: "c" }, { agentId: "z" }], rows)).toEqual({
      waiting: 1,
      running: 2,
    });
    expect(projectBadge("none", agents, [], rows)).toEqual({ waiting: 0, running: 0 });
  });
});

describe("Ask the Inspector", () => {
  const open = (a: Agent) => {
    const view = render(<AgentMenuLayer />);
    agentContext(a)(new MouseEvent("contextmenu", { clientX: 10, clientY: 10 }));
    return view;
  };

  it("is only for the agents of a project", () => {
    expect(canAskInspector(agent({}))).toBe(true);
    expect(canAskInspector(agent({ projectId: null }))).toBe(false);
    expect(canAskInspector(agent({ kind: "inspector" }))).toBe(false);
  });

  it("the menu of a project agent has it; one without a project does not", async () => {
    const view = open(agent({}));
    expect(await view.findByTestId("agent-menu-inspector")).toBeTruthy();
    cleanup();
    agentMenu.value = null;
    const other = open(agent({ projectId: null }));
    expect(await other.findByTestId("agent-menu-new")).toBeTruthy();
    expect(other.queryByTestId("agent-menu-inspector")).toBeNull();
  });

  it("opens that project's inspector in a floating panel, closable", async () => {
    const view = open(agent({ projectId: "gaia" }));
    fireEvent.click(await view.findByTestId("agent-menu-inspector"));
    const panel = await view.findByTestId("float-inspector-gaia");
    expect(panel.textContent).toContain("inspector of gaia");
    expect(agentMenu.value).toBeNull();
    // Asked again: the same panel, not a second one.
    agentMenu.value = { agent: agent({ projectId: "gaia" }), x: 0, y: 0 };
    fireEvent.click(await view.findByTestId("agent-menu-inspector"));
    expect(view.queryAllByTestId("float-inspector-gaia")).toHaveLength(1);
    fireEvent.click(panel.querySelector("header button") as HTMLElement);
    expect(inspectorFloats.value).toEqual([]);
  });
});
