#!/usr/bin/env node
// The site's screenshots of the CURRENT interface, taken against the repository's demo server
// (packages/web/scripts/demo-server.mjs: the real server and page, a scripted model, no secrets),
// once in English and once in Italian: <outdir>/<lang>/<name>.png.
//
// The demo is started apart (it needs a few minutes the first time and the page built with
// `node_modules/.bin/vite build` in packages/web), in the capped Playwright image, for example:
//   main:      DEMO_CALM=1 DEMO_SUBAGENTS=1 DEMO_KEYS=1 DEMO_NVIDIA=1 REDGIANT_HOST_GPUS="NVIDIA GeForce RTX 4070:12"
//   artifacts: DEMO_CALM=1 DEMO_ARTIFACTS=1
//   simple:    DEMO_CALM=1 DEMO_TOPICS=1 DEMO_TOPICS_LANG=en|it
// with `node packages/web/scripts/demo-server.mjs <port>`, then:
//   node site/tools/demo-shots.mjs <outdir> <main|artifacts|simple> <port> [--langs=en,it] [--only=a,b]
// `main` also needs the session ids the demo prints at its end (--ready=<demo log>).
import { mkdirSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { chromium } = createRequire(join(SITE, "..", "packages", "web", "package.json"))(
  "playwright-core",
);
const [outdir, set, port] = process.argv.slice(2);
const arg = (n, d) => (process.argv.find((a) => a.startsWith(`--${n}=`)) ?? `--${n}=${d}`).slice(n.length + 3);
const langs = arg("langs", "en,it").split(",");
const only = arg("only", "").split(",").filter(Boolean);
const readyLog = arg("ready", "");
const token = "demo-token-0123456789";
const base = `http://127.0.0.1:${port}`;
let ready = {};
if (readyLog) {
  for (const l of readFileSync(readyLog, "utf8").split("\n")) {
    try {
      const o = JSON.parse(l);
      if (o.url && o.token) ready = o;
    } catch {}
  }
}

const browser = await chromium.launch();
const LOCALE = { en: "en-US", it: "it-IT" };
/** Words that differ between the two languages (the labels the page shows). */
const W = {
  en: { settings: "Settings", keychain: "Keychain", models: "Models and subscriptions", localCard: "A model on this computer", automations: "Automations", magic: "Magic automation", nodes: "Nodes", notifications: "Notifications", connections: "Connections", artifacts: "Artifacts", board: "Board", inspector: "Inspector", machines: "Machines" },
  it: { settings: "Impostazioni", keychain: "Portachiavi", models: "Modelli e abbonamenti", localCard: "Un modello su questo computer", automations: "Automazioni", magic: "Automazione magica", nodes: "Nodi", notifications: "Notifiche", connections: "Collegamenti", artifacts: "Artefatti", board: "Bacheca", inspector: "Inspector", machines: "Macchine" },
};

async function open(lang, theme, viewport, hash = "") {
  const page = await browser.newPage({
    viewport,
    colorScheme: theme,
    locale: LOCALE[lang],
    deviceScaleFactor: viewport.width < 600 ? 2 : 1,
  });
  page.on("pageerror", (e) => console.error("pageerror:", e.message));
  await page.goto(`${base}/#token=${token}`);
  await page.evaluate((l) => {
    localStorage.clear();
    localStorage.setItem("rg.lang", l);
    localStorage.setItem("rg.theme", "light");
    localStorage.setItem("rg.newsSeen", "99.99.99");
    localStorage.setItem("rg.remoteNotice", "hidden");
  }, lang);
  await page.goto(`${base}/#token=${token}${hash ? `&${hash}` : ""}`);
  await page.reload();
  await page.waitForSelector(".bar, .smp-card, .reasoning-window, .conv", { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(900);
  return page;
}
async function section(page, label) {
  await page.locator(".bar-settings").click();
  await page.locator(".settings-nav button", { hasText: label }).first().click();
  await page.waitForTimeout(900);
}
const row = (page, text) => page.locator(".session-row .open", { hasText: text }).first();
/** Opens a conversation of the sidebar by a piece of its title, then moves the mouse away. */
async function go(page, text) {
  await page.waitForTimeout(800);
  await row(page, text).click({ position: { x: 14, y: 10 }, force: true });
  await page.mouse.move(900, 450);
}

const SHOTS = {
  main: {
    team: async (p, w) => {
      await go(p, "Start the test server");
      await p.waitForSelector(".bubble.assistant");
      await p.waitForTimeout(1800);
      return p.screenshot();
    },
    canvas: async (p, w) => {
      await go(p, "Show me what you made");
      await p.waitForTimeout(800);
      await p.getByText("Cube", { exact: true }).last().click();
      await p.waitForTimeout(2500);
      return p.screenshot();
    },
    board: async (p, w) => {
      // a board of variants, side by side
      await go(p, "Show me what you made");
      await p.waitForTimeout(1000);
      await p.getByText(/3 (variants|varianti)/).first().click({ force: true });
      await p.waitForTimeout(2200);
      return p.screenshot();
    },
    keychain: async (p, w) => {
      await section(p, w.keychain);
      return p.locator(".settings-body").screenshot();
    },
    "local-models": async (p, w) => {
      await section(p, w.models);
      await p.locator("button", { has: p.getByText(w.localCard, { exact: true }) }).last().click({ force: true });
      await p.waitForTimeout(1500);
      const ssd = p.locator('[role="switch"][aria-label="Deep Field"]');
      if ((await ssd.getAttribute("aria-checked")) !== "true") await ssd.click();
      await p.waitForTimeout(1200);
      return p.locator(".settings-body").screenshot();
    },
    "magic-automation": async (p, w) => {
      await section(p, w.automations);
      await p.getByText(w.magic, { exact: true }).first().click({ force: true });
      await p.waitForSelector(".ui-modal-back");
      await p.waitForTimeout(800);
      await p.locator(".ui-modal-back textarea").first().fill(
        w === W.it
          ? "Ogni lunedì alle 9 leggi la mia casella di lavoro e mandami su Telegram le fatture arrivate"
          : "Every Monday at 9, read my work mailbox and send me on Telegram the invoices that came in",
      );
      return p.locator(".ui-modal").screenshot();
    },
    nodes: async (p, w) => {
      await section(p, w.nodes);
      return p.locator(".settings-body").screenshot();
    },
    machines: async (p, w) => {
      await section(p, w.machines);
      return p.locator(".settings-body").screenshot();
    },
    notifications: async (p, w) => {
      await section(p, w.notifications);
      return p.locator(".settings-body").screenshot();
    },
    connections: async (p, w) => {
      await section(p, w.connections);
      return p.locator(".settings-body").screenshot();
    },
    inspector: async (p, w) => {
      await p.locator(".sidebar, .side").getByText("Demo", { exact: true }).first().click();
      await p.waitForTimeout(800);
      await p.locator(`button.icon-button[title="${w.inspector}"]`).first().click();
      await p.waitForTimeout(1200);
      await p.mouse.move(900, 450);
      return p.screenshot();
    },
    bacheca: async (p, w) => {
      await p.locator(".sidebar, .side").getByText("Demo", { exact: true }).first().click();
      await p.waitForTimeout(800);
      await p.locator(`button.icon-button[title="${w.board}"]`).first().click();
      await p.waitForTimeout(1200);
      await p.getByText(/Output format|Formato dell'output/).first().click();
      await p.waitForTimeout(1200);
      return p.screenshot();
    },
    phone: null,
  },
  artifacts: {
    artifacts: async (p, w) => {
      await section(p, w.artifacts);
      return p.locator(".settings-body").screenshot();
    },
  },
  "artifacts-app": {
    artifacts: async (p, w) => {
      await section(p, w.artifacts);
      await p.getByText("Esplora CSV", { exact: true }).first().locator("xpath=ancestor::*[.//button][1]").getByRole("button", { name: /Open|Apri/ }).first().click();
      await p.waitForTimeout(4500);
      await p.mouse.move(900, 450);
      return p.screenshot({ clip: { x: 722, y: 44, width: 718, height: 740 } });
    },
  },
  simple: {
    simple: async (p) => {
      await p.waitForSelector(".smp-card");
      await p.waitForTimeout(1200);
      return p.screenshot();
    },
  },
};

mkdirSync(outdir, { recursive: true });
for (const lang of langs) {
  const w = W[lang];
  mkdirSync(join(outdir, lang), { recursive: true });
  const jobs = SHOTS[set] ?? {};
  for (const [name, fn] of Object.entries(jobs)) {
    if (!fn || (only.length && !only.includes(name))) continue;
    const size = set === "simple" ? { width: 1280, height: 820 } : name === "team" ? { width: 1440, height: 780 } : name === "canvas" || name === "inspector" || name === "bacheca" || name === "board" ? { width: 1440, height: 900 } : { width: 1440, height: 900 };
    const page = await open(lang, "light", size);
    try {
      const buf = await fn(page, w);
      await save(join(outdir, lang, `${name}.png`), buf);
      console.log("ok", lang, name);
    } catch (e) {
      console.log("FAIL", lang, name, String(e.message).split("\n")[0]);
      await page.screenshot({ path: join(outdir, lang, `_fail-${name}.png`) }).catch(() => {});
    }
    await page.close();
  }
  // windows of their own and the phone (main set only)
  if (set === "main") {
    const extra = {
      phone: async () => {
        const p = await open(lang, "light", { width: 390, height: 844 });
        await p.locator('button[aria-label="Menu"], button[aria-label="Menù"]').first().click();
        await p.waitForTimeout(400);
        await go(p, "Start the test server");
        await p.waitForTimeout(1800);
        return [p, await p.screenshot()];
      },
      reasoning: async () => {
        const p = await open(lang, "light", { width: 1000, height: 270 }, `reasoning=${ready.session}`);
        await p.waitForTimeout(1500);
        return [p, await p.screenshot()];
      },
      window: async () => {
        const p = await open(lang, "light", { width: 1000, height: 700 }, `session=${ready.session}`);
        await p.waitForTimeout(1500);
        return [p, await p.screenshot()];
      },
    };
    for (const [name, fn] of Object.entries(extra)) {
      if (only.length && !only.includes(name)) continue;
      try {
        const [p, buf] = await fn();
        await save(join(outdir, lang, `${name}.png`), buf);
        console.log("ok", lang, name);
        await p.close();
      } catch (e) {
        console.log("FAIL", lang, name, String(e.message).split("\n")[0]);
      }
    }
  }
}
await browser.close();

function save(file, buf) {
  return writeFile(file, buf);
}
