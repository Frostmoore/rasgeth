// 3.14.0, the document reader: the asking card, the choice in Settings, the card in a collection's
// window and the download under way. Usage: node ocr-shots.mjs <url> <token> <outdir>
// (demo started with DEMO_KNOWLEDGE=1). The reader's own state is acted out here: the page is real.
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";

const [url, token, out] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const browser = await chromium.launch();

const ocrModel = {
  id: "lighton-ocr-2-1b",
  name: "LightOnOCR-2-1B",
  repo: "ggml-org/LightOnOCR-2-1B-GGUF",
  license: "Apache-2.0",
  sizeMb: 1089,
  simpleSizeMb: 15,
  here: false,
  available: true,
};
const downloading = {
  id: "j_ocr",
  kind: "download_ocr_model",
  state: "running",
  vars: { model: "LightOnOCR-2-1B", size: "1089 MB" },
  steps: [
    { id: "tool_download", state: "done" },
    {
      id: "model_download",
      state: "running",
      progress: { done: 412_000_000, total: 1_088_895_872, rate: 21_000_000, secondsLeft: 32 },
    },
  ],
  startedAt: new Date().toISOString(),
};

/** `state`: what the demo's reader says now ("ask", "model", "going"). */
async function mock(page, state) {
  // The app's own download notice would cover the card in the shot.
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const s = document.createElement("style");
      s.textContent = ".downloads { display: none !important; }";
      document.head.append(s);
    });
  });
  await page.route("**/api/knowledge", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const res = await route.fetch();
    const j = await res.json();
    const engine = state === "model" ? "model" : "simple";
    j.settings.ocr = { on: state === "going", engine, languages: ["ita", "eng"] };
    j.ocr = {
      on: state === "going",
      engine,
      languages: ["ita", "eng"],
      ready: false,
      downloading: state === "going",
      waiting: 3,
    };
    return route.fulfill({ response: res, json: j });
  });
  await page.route("**/api/knowledge/models", async (route) => {
    const res = await route.fetch();
    const j = await res.json();
    return route.fulfill({ response: res, json: { ...j, ocrModel } });
  });
  await page.route("**/api/jobs", async (route) => {
    const res = await route.fetch();
    const j = await res.json();
    return route.fulfill({
      response: res,
      json: state === "going" ? [...(Array.isArray(j) ? j : []), downloading] : j,
    });
  });
}

async function openKnowledge(page, device) {
  await page.goto(`${url}/#token=${token}`);
  await page.waitForSelector(".bar, .bar-settings, .settings-nav", { timeout: 20000 });
  if (device === "phone") {
    await page.locator(".icon-button.menu").click();
    await page.waitForTimeout(500);
    await page.locator(".bar-settings").first().click();
    await page.waitForTimeout(800);
    await page.locator("button:visible", { hasText: "Generale" }).first().click();
    await page.getByText("Conoscenza", { exact: true }).locator("visible=true").first().click();
  } else {
    await page.locator(".bar-settings").first().click();
    await page.locator(".settings-nav button", { hasText: "Conoscenza" }).click();
  }
  await page.waitForTimeout(1200);
}

for (const [device, viewport] of [
  ["desktop", { width: 1440, height: 900 }],
  ["phone", { width: 390, height: 844 }],
])
  for (const scheme of ["light", "dark"]) {
    const run = async (state, name, act) => {
      const page = await browser.newPage({ viewport, colorScheme: scheme, locale: "it-IT" });
      page.on("pageerror", (e) => console.error("pageerror:", e.message));
      await mock(page, state);
      await page.goto(`${url}/#token=${token}`);
      await page.evaluate(() => {
        localStorage.clear();
        localStorage.setItem("rg.lang", "it");
        localStorage.setItem("rg.newsSeen", "3.14.0");
        localStorage.setItem("rg.remoteNotice", "hidden");
      });
      await openKnowledge(page, device);
      await act(page);
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${out}/${device}-${scheme}-${name}.png` });
      await page.close();
    };
    await run("ask", "1-card", async (p) => {
      await p.waitForSelector(".kb-ocr-ask");
      await p.locator(".kb-ocr-ask").scrollIntoViewIfNeeded();
    });
    await run("going", "2-downloading", async (p) => {
      await p.waitForSelector(".kb-ocr-ask .kb-p");
      await p.locator(".kb-ocr-ask").scrollIntoViewIfNeeded();
    });
    await run("model", "3-settings", async (p) => {
      await p.waitForSelector(".kb-ocr");
      await p.locator(".kb-ocr").scrollIntoViewIfNeeded();
    });
    await run("ask", "4-collection", async (p) => {
      await p.locator(".kb-cols button, .kb-cols .sb-box").first().click();
      await p.waitForSelector(".kb-window .kb-ocr-ask");
      await p.locator(".kb-window .kb-ocr-ask").scrollIntoViewIfNeeded();
    });
  }
await browser.close();
