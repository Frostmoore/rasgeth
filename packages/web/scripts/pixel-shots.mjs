// 3.15.0 (G41.11): what a pixel sprite looks like in the page, light and dark, computer 1440x900 and
// phone 390x844. Against the demo server started with REDGIANT_PIXELORAMA pointing at a stand-in that
// writes prepared pictures (art/hero.pxo in the Demo project): the file in the Canvas (as the app's
// embed shows it), the frames exported, the Godot atlas, the first-time download (the status is
// answered by the shots as «not downloaded» since the demo's program is there), and Settings >
// Estensioni with Pixelorama's entry and its window. Nothing is downloaded.
// Usage: node pixel-shots.mjs <url> <token> <outdir>   (the Playwright image)
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";

const req = createRequire(new URL("../package.json", import.meta.url));
const { chromium } = req("playwright-core");

const [url, token, out] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const NONCE = "shotsnonce-0123456789";
const embed = (path, scheme) =>
  `${url}/embed.html#${new URLSearchParams({ token, bridge: NONCE, embed: "canvas", scope: "project:demo", path, theme: scheme, lang: "it" })}`;
const browser = await chromium.launch();
const notFound = (route) =>
  route.fulfill({
    json: {
      pixelorama: {
        wanted: "1.2.4",
        pinned: "1.2.4",
        found: false,
        canDownload: true,
        size: "30-75 MB",
      },
      aseprite: false,
      display: true,
    },
  });
for (const [device, viewport] of [
  ["desktop", { width: 1440, height: 900 }],
  ["phone", { width: 390, height: 844 }],
])
  for (const scheme of ["light", "dark"]) {
    const page = await browser.newPage({ viewport, colorScheme: scheme, locale: "it-IT" });
    page.on("pageerror", (e) => console.error("pageerror:", e.message));
    await page.addInitScript(() => {
      window.__sent = [];
      window.RGEmbed = { postMessage: (s) => window.__sent.push(JSON.parse(s)) };
    });
    const shot = (n) => page.screenshot({ path: `${out}/${device}-${scheme}-${n}.png` });
    const open = async (path) => {
      await page.goto("about:blank");
      await page.goto(embed(path, scheme));
      await page.waitForFunction(() => window.__sent.some((m) => m.m?.t === "ready"), null, {
        timeout: 20000,
      });
    };
    // The file, with its frames side by side.
    await page.route("**/api/pixel/status", async (route) => {
      const r = await route.fetch();
      const j = await r.json();
      await route.fulfill({ json: { ...j, display: true } });
    });
    await open("art/hero.pxo");
    await page.waitForSelector(".px-sheet", { timeout: 30000 });
    await page.waitForTimeout(800);
    await shot("1-file");
    // Frames exported as ordinary PNG files.
    await page.getByRole("button", { name: "Esporta i fotogrammi" }).click();
    await page.waitForSelector("text=/fotogrammi salvati in/", { timeout: 20000 });
    await page.waitForTimeout(400);
    await shot("2-frames");
    // The atlas for Godot.
    await page.getByRole("button", { name: "Atlante per Godot" }).click();
    await page.waitForSelector("text=/Atlante pronto/", { timeout: 20000 });
    await page.waitForTimeout(400);
    await shot("3-atlas");
    // The first time: Pixelorama is not there yet.
    await page.unroute("**/api/pixel/status");
    await page.route("**/api/pixel/status", notFound);
    await open("art/hero.pxo");
    await page.waitForSelector("text=/La prima volta si scarica Pixelorama/", { timeout: 20000 });
    await page.waitForTimeout(500);
    await shot("4-first-time");
    await page.close();

    // Settings > Estensioni: Pixelorama's entry and its window.
    const page2 = await browser.newPage({ viewport, colorScheme: scheme, locale: "it-IT" });
    page2.on("pageerror", (e) => console.error("pageerror:", e.message));
    await page2.goto(`${url}/#token=${token}`);
    await page2.evaluate(() => {
      localStorage.clear();
      localStorage.setItem("rg.lang", "it");
      localStorage.setItem("rg.newsSeen", "9.9.9");
      localStorage.setItem("rg.remoteNotice", "hidden");
    });
    await page2.route("**/api/pixel/status", notFound);
    await page2.goto(`${url}/#token=${token}`);
    await page2.waitForSelector(".bar, .bar-settings, .settings-nav", { timeout: 20000 });
    if (device === "phone") {
      await page2.locator(".icon-button.menu").click();
      await page2.waitForTimeout(500);
    }
    await page2.locator(".bar-settings").first().click();
    await page2.waitForTimeout(800);
    if (device === "phone")
      await page2.locator("button:visible", { hasText: "Generale" }).first().click();
    await page2.getByText("Estensioni", { exact: true }).locator("visible=true").first().click();
    await page2.waitForTimeout(1500);
    const tile = page2.locator(".wz-tile", { hasText: "Pixelorama" }).first();
    await tile.scrollIntoViewIfNeeded();
    await page2.screenshot({ path: `${out}/${device}-${scheme}-5-extensions.png` });
    await tile.click();
    await page2.waitForSelector("text=/Scarica Pixelorama/");
    await page2.waitForTimeout(500);
    await page2.screenshot({ path: `${out}/${device}-${scheme}-6-window.png` });
    await page2.close();
  }
await browser.close();
