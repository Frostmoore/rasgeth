// The Team page's order (p3.20.2): «Ultimo utilizzo» and «Ordine mio» (with a card in the middle of a
// drag, the drop bar shown). Usage: node team-order-shots.mjs <url> <token> <outdir>
// (needs a Chromium: the Playwright image has one)
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";

const [url, token, out] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const api = async (method, path, body) => {
  const r = await fetch(`${url}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    ...(body && { body: JSON.stringify(body) }),
  });
  return r.json();
};
const god = (await api("GET", "/api/agents")).find((a) => a.kind === "god");
const names = ["Anna", "Bruno", "Carla", "Dario", "Elisa", "Fabio"];
const made = {};
for (const name of names)
  made[name] = (await api("POST", "/api/agents", { kind: "assistant", parentId: god.id, name })).id;
// Last use, oldest first: Carla, Anna, Fabio, Bruno, Elisa; Dario never.
for (const name of ["Carla", "Anna", "Fabio", "Bruno", "Elisa"]) {
  await api("POST", "/api/sessions", { agentId: made[name] });
  await new Promise((r) => setTimeout(r, 60));
}

const browser = await chromium.launch();
for (const scheme of ["dark", "light"]) {
  await api("PUT", "/api/settings/team-order", { teamOrder: "recent", teamManual: [] });
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    colorScheme: scheme,
    locale: "it-IT",
  });
  page.on("pageerror", (e) => console.error("pageerror:", e.message));
  await page.goto(`${url}/#token=${token}`);
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem("rg.agentsView", "cards");
  });
  await page.goto(`${url}/#token=${token}`);
  await page.waitForSelector(".bar, .top");
  await page.waitForTimeout(1000);
  for (let i = 0; i < 4 && (await page.locator(".ui-modal-veil").count()); i++) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
  }
  await page.locator(".bar-settings").click();
  await page.waitForSelector(".settings");
  const nav = await page
    .locator(".settings-nav .st-nav-item .st-nav-name")
    .evaluateAll((els) => els.map((e) => e.textContent ?? ""));
  console.log("nav:", nav.join(" | "));
  await page
    .locator(".settings-nav .st-nav-item", {
      has: page.locator(".st-nav-name", { hasText: /Agent|Squadra/i }),
    })
    .first()
    .click({ timeout: 4000 })
    .catch(() => {});
  try {
    await page.waitForSelector(".agent-tile", { timeout: 8000 });
  } catch (err) {
    console.error("nav:", nav.join(" | "));
    await page.screenshot({ path: `${out}/debug-${scheme}.png` });
    throw err;
  }
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/${scheme}-1-ultimo-utilizzo.png` });

  await page.getByRole("button", { name: "Ordine mio" }).click();
  await page.waitForSelector(".tile-grip");
  await page.waitForTimeout(300);
  const tile = (n) => page.locator(".agent-tile-wrap", { hasText: n });
  await tile("Fabio").locator('button[aria-label^="Sposta"]').click();
  await page.screenshot({ path: `${out}/${scheme}-2-ordine-mio-menu.png` });
  await page.getByRole("menuitem", { name: "Sposta su" }).click();
  await page.waitForTimeout(300);
  const from = await tile("Dario").locator(".tile-grip").boundingBox();
  const to = await tile("Elisa").boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + 10, to.y + 40, { steps: 6 });
  await page.mouse.move(to.x + 12, to.y + 42, { steps: 2 });
  await page.screenshot({ path: `${out}/${scheme}-3-ordine-mio-trascinando.png` });
  console.log(scheme, "elisa:", await tile("Elisa").getAttribute("class"));
  console.log(
    scheme,
    "pseudo:",
    JSON.stringify(
      await tile("Elisa").evaluate((el) => {
        const c = getComputedStyle(el, "::before");
        return {
          content: c.content,
          pos: c.position,
          w: c.width,
          h: c.height,
          bg: c.backgroundColor,
          left: c.left,
          display: c.display,
          z: c.zIndex,
        };
      }),
    ),
  );
  const box = await tile("Elisa").boundingBox();
  await page.screenshot({
    path: `${out}/${scheme}-3b-trascinando-gruppo.png`,
    clip: { x: box.x - 40, y: box.y - 20, width: 700, height: box.height + 40 },
  });
  await page.mouse.up();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/${scheme}-4-ordine-mio-dopo.png` });
  const order = await page
    .locator(".agent-tile-wrap .agent-tile-name strong")
    .evaluateAll((els) => els.map((e) => e.textContent));
  console.log(scheme, order.join(", "));
  console.log(scheme, JSON.stringify(await api("GET", "/api/settings/team-order")));
  await page.close();
}
await browser.close();
