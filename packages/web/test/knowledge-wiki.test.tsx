// @vitest-environment jsdom
// 3.14.0, the collection's wiki in the page: its settings in the collection's window, the pages
// (list, filter, a page with its links), the history where only the latest change can be undone
// (asked in our window), proposals approved or rejected, the notes of the periodic check, and a
// search hit that is a wiki page. No emoji.
import type {
  KnowledgeCollection,
  WikiHistoryEntry,
  WikiPageFull,
  WikiProposalView,
  WikiStatus,
} from "@redgiant/protocol";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Dialogs } from "../src/components/dialogs.js";
import { dictionaries, lang } from "../src/i18n.js";

const calls: [string, unknown[]][] = [];
const STATUS: WikiStatus = {
  collectionId: "kc_1",
  settings: { on: true },
  pages: 2,
  pending: 1,
  queued: 0,
  running: false,
  lastRunAt: "2026-11-29T10:00:00Z",
  lastLintAt: null,
  spentUsd: 0.42,
  tokensIn: 41_000,
  tokensOut: 3_500,
  lastModel: "gpt-6-astra",
  schema: "# Wiki rules\nShort pages.",
  schemaIsDefault: true,
};
const PAGES = [
  {
    slug: "garanzia",
    title: "Garanzia",
    summary: "Dura ventiquattro mesi.",
    by: "curator" as const,
    sources: ["42"],
    links: ["assistenza"],
    backlinks: [],
    updated: "2026-11-29T09:00:00Z",
    changes: 2,
  },
  {
    slug: "assistenza",
    title: "Assistenza",
    summary: "Come chiamare il centro.",
    by: "human" as const,
    sources: [],
    links: [],
    backlinks: ["garanzia"],
    updated: "2026-11-28T09:00:00Z",
    changes: 1,
  },
];
const FULL: Record<string, WikiPageFull> = {
  garanzia: {
    ...(PAGES[0] as (typeof PAGES)[0]),
    sources: ["42", "43"],
    citations: [
      {
        collectionId: "kc_1",
        documentId: "7",
        chunkId: "42",
        source: "folder",
        path: "/docs/manuale.pdf",
        title: "Manuale",
        page: 3,
      },
    ],
    body: "# Garanzia\n\nDura 24 mesi [fonte](#kb:42). Vedi [[Assistenza]].",
  },
  assistenza: { ...(PAGES[1] as (typeof PAGES)[1]), body: "# Assistenza\n\nChiama il centro." },
};
const HISTORY: WikiHistoryEntry[] = [
  {
    seq: 9,
    ts: "2026-11-29T09:00:00Z",
    kind: "update",
    by: "curator",
    title: "Garanzia",
    before: null,
  },
  {
    seq: 5,
    ts: "2026-11-28T09:00:00Z",
    kind: "create",
    by: "curator",
    title: "Garanzia",
    before: null,
  },
];
const PROPOSAL: WikiProposalView = {
  collectionId: "kc_1",
  proposalId: "wp_1",
  slug: "assistenza",
  title: "Assistenza",
  summary: "",
  body: "# Assistenza\n\nChiama il centro al numero verde.",
  sources: [],
  reason: "human_page",
  at: "2026-11-29T09:30:00Z",
  current: { title: "Assistenza", body: "# Assistenza\n\nChiama il centro.", by: "human" },
};
const COLLECTION: KnowledgeCollection = {
  id: "kc_1",
  name: "Manuali",
  scope: { kind: "all" },
  language: "italian",
  createdAt: "2026-11-08T00:00:00Z",
  documents: 12,
  chunks: 300,
  wiki: { on: true },
};
const answers: Record<string, (...a: unknown[]) => unknown> = {
  knowledgeStatus: () => ({
    ocr: {
      on: false,
      engine: "simple",
      languages: ["eng"],
      ready: false,
      downloading: false,
      waiting: 2,
    },
    settings: { ocr: { on: false, engine: "simple", languages: ["eng"] } },
  }),
  jobs: () => [],
  wikiStatus: () => STATUS,
  wikiPages: () => ({ pages: PAGES }),
  wikiPage: (_c, slug) => FULL[slug as string],
  wikiHistory: () => ({ history: HISTORY }),
  wikiProposals: () => ({ proposals: [PROPOSAL] }),
  wikiReports: () => ({
    reports: [
      {
        collectionId: "kc_1",
        reportId: "wr_1",
        at: "2026-11-29T11:00:00Z",
        fixed: [],
        notes: [
          { kind: "orphan", slugs: ["assistenza"], text: "Nessun'altra pagina la richiama." },
        ],
      },
    ],
  }),
  wikiGenerated: () => ({ index: "# Index\n\n- [Garanzia](garanzia.md) - x\n", log: "# Log\n" }),
  models: () => [],
};
const fakeApi = new Proxy(
  {},
  {
    get: (_t, name: string) => {
      if (name === "then") return undefined;
      return (...args: unknown[]) => {
        calls.push([name, args]);
        return Promise.resolve(answers[name]?.(...args) ?? { ok: true });
      };
    },
  },
);
vi.mock("../src/state.js", async (orig) => ({
  ...(await orig<typeof import("../src/state.js")>()),
  getApi: () => fakeApi,
}));

