// p3.14.2 (I.6), Claude Code from any place, conversation by conversation: the import window's choice of
// place, the explorer with a long list, a conversation read and an archive going up with its bar.
// Usage: node import-ui-shots.mjs <url> <token> <outdir>   (a demo server started apart)
// The import routes are acted out here with Playwright `route`; the page is the real one.
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";

const [url, token, out] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const browser = await chromium.launch();

const titles = [
  "Sistemare il menu in alto sul telefono",
  "Pagina dei contatti con la mappa",
  "Perché il carrello si svuota quando cambio lingua",
  "Prezzi in euro e in dollari",
  "Come faccio il backup del database",
  "Una conversazione con un titolo molto lungo che deve andare a capo senza rompere la riga e senza uscire dal bordo della finestra",
  "Test dei pagamenti",
  "Colori del tema scuro",
  "Cartella immagini enorme",
  "Newsletter di marzo",
];
const day = (n) => new Date(Date.UTC(2026, 2, 1 + n, 10)).toISOString();
const convs = Array.from({ length: 28 }, (_, i) => ({
  id: `c${i}`,
  title: titles[i % titles.length],
  firstAt: day(i),
  lastAt: day(i + (i % 3)),
  userMessages: 5 + i,
  assistantMessages: 6 + i,
  approximate: i % 7 === 3,
  size: 30_000 + i * 90_000,
  tooBig: i === 8,
  imported: i === 2,
}));
convs[8].size = 61_000_000;
const opened = {
  id: "cl_1",
  source: "folder",
  shape: "claude",
  label: "/mnt/archive1/vecchio-pc/anna/.claude",
  refused: [],
  projects: [
    {
      id: "-home-anna-sito",
      name: "sito-negozio",
      path: "/home/anna/lavoro/sito-negozio",
      onThisComputer: true,
      conversations: 28,
      conversationBytes: 31_000_000,
      tooBig: 1,
      memory: 3,
    },
    {
      id: "-vecchio-pc-ricette",
      name: "ricette",
      path: "/vecchio-pc/anna/ricette",
      onThisComputer: false,
      conversations: 6,
      conversationBytes: 2_100_000,
      tooBig: 0,
      memory: 0,
    },
  ],
};
const chat = {
  id: "c0",
  title: titles[0],
  truncated: true,
  messages: [
    { role: "user", text: "Il menu in alto sul telefono si sovrappone al logo. Puoi sistemarlo?" },
    {
      role: "assistant",
      text: "Certo. Ho guardato il foglio di stile: il menu è fissato con una posizione assoluta. Lo sposto sotto il logo e lo trasformo in una colonna quando lo schermo è stretto.",
    },
    { role: "user", text: "Perfetto, e il pulsante del carrello?" },
    {
      role: "assistant",
      text: "Resta a destra, ma più piccolo. La chiave del servizio qui sotto è nascosta: [segreto nascosto].",
    },
  ],
};

async function mock(page, withArchive) {
  const json = (route, body) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/import/claude/**", (route) => {
    const u = new URL(route.request().url());
    const p = u.pathname;
    if (p.endsWith("/open")) return json(route, opened);
    if (p.endsWith("/preview")) return json(route, chat);
    if (p.includes("-vecchio-pc-ricette/conversations"))
      return json(
        route,
        convs.slice(0, 6).map((c, i) => ({ ...c, id: `r${i}` })),
      );
    if (p.endsWith("/conversations")) return json(route, convs);
    return json(route, {});
  });
  await page.route("**/api/import/history", (route) => json(route, []));
  if (withArchive)
    await page.addInitScript(() => {
      const open = XMLHttpRequest.prototype.open;
      const send = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function (m, u, ...r) {
        this.__u = String(u);
        return open.call(this, m, u, ...r);
      };
      XMLHttpRequest.prototype.send = function (body) {
        if (!this.__u.includes("/api/import/claude/archive")) return send.call(this, body);
        let sent = 0;
        const total = body.size;
        setInterval(() => {
          sent = Math.min(total * 0.43, sent + total / 40);
          this.upload.onprogress?.({ loaded: sent, total });
        }, 150);
      };
    });
}

