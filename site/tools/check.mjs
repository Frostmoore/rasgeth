#!/usr/bin/env node
// Checks the pages: every internal link and anchor exists, one <h1>, alt on images, JSON-LD is valid
// JSON and the FAQPage matches the FAQ shown on the page.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pages = ["index.html", "download.html", "en/index.html", "en/download.html", "security.html", "privacy.html"];
let bad = 0;
const fail = (m) => {
  bad++;
  console.log("FAIL", m);
};
const idsOf = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
const cache = {};
const load = (p) => (cache[p] ??= readFileSync(join(SITE, p), "utf8"));
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

for (const p of pages) {
  const html = load(p);
  const dir = dirname(p);
  const hrefs = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
  for (const h of hrefs) {
    if (/^(https?:|mailto:|data:)/.test(h)) continue;
    const [path, hash] = h.split("#");
    const target = path === "" ? p : join(dir, path).replace(/^\.\//, "");
    if (!existsSync(join(SITE, target))) {
      fail(`${p}: missing file ${h}`);
      continue;
    }
    if (hash && target.endsWith(".html") && !idsOf(load(target)).has(hash)) fail(`${p}: missing anchor ${h}`);
  }
  // data-href-* on the bilingual pages
  for (const m of html.matchAll(/data-href-(?:it|en)="([^"#]+)(?:#([^"]*))?"/g)) {
    if (!existsSync(join(SITE, m[1]))) fail(`${p}: missing ${m[1]}`);
    else if (m[2] && !idsOf(load(m[1])).has(m[2])) fail(`${p}: missing anchor ${m[1]}#${m[2]}`);
  }
  if (!pages.slice(0, 4).includes(p)) continue;
  const h1 = (html.match(/<h1[\s>]/g) ?? []).length;
  if (h1 !== 1) fail(`${p}: ${h1} h1`);
  for (const m of html.matchAll(/<img\b[^>]*>/g)) if (!/\balt="/.test(m[0])) fail(`${p}: img without alt`);
  if (!/<html lang="(it|en)"/.test(html)) fail(`${p}: no lang`);
  for (const k of ['rel="canonical"', 'hreflang="it"', 'hreflang="en"', 'name="description"', 'property="og:image"']) {
    if (!html.includes(k)) fail(`${p}: no ${k}`);
  }
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/g)];
  const types = [];
  for (const b of blocks) {
    let j;
    try {
      j = JSON.parse(b[1]);
    } catch (e) {
      fail(`${p}: bad JSON-LD ${e.message}`);
      continue;
    }
    types.push(j["@type"]);
    if (j["@type"] === "FAQPage") {
      const shown = [...html.matchAll(/<details><summary>([\s\S]*?)<\/summary><p>([\s\S]*?)<\/p><\/details>/g)].map((m) => [decode(m[1]), decode(m[2])]);
      if (shown.length !== j.mainEntity.length) fail(`${p}: FAQ count ${shown.length} vs ${j.mainEntity.length}`);
      j.mainEntity.forEach((q, i) => {
        if (shown[i]?.[0] !== q.name || shown[i]?.[1] !== q.acceptedAnswer.text) fail(`${p}: FAQ ${i} differs`);
      });
      console.log(`${p}: FAQ ${shown.length} questions match`);
    }
  }
  console.log(`${p}: JSON-LD ${types.join(", ")}`);
}
console.log(bad ? `${bad} problems` : "all good");
process.exit(bad ? 1 : 0);