const { WikiBrowser, WikiSection } = await import("../src/components/KnowledgeWiki.js");
const { renderWikiPage, lineDiff } = await import("../src/markdown.js");

const EMOJI = /\p{Extended_Pictographic}/u;
const named = (name: string) => calls.filter(([n]) => n === name);

beforeEach(() => {
  calls.length = 0;
  lang.value = "it";
});
afterEach(cleanup);

describe("the wiki's settings", () => {
  it("turns the wiki on and saves each choice with the collection", async () => {
    const off = { ...COLLECTION, wiki: undefined } as KnowledgeCollection;
    const ui = render(<WikiSection c={off} onChanged={async () => {}} onOpen={() => {}} />);
    fireEvent.click(ui.getByRole("switch", { name: "Scrivi una wiki" }));
    await waitFor(() => expect(named("updateKnowledgeCollection")).toHaveLength(1));
    expect(named("updateKnowledgeCollection")[0]?.[1]).toEqual(["kc_1", { wiki: { on: true } }]);
  });

  it("asks which document reader in the collection's wiki section when scans wait", async () => {
    const ui = render(<WikiSection c={COLLECTION} onChanged={async () => {}} onOpen={() => {}} />);
    await ui.findByText("Scansioni e foto in attesa: 2");
    expect(ui.getByText("Lettore di documenti con un modello")).toBeTruthy();
    expect(ui.getByText("Lettore semplice")).toBeTruthy();
    fireEvent.click(ui.getByText("Scarica il lettore (1,1 GB) e leggili"));
    await waitFor(() => expect(named("setKnowledgeSettings")).toHaveLength(1));
    expect(named("setKnowledgeSettings")[0]?.[1]).toEqual([
      { ocr: { on: true, engine: "model", languages: ["eng"] } },
    ]);
  });

  it("with the wiki on: asks first, the budget, the check, the rules, run and check now", async () => {
    const opened = vi.fn();
    const ui = render(<WikiSection c={COLLECTION} onChanged={async () => {}} onOpen={opened} />);
    await ui.findByText(/Pagine: 2/);
    // 3.14.1: the model and the tokens, so a subscription's 0 $ still says what was used.
    expect(ui.getByText(/45k token con gpt-6-astra/)).toBeTruthy();
    fireEvent.click(ui.getByRole("switch", { name: "Chiedimi prima di cambiare le pagine" }));
    await waitFor(() => expect(named("updateKnowledgeCollection")).toHaveLength(1));
    expect(named("updateKnowledgeCollection")[0]?.[1]).toEqual([
      "kc_1",
      { wiki: { on: true, askFirst: true } },
    ]);
    fireEvent.input(ui.getByLabelText("Quanto può spendere al massimo, in dollari"), {
      target: { value: "5,5" },
    });
    fireEvent.click(ui.getByText("Imposta"));
    await waitFor(() => expect(named("updateKnowledgeCollection")).toHaveLength(2));
    expect(named("updateKnowledgeCollection")[1]?.[1]).toEqual([
      "kc_1",
      { wiki: { on: true, budgetUsd: 5.5 } },
    ]);
    fireEvent.click(ui.getByText("Ogni settimana"));
    await waitFor(() => expect(named("updateKnowledgeCollection")).toHaveLength(3));
    expect(named("updateKnowledgeCollection")[2]?.[1]).toEqual([
      "kc_1",
      { wiki: { on: true, lintEvery: "week" } },
    ]);
    fireEvent.input(ui.getByLabelText("Regole della wiki"), { target: { value: "# Mie regole" } });
    fireEvent.click(ui.getByText("Salva le regole"));
    await waitFor(() => expect(named("setWikiSchema")[0]?.[1]).toEqual(["kc_1", "# Mie regole"]));
    fireEvent.click(ui.getByText("Torna alle regole predefinite"));
    await waitFor(() => expect(named("setWikiSchema")[1]?.[1]).toEqual(["kc_1", ""]));
    fireEvent.click(ui.getByText("Aggiorna ora"));
    fireEvent.click(ui.getByText("Controlla ora"));
    await waitFor(() => expect(named("wikiLint")).toHaveLength(1));
    expect(named("wikiRun")).toHaveLength(1);
    fireEvent.click(ui.getByText("Apri la wiki"));
    expect(opened).toHaveBeenCalled();
  });
});

