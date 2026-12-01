// 3.15.0 (G41.10): what a Godot project looks like in the page, light and dark, computer 1440x900
// and phone 390x844. Against the demo server (the Demo project has game/project.godot, an older
// old-game/project.godot and game/build/web/index.html standing in for the web export): the
// project in the Canvas (as the app's embed shows it) with «Prova il gioco», the question before the
// 1.3 GB of templates, the warning for another Godot's project, the game page in the Canvas, and
// Settings > Estensioni with Godot's entry and its window. Nothing is downloaded: the templates
// question is answered «no».
// Usage: node godot-shots.mjs <url> <token> <outdir>   (the Playwright image)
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
    // The project, with its bar.
    await open("game/project.godot");
    await page.waitForSelector(".game-bar");
    await page.waitForSelector(".game-bar .vw-btn");
    await page.waitForTimeout(1500);
    await shot("1-project");
    // «Prova il gioco»: the first time it asks before the templates; «no» ends it.
    await page.getByRole("button", { name: "Prova il gioco" }).click();
    await page.waitForSelector(".modal, [role=dialog]", { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(600);
    await shot("2-templates-question");
    const no = page.getByRole("button", { name: /Annulla|No|Non ora/ }).first();
    if (await no.isVisible().catch(() => false)) await no.click();
    // A project made with another Godot.
    await open("old-game/project.godot");
    await page.waitForSelector(".game-bar-warn", { timeout: 10000 });
    await page.waitForTimeout(500);
    await shot("3-other-version");
    // The game's page in the Canvas (the stand-in for the web export).
    await open("game/build/web/index.html");
    await page.waitForSelector(".canvas iframe", { timeout: 10000 });
    await page.waitForTimeout(2500);
    await shot("4-game");
    await page.close();

    // Settings > Estensioni: Godot's entry and its window.
    const page2 = await browser.newPage({ viewport, colorScheme: scheme, locale: "it-IT" });
    page2.on("pageerror", (e) => console.error("pageerror:", e.message));
    await page2.goto(`${url}/#token=${token}`);
    await page2.evaluate(() => {
      localStorage.clear();
      localStorage.setItem("rg.lang", "it");
      localStorage.setItem("rg.newsSeen", "9.9.9");
      localStorage.setItem("rg.remoteNotice", "hidden");
    });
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
    const tile = page2.locator(".wz-tile", { hasText: "Godot" }).first();
    await tile.scrollIntoViewIfNeeded();
    await page2.screenshot({ path: `${out}/${device}-${scheme}-5-extensions.png` });
    await tile.click();
    await page2.waitForSelector("text=Scarica Godot");
    await page2.waitForTimeout(500);
    await page2.screenshot({ path: `${out}/${device}-${scheme}-6-window.png` });
    await page2.close();
  }
await browser.close();
