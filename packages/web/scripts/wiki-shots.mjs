// 3.14.0, the collection's wiki in the page: settings, pages, a page, proposals, checks.
// Usage: node wiki-shots.mjs <url> <token> <outdir>   (demo started with DEMO_KNOWLEDGE=1)
// The wiki's own routes are acted out here (the demo server has no curator): the page is real.
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";

const [url, token, out] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const browser = await chromium.launch();

const ago = (h) => new Date(Date.now() - h * 3600_000).toISOString();
const pages = [
  [
    "garanzia",
    "Garanzia della lavatrice",
    "Dura ventiquattro mesi dalla data dello scontrino.",
    "curator",
    ["assistenza"],
    [],
  ],
  [
    "assistenza",
    "Assistenza",
    "Come chiamare il centro e cosa tenere a portata di mano.",
    "human",
    [],
    ["garanzia"],
  ],
  [
    "filtro",
    "Pulizia del filtro",
    "Ogni mese, con la macchina spenta.",
    "curator",
    ["assistenza"],
    [],
  ],
].map(([slug, title, summary, by, links, backlinks], i) => ({
  slug,
  title,
  summary,
  by,
  sources: ["42"],
  links,
  backlinks,
  updated: ago(2 + i * 20),
  changes: 2,
}));
const bodies = {
  garanzia:
    "# Garanzia della lavatrice\n\nLa garanzia del produttore dura **ventiquattro mesi** dalla data dello scontrino [Manuale, p. 3](#kb:42).\n\nPer chiedere l'assistenza vedi [[Assistenza]]. Il filtro va pulito come descritto in [[Pulizia del filtro]].\n",
  assistenza:
    "# Assistenza\n\nChiama il centro al numero verde e tieni a portata di mano lo scontrino.\n",
  filtro: "# Pulizia del filtro\n\nOgni mese, con la macchina spenta [Manuale, p. 12](#kb:42).\n",
};
const status = {
  collectionId: "x",
  settings: { on: true, lintEvery: "week" },
  pages: 3,
  pending: 1,
  queued: 0,
  running: false,
  lastRunAt: ago(2),
  lastLintAt: ago(30),
  spentUsd: 0.42,
  schema: "# Regole della wiki\n\nPagine brevi, una per argomento. Ogni frase cita la fonte.",
  schemaIsDefault: false,
};
const proposal = {
  collectionId: "x",
  proposalId: "wp_1",
  slug: "assistenza",
  title: "Assistenza",
  summary: "",
  sources: ["42"],
  reason: "human_page",
  at: ago(1),
  body: "# Assistenza\n\nChiama il centro al numero verde 800 123 456.\nTieni a portata di mano lo scontrino e il modello.\n",
  current: {
    title: "Assistenza",
    by: "human",
    body: "# Assistenza\n\nChiama il centro al numero verde e tieni a portata di mano lo scontrino.\n",
  },
};
const report = {
  collectionId: "x",
  reportId: "wr_1",
  at: ago(30),
  fixed: ["filtro"],
  notes: [
    { kind: "orphan", slugs: ["filtro"], text: "Nessun'altra pagina richiama questa." },
    {
      kind: "contradiction",
      slugs: ["garanzia", "assistenza"],
      text: "Una pagina dice ventiquattro mesi, l'altra dodici.",
    },
  ],
};
const history = [
  {
    seq: 9,
    ts: ago(2),
    kind: "update",
    by: "curator",
    title: "Garanzia della lavatrice",
    before: null,
  },
  {
    seq: 5,
    ts: ago(50),
    kind: "create",
    by: "curator",
    title: "Garanzia della lavatrice",
    before: null,
  },
];