describe("browsing the wiki", () => {
  it("lists the pages, filters them and opens one with its links and sources", async () => {
    const ui = render(
      <>
        <WikiBrowser c={COLLECTION} onClose={() => {}} />
        <Dialogs />
      </>,
    );
    await ui.findByText("Garanzia");
    expect(ui.getByText("Scritta da Rasgeth")).toBeTruthy();
    expect(ui.getByText("Scritta da te")).toBeTruthy();
    fireEvent.input(ui.getByLabelText("Cerca nelle pagine"), { target: { value: "centro" } });
    expect(ui.queryByText("Garanzia")).toBeNull();
    fireEvent.input(ui.getByLabelText("Cerca nelle pagine"), { target: { value: "" } });
    fireEvent.click(ui.getByText("Garanzia"));
    const link = await waitFor(() => {
      const a = document.querySelector("a[href='#wiki:assistenza']");
      if (!a) throw new Error("no link yet");
      return a;
    });
    expect(document.querySelector("a[href='#kb:42']")).toBeTruthy();
    // Sources by their document; a missing one falls back to its number.
    expect(ui.getByText("Manuale, pagina 3")).toBeTruthy();
    expect(ui.getByText("Fonte 2")).toBeTruthy();
    fireEvent.click(link);
    await waitFor(() => expect(named("wikiPage").some((c) => c[1][1] === "assistenza")).toBe(true));
  });

  it("shows «Annulla questa modifica» only on the latest change, and asks first", async () => {
    const ui = render(
      <>
        <WikiBrowser c={COLLECTION} slug="garanzia" onClose={() => {}} />
        <Dialogs />
      </>,
    );
    fireEvent.click(await ui.findByText(/Modifiche \(2\)/));
    await ui.findByText("Creata");
    expect(ui.getAllByText("Annulla questa modifica")).toHaveLength(1);
    fireEvent.click(ui.getByText("Annulla questa modifica"));
    expect(named("wikiUndo")).toHaveLength(0);
    await ui.findByText("Annullare l'ultima modifica a «Garanzia»?");
    fireEvent.click(ui.getAllByText("Annulla questa modifica").at(-1) as HTMLElement);
    await waitFor(() => expect(named("wikiUndo")).toHaveLength(1));
    expect(named("wikiUndo")[0]?.[1]).toEqual(["kc_1", 9]);
  });

  it("edits a page in place and saves it with PUT", async () => {
    const ui = render(<WikiBrowser c={COLLECTION} slug="assistenza" onClose={() => {}} />);
    fireEvent.click(await ui.findByText("Modifica"));
    fireEvent.input(ui.getByLabelText("Testo della pagina"), { target: { value: "# Nuova" } });
    fireEvent.click(ui.getByText("Salva"));
    await waitFor(() => expect(named("wikiEditPage")).toHaveLength(1));
    expect(named("wikiEditPage")[0]?.[1]).toEqual([
      "kc_1",
      "assistenza",
      { title: "Assistenza", summary: "Come chiamare il centro.", body: "# Nuova" },
    ]);
  });

  it("approves and rejects proposals, showing what changes", async () => {
    const ui = render(<WikiBrowser c={COLLECTION} onClose={() => {}} />);
    await ui.findByText("Garanzia");
    fireEvent.click(ui.getByText(/^Proposte \(1\)$/));
    await ui.findByText("Una pagina tua");
    expect(ui.getByText("Proposte da approvare")).toBeTruthy();
    expect(document.querySelectorAll(".wk-line.add").length).toBeGreaterThan(0);
    expect(document.querySelectorAll(".wk-line.del").length).toBeGreaterThan(0);
    fireEvent.click(ui.getByText("Approva"));
    await waitFor(() => expect(named("wikiDecide")).toHaveLength(1));
    expect(named("wikiDecide")[0]?.[1]).toEqual(["kc_1", "wp_1", "approved"]);
    fireEvent.click(ui.getByText("Rifiuta"));
    await waitFor(() => expect(named("wikiDecide")).toHaveLength(2));
    expect(named("wikiDecide")[1]?.[1]).toEqual(["kc_1", "wp_1", "rejected"]);
  });

  it("lists the notes of the check with a link to the page", async () => {
    const ui = render(<WikiBrowser c={COLLECTION} onClose={() => {}} />);
    await ui.findByText("Garanzia");
    fireEvent.click(ui.getByText("Controlli"));
    await ui.findByText(
      "Nessuna pagina la richiama".replace("Nessuna", "Nessuno") && "Nessuno la richiama",
    );
    fireEvent.click(ui.getAllByText("Assistenza").at(-1) as HTMLElement);
    await waitFor(() => expect(named("wikiPage").some((c) => c[1][1] === "assistenza")).toBe(true));
  });
});

