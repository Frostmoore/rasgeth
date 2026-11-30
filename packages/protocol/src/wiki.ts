import { z } from "zod";
import { ModelSpec } from "./agents.js";
import type { KnowledgeCitation } from "./knowledge.js";
import { hasSecret } from "./secrets.js";

/**
 * The wiki of a knowledge collection (3.14.0, after Karpathy's "LLM wiki"): when a document of
 * the collection's sources is indexed, a curator (one model call, no tools) writes or updates
 * Markdown pages that cite the source pieces (`#kb:<piece>`) and each other. This file holds the
 * shared types and the pure functions; the curator lives in `packages/server/src/knowledge/wiki.ts`.
 *
 * Pages are files, but the truth is the event log: `knowledge.wiki_page` events folded by
 * `foldWiki`; the files are written from the events and can be rewritten from them.
 */

// ---------------------------------------------------------------------------------------------
// Settings

export const WIKI_LINT_EVERY = ["day", "week", "off"] as const;

/** A collection's wiki settings (off by default). */
export const WikiSettings = z.object({
  on: z.boolean().default(false),
  /** The model that writes pages; absent: the memory/board model of the server. */
  model: ModelSpec.optional(),
  /** Curator output waits as proposals the person approves or rejects. */
  askFirst: z.boolean().optional(),
  /** The most the collection's wiki may spend (curator and lint, USD); absent: no own limit. */
  budgetUsd: z.number().positive().max(100_000).optional(),
  lintEvery: z.enum(WIKI_LINT_EVERY).optional(),
});
export type WikiSettings = z.infer<typeof WikiSettings>;

// ---------------------------------------------------------------------------------------------
// Limits

export const WIKI_MAX_OPS = 6;
export const WIKI_MAX_BODY = 20_000;
export const WIKI_MAX_TITLE = 120;
export const WIKI_MAX_SUMMARY = 200;
/** `index.md` and `log.md` are generated; no page may take these slugs. */
export const WIKI_RESERVED = ["index", "log"] as const;
export const WIKI_SCHEMA_LIMIT = 8_000;

/** What `WIKI.md` is when the person has none. */
export const DEFAULT_WIKI_SCHEMA = [
  "# Wiki rules",
  "",
  "Page types: one page per topic, person, system, decision or event. Prefer updating a page",
  "to making a near copy. Short pages (under 400 words); split a page that grows.",
  "Style: plain, factual, in the language of the sources. No opinions, no filler.",
  "Cite every claim: end the sentence with a link to the source piece as [source](#kb:<piece id>),",
  "or link another page as [[Page title]]. A claim you cannot cite is not written.",
  "Link related pages with [[Page title]]. When sources disagree, say both and cite both.",
  "Never write secrets (keys, passwords, tokens) or contact details of private people.",
].join("\n");

// ---------------------------------------------------------------------------------------------
// Slugs, links, pages

/** A page's file name without `.md`: lowercase ASCII words joined by `-`. */
export function wikiSlug(title: string): string {
  const s = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  const slug = s || "page";
  return (WIKI_RESERVED as readonly string[]).includes(slug) ? `${slug}-page` : slug;
}

export interface WikiLinks {
  /** Slugs of the pages linked (`[[Title]]` or a relative `x.md` link), each once. */
  pages: string[];
  /** Ids of the source pieces cited (`#kb:<id>`), each once. */
  chunks: string[];
}

