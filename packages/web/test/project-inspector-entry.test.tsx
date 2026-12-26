// @vitest-environment jsdom
// p3.20.6: the Inspector is inside every project of the agents page: an entry after the project's
// agents, in the tree and in the cards, that opens its floating chat (also before it is made).
import { cleanup, fireEvent, render } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lang } from "../src/i18n.js";

const fakeApi = new Proxy(
  {},
  {
    get: (_t, name: string) => {
      if (name === "then") return undefined;
      return () => Promise.resolve(name === "models" ? [] : {});
    },
  },
);
vi.mock("../src/state.js", async (orig) => ({
  ...(await orig<typeof import("../src/state.js")>()),
  getApi: () => fakeApi,
  refresh: () => Promise.resolve(),
}));

const { ProjectAgents } = await import("../src/components/Hierarchy.js");
const { inspectorFloats } = await import("../src/components/AgentMenu.js");
const { agents, projects } = await import("../src/state.js");

const agent = (over: Record<string, unknown>) => ({
  id: "x",
  name: "X",
  kind: "agent",
  parentId: "g",
  projectId: "demo",
  status: "active",
  ...over,
});

beforeEach(() => {
  lang.value = "en";
  inspectorFloats.value = [];
  localStorage.clear();
  projects.value = [{ id: "demo", name: "Demo" }] as never;
  agents.value = [
    agent({ id: "g", kind: "god", name: "God", parentId: null, projectId: null }),
    agent({ id: "o", kind: "orchestrator", name: "Lead" }),
    agent({ id: "w", name: "Worker", parentId: "o" }),
  ] as never;
});
afterEach(cleanup);

describe("the Inspector entry of a project", () => {
  for (const view of ["tree", "cards"] as const) {
    it(`is in the ${view} view even before its agent exists, and opens its chat`, () => {
      localStorage.setItem("rg.agentsView", view);
      const r = render(<ProjectAgents projectId="demo" />);
      const entry = r.getByTestId("inspector-entry-demo");
      expect(entry.textContent).toContain("Inspector");
      // Not drawn as an emoji: a drawn eye stands in for the mascot.
      expect(entry.querySelector(".inspector-face svg")).not.toBeNull();
      fireEvent.click(entry);
      expect(inspectorFloats.value.map((f) => f.projectId)).toEqual(["demo"]);
    });

    it(`is the only Inspector card of the ${view} view once its agent exists`, () => {
      localStorage.setItem("rg.agentsView", view);
      agents.value = [
        ...agents.value,
        agent({ id: "i", kind: "inspector", name: "Inspector Demo", parentId: "g" }),
      ] as never;
      const r = render(<ProjectAgents projectId="demo" />);
      expect(r.queryAllByTestId("inspector-entry-demo")).toHaveLength(1);
      expect(r.queryByText("Inspector Demo")).toBeNull();
      expect(r.container.querySelector(".inspector-face")).toBeNull();
    });
  }
});
