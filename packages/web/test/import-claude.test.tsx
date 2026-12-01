// @vitest-environment jsdom
// Claude Code from any place, conversation by conversation (p3.14.2, I.6): the place, what was
// recognised, the explorer with its switches, a conversation's preview, and what goes to the import.
import type { ClaudeConversationInfo, ClaudeOpened, ImportPreview } from "@redgiant/protocol";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lang } from "../src/i18n.js";

const calls: {
  open: unknown[];
  scan: string[];
  close: string[];
  discard: string[];
  apply?: { choices: Record<string, unknown>[] };
  archive: number;
} = { open: [], scan: [], close: [], discard: [], archive: 0 };

const opened: ClaudeOpened = {
  id: "cl_1",
  source: "folder",
  shape: "claude",
  label: "/mnt/disco/anna/.claude",
  refused: ["link-a-niente"],
  projects: [
    {
      id: "-home-anna-sito",
      name: "sito",
      path: "/home/anna/sito",
      onThisComputer: true,
      conversations: 4,
      conversationBytes: 3_000_000,
      tooBig: 1,
      memory: 2,
    },
    {
      id: "-vecchio-pc-shop",
      name: "shop",
      path: "/vecchio-pc/shop",
      onThisComputer: false,
      conversations: 1,
      conversationBytes: 20_000,
      tooBig: 0,
      memory: 0,
    },
  ],
};
const conv = (id: string, title: string, over: Partial<ClaudeConversationInfo> = {}) => ({
  id,
  title,
  firstAt: "2026-03-01T10:00:00Z",
  lastAt: "2026-03-02T10:00:00Z",
  userMessages: 3,
  assistantMessages: 4,
  approximate: false,
  size: 40_000,
  tooBig: false,
  imported: false,
  ...over,
});
const lists: Record<string, ClaudeConversationInfo[]> = {
  "-home-anna-sito": [
    conv("c1", "Sistemare il menu", { lastAt: "2026-03-05T10:00:00Z" }),
    conv("c2", "Pagina contatti", { approximate: true, userMessages: 100 }),
    conv("c3", "Già portata", { imported: true }),
    conv("c4", "Enorme", { tooBig: true, size: 60_000_000 }),
  ],
  "-vecchio-pc-shop": [conv("s1", "Carrello")],
};
const preview: ImportPreview = {
  id: "pv_9",
  read: 2,
  unreadable: [],
  left: [],
  items: [
    {
      id: "p1",
      kind: "project",
      source: "claude-code",
      from: "/home/anna/sito",
      name: "sito",
      preview: "",
      on: true,
      notes: [],
      project: {
        path: "/home/anna/sito",
        git: false,
        instructions: [],
        notes: 0,
        memory: 2,
        conversations: 4,
        conversationBytes: 3_000_000,
        conversationsTooBig: 1,
        secrets: [],
        machine: [],
        bytes: 3_000_000,
        modes: ["adopt", "copy"],
        claudeId: "-home-anna-sito",
      },
    },
    {
      id: "p2",
      kind: "project",
      source: "claude-code",
      from: "/vecchio-pc/shop",
      name: "shop",
      preview: "",
      on: false,
      notes: [],
      project: {
        path: "/vecchio-pc/shop",
        git: false,
        instructions: [],
        notes: 0,
        memory: 0,
        conversations: 1,
        conversationBytes: 20_000,
        conversationsTooBig: 0,
        secrets: [],
        machine: [],
        bytes: 20_000,
        modes: ["empty"],
        claudeId: "-vecchio-pc-shop",
      },
    },
  ],
};

const grant = (rights: string[]) => ({
  id: "g",
  controller: "me-fp",
  controllerName: "mini",
  target: "x",
  targetName: "x",
  rights,
  grantedAt: "2026-01-01T00:00:00Z",
  grantedFrom: "here",
});
const nodeView = (fp: string, name: string, status: string, rights: string[]) => ({
  fingerprint: fp,
  name,
  relation: "child",
  status,
  grants: rights.length ? [grant(rights)] : [],
  children: [],
});
const nodesState = {
  self: { fingerprint: "me-fp", name: "mini", ready: true },
  tree: {
    fingerprint: "me-fp",
    name: "mini",
    relation: "self",
    status: "online",
    grants: [],
    children: [
      nodeView("fp-desktop-0001", "Desktop", "online", ["use", "admin"]),
      nodeView("fp-laptop-00002", "Portatile", "offline", ["use", "admin"]),
      nodeView("fp-server-00003", "Server", "online", ["use"]),
    ],
  },
  pending: [],
  grants: [],
  placements: [],
};

