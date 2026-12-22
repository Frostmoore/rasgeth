// @vitest-environment jsdom
// The keychain as a tree (2026-12-22): service > group > sub-group with counts, a search that opens
// every level, and the actions of a whole group (move, who may use it, delete through our Modal).
import { cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lang } from "../src/i18n.js";

const calls: [string, unknown[]][] = [];
const mk = (id: string, service: string, group: string, label: string) => ({
  id,
  name: `${service}-${label}`.toLowerCase().replace(/\W+/g, "-"),
  service,
  group,
  label,
  category: "login",
  tags: [],
  username: "admin",
  url: "",
  hosts: [],
  notes: "",
  expires: null,
  ask: "session",
  allow: { allAgents: true, god: true, agents: [], tools: [], automations: [] },
  inject: { header: "Authorization", format: "Bearer {value}" },
  length: 10,
  createdAt: "2026-12-22T00:00:00Z",
  updatedAt: "2026-12-22T00:00:00Z",
  lastUsedAt: null,
  uses: 0,
});
const entries = [
  mk("k1", "Cliente Rossi", "Server", "NAS"),
  mk("k2", "Cliente Rossi", "PC/Ufficio", "PC03"),
  mk("k3", "Cliente Rossi", "PC/Ufficio", "PC04"),
  mk("k4", "Cliente Rossi", "", "Sito"),
  mk("k5", "Bianchi", "", "Router"),
];
const fakeApi = new Proxy(
  {},
  {
    get: (_t, name: string) => {
      if (name === "then") return undefined;
      return (...args: unknown[]) => {
        calls.push([name, args]);
        if (name === "vault")
          return Promise.resolve({
            ready: true,
            protection: "file",
            entries,
            system: [],
            uses: [],
            proxy: false,
          });
        if (name === "installed" || name === "automations") return Promise.resolve([]);
        if (name === "vaultGroup") return Promise.resolve({ count: 2, removed: 2, kept: 0 });
        return Promise.resolve({});
      };
    },
  },
);
vi.mock("../src/state.js", async (orig) => ({
  ...(await orig<typeof import("../src/state.js")>()),
  getApi: () => fakeApi,
  refresh: () => Promise.resolve(),
}));
vi.mock("../src/components/Chat.js", () => ({ Chat: () => null }));
const confirms: string[] = [];
vi.mock("../src/components/dialogs.js", async (orig) => ({
  ...(await orig<typeof import("../src/components/dialogs.js")>()),
  askConfirm: (title: string) => {
    confirms.push(title);
    return Promise.resolve(true);
  },
}));

const { Keychain } = await import("../src/components/Keychain.js");
const { buildTree, groupPaths } = await import("../src/keychain-tree.js");

beforeEach(() => {
  lang.value = "it";
  calls.length = 0;
  confirms.length = 0;
});
afterEach(() => cleanup());

describe("keychain tree", () => {
  it("builds services, groups and sub-groups with counts", () => {
    const tree = buildTree(entries as never);
    expect(tree.map((s) => [s.service, s.count])).toEqual([
      ["Bianchi", 1],
      ["Cliente Rossi", 4],
    ]);
    const rossi = tree[1];
    expect(rossi?.entries.map((e) => e.label)).toEqual(["Sito"]);
    expect(rossi?.children.map((g) => [g.path, g.count])).toEqual([
      ["PC", 2],
      ["Server", 1],
    ]);
    expect(rossi?.children[0]?.children[0]?.path).toBe("PC/Ufficio");
    expect(groupPaths(entries as never, "cliente rossi")).toEqual(["PC", "PC/Ufficio", "Server"]);
  });

  it("draws the tree, collapses a level and opens everything on a search", async () => {
    const r = render(<Keychain />);
    await waitFor(() => r.getByText("Cliente Rossi"));
    expect(r.getByText("4 credenziali")).toBeTruthy();
    expect(r.getByText("PC03")).toBeTruthy();
    fireEvent.click(r.getByText("Cliente Rossi").closest("button") as HTMLElement);
    expect(r.queryByText("PC03")).toBeNull();
    const box = r.container.querySelector(".kc-search input") as HTMLInputElement;
    fireEvent.input(box, { target: { value: "pc04" } });
    await waitFor(() => expect(r.getByText("PC04")).toBeTruthy());
    expect(r.queryByText("NAS")).toBeNull();
  });

  it("deletes a group after our confirmation", async () => {
    const r = render(<Keychain />);
    await waitFor(() => r.getByText("Server"));
    fireEvent.click(r.getByLabelText("Elimina: Cliente Rossi / Server"));
    await waitFor(() => expect(calls.some(([n]) => n === "vaultGroup")).toBe(true));
    expect(confirms[0]).toContain("Cliente Rossi / Server");
    expect(calls.find(([n]) => n === "vaultGroup")?.[1][0]).toEqual({
      action: "delete",
      service: "Cliente Rossi",
      group: "Server",
    });
  });

  it("moves a group to another service and path", async () => {
    const r = render(<Keychain />);
    await waitFor(() => r.getByText("PC"));
    fireEvent.click(r.getByLabelText("Sposta o rinomina: Cliente Rossi / PC"));
    const inputs = await waitFor(() => {
      const f =
        r.container.ownerDocument.querySelectorAll<HTMLInputElement>("input[list^=kc-move]");
      expect(f.length).toBe(2);
      return f;
    });
    fireEvent.input(inputs[0] as HTMLInputElement, { target: { value: "Bianchi" } });
    fireEvent.input(inputs[1] as HTMLInputElement, { target: { value: "Postazioni" } });
    fireEvent.click(r.getByText("Sposta"));
    await waitFor(() => expect(calls.some(([n]) => n === "vaultGroup")).toBe(true));
    expect(calls.find(([n]) => n === "vaultGroup")?.[1][0]).toEqual({
      action: "move",
      service: "Cliente Rossi",
      group: "PC",
      toService: "Bianchi",
      toGroup: "Postazioni",
    });
  });

  it("applies who may use a whole service", async () => {
    const r = render(<Keychain />);
    await waitFor(() => r.getByText("Bianchi"));
    fireEvent.click(r.getByLabelText("Chi può usarle: Bianchi"));
    await waitFor(() => r.getByText("Applica a 1 credenziali"));
    fireEvent.click(r.getByText("Applica a 1 credenziali"));
    await waitFor(() => expect(calls.some(([n]) => n === "vaultGroup")).toBe(true));
    expect(calls.find(([n]) => n === "vaultGroup")?.[1][0]).toMatchObject({
      action: "allow",
      service: "Bianchi",
      group: "",
      allow: { allAgents: true, god: true },
    });
  });
});
