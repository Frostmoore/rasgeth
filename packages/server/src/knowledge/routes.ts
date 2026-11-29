// The knowledge's HTTP API (G36): what the «Knowledge» page (G36.5) and the CLI use. Every route
// acts for the signed-in person only; agents reach the knowledge through their tool (G36.5).

import {
  CLOUD_EMBEDDING_MODELS,
  EMBEDDING_PROVIDERS,
  KnowledgeSearchInput,
  LOCAL_EMBEDDING_MODELS,
  LOCAL_RERANK_MODELS,
  OCR_LANGUAGES,
  OCR_MODEL,
  RERANK_PROVIDERS,
  TEXT_SEARCH_CONFIG_NAMES,
} from "@redgiant/protocol";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { LocalEmbedServers } from "./local-embed.js";
import { KnowledgeError, type KnowledgeService } from "./service.js";

const failed = (c: Context, err: unknown) => {
  if (err instanceof KnowledgeError)
    return c.json({ error: err.message, code: err.code }, err.code === "not_found" ? 404 : 400);
  if (err instanceof z.ZodError)
    return c.json(
      { error: err.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") },
      400,
    );
  throw err;
};

// biome-ignore lint/suspicious/noExplicitAny: the app's own Env, kept private in app.ts
export function knowledgeRoutes<E extends { Variables: any }>(
  app: Hono<E>,
  knowledge: () => KnowledgeService | undefined,
  owner: (c: Context<E>) => string,
): void {
  const body = async (c: Context<E>) => (await c.req.json().catch(() => ({}))) as unknown;
  const k = () => {
    const s = knowledge();
    if (!s) throw new KnowledgeError("no_vector", "The knowledge is not running");
    return s;
  };
  const route =
    (fn: (c: Context<E>, s: KnowledgeService) => Promise<Response>) => async (c: Context<E>) => {
      try {
        return await fn(c, k());
      } catch (err) {
        return failed(c as unknown as Context, err);
      }
    };

  app.get(
    "/api/knowledge",
    route(async (c, s) => c.json(await s.status(owner(c)), 200)),
  );
  /** The models the person can choose, and which local ones are already here. */
  app.get(
    "/api/knowledge/models",
    route(async (c, s) => {
      const here = async (role: "embed" | "rerank", id: string) =>
        s.deps.local.ready(role, id, false);
      return c.json(
        {
          providers: EMBEDDING_PROVIDERS,
          rerankProviders: RERANK_PROVIDERS,
          local: await Promise.all(
            LOCAL_EMBEDDING_MODELS.map(async (m) => ({ ...m, here: await here("embed", m.id) })),
          ),
          localRerank: await Promise.all(
            LOCAL_RERANK_MODELS.map(async (m) => ({ ...m, here: await here("rerank", m.id) })),
          ),
          cloud: CLOUD_EMBEDDING_MODELS,
          languages: TEXT_SEARCH_CONFIG_NAMES,
          // The document reader with a model (3.14.0), and whether it is on this computer.
          ocrModel: {
            ...OCR_MODEL,
            here: (await s.deps.modelOcr?.ready([])) ?? false,
            available: s.deps.modelOcr !== undefined,
          },
          // The OCR's languages (G36.6), and which ones are on this computer already.
          ocr: await Promise.all(
            OCR_LANGUAGES.map(async (l) => ({
              ...l,
              here: (await s.deps.ocr?.ready([l.id])) ?? false,
            })),
          ),
        },
        200,
      );
    }),
  );
  app.put(
    "/api/knowledge/settings",
    route(async (c, s) => {
      const b = z
        .object({
          embedding: z.unknown().optional(),
          rerank: z.unknown().optional(),
          threads: z.unknown().optional(),
          ocr: z.unknown().optional(),
          backupVectors: z.unknown().optional(),
        })
        .parse(await body(c));
      return c.json(await s.setSettings(owner(c), b, c.req.raw.signal), 200);
    }),
  );
  /** Downloads a local model now (its bar is a job), before choosing it. */
  app.post(
    "/api/knowledge/models/download",
    route(async (c, s) => {
      const b = z
        .object({
          role: z.enum(["embed", "rerank"]),
          id: z.string(),
          gpu: z.boolean().default(false),
        })
        .parse(await body(c));
      if (!LocalEmbedServers.model(b.role, b.id))
        throw new KnowledgeError("bad_choice", `Unknown local model "${b.id}"`);
      void s.deps.local.ensure(owner(c), b.role, b.id, b.gpu).catch(() => {});
      return c.json({ ok: true }, 202);
    }),
  );
  /** The OCR's program and languages now (its bar is a job), before or after turning it on. */
  app.post(
    "/api/knowledge/ocr/download",
    route(async (c, s) => {
      const b = z
        .object({
          engine: z.enum(["simple", "model"]).default("simple"),
          languages: z.array(z.string()).min(1).max(6).default(["eng"]),
        })
        .parse(await body(c));
      const unknown = b.languages.filter((l) => !OCR_LANGUAGES.some((x) => x.id === l));
      if (unknown.length)
        throw new KnowledgeError("bad_choice", `Unknown OCR language: ${unknown.join(", ")}`);
      const reader = b.engine === "model" ? s.deps.modelOcr : s.deps.ocr;
      if (!reader) throw new KnowledgeError("bad_choice", "The OCR is not available here");
      const o = owner(c);
      void reader
        .ensure(o, b.languages)
        .then(() => s.ocrArrived(o))
        .catch(() => {});
      return c.json({ ok: true }, 202);
    }),
  );
  /** What the knowledge takes on disk (Postgres' sizes and the downloads, nothing counted). */
  app.get(
    "/api/knowledge/disk",
    route(async (c, s) => c.json(await s.disk(), 200)),
  );
  /** The mailboxes a mail source can read (G36.6): names only, never a password. */
  app.get(
    "/api/knowledge/mailboxes",
    route(async (c, s) => c.json({ mailboxes: (await s.deps.mail?.boxes(owner(c))) ?? [] }, 200)),
  );
  /** One agent's collections (its window's Knowledge tab) and the person's choice for it. */
  app.get(
    "/api/knowledge/agents/:id",
    route(async (c, s) =>
      c.json({ collections: await s.agentCollections(owner(c), c.req.param("id") as string) }, 200),
    ),
  );
  app.put(
    "/api/knowledge/agents/:id",
    route(async (c, s) => {
      const b = z
        .object({ collection: z.string().min(1), pick: z.enum(["on", "off"]).nullable() })
        .parse(await body(c));
      return c.json(
        {
          collections: await s.setAgentAccess(
            owner(c),
            c.req.param("id") as string,
            b.collection,
            b.pick,
          ),
        },
        200,
      );
    }),
  );
  app.post(
    "/api/knowledge/rebuild",
    route(async (c, s) => {
      await s.rebuild(owner(c));
      return c.json({ ok: true }, 200);
    }),
  );
  app.post(
    "/api/knowledge/pause",
    route(async (c, s) => {
      const b = z.object({ paused: z.boolean() }).parse(await body(c));
      s.pause(owner(c), b.paused);
      return c.json({ ok: true }, 200);
    }),
  );

  app.get(
    "/api/knowledge/collections",
    route(async (c, s) => c.json({ collections: await s.collections(owner(c)) }, 200)),
  );
  app.post(
    "/api/knowledge/collections",
    route(async (c, s) => c.json(await s.createCollection(owner(c), await body(c)), 201)),
  );
  app.put(
    "/api/knowledge/collections/:id",
    route(async (c, s) =>
      c.json(await s.updateCollection(owner(c), c.req.param("id") as string, await body(c)), 200),
    ),
  );
  app.delete(
    "/api/knowledge/collections/:id",
    route(async (c, s) => {
      await s.removeCollection(owner(c), c.req.param("id") as string);
      return c.json({ ok: true }, 200);
    }),
  );
  app.get(
    "/api/knowledge/collections/:id/sources",
    route(async (c, s) =>
      c.json({ sources: await s.sources(owner(c), c.req.param("id") as string) }, 200),
    ),
  );
  app.post(
    "/api/knowledge/collections/:id/sources",
    route(async (c, s) =>
      c.json(await s.addSource(owner(c), c.req.param("id") as string, await body(c)), 201),
    ),
  );
  app.delete(
    "/api/knowledge/collections/:id/sources/:source",
    route(async (c, s) => {
      await s.removeSource(owner(c), c.req.param("id") as string, c.req.param("source") as string);
      return c.json({ ok: true }, 200);
    }),
  );
  app.post(
    "/api/knowledge/collections/:id/rescan",
    route(async (c, s) => {
      const b = z.object({ source: z.string().optional() }).parse(await body(c));
      await s.rescan(owner(c), c.req.param("id") as string, b.source);
      return c.json({ ok: true }, 200);
    }),
  );
  app.get(
    "/api/knowledge/collections/:id/documents",
    route(async (c, s) => {
      const q = z
        .object({
          state: z.enum(["pending", "indexed", "skipped", "failed"]).optional(),
          limit: z.coerce.number().int().min(1).max(1000).optional(),
          offset: z.coerce.number().int().min(0).optional(),
        })
        .parse(c.req.query());
      return c.json(
        {
          documents: await s.documents(owner(c), c.req.param("id") as string, {
            ...(q.state && { state: q.state }),
            ...(q.limit && { limit: q.limit }),
            ...(q.offset && { offset: q.offset }),
          }),
        },
        200,
      );
    }),
  );
  app.post(
    "/api/knowledge/search",
    route(async (c, s) =>
      c.json(
        await s.search(
          owner(c),
          KnowledgeSearchInput.parse(await body(c)),
          { kind: "human" },
          c.req.raw.signal,
        ),
        200,
      ),
    ),
  );
  // ---- The collection's wiki (3.14.0) ----
  // Every route acts on `:id`, a collection with its wiki turned on (settings: PUT the collection
  // with `wiki: {on, model?, askFirst?, budgetUsd?, lintEvery?}`).
  const wiki = (s: KnowledgeService) => {
    if (!s.wiki) throw new KnowledgeError("no_vector", "The wiki is not running");
    return s.wiki;
  };
  const W = "/api/knowledge/collections/:id/wiki";
  const cid = (c: Context<E>) => c.req.param("id") as string;
  /** Status: settings, pages, pending proposals, queue, last run and check, cost, WIKI.md. */
  app.get(
    W,
    route(async (c, s) => c.json(await wiki(s).status(owner(c), cid(c)), 200)),
  );
  /** The pages (no bodies) with their links and backlinks, by title. */
  app.get(
    `${W}/pages`,
    route(async (c, s) => c.json({ pages: await wiki(s).pages(owner(c), cid(c)) }, 200)),
  );
  app.get(
    `${W}/pages/:slug`,
    route(async (c, s) =>
      c.json(await wiki(s).page(owner(c), cid(c), c.req.param("slug") as string), 200),
    ),
  );
  /** The person writes or edits a page: it becomes theirs and the curator will only propose. */
  app.put(
    `${W}/pages/:slug`,
    route(async (c, s) => {
      const b = z
        .object({
          title: z.string().max(120).optional(),
          summary: z.string().max(200).optional(),
          body: z.string().min(1),
        })
        .parse(await body(c));
      return c.json(
        await wiki(s).humanEdit(owner(c), cid(c), {
          slug: c.req.param("slug") as string,
          ...(b.title !== undefined && { title: b.title }),
          ...(b.summary !== undefined && { summary: b.summary }),
          body: b.body,
        }),
        200,
      );
    }),
  );
  /** The changes, newest first (`?slug=` for one page): `seq` is what `undo` takes. */
  app.get(
    `${W}/history`,
    route(async (c, s) =>
      c.json({ history: await wiki(s).history(owner(c), cid(c), c.req.query("slug")) }, 200),
    ),
  );
  /** Undoes the latest change of a page (`seq`): a new event restoring what it replaced. */
  app.post(
    `${W}/undo`,
    route(async (c, s) => {
      const b = z.object({ seq: z.number().int() }).parse(await body(c));
      const page = await wiki(s).undo(owner(c), cid(c), b.seq);
      return c.json({ ok: true, page: page ?? null }, 200);
    }),
  );
  app.get(
    `${W}/proposals`,
    route(async (c, s) => c.json({ proposals: await wiki(s).proposals(owner(c), cid(c)) }, 200)),
  );
  app.post(
    `${W}/proposals/:proposal`,
    route(async (c, s) => {
      const b = z.object({ decision: z.enum(["approved", "rejected"]) }).parse(await body(c));
      await wiki(s).decide(owner(c), cid(c), c.req.param("proposal") as string, b.decision);
      return c.json({ ok: true }, 200);
    }),
  );
  app.get(
    `${W}/reports`,
    route(async (c, s) => c.json({ reports: await wiki(s).reports(owner(c), cid(c)) }, 200)),
  );
  /** WIKI.md: the rules (the default when the person has none; `text: ""` goes back to it). */
  app.get(
    `${W}/schema`,
    route(async (c, s) => c.json({ text: await wiki(s).schema(owner(c), cid(c)) }, 200)),
  );
  app.put(
    `${W}/schema`,
    route(async (c, s) => {
      const b = z.object({ text: z.string() }).parse(await body(c));
      return c.json({ text: await wiki(s).setSchema(owner(c), cid(c), b.text) }, 200);
    }),
  );
  /** The generated `index.md` and `log.md`. */
  app.get(
    `${W}/generated`,
    route(async (c, s) => c.json(await wiki(s).generated(owner(c), cid(c)), 200)),
  );
  /** Reads every document of the sources now (202: it runs in the background). */
  app.post(
    `${W}/run`,
    route(async (c, s) => c.json({ queued: await wiki(s).runNow(owner(c), cid(c)) }, 202)),
  );
  /** The periodic check now (202). */
  app.post(
    `${W}/lint`,
    route(async (c, s) => {
      await wiki(s).lintNow(owner(c), cid(c));
      return c.json({ ok: true }, 202);
    }),
  );
  /** Rewrites the page files from the events. */
  app.post(
    `${W}/rebuild`,
    route(async (c, s) => c.json({ pages: await wiki(s).rebuildFiles(owner(c), cid(c)) }, 200)),
  );

  /** Where a citation opens: a Canvas target with its page or line, or a web address. */
  app.get(
    "/api/knowledge/open/:chunk",
    route(async (c, s) => c.json(await s.open(owner(c), c.req.param("chunk") as string), 200)),
  );
}