for (const [device, viewport] of [
  ["desktop", { width: 1440, height: 900 }],
  ["phone", { width: 390, height: 844 }],
])
  for (const scheme of ["light", "dark"]) {
    const page = await browser.newPage({ viewport, colorScheme: scheme, locale: "it-IT" });
    page.on("pageerror", (e) => console.error("pageerror:", e.message));
    await mock(page, true);
    await page.goto(`${url}/#token=${token}`);
    await page.evaluate(() => {
      localStorage.clear();
      localStorage.setItem("rg.lang", "it");
      localStorage.setItem("rg.newsSeen", "9.9.9");
      localStorage.setItem("rg.remoteNotice", "hidden");
    });
    await page.goto(`${url}/#token=${token}`);
    await page.waitForSelector(".bar, .bar-settings, .settings-nav", { timeout: 20000 });
    if (device === "phone") {
      await page.locator(".icon-button.menu").click();
      await page.waitForTimeout(500);
      await page.locator(".bar-settings").first().click();
      await page.waitForTimeout(800);
      await page.locator("button:visible", { hasText: "Generale" }).first().click();
      await page.getByText("Importa", { exact: true }).locator("visible=true").first().click();
    } else {
      await page.locator(".bar-settings").first().click();
      await page.locator(".settings-nav button", { hasText: "Importa" }).click();
    }
    await page.waitForTimeout(1000);
    const shot = (n) => page.screenshot({ path: `${out}/${device}-${scheme}-${n}.png` });
    await shot("0-ways");
    await page.getByText("Claude Code, scegli tu").first().click();
    await page.waitForSelector(".imp-window");
    await shot("1-source");
    await page
      .locator(".imp-window")
      .getByRole("button", { name: "Una cartella", exact: true })
      .click();
    await page
      .locator(".imp-window input.wz-field")
      .first()
      .fill("/mnt/archive1/vecchio-pc/anna/.claude");
    await shot("2-folder");
    await page
      .locator(".imp-window")
      .getByRole("button", { name: "Un archivio", exact: true })
      .click();
    await shot("3-archive");
    await page
      .locator("input[type=file]")
      .last()
      .setInputFiles({
        name: "claude-anna.zip",
        mimeType: "application/zip",
        buffer: Buffer.alloc(6_000_000),
      });
    await page.waitForSelector(".imp-sending .ui-bar");
    await page.waitForTimeout(2500);
    await shot("4-uploading");
    await page.close();

    const p2 = await browser.newPage({ viewport, colorScheme: scheme, locale: "it-IT" });
    p2.on("pageerror", (e) => console.error("pageerror:", e.message));
    await mock(p2, false);
    await p2.goto(`${url}/#token=${token}`);
    await p2.evaluate(() => {
      localStorage.clear();
      localStorage.setItem("rg.lang", "it");
      localStorage.setItem("rg.newsSeen", "9.9.9");
      localStorage.setItem("rg.remoteNotice", "hidden");
    });
    await p2.goto(`${url}/#token=${token}`);
    await p2.waitForSelector(".bar, .bar-settings, .settings-nav", { timeout: 20000 });
    if (device === "phone") {
      await p2.locator(".icon-button.menu").click();
      await p2.waitForTimeout(500);
      await p2.locator(".bar-settings").first().click();
      await p2.waitForTimeout(800);
      await p2.locator("button:visible", { hasText: "Generale" }).first().click();
      await p2.getByText("Importa", { exact: true }).locator("visible=true").first().click();
    } else {
      await p2.locator(".bar-settings").first().click();
      await p2.locator(".settings-nav button", { hasText: "Importa" }).click();
    }
    await p2.waitForTimeout(800);
    await p2.getByText("Claude Code, scegli tu").first().click();
    await p2
      .locator(".imp-window")
      .getByRole("button", { name: "Una cartella", exact: true })
      .click();
    await p2
      .locator(".imp-window input.wz-field")
      .first()
      .fill("/mnt/archive1/vecchio-pc/anna/.claude");
    await p2.locator(".imp-window").getByRole("button", { name: "Apri", exact: true }).click();
    await p2.waitForSelector(".imp-proj");
    await p2.waitForTimeout(400);
    await p2.screenshot({ path: `${out}/${device}-${scheme}-5-projects.png` });
    await p2.locator(".imp-proj-hd").first().click();
    await p2.waitForSelector(".imp-conv");
    for (const i of [0, 1, 3, 4]) await p2.locator(".imp-conv .wz-switch").nth(i).click();
    await p2.locator(".imp-conv button[aria-expanded]").first().click();
    await p2.waitForSelector(".imp-bub");
    await p2.waitForTimeout(300);
    await p2.screenshot({ path: `${out}/${device}-${scheme}-6-explorer.png` });
    await p2.locator(".imp-conv").nth(4).scrollIntoViewIfNeeded();
    await p2.screenshot({ path: `${out}/${device}-${scheme}-7-list.png` });
    await p2.close();
  }
await browser.close();