export function wikiLinks(body: string): WikiLinks {
  const pages = new Set<string>();
  const chunks = new Set<string>();
  for (const m of body.matchAll(/\[\[([^\]|\n]+?)(?:\|[^\]\n]*)?\]\]/g))
    pages.add(wikiSlug(m[1] ?? ""));
  for (const m of body.matchAll(/\]\(([^)\s#]+?)\.md(?:#[^)\s]*)?\)/g)) {
    const target = m[1] ?? "";
    if (/^[a-z][a-z0-9+.-]*:|^\//i.test(target)) continue;
    pages.add(wikiSlug((target.split("/").pop() ?? "").replace(/-/g, " ")));
  }
  for (const m of body.matchAll(/#kb:(\d+)/g)) chunks.add(m[1] ?? "");
  return { pages: [...pages], chunks: [...chunks] };
}

export type WikiAuthor = "curator" | "human";

export interface WikiPageMeta {
  title: string;
  summary: string;
  /** Source piece ids the body cites. */
  sources: string[];
  updated: string;
  by: WikiAuthor;
}
export interface WikiPageFile {
  meta: WikiPageMeta;
  body: string;
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** The file text of a page: a short frontmatter, then the body. */
export function renderWikiPage(page: WikiPageFile): string {
  const m = page.meta;
  return [
    "---",
    `title: ${oneLine(m.title)}`,
    `summary: ${oneLine(m.summary)}`,
    `sources: ${m.sources.join(", ")}`,
    `updated: ${m.updated}`,
    `by: ${m.by}`,
    "---",
    "",
    page.body.replace(/^\n+/, "").trimEnd(),
    "",
  ].join("\n");
}

/**
 * A page file read back. A file without frontmatter (the person made it by hand) is still a page:
 * its title is the first heading, its summary the first paragraph, and it is the person's.
 */
export function parseWikiPage(text: string): WikiPageFile | undefined {
  const src = text.replace(/\r\n/g, "\n");
  const m = src.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  const fields = new Map<string, string>();
  let body = src;
  if (m) {
    for (const line of (m[1] ?? "").split("\n")) {
      const i = line.indexOf(":");
      if (i > 0) fields.set(line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim());
    }
    body = (m[2] ?? "").replace(/^\n+/, "");
  }
  body = body.trimEnd();
  if (!body.trim()) return undefined;
  const heading = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
  const title = fields.get("title") || heading;
  if (!title) return undefined;
  const firstPara =
    body
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .find((p) => p && !p.startsWith("#")) ?? "";
  const sources = (fields.get("sources") ?? "")
    .replace(/[[\]]/g, "")
    .split(/[\s,]+/)
    .filter((s) => /^\d+$/.test(s));
  return {
    meta: {
      title: title.slice(0, WIKI_MAX_TITLE),
      summary: oneLine(fields.get("summary") ?? firstPara).slice(0, WIKI_MAX_SUMMARY),
      sources: sources.length ? sources : wikiLinks(body).chunks,
      updated: fields.get("updated") ?? "",
      by: fields.get("by") === "curator" ? "curator" : "human",
    },
    body,
  };
}

export interface WikiCheck {
  ok: boolean;
  /** Why the page may not be written. */
  problems: string[];
  /** Links to pages that do not exist (yet): allowed, the lint reports them. */
  deadLinks: string[];
}

/**
 * Whether a page may be written: a title, a body of reasonable size, no secret anywhere, and at
 * least one citation (a source piece or another page). `known`: the slugs of the pages that exist
 * (with the ones written in the same batch) to find links that lead nowhere.
 */
export function wikiPageCheck(
  page: { title: string; summary?: string; body: string },
  known?: ReadonlySet<string>,
): WikiCheck {
  const problems: string[] = [];
  if (!page.title.trim()) problems.push("no title");
  if (page.title.length > WIKI_MAX_TITLE) problems.push("title too long");
  if ((page.summary ?? "").length > WIKI_MAX_SUMMARY) problems.push("summary too long");
  if (!page.body.trim()) problems.push("empty body");
  if (page.body.length > WIKI_MAX_BODY) problems.push("body too long");
  if (hasSecret(`${page.title}\n${page.summary ?? ""}\n${page.body}`))
    problems.push("contains a secret");
  const links = wikiLinks(page.body);
  if (!links.chunks.length && !links.pages.length) problems.push("cites no source and no page");
  const self = wikiSlug(page.title);
  const deadLinks = known ? links.pages.filter((s) => s !== self && !known.has(s)) : [];
  return { ok: problems.length === 0, problems, deadLinks };
}

// ---------------------------------------------------------------------------------------------
// Events (payloads; the union in events.ts)

const WikiBefore = z
  .object({
    title: z.string(),
    summary: z.string(),
    body: z.string(),
    sources: z.array(z.string()),
    by: z.enum(["curator", "human"]),
  })
  .nullable();
export type WikiBefore = z.infer<typeof WikiBefore>;

/** A page written, changed, restored or removed. Appended before the file is touched. */
export const WikiPagePayload = z.object({
  collectionId: z.string(),
  slug: z.string(),
  title: z.string(),
  summary: z.string(),
  body: z.string(),
  sources: z.array(z.string()),
  /** The page as it was (null: it did not exist): undoing is one more event writing this back. */
  before: WikiBefore,
  by: z.enum(["curator", "human"]),
  /** An agent's id, "human", or "curator". */
  actor: z.string().optional(),
  /** The document (id) the curator read to write it. */
  from: z.string().optional(),
  /** The page is gone (undoing its creation, or the person deleted it). */
  removed: z.boolean().optional(),
  /** This event undoes an earlier one (its `seq`, when known). */
  undoes: z.boolean().optional(),
  proposalId: z.string().optional(),
});
export type WikiPagePayload = z.infer<typeof WikiPagePayload>;

/** A change waiting for the person: the page is not touched until they say yes. */
export const WikiProposalPayload = z.object({
  collectionId: z.string(),
  proposalId: z.string(),
  slug: z.string(),
  title: z.string(),
  summary: z.string(),
  body: z.string(),
  sources: z.array(z.string()),
  /** Why it waits: the collection asks first, the page is the person's, an agent's answer. */
  reason: z.enum(["ask_first", "human_page", "answer"]),
  from: z.string().optional(),
  actor: z.string().optional(),
});
export type WikiProposalPayload = z.infer<typeof WikiProposalPayload>;

export const WikiDecidedPayload = z.object({
  collectionId: z.string(),
  proposalId: z.string(),
  decision: z.enum(["approved", "rejected"]),
});
export type WikiDecidedPayload = z.infer<typeof WikiDecidedPayload>;

export const WIKI_NOTE_KINDS = ["contradiction", "orphan", "superseded", "missing_link"] as const;
export type WikiNoteKind = (typeof WIKI_NOTE_KINDS)[number];

export const WikiNote = z.object({
  kind: z.enum(WIKI_NOTE_KINDS),
  slugs: z.array(z.string()).max(10),
  text: z.string().max(600),
});
export type WikiNote = z.infer<typeof WikiNote>;

/**
 * The notes of a check, each once (3.14.1: the program and the model both found the same orphan pages). Two notes
 * are the same when they have the same kind and the same pages; the model's wording wins over the program's (it
 * usually says what to do), and the first of the model's own repeats is kept.
 */
export function mergeWikiNotes(
  program: readonly WikiNote[],
  model: readonly WikiNote[],
): WikiNote[] {
  const key = (n: WikiNote) => `${n.kind}|${[...new Set(n.slugs)].sort().join(",")}`;
  const out = new Map<string, WikiNote>();
  for (const n of program) if (!out.has(key(n))) out.set(key(n), n);
  const fromModel = new Set<string>();
  for (const n of model) {
    const k = key(n);
    if (fromModel.has(k)) continue;
    fromModel.add(k);
    out.set(k, n);
  }
  return [...out.values()];
}

/** What a lint pass found, shown to the person. */
export const WikiReportPayload = z.object({
  collectionId: z.string(),
  reportId: z.string(),
  notes: z.array(WikiNote),
  /** Pages the lint fixed by itself (curator pages only). */
  fixed: z.array(z.string()).default([]),
});
export type WikiReportPayload = z.infer<typeof WikiReportPayload>;

/** One curator or lint run: what it did and what it cost (the collection's wiki budget adds them up). */
export const WikiRunPayload = z.object({
  collectionId: z.string(),
  kind: z.enum(["ingest", "lint"]),
  documentId: z.string().optional(),
  written: z.number().int().nonnegative(),
  proposed: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative(),
  /** The model that answered and what it read and wrote (3.14.1): a subscription costs 0 $ but still uses tokens. */
  model: z.string().optional(),
  provider: z.string().optional(),
  tokensIn: z.number().int().nonnegative().optional(),
  tokensOut: z.number().int().nonnegative().optional(),
  error: z.string().optional(),
});
export type WikiRunPayload = z.infer<typeof WikiRunPayload>;

/** The collection's `WIKI.md` (an empty text: back to the default). */
export const WikiSchemaPayload = z.object({
  collectionId: z.string(),
  text: z.string().max(WIKI_SCHEMA_LIMIT),
  by: z.string(),
});
export type WikiSchemaPayload = z.infer<typeof WikiSchemaPayload>;

// ---------------------------------------------------------------------------------------------
// Views (what the routes give)

export interface WikiPageView {
  slug: string;
  title: string;
  summary: string;
  by: WikiAuthor;
  sources: string[];
  /** Slugs this page links to, and the pages that link to it. */
  links: string[];
  backlinks: string[];
  updated: string;
  /** Number of changes (events) the page has had. */
  changes: number;
}
export interface WikiPageFull extends WikiPageView {
  body: string;
  /** The source pieces the page cites, by document (a missing piece is simply absent). */
  citations?: KnowledgeCitation[];
}
export interface WikiHistoryEntry {
  /** The event's sequence number: what `undo` takes. */
  seq: number;
  ts: string;
  kind: "create" | "update" | "remove" | "restore";
  by: WikiAuthor;
  actor?: string;
  from?: string;
  title: string;
  before: WikiBefore;
}
export interface WikiProposalView extends WikiProposalPayload {
  at: string;
  /** The page as it is now, to compare with (absent: a new page). */
  current?: { title: string; body: string; by: WikiAuthor };
}
export interface WikiReportView extends WikiReportPayload {
  at: string;
}
export interface WikiStatus {
  collectionId: string;
  settings: WikiSettings;
  pages: number;
  pending: number;
  queued: number;
  running: boolean;
  lastRunAt: string | null;
  lastLintAt: string | null;
  lastError?: string;
  spentUsd: number;
  /** Tokens read (cache included) and written by the curator and the checks, and the last model used (3.14.1). */
  tokensIn: number;
  tokensOut: number;
  lastModel?: string;
  /** The WIKI.md in force, and whether it is the default. */
  schema: string;
  schemaIsDefault: boolean;
}

// ---------------------------------------------------------------------------------------------
// The wiki as the events left it (pure)

export interface WikiPageState {
  slug: string;
  title: string;
  summary: string;
  body: string;
  sources: string[];
  by: WikiAuthor;
  updated: string;
  changes: number;
}
export interface WikiLogEntry extends WikiHistoryEntry {
  slug: string;
}
export interface WikiState {
  pages: Map<string, WikiPageState>;
  proposals: Map<string, WikiProposalView & { state: "pending" | "approved" | "rejected" }>;
  reports: WikiReportView[];
  history: WikiLogEntry[];
  schema: string | undefined;
  spentUsd: number;
  tokensIn: number;
  tokensOut: number;
  lastModel: string | undefined;
  lastRunAt: string | null;
  lastLintAt: string | null;
  lastError: string | undefined;
}

interface Ev {
  seq?: number;
  ts?: string;
  type: string;
  payload: unknown;
}

/** The wiki of one collection from its events (any other events are ignored). */
export function foldWiki(events: readonly Ev[], collectionId: string): WikiState {
  const s: WikiState = {
    pages: new Map(),
    proposals: new Map(),
    reports: [],
    history: [],
    schema: undefined,
    spentUsd: 0,
    tokensIn: 0,
    tokensOut: 0,
    lastModel: undefined,
    lastRunAt: null,
    lastLintAt: null,
    lastError: undefined,
  };
  for (const e of events) {
    const p = e.payload as Record<string, unknown> | null;
    if (!p || p.collectionId !== collectionId) continue;
    const ts = e.ts ?? "";
    switch (e.type) {
      case "knowledge.wiki_page": {
        const x = p as unknown as WikiPagePayload;
        const had = s.pages.get(x.slug);
        const kind = x.removed
          ? "remove"
          : x.undoes
            ? "restore"
            : x.before === null && !had
              ? "create"
              : "update";
        s.history.push({
          seq: e.seq ?? 0,
          ts,
          slug: x.slug,
          kind,
          by: x.by,
          ...(x.actor && { actor: x.actor }),
          ...(x.from && { from: x.from }),
          title: x.title,
          before: x.before,
        });
        if (x.removed) s.pages.delete(x.slug);
        else
          s.pages.set(x.slug, {
            slug: x.slug,
            title: x.title,
            summary: x.summary,
            body: x.body,
            sources: x.sources,
            by: x.by,
            updated: ts,
            changes: (had?.changes ?? 0) + 1,
          });
        break;
      }
      case "knowledge.wiki_proposal": {
        const x = p as unknown as WikiProposalPayload;
        s.proposals.set(x.proposalId, { ...x, at: ts, state: "pending" });
        break;
      }
      case "knowledge.wiki_decided": {
        const x = p as unknown as WikiDecidedPayload;
        const pr = s.proposals.get(x.proposalId);
        if (pr) pr.state = x.decision;
        break;
      }
      case "knowledge.wiki_report": {
        const x = p as unknown as WikiReportPayload;
        s.reports.push({ ...x, at: ts });
        break;
      }
      case "knowledge.wiki_run": {
        const x = p as unknown as WikiRunPayload;
        s.spentUsd += x.costUsd;
        s.tokensIn += x.tokensIn ?? 0;
        s.tokensOut += x.tokensOut ?? 0;
        if (x.model) s.lastModel = x.model;
        s.lastRunAt = ts;
        if (x.kind === "lint") s.lastLintAt = ts;
        s.lastError = x.error;
        break;
      }
      case "knowledge.wiki_schema": {
        const x = p as unknown as WikiSchemaPayload;
        s.schema = x.text.trim() ? x.text : undefined;
        break;
      }
    }
  }
  return s;
}

/** The pages with their links and backlinks, sorted by title. */
export function wikiPageViews(pages: Iterable<WikiPageState>): WikiPageView[] {
  const list = [...pages];
  const links = new Map(
    list.map((p) => [p.slug, wikiLinks(p.body).pages.filter((l) => l !== p.slug)]),
  );
  const back = new Map<string, string[]>();
  for (const [from, to] of links) for (const t of to) back.set(t, [...(back.get(t) ?? []), from]);
  return list
    .map((p) => ({
      slug: p.slug,
      title: p.title,
      summary: p.summary,
      by: p.by,
      sources: p.sources,
      links: links.get(p.slug) ?? [],
      backlinks: back.get(p.slug) ?? [],
      updated: p.updated,
      changes: p.changes,
    }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

/** `index.md`: every page with its one line, by title. Generated, never written by the model. */
export function wikiIndex(
  pages: Iterable<{ title: string; summary: string; slug: string }>,
): string {
  const list = [...pages].sort((a, b) => a.title.localeCompare(b.title));
  return [
    "# Index",
    "",
    ...(list.length
      ? list.map(
          (p) => `- [${p.title}](${p.slug}.md)${p.summary ? ` — ${oneLine(p.summary)}` : ""}`,
        )
      : ["(no pages yet)"]),
    "",
  ].join("\n");
}

/** `log.md`: the changes, newest first (at most `limit`). Generated from the events. */
export function wikiLog(history: readonly WikiLogEntry[], limit = 200): string {
  const lines = [...history]
    .reverse()
    .slice(0, limit)
    .map(
      (h) =>
        `- ${h.ts.slice(0, 16).replace("T", " ")} ${h.kind} [${h.title}](${h.slug}.md) by ${h.actor ?? h.by}${h.from ? ` from document ${h.from}` : ""}`,
    );
  return ["# Log", "", ...(lines.length ? lines : ["(nothing yet)"]), ""].join("\n");
}

// ---------------------------------------------------------------------------------------------
// What the model answers (pure parsing)

export interface WikiOp {
  op: "create" | "update";
  /** For an update: the page's slug (or its title); for a create the slug comes from the title. */
  slug: string;
  title: string;
  summary: string;
  body: string;
}

function jsonOps(answer: string): unknown[] {
  const at = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (at < 0 || end <= at) return [];
  try {
    const j = JSON.parse(answer.slice(at, end + 1)) as { ops?: unknown };
    return Array.isArray(j.ops) ? j.ops : [];
  } catch {
    return [];
  }
}
const str = (v: unknown, max: number): string | undefined =>
  typeof v === "string" && v.trim() && v.length <= max ? v : undefined;

/**
 * The page operations in the curator's answer. Anything unreadable is dropped; at most
 * `WIKI_MAX_OPS` are kept; two operations on one page keep the last.
 */
export function parseWikiOps(answer: string, max = WIKI_MAX_OPS): WikiOp[] {
  const out = new Map<string, WikiOp>();
  for (const o of jsonOps(answer)) {
    if (!o || typeof o !== "object") continue;
    const x = o as Record<string, unknown>;
    if (x.op !== "create" && x.op !== "update") continue;
    const body = str(x.body, WIKI_MAX_BODY);
    const ref = str(x.title, WIKI_MAX_TITLE) ?? str(x.slug, WIKI_MAX_TITLE);
    if (!body || !ref) continue;
    const title = oneLine(str(x.title, WIKI_MAX_TITLE) ?? ref);
    const slug =
      x.op === "update" && str(x.slug, WIKI_MAX_TITLE) ? wikiSlug(String(x.slug)) : wikiSlug(title);
    const summary = oneLine(typeof x.summary === "string" ? x.summary : "").slice(
      0,
      WIKI_MAX_SUMMARY,
    );
    out.set(slug, { op: x.op, slug, title, summary, body: body.trim() });
  }
  return [...out.values()].slice(0, max);
}

export type LintOp =
  | { op: "update"; slug: string; title: string; summary: string; body: string }
  | { op: "note"; kind: WikiNoteKind; slugs: string[]; text: string };

/** The lint's answer: fixes to curator pages and notes for the person. */
export function parseLintOps(answer: string, max = 12): LintOp[] {
  const out: LintOp[] = [];
  for (const o of jsonOps(answer)) {
    if (!o || typeof o !== "object") continue;
    const x = o as Record<string, unknown>;
    if (x.op === "update") {
      const body = str(x.body, WIKI_MAX_BODY);
      const slug = str(x.slug, WIKI_MAX_TITLE) ?? str(x.title, WIKI_MAX_TITLE);
      if (!body || !slug) continue;
      out.push({
        op: "update",
        slug: wikiSlug(slug),
        title: oneLine(str(x.title, WIKI_MAX_TITLE) ?? slug),
        summary: oneLine(typeof x.summary === "string" ? x.summary : "").slice(0, WIKI_MAX_SUMMARY),
        body: body.trim(),
      });
    } else if (x.op === "note") {
      const kind = WIKI_NOTE_KINDS.find((k) => k === x.kind);
      const text = str(x.text, 600);
      if (!kind || !text) continue;
      const slugs = Array.isArray(x.slugs)
        ? x.slugs
            .filter((s): s is string => typeof s === "string")
            .slice(0, 10)
            .map(wikiSlug)
        : [];
      out.push({ op: "note", kind, slugs, text: oneLine(text) });
    }
  }
  return out.slice(0, max);
}
