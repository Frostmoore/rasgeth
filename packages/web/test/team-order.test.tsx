// @vitest-environment jsdom
// The Team page's order (p3.20.2): last use by default, the person's own order on request (drag with
// the handle, or «Move up / Move down»), kept on the server; the pure rules as a table.
import { cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Agent, TeamOrderPref } from "../src/api.js";
import { lang } from "../src/i18n.js";
import { dropNear, orderAgents, sessionUse, stepIn } from "../src/team-order.js";

const saved: TeamOrderPref[] = [];
// The server, as far as this page asks: the order's route keeps what it is given, the rest is empty.
vi.stubGlobal(
  "fetch",
  vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT" && String(url).endsWith("/api/settings/team-order")) {
      saved.push(JSON.parse(String(init.body)));
      return new Response(String(init.body), { status: 200 });
    }
    return new Response(String(url).endsWith("/api/settings/team-order") ? "{}" : "[]", {
      status: 200,
    });
  }),
);
vi.stubGlobal(
  "WebSocket",
  class {
    close() {}
    send() {}
    addEventListener() {}
  },
);
const state = await import("../src/state.js");
const { Hierarchy } = await import("../src/components/Hierarchy.js");
await state.signIn("t", { keep: false }).catch(() => {});

const a = (id: string, name: string, lastUsedAt?: string): Agent =>
  ({
    id,
    name,
    kind: "assistant",
    parentId: "god",
    projectId: null,
    status: "active",
    ...(lastUsedAt && { lastUsedAt }),
  }) as Agent;

const team = [
  a("god", "God"),
  a("old", "Anna", "2026-12-01T10:00:00.000Z"),
  a("new", "Zoe", "2026-12-20T10:00:00.000Z"),
  a("mid", "Marco", "2026-12-10T10:00:00.000Z"),
  a("never", "Bruno"),
];
(team[0] as { kind: string; parentId: null }).kind = "god";
(team[0] as { parentId: null }).parentId = null;

const personal = () =>
  [...document.querySelectorAll(".agent-tile-wrap")].map((e) => e.getAttribute("data-agent-id"));

beforeEach(() => {
  lang.value = "it";
  saved.length = 0;
  localStorage.setItem("rg.agentsView", "cards");
  state.agents.value = team;
  state.projects.value = [];
  state.teamOrderPref.value = { teamOrder: "recent", teamManual: [] };
});
afterEach(cleanup);

describe("pure rules", () => {
  it("orders by last use, ties and never-used by name", () => {
    const list = [a("1", "B"), a("2", "A"), a("3", "C", "2026-01-01T00:00:00Z")];
    expect(orderAgents(list, { teamOrder: "recent", teamManual: [] }).map((x) => x.id)).toEqual([
      "3",
      "2",
      "1",
    ]);
  });
  it("puts the placed ones first in the person's order, the others after by last use", () => {
    const list = [
      a("1", "A", "2026-01-01T00:00:00Z"),
      a("2", "B", "2026-02-01T00:00:00Z"),
      a("3", "C"),
    ];
    const ids = (p: TeamOrderPref) => orderAgents(list, p).map((x) => x.id);
    expect(ids({ teamOrder: "recent", teamManual: ["3"] })).toEqual(["2", "1", "3"]);
    expect(ids({ teamOrder: "mine", teamManual: ["3", "1"] })).toEqual(["3", "1", "2"]);
    expect(ids({ teamOrder: "mine", teamManual: [] })).toEqual(["2", "1", "3"]);
    expect(ids({ teamOrder: "mine", teamManual: ["gone", "1"] })).toEqual(["1", "2", "3"]);
  });
  it("counts a conversation the page holds as use", () => {
    const list = [a("1", "A", "2026-01-01T00:00:00Z"), a("2", "B")];
    const seen = sessionUse([
      { agentId: "2", createdAt: "2026-03-01T00:00:00Z", lastAt: "2026-03-02T00:00:00Z" },
    ]);
    const pref: TeamOrderPref = { teamOrder: "recent", teamManual: [] };
    expect(orderAgents(list, pref, seen).map((x) => x.id)).toEqual(["2", "1"]);
  });
  it("drops near a card and steps inside a group", () => {
    expect(dropNear(["a", "b", "c"], "c", "a", false)).toEqual(["c", "a", "b"]);
    expect(dropNear(["a", "b", "c"], "a", "c", true)).toEqual(["b", "c", "a"]);
    expect(dropNear(["a", "b", "c"], "a", "x", true)).toEqual(["a", "b", "c"]);
    expect(stepIn(["a", "x", "b", "c"], ["a", "b", "c"], "b", -1)).toEqual(["b", "a", "x", "c"]);
    expect(stepIn(["a", "x", "b", "c"], ["a", "b", "c"], "a", 1)).toEqual(["x", "b", "a", "c"]);
    expect(stepIn(["a", "b"], ["a", "b"], "a", -1)).toEqual(["a", "b"]);
  });
});