describe("pure helpers and texts", () => {
  it("turns [[links]] and relative .md links into wiki links, and keeps citations", () => {
    const html = renderWikiPage("A [[Garanzia lavatrice]] e [x](altra-pagina.md) e [f](#kb:7)");
    expect(html).toContain('href="#wiki:garanzia-lavatrice"');
    expect(html).toContain('href="#wiki:altra-pagina"');
    expect(html).toContain('href="#kb:7"');
    expect(renderWikiPage("<script>alert(1)</script>")).not.toContain("<script");
  });

  it("diffs lines: what goes, what stays, what is new", () => {
    expect(lineDiff("a\nb\nc", "a\nx\nc").map((l) => `${l.kind}:${l.text}`)).toEqual([
      "same:a",
      "del:b",
      "add:x",
      "same:c",
    ]);
  });

  it("has every wiki text in Italian and English, without emoji", () => {
    const keys = Object.keys(dictionaries.en).filter((k) => k.startsWith("wk"));
    expect(keys.length).toBeGreaterThan(60);
    for (const k of keys) {
      const it = dictionaries.it[k as keyof typeof dictionaries.it];
      const en = dictionaries.en[k as keyof typeof dictionaries.en];
      expect(it, k).toBeTruthy();
      expect(EMOJI.test(it) || EMOJI.test(en), k).toBe(false);
    }
  });
});
