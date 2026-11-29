import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import katex from "katex";
import "katex/dist/katex.min.css";
import { marked } from "marked";
import { t } from "./i18n.js";

for (const [name, lang] of Object.entries({
  bash,
  css,
  diff,
  go,
  java,
  javascript,
  json,
  markdown,
  php,
  python,
  rust,
  sql,
  typescript,
  xml,
  yaml,
}))
  hljs.registerLanguage(name, lang);

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Code blocks: highlighted, with their language and a copy button (as in Officina). */
marked.use({
  gfm: true,
  breaks: true,
  renderer: {
    code({ text, lang }) {
      const name = (lang ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
      const known = name && hljs.getLanguage(name) ? name : "";
      const body = known
        ? hljs.highlight(text, { language: known, ignoreIllegals: true }).value
        : escapeHtml(text);
      return `<div class="code"><div class="code-head"><span>${escapeHtml(name)}</span><button type="button" class="copy-code">${escapeHtml(t("copy"))}</button></div><pre><code class="hljs">${body}</code></pre></div>`;
    },
    // Pictures in an answer (2026-11-19): a web address or an inline picture shows, loaded when
    // near; a path the page cannot open (an engine's folder, a file of the agent's) says so
    // plainly instead of an empty frame.
    image({ href, title, text }) {
      const src = href ?? "";
      if (/^(https?:|data:image\/)/i.test(src))
        return `<img src="${escapeHtml(src)}" alt="${escapeHtml(text)}"${title ? ` title="${escapeHtml(title)}"` : ""} loading="lazy" decoding="async">`;
      return `<span class="img-missing" title="${escapeHtml(src)}">${escapeHtml(t("imageUnreachable", { name: text || src }))}</span>`;
    },
  },
});

/** One listener for every copy button, wherever the Markdown is shown. */
if (typeof document !== "undefined")
  document.addEventListener("click", (e) => {
    const button = (e.target as Element | null)?.closest?.(".copy-code");
    const code = button?.closest(".code")?.querySelector("pre")?.textContent;
    if (!button || code == null) return;
    void navigator.clipboard?.writeText(code).then(() => {
      button.textContent = t("copied");
      setTimeout(() => (button.textContent = t("copy")), 1500);
    });
  });

// Copying a formula gives its LaTeX source (KaTeX's own copy handler reads the MathML annotation).
if (typeof document !== "undefined") void import("katex/contrib/copy-tex");

/** Placeholder marks for a formula while Markdown is parsed (Unicode private use, never written). */
const MATH_OPEN = "\uE001";
const MATH_CLOSE = "\uE002";

interface MathPiece {
  tex: string;
  display: boolean;
}

/** An inline `$…$` is a formula only when it looks like one: «$5 e $10» stays text. */
function inlineDollar(md: string, at: number): { tex: string; end: number } | null {
  const first = md[at + 1];
  if (first === undefined || /[\s$]/.test(first)) return null;
  for (let j = at + 1; j < md.length; j++) {
    const ch = md[j];
    // Never across a line or a code span: «$10 e `$x$`» is a price and code.
    if (ch === "\n" || ch === "`") return null;
    if (ch === "\\") {
      j++;
      continue;
    }
    if (ch !== "$") continue;
    // The first `$` after the opening one decides: no space before it, no digit after it.
    if (/\s/.test(md[j - 1] ?? " ") || /\d/.test(md[j + 1] ?? "")) return null;
    return { tex: md.slice(at + 1, j), end: j + 1 };
  }
  return null;
}

/**
 * Formulas out of the text before Markdown reads it (it would eat the backslashes of `\[ … \]`):
 * `$$…$$` and `\[…\]` are display math, `$…$` and `\(…\)` inline. Never inside code (fenced
 * blocks and spans); `\$` is a plain dollar.
 */
export function extractMath(md: string): { text: string; pieces: MathPiece[] } {
  const pieces: MathPiece[] = [];
  let out = "";
  const put = (tex: string, display: boolean) => {
    pieces.push({ tex: tex.trim(), display });
    out += `${MATH_OPEN}${pieces.length - 1}${MATH_CLOSE}`;
  };
  let i = 0;
  let lineStart = true;
  while (i < md.length) {
    const ch = md[i] as string;
    if (lineStart) {
      const fence = /^( {0,3})(`{3,}|~{3,})[^\n]*(?:\n|$)/.exec(md.slice(i, i + 400));
      if (fence) {
        const mark = fence[2] as string;
        const close = new RegExp(
          `\\n {0,3}${mark[0] === "~" ? "~" : "`"}{${mark.length},}[ \\t]*(?=\\n|$)`,
          "g",
        );
        close.lastIndex = i + fence[0].length - 1;
        const m = close.exec(md);
        const end = m ? m.index + m[0].length : md.length;
        out += md.slice(i, end);
        i = end;
        lineStart = false;
        continue;
      }
    }
    lineStart = ch === "\n";
    if (ch === "`") {
      let n = 1;
      while (md[i + n] === "`") n++;
      const run = "`".repeat(n);
      let k = md.indexOf(run, i + n);
      while (k >= 0 && md[k + n] === "`") k = md.indexOf(run, k + n + 1);
      const end = k >= 0 ? k + n : i + n;
      out += md.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "\\") {
      const next = md[i + 1];
      if (next === "[" || next === "(") {
        const close = md.indexOf(next === "[" ? "\\]" : "\\)", i + 2);
        const tex = close > 0 ? md.slice(i + 2, close) : "";
        if (close > 0 && tex.trim() && !(next === "(" && tex.includes("\n\n"))) {
          put(tex, next === "[");
          i = close + 2;
          continue;
        }
      }
      out += md.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === "$") {
      if (md[i + 1] === "$") {
        const close = md.indexOf("$$", i + 2);
        const tex = close > 0 ? md.slice(i + 2, close) : "";
        if (close > 0 && tex.trim()) {
          put(tex, true);
          i = close + 2;
          continue;
        }
        out += "$$";
        i += 2;
        continue;
      }
      const found = inlineDollar(md, i);
      if (found) {
        put(found.tex, false);
        i = found.end;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return { text: out, pieces };
}

/** One formula as KaTeX draws it (HTML and MathML); a LaTeX error leaves the source as text. */
function renderMath(piece: MathPiece): string {
  try {
    return katex.renderToString(piece.tex, {
      displayMode: piece.display,
      throwOnError: false,
      trust: false,
      strict: "ignore",
      output: "htmlAndMathml",
    });
  } catch {
    const open = piece.display ? "$$" : "$";
    return escapeHtml(`${open}${piece.tex}${open}`);
  }
}

/**
 * Model output is untrusted: rendered Markdown is always sanitised. Formulas are drawn apart
 * and put in after the sanitising (KaTeX with `trust: false` escapes its input), so nothing a
 * model writes in a formula reaches the page as markup; a mark inside a tag is just dropped.
 */
export function renderMarkdown(md: string): string {
  const { text, pieces } = extractMath(md);
  const html = DOMPurify.sanitize(marked.parse(text, { async: false }));
  if (pieces.length === 0) return html;
  const mark = new RegExp(`(<[^>]*>)|${MATH_OPEN}(\\d+)${MATH_CLOSE}`, "g");
  return html.replace(mark, (all, tag: string | undefined, n: string | undefined) => {
    if (tag) return tag.split(MATH_OPEN).join("").split(MATH_CLOSE).join("");
    const piece = pieces[Number(n)];
    return piece ? renderMath(piece) : "";
  });
}

/**
 * An answer with its sources (2026-11-06, the person: «le fonti dovrebbero essere mostrate come
 * link già nel testo… un po' come fa ChatGPT»). When the answer ends with a numbered list of
 * links, every [n] in the text becomes a small link to source n named after its site, several in
 * a row become one («cbsnews.com +2»), and the list itself is drawn small. The person's own
 * documents (G36.5, `search_knowledge`) are cited the same way with `#kb:<piece>` links: named
 * after the file and its page, they open the Canvas at that point (state.ts listens for them).
 */
export function renderAnswer(md: string): string {
  return linkCitations(renderMarkdown(md));
}

export function linkCitations(html: string): string {
  if (typeof document === "undefined" || !/\[\d+\]/.test(html)) return html;
  const box = document.createElement("template");
  box.innerHTML = html;
  const sourcesOf = (ol: Element) => [...ol.children].filter((li) => li.tagName === "LI");
  const SOURCE = 'a[href^="http"], a[href^="#kb:"]';
  const list = [...box.content.querySelectorAll("ol")].reverse().find((ol) => {
    const items = sourcesOf(ol);
    return items.length > 0 && items.every((li) => li.querySelector(SOURCE));
  });
  if (!list) return html;
  const first = Number(list.getAttribute("start") ?? "1") || 1;
  const sources = new Map<number, { href: string; site: string; title: string; kb?: boolean }>();
  sourcesOf(list).forEach((li, i) => {
    const link = li.querySelector(SOURCE);
    const href = link?.getAttribute("href") ?? "";
    if (href.startsWith("#kb:")) {
      // A document of the person's: named after the file (and page) the link says.
      // The tool names places in English (`p. 3`, `lines 4-9`): said here in the page's language.
      const title =
        (link?.textContent ?? "")
          .trim()
          .replace(/, p\. (\d+)$/, (_, n) => `, ${t("kbPage", { n })}`)
          .replace(/, lines (\d+)-(\d+)$/, (_, a, b) => `, ${t("kbLines", { a, b })}`)
          .replace(/, line (\d+)$/, (_, n) => `, ${t("kbLine", { n })}`) || t("kbCiteFallback");
      if (link) link.textContent = title;
      // A long name is shortened, its page or lines kept: they are the point of the citation.
      const cut = title.lastIndexOf(", ");
      const [name, place] = cut > 0 ? [title.slice(0, cut), title.slice(cut)] : [title, ""];
      const site = name.length > 24 ? `${name.slice(0, 22).trimEnd()}…${place}` : title;
      sources.set(first + i, { href, site, title, kb: true });
      return;
    }
    try {
      const site = new URL(href).hostname.replace(/^www\./, "");
      const title = (li.textContent ?? "").split(/:\s/)[0]?.trim() || site;
      sources.set(first + i, { href, site, title });
    } catch {
      // not an address: that source has no link
    }
  });
  list.classList.add("sources");
  const before = list.previousElementSibling;
  if (before && /^(fonti|sources|riferimenti|references)\b/i.test(before.textContent?.trim() ?? ""))
    before.classList.add("sources-title");
  const walker = document.createTreeWalker(box.content, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n as Text;
    if (text.parentElement?.closest("a, code, pre, ol.sources, .katex")) continue;
    if (/\[\d+\]/.test(text.data)) texts.push(text);
  }
  for (const text of texts) {
    const out = document.createDocumentFragment();
    let rest = text.data;
    // Runs of citations, spaces between them allowed: one link each run.
    for (let m = /(?:\[\d+\]\s*)+/.exec(rest); m; m = /(?:\[\d+\]\s*)+/.exec(rest)) {
      const found = [...m[0].matchAll(/\[(\d+)\]/g)].flatMap((x) => {
        const s = sources.get(Number(x[1]));
        return s ? [s] : [];
      });
      const end = m.index + m[0].length;
      if (found.length === 0) {
        out.append(rest.slice(0, end));
        rest = rest.slice(end);
        continue;
      }
      const [head] = found as [(typeof found)[0]];
      out.append(rest.slice(0, m.index));
      const a = document.createElement("a");
      a.className = head.kb ? "cite kb" : "cite";
      a.href = head.href;
      if (!head.kb) {
        a.target = "_blank";
        a.rel = "noopener noreferrer";
      }
      a.title = found.map((s) => s.title).join("\n");
      a.textContent = found.length > 1 ? `${head.site} +${found.length - 1}` : head.site;
      out.append(a);
      // The space after the run stays, so the next word does not touch the link.
      if (/\s$/.test(m[0])) out.append(" ");
      rest = rest.slice(end);
    }
    out.append(rest);
    text.replaceWith(out);
  }
  return box.innerHTML;
}

/** A character models do not write (Unicode private use): where the cursor goes. */
const CURSOR_MARK = "\uE000";
const CURSOR_MARK_URL = encodeURI(CURSOR_MARK);

/**
 * Markdown being written, with the cursor after the last word (2026-11-04). Drawn after the
 * last block, it fell below a list, a table or a quote while the text grew inside them; marked
 * in the text itself it lands in the last item, cell or line, wherever that is.
 */
export function renderStreamingMarkdown(md: string): string {
  const html = renderMarkdown(`${md.replace(/\s+$/, "")}${CURSOR_MARK}`);
  if (typeof document === "undefined") return html.split(CURSOR_MARK).join("");
  // Only where the mark is visible text: in a link's address it is just taken away.
  const box = document.createElement("template");
  box.innerHTML = html;
  let placed = false;
  const walker = document.createTreeWalker(box.content, NodeFilter.SHOW_TEXT);
  const marked: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode())
    if ((n as Text).data.includes(CURSOR_MARK)) marked.push(n as Text);
  for (const text of marked) {
    const [before = "", ...rest] = text.data.split(CURSOR_MARK);
    text.data = before;
    const after = rest.join("") ? [document.createTextNode(rest.join(""))] : [];
    if (!placed) {
      const cursor = document.createElement("span");
      cursor.className = "stream-cursor";
      cursor.setAttribute("aria-hidden", "true");
      text.after(cursor, ...after);
      placed = true;
    } else text.after(...after);
  }
  // In an attribute (a link's address) the mark goes, as it is or as marked encodes it.
  for (const el of box.content.querySelectorAll("*"))
    for (const attr of [...el.attributes])
      if (attr.value.includes(CURSOR_MARK) || attr.value.includes(CURSOR_MARK_URL))
        el.setAttribute(
          attr.name,
          attr.value.split(CURSOR_MARK).join("").split(CURSOR_MARK_URL).join(""),
        );
  if (!placed) {
    const cursor = document.createElement("span");
    cursor.className = "stream-cursor";
    cursor.setAttribute("aria-hidden", "true");
    box.content.append(cursor);
  }
  return box.innerHTML;
}

/**
 * A wiki page's body ready to draw (3.14.0): `[[Title]]` and `[[Title|words]]` and the relative
 * `other-page.md` links become `#wiki:<slug>` links (the page opens them in the wiki), then it is
 * rendered like any Markdown. `#kb:<piece>` citations are left as they are: the page already opens
 * them at their source.
 */
export function renderWikiPage(body: string): string {
  const slug = (title: string) => {
    const s = title
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/g, "");
    return s === "index" || s === "log" ? `${s}-page` : s || "page";
  };
  const linked = body
    .replace(/\[\[([^\]|\n]+?)(?:\|([^\]\n]*))?\]\]/g, (_m, title: string, label?: string) => {
      const words = (label?.trim() || title.trim()).replace(/[[\]]/g, "");
      return `[${words}](#wiki:${slug(title)})`;
    })
    .replace(/\]\(([^)\s#:]+?)\.md(?:#[^)\s]*)?\)/g, (_m, target: string) => {
      const last = target.split("/").pop() ?? target;
      return `](#wiki:${slug(last.replace(/-/g, " "))})`;
    });
  return renderMarkdown(linked);
}

export interface DiffLine {
  kind: "same" | "add" | "del";
  text: string;
}

/** The lines of two texts, side by side as one list: what stays, what goes, what is new. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const w = b.length + 1;
  const lcs = new Uint32Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i * w + j] =
        a[i] === b[j]
          ? (lcs[(i + 1) * w + j + 1] ?? 0) + 1
          : Math.max(lcs[(i + 1) * w + j] ?? 0, lcs[i * w + j + 1] ?? 0);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] ?? "" });
      i++;
      j++;
    } else if ((lcs[(i + 1) * w + j] ?? 0) >= (lcs[i * w + j + 1] ?? 0))
      out.push({ kind: "del", text: a[i++] ?? "" });
    else out.push({ kind: "add", text: b[j++] ?? "" });
  }
  while (i < a.length) out.push({ kind: "del", text: a[i++] ?? "" });
  while (j < b.length) out.push({ kind: "add", text: b[j++] ?? "" });
  return out;
}