describe("the page", () => {
  it("lists the personal agents by last use, never-used last", () => {
    render(<Hierarchy />);
    expect(personal().filter((id) => id !== "god")).toEqual(["new", "mid", "old", "never"]);
  });

  it("«Ordine mio» starts from the order seen, keeps it on the server, and moves with the menu", async () => {
    render(<Hierarchy />);
    fireEvent.click(screen.getByRole("button", { name: "Ordine mio" }));
    await vi.waitFor(() => expect(saved.length).toBe(1));
    expect(saved[0]).toMatchObject({ teamOrder: "mine" });
    expect(saved[0]?.teamManual.filter((id) => id !== "god")).toEqual([
      "new",
      "mid",
      "old",
      "never",
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Sposta Marco" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Sposta su" }));
    await vi.waitFor(() => expect(saved.length).toBe(2));
    expect(saved[1]?.teamOrder).toBe("mine");
    expect(saved[1]?.teamManual.filter((id) => id !== "god")).toEqual([
      "mid",
      "new",
      "old",
      "never",
    ]);
    expect(personal().filter((id) => id !== "god")).toEqual(["mid", "new", "old", "never"]);
  });

  it("moves with the arrow keys on the handle", async () => {
    state.teamOrderPref.value = { teamOrder: "mine", teamManual: ["old", "new", "mid", "never"] };
    render(<Hierarchy />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Trascina per spostare Anna" }), {
      key: "ArrowDown",
    });
    await vi.waitFor(() => expect(saved.length).toBe(1));
    expect(saved[0]?.teamManual.filter((id) => id !== "god")).toEqual([
      "new",
      "old",
      "mid",
      "never",
    ]);
  });

  it("orders the projects' groups by their agents and moves a project with the arrows (p3.20.3)", async () => {
    const lead = (id: string, name: string, projectId: string, used: string) =>
      ({ ...a(id, name, used), kind: "orchestrator", projectId }) as Agent;
    state.projects.value = [
      { id: "p1", name: "Primo" },
      { id: "p2", name: "Secondo" },
    ] as never;
    state.agents.value = [
      team[0] as Agent,
      lead("o1", "Orchestratore uno", "p1", "2026-12-01T10:00:00.000Z"),
      lead("o2", "Orchestratore due", "p2", "2026-12-20T10:00:00.000Z"),
    ];
    const titles = () =>
      [...document.querySelectorAll(".agent-group h3")].map((e) => e.textContent);
    render(<Hierarchy />);
    expect(titles().slice(-2)).toEqual(["Secondo", "Primo"]);
    state.teamOrderPref.value = { teamOrder: "mine", teamManual: ["o2", "o1"] };
    fireEvent.keyDown(
      await screen.findByRole("button", { name: "Trascina per spostare Orchestratore uno" }),
      { key: "ArrowUp" },
    );
    await vi.waitFor(() => expect(saved.length).toBe(1));
    expect(saved[0]?.teamManual.filter((id) => id !== "god")).toEqual(["o1", "o2"]);
    await vi.waitFor(() => expect(titles().slice(-2)).toEqual(["Primo", "Secondo"]));
  });

  it("drags a card with its handle and drops it before another", async () => {
    state.teamOrderPref.value = { teamOrder: "mine", teamManual: ["old", "new", "mid", "never"] };
    const { container } = render(<Hierarchy />);
    const tile = (id: string) => container.querySelector(`[data-agent-id="${id}"]`) as HTMLElement;
    tile("new").getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100 }) as DOMRect;
    document.elementFromPoint = () => tile("new");
    fireEvent.pointerDown(screen.getByRole("button", { name: "Trascina per spostare Marco" }), {
      button: 0,
    });
    fireEvent.pointerMove(window, { clientX: 10, clientY: 50 });
    await vi.waitFor(() => expect(tile("new").className).toContain("drop-before"));
    fireEvent.pointerUp(window);
    await vi.waitFor(() => expect(saved.length).toBe(1));
    expect(saved[0]?.teamManual.filter((id) => id !== "god")).toEqual([
      "old",
      "mid",
      "new",
      "never",
    ]);
  });

  it("shows no handles in the last-use order", () => {
    render(<Hierarchy />);
    expect(screen.queryByRole("button", { name: /Trascina per spostare/ })).toBeNull();
  });
});