async function mock(page) {
  const json = (route, body) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/knowledge/collections", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const res = await route.fetch();
    const j = await res.json();
    j.collections = j.collections.map((c, i) =>
      i === 0 ? { ...c, wiki: { on: true, lintEvery: "week" } } : c,
    );
    status.collectionId = j.collections[0]?.id ?? "x";
    return route.fulfill({ response: res, json: j });
  });
  await page.route(/\/api\/knowledge\/collections\/[^/]+\/wiki(\/.*)?(\?.*)?$/, (route) => {
    const u = new URL(route.request().url());
    const p = u.pathname.replace(/^.*\/wiki/, "");
    if (p === "") return json(route, status);
    if (p === "/pages") return json(route, { pages });
    if (p.startsWith("/pages/")) {
      const slug = p.slice(7);
      return json(route, {
        ...pages.find((x) => x.slug === slug),
        body: bodies[slug],
        citations: [
          {
            collectionId: "x",
            documentId: "7",
            chunkId: "42",
            source: "folder",
            path: "/docs/manuale-lavatrice.pdf",
            title: "Manuale lavatrice",
            page: 3,
          },
        ],
      });
    }
    if (p === "/history") return json(route, { history });
    if (p === "/proposals") return json(route, { proposals: [proposal] });
    if (p === "/reports") return json(route, { reports: [report] });
    if (p === "/generated")
      return json(route, {
        index: pages.map((x) => `- [${x.title}](${x.slug}.md) — ${x.summary}`).join("\n"),
        log: "# Registro\n",
      });
    return json(route, { ok: true });
  });
}

for (const [device, viewport] of [
  ["desktop", { width: 1440, height: 900 }],
  ["phone", { width: 390, height: 844 }],
])
  for (const scheme of ["light", "dark"]) {
    const page = await browser.newPage({ viewport, colorScheme: scheme, locale: "it-IT" });
    page.on("pageerror", (e) => console.error("pageerror:", e.message));
    await mock(page);
    await page.goto(`${url}/#token=${token}`);
    await page.evaluate(() => {
      localStorage.clear();
      localStorage.setItem("rg.lang", "it");
      localStorage.setItem("rg.newsSeen", "3.14.0");
      localStorage.setItem("rg.remoteNotice", "hidden");
    });
    await page.goto(`${url}/#token=${token}`);
    await page.waitForSelector(".bar, .bar-settings, .settings-nav", { timeout: 20000 });
    if (device === "phone") {
      await page.locator(".icon-button.menu").click();
      await page.waitForTimeout(500);
      await page.locator(".bar-settings").first().click();
      await page.waitForTimeout(800);
      // On a phone the sections are a list that opens from the title.
      await page.locator("button:visible", { hasText: "Generale" }).first().click();
      await page.getByText("Conoscenza", { exact: true }).locator("visible=true").first().click();
    } else {
      await page.locator(".bar-settings").first().click();
      await page.locator(".settings-nav button", { hasText: "Conoscenza" }).click();
    }
    await page.waitForTimeout(1000);
    const shot = (n) => page.screenshot({ path: `${out}/${device}-${scheme}-${n}.png` });
    await page.locator(".kb-cols button, .kb-cols .sb-box").first().click();
    await page.waitForSelector(".kb-window");
    await page.locator(".wk-settings").scrollIntoViewIfNeeded();
    await page.waitForTimeout(800);
    await shot("1-settings");
    await page.getByRole("button", { name: "Apri la wiki" }).click();
    await page.waitForSelector(".wk-pages");
    await page.waitForTimeout(500);
    await shot("2-pages");
    await page.locator(".wk-pages button", { hasText: "Garanzia" }).click();
    await page.waitForSelector(".wk-text a[href='#wiki:assistenza']");
    await page.getByRole("button", { name: /Modifiche/ }).click();
    await page.waitForTimeout(500);
    await shot("3-page");
    await page
      .locator(".wk-page-modal header button, .wk-page-modal [aria-label='Chiudi']")
      .last()
      .click();
    await page
      .getByText(/^Proposte \(/)
      .first()
      .click();
    await page.waitForSelector(".wk-diff");
    await shot("4-proposals");
    await page.getByText("Controlli", { exact: true }).click();
    await page.waitForSelector(".wk-note");
    await shot("5-checks");
    await page.close();
  }
await browser.close();
