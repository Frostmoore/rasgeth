// 3.14.2, the text size: the choice in the full Settings and the simple interface's settings, and a
// chat at «Molto grande» and «Piccolo», light and dark, computer and phone. Demo with DEMO_TOPICS=1.
// Usage: node text-size-shots.mjs <url> <token> <outdir>
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";

const [url, token, out] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const SCREENS = {
  computer: { width: 1280, height: 820 },
  telefono: { width: 390, height: 844 },
};
for (const [screen, viewport] of Object.entries(SCREENS)) {
  for (const theme of ["light", "dark"]) {
    for (const [ui, size] of process.env.ONLY
      ? [
          ["full", "xlarge"],
          ["simple", "xlarge"],
        ]
      : [
          ["full", "normal"],
          ["full", "xlarge"],
          ["full", "small"],
          ["simple", "xlarge"],
          ["simple", "small"],
        ]) {
      const page = await browser.newPage({ viewport, colorScheme: theme, locale: "it-IT" });
      page.on("pageerror", (e) => console.error("pageerror:", e.message));
      await page.addInitScript(
        ([th, u, s]) => {
          localStorage.setItem("rg.theme", th);
          localStorage.setItem("rg.lang", "it");
          localStorage.setItem("rg.ui", u);
          localStorage.setItem("rg.textSize", s);
          localStorage.setItem("rg.newsSeen", "3.14.2");
          localStorage.setItem("rg.remoteNotice", "hidden");
        },
        [theme, ui, size],
      );
      const shot = (n) =>
        page.screenshot({ path: `${out}/${screen}_${theme}_${ui}_${size}_${n}.png` });
      await page.goto(`${url}/#token=${token}`);
      try {
        if (ui === "full") {
          await page.waitForTimeout(3000);
          await page.waitForTimeout(600);
          if (screen === "telefono") {
            await page.locator(".icon-button.menu").click();
            await page.waitForTimeout(400);
          }
          // A conversation first.
          await page.getByText("Summarise what", { exact: false }).first().click({ timeout: 8000 });
          await page.waitForSelector(".bubble.assistant", { timeout: 8000 }).catch(() => {});
          await page.waitForTimeout(500);
          await shot("chat");
          if (screen === "telefono")
            await page
              .locator(".icon-button.menu")
              .click()
              .catch(() => {});
          await page.locator(".bar-settings").first().click();
          await page.waitForTimeout(800);
          const label = page.getByText("Dimensione del testo").first();
          if (!(await label.isVisible())) {
            await page.locator("button:visible", { hasText: "Generale" }).first().click();
            await page.waitForTimeout(500);
          }
          await label.scrollIntoViewIfNeeded();
          await page.waitForTimeout(400);
          await shot("impostazioni");
        } else {
          await page.waitForSelector(".smp-card", { timeout: 20000 });
          await page.waitForTimeout(500);
          await shot("oggi");
          await page.locator(".smp-card", { hasText: "Vacanza in Sardegna" }).click();
          await page.waitForSelector(".smp-doc .md-read");
          await page.waitForTimeout(1000);
          await shot("conversazione");
          await page.locator(".smp-back").first().click();
          await page.waitForSelector(".smp-card");
          await page.locator('button[aria-label="Impostazioni"]').first().click();
          await page.getByText("Dimensione del testo").first().scrollIntoViewIfNeeded();
          await page.waitForTimeout(400);
          await shot("impostazioni");
        }
      } catch (e) {
        console.error(screen, theme, ui, size, e.message.split("\n")[0]);
        await shot("errore").catch(() => {});
      }
      await page.close();
    }
  }
}
await browser.close();
