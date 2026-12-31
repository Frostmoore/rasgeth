// @vitest-environment jsdom
// 3.20.10: a project whose name is taken can go into the existing one instead of «name 2»; the page says what
// will happen to the files, and the choice goes with the import.
import type { ImportPreview } from "@redgiant/protocol";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lang } from "../src/i18n.js";

const calls: { scan?: unknown; apply?: unknown } = {};
const preview: ImportPreview = {
  id: "pv_1",
  read: 1,
  unreadable: [],
  left: [],
  items: [
    {
      id: "i1",
      kind: "project",
      source: "claude-code",
      from: "/home/ana/code/site",
      name: "site",
      preview: "# Site",
      on: true,
      notes: [
        { code: "secrets-out", arg: "1" },
        { code: "machine-lines", arg: "1" },
      ],
      exists: "taken",
      project: {
        existing: { id: "site", name: "site", orchestrator: false, folder: "has-files" },
        path: "/home/ana/code/site",
        remote: "https://git.home.lan/ana/site.git",
        git: true,
        instructions: ["CLAUDE.md"],
        notes: 3,
        memory: 2,
        conversations: 4,
        conversationBytes: 2_500_000,
        secrets: [".env"],
        machine: [{ file: "CLAUDE.md", line: 2, text: "Deploy with `ssh web1`.", why: "ssh" }],
        bytes: 5_000_000,
        modes: ["adopt", "copy", "clone"],
      },
    },
  ],
};

vi.mock("../src/state.js", async (orig) => ({
  ...(await orig<typeof import("../src/state.js")>()),
  getApi: () =>
    new Proxy(
      {},
      {
        get: (_t, name) => {
          if (name === "importScan")
            return (p: unknown) => {
              calls.scan = p;
              return Promise.resolve(preview);
            };
          if (name === "importApply")
            return (b: unknown) => {
              calls.apply = b;
              return Promise.resolve({
                id: "job_1",
                kind: "import_apply",
                state: "running",
                steps: [],
              });
            };
          return () => Promise.resolve([]);
        },
      },
    ),
}));

const { ImportFrom } = await import("../src/components/ImportFrom.js");
const { projects } = await import("../src/state.js");

beforeEach(() => {
  lang.value = "it";
  projects.value = [
    { id: "site", ownerId: "me", name: "site", path: "/data/workspaces/me/site", createdAt: "x" },
  ] as never;
});
afterEach(() => cleanup());

describe("import into an existing project", () => {
  it("offers the project that exists, says what happens to the files, and sends the choice", async () => {
    const { getByText, findByText, container } = render(<ImportFrom />);
    fireEvent.click(getByText("Cerca sul mio computer"));
    const go = await waitFor(() => {
      const b = [...document.querySelectorAll("button")].find(
        (x) => x.textContent?.trim() === "Cerca",
      );
      if (!b) throw new Error("no Cerca button");
      return b;
    });
    fireEvent.click(go);
    await findByText("site");
    expect(container.textContent).toContain("C'è già un progetto che si chiama «site»");
    // Today's behaviour is the first choice: nothing about an existing project is sent.
    fireEvent.click(getByText("Mettilo in un progetto esistente"));
    fireEvent.click(getByText("Copialo"));
    expect(container.textContent).toContain("nessuno viene copiato né sovrascritto");
    expect(container.textContent).toContain("si crea ora, non ne ha");
    fireEvent.click(getByText("Importa 1", { exact: false }));
    await waitFor(() =>
      expect(calls.apply).toMatchObject({
        id: "pv_1",
        choices: [{ id: "i1", on: true, intoProject: "site" }],
      }),
    );
  });

  it("without the choice sends no existing project", async () => {
    const { getByText, findByText } = render(<ImportFrom />);
    fireEvent.click(getByText("Cerca sul mio computer"));
    const go = await waitFor(() => {
      const b = [...document.querySelectorAll("button")].find(
        (x) => x.textContent?.trim() === "Cerca",
      );
      if (!b) throw new Error("no Cerca button");
      return b;
    });
    fireEvent.click(go);
    await findByText("site");
    fireEvent.click(getByText("Importa 1", { exact: false }));
    await waitFor(() => expect(calls.apply).toBeDefined());
    expect(JSON.stringify(calls.apply)).not.toContain("intoProject");
  });
});