vi.mock("../src/state.js", async (orig) => ({
  ...(await orig<typeof import("../src/state.js")>()),
  getApi: () =>
    new Proxy(
      {},
      {
        get: (_t, name) => {
          if (name === "claudeOpen")
            return (s: unknown) => {
              calls.open.push(s);
              return Promise.resolve(opened);
            };
          if (name === "nodes") return () => Promise.resolve(nodesState);
          if (name === "claudeConversations")
            return (_id: string, p: string) => Promise.resolve(lists[p] ?? []);
          if (name === "claudePreview")
            return (_id: string, _p: string, c: string) =>
              Promise.resolve({
                id: c,
                title: "t",
                truncated: true,
                messages: [
                  { role: "user", text: "Ciao, sistema il menu" },
                  { role: "assistant", text: "Fatto, ho cambiato il menu" },
                ],
              });
          if (name === "claudeScan")
            return (id: string) => {
              calls.scan.push(id);
              return Promise.resolve(preview);
            };
          if (name === "claudeClose")
            return (id: string) => {
              calls.close.push(id);
              return Promise.resolve({});
            };
          if (name === "importDiscard")
            return (id: string) => {
              calls.discard.push(id);
              return Promise.resolve({});
            };
          if (name === "claudeArchive")
            return (_f: unknown, progress: (a: number, b: number) => void) => {
              calls.archive++;
              progress(50, 100);
              return Promise.resolve({ uploadId: "up_1", bytes: 100 });
            };
          if (name === "importApply")
            return (b: { choices: Record<string, unknown>[] }) => {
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

beforeEach(() => {
  lang.value = "it";
  calls.open = [];
  calls.scan = [];
  calls.close = [];
  calls.discard = [];
  calls.archive = 0;
  delete calls.apply;
});
afterEach(() => cleanup());

const btn = (text: string) => {
  const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === text);
  if (!b) throw new Error(`no button «${text}»`);
  return b;
};
async function openFolder() {
  const r = render(<ImportFrom />);
  fireEvent.click(r.getByText("Claude Code, scegli tu"));
  fireEvent.click(await waitFor(() => btn("Una cartella")));
  const input = document.querySelector(
    'input[placeholder="/home/nome/.claude"]',
  ) as HTMLInputElement;
  fireEvent.input(input, { target: { value: "/mnt/disco/anna/.claude" } });
  fireEvent.click(btn("Apri"));
  await r.findByText(/Ho riconosciuto una cartella \.claude/);
  return r;
}
const switchOf = (label: string) =>
  document.querySelector(`[role="switch"][aria-label="${label}"]`) as HTMLElement;

describe("Claude Code explorer", () => {
  it("offers another machine: only online nodes we manage can be chosen, the others say why", async () => {
    const r = render(<ImportFrom />);
    fireEvent.click(r.getByText("Claude Code, scegli tu"));
    fireEvent.click(await waitFor(() => btn("Da un'altra macchina")));
    await r.findByText("Desktop");
    const row = (name: string) =>
      [...document.querySelectorAll<HTMLButtonElement>(".imp-node")].find((b) =>
        b.textContent?.startsWith(name),
      ) as HTMLButtonElement;
    expect(row("Desktop").disabled).toBe(false);
    expect(row("Portatile").disabled).toBe(true);
    expect(row("Portatile").textContent).toContain("Spenta");
    expect(row("Server").disabled).toBe(true);
    expect(row("Server").textContent).toContain("«gestire»");
    expect(btn("Apri").disabled).toBe(true);
    fireEvent.click(row("Desktop"));
    expect(btn("Apri").disabled).toBe(false);
    fireEvent.click(btn("Apri"));
    await r.findByText(/Ho riconosciuto/);
    expect(calls.open).toEqual([{ kind: "node", node: "fp-desktop-0001" }]);
  });

  it("offers the three places and opens a folder: shape, refused, projects", async () => {
    const r = render(<ImportFrom />);
    fireEvent.click(r.getByText("Claude Code, scegli tu"));
    await waitFor(() => btn("Questo computer"));
    btn("Un archivio");
    fireEvent.click(btn("Un archivio"));
    expect(document.body.textContent).toContain("comprimi la cartella «.claude» della tua home");
    fireEvent.click(btn("Una cartella"));
    const input = document.querySelector(
      'input[placeholder="/home/nome/.claude"]',
    ) as HTMLInputElement;
    fireEvent.input(input, { target: { value: "  /mnt/disco/anna/.claude " } });
    fireEvent.click(btn("Apri"));
    await r.findByText(/Ho riconosciuto una cartella \.claude in \/mnt\/disco\/anna\/\.claude/);
    expect(calls.open).toEqual([{ kind: "folder", path: "/mnt/disco/anna/.claude" }]);
    expect(document.body.textContent).toContain("link-a-niente");
    expect(document.body.textContent).toContain("sito");
    expect(document.body.textContent).toContain(
      "La cartella del progetto non è su questo computer",
    );
  });

  it("opens this computer's home", async () => {
    const r = render(<ImportFrom />);
    fireEvent.click(r.getByText("Claude Code, scegli tu"));
    fireEvent.click(await waitFor(() => btn("Apri")));
    await r.findByText(/Ho riconosciuto/);
    expect(calls.open).toEqual([{ kind: "home" }]);
  });

  it("an archive is sent with its bar and then opened", async () => {
    const r = render(<ImportFrom />);
    fireEvent.click(r.getByText("Claude Code, scegli tu"));
    fireEvent.click(await waitFor(() => btn("Un archivio")));
    const file = document.querySelector(
      'input[type="file"][accept*=".tar.gz"]',
    ) as HTMLInputElement;
    fireEvent.change(file, { target: { files: [new File(["x"], "claude.zip")] } });
    await r.findByText(/Ho riconosciuto/);
    expect(calls.archive).toBe(1);
    expect(calls.open).toEqual([{ kind: "archive", uploadId: "up_1" }]);
  });

  it("lists conversations, none chosen; too big cannot be chosen; all and none work", async () => {
    const r = await openFolder();
    fireEvent.click(r.getByText("sito"));
    await r.findByText("Sistemare il menu");
    expect(document.body.textContent).toContain("circa 104 messaggi");
    expect(document.body.textContent).toContain("già importata");
    expect(document.body.textContent).toContain("troppo grande");
    expect(document.querySelectorAll('[role="switch"][aria-checked="true"]').length).toBe(0);
    expect((switchOf("Enorme") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(switchOf("Pagina contatti"));
    expect(switchOf("Pagina contatti").getAttribute("aria-checked")).toBe("true");
    expect(document.body.textContent).toContain("scelte: 1");
    fireEvent.click(btn("Tutte"));
    expect(switchOf("Sistemare il menu").getAttribute("aria-checked")).toBe("true");
    expect(switchOf("Già portata").getAttribute("aria-checked")).toBe("false");
    expect(switchOf("Enorme").getAttribute("aria-checked")).toBe("false");
    fireEvent.click(btn("Nessuna"));
    expect(document.querySelectorAll('[role="switch"][aria-checked="true"]').length).toBe(0);
  });

  it("filters by words and shows a preview as a chat", async () => {
    const r = await openFolder();
    fireEvent.click(r.getByText("sito"));
    await r.findByText("Sistemare il menu");
    const q = document.querySelector('input[type="search"]') as HTMLInputElement;
    fireEvent.input(q, { target: { value: "contatti" } });
    await waitFor(() => expect(document.body.textContent).not.toContain("Sistemare il menu"));
    fireEvent.input(q, { target: { value: "" } });
    await r.findByText("Sistemare il menu");
    fireEvent.click(document.querySelectorAll(".imp-conv button[aria-expanded]")[0] as Element);
    await r.findByText("Fatto, ho cambiato il menu");
    expect(document.querySelector(".imp-bub.user")?.textContent).toContain("Ciao, sistema il menu");
  });

  it("scans with the choice and the import carries the chosen ids", async () => {
    const r = await openFolder();
    fireEvent.click(r.getByText("sito"));
    await r.findByText("Sistemare il menu");
    fireEvent.click(switchOf("Sistemare il menu"));
    fireEvent.click(switchOf("Pagina contatti"));
    // The project whose folder is elsewhere: bring it as a new empty one.
    fireEvent.click(btn("Portalo come progetto nuovo e vuoto"));
    fireEvent.click(btn("Continua (scelte: 2)"));
    await waitFor(() => expect(calls.scan).toEqual(["cl_1"]));
    await r.findByText("Cosa ho trovato");
    expect(document.body.textContent).toContain("Conversazioni scelte una per una: 2");
    fireEvent.click(btn("Importa 2"));
    await waitFor(() => expect(calls.apply).toBeDefined());
    expect(calls.apply?.choices).toEqual([
      { id: "p1", on: true, conversationIds: ["c1", "c2"] },
      { id: "p2", on: true, conversationIds: [], mode: "empty" },
    ]);
    expect(calls.close).toEqual([]);
  });

  it("cancel closes the source; leaving the preview drops it", async () => {
    const r = await openFolder();
    fireEvent.click(btn("Annulla"));
    expect(calls.close).toEqual(["cl_1"]);
    cleanup();
    const r2 = await openFolder();
    fireEvent.click(btn("Continua senza conversazioni"));
    await r2.findByText("Cosa ho trovato");
    fireEvent.click(btn("Annulla"));
    expect(calls.discard).toEqual(["pv_9"]);
    void r;
  });
});
