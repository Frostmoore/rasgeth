// Import from other agents (G36.7), for the web page:
//   POST /api/import/scan {home?, projects?, folder?}  → ImportPreview (the known folders, asked)
//   POST /api/import/upload                           → {id} (a batch of picked files)
//   PUT  /api/import/upload/:id?path=a/b.md           → {added} (one file, or a .zip opened)
//   POST /api/import/upload/:id/preview               → ImportPreview
//   POST /api/import/apply ImportApply                → Job ("import_apply", result ImportRecord)
//   GET  /api/import/history                          → ImportRecord[]
//   POST /api/import/:id/undo                         → ImportRecord
//   Claude Code from any place, conversation by conversation (p3.14.2, I.6):
//   PUT  /api/import/claude/archive                   → {uploadId, bytes} (a zip or tar.gz, streamed, ≤ 2 GB)
//   POST /api/import/claude/open {source}             → ClaudeOpened (shape found, its projects)
//   GET  /api/import/claude/:id/projects/:project/conversations → ClaudeConversationInfo[]
//   GET  /api/import/claude/:id/projects/:project/conversations/:conversation/preview?limit=12
//                                                     → ClaudeConversationPreview
//   POST /api/import/claude/:id/scan                  → ImportPreview (apply with `conversationIds` per project)
//   DELETE /api/import/claude/:id                     → 204 (the source and any archive folder go)
//   DELETE /api/import/preview/:id                    → 204 (gave up: an opened archive goes too)
//   POST /api/import/:id/memories                     → ImportPreview (memories from its chats)

import { join } from "node:path";
import { ClaudeCodeSource, ImportApply } from "@redgiant/protocol";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { BadRequestError, type RedGiantCore } from "./core.js";
import { Importer } from "./import.js";
import { ARCHIVE_LIMITS, saveUpload } from "./import-archive.js";
import type { SetupService } from "./setup.js";

const Scan = z.object({
  home: z.boolean().optional(),
  projects: z.boolean().optional(),
  folder: z.string().max(1000).optional(),
  /** Claude Code's projects on this computer, as whole projects (alpha 4.0). */
  claudeProjects: z.boolean().optional(),
  /** Repository addresses to bring in as whole projects (alpha 4.0). */
  repos: z.array(z.string().url().max(500)).max(50).optional(),
});

const Open = z.object({ source: ClaudeCodeSource });

// biome-ignore lint/suspicious/noExplicitAny: the app's own Env, kept private in app.ts
export function importRoutes<E extends { Variables: any }>(
  app: Hono<E>,
  core: RedGiantCore,
  owner: (c: Context<E>) => string,
  setup?: SetupService,
): Importer {
  const importer = new Importer(core, {
    dir: join(core.backupsDir, "..", "imports"),
    ...(setup && {
      instructions: {
        get: () => setup.instructionsText(),
        set: (text: string) => setup.saveInstructions(text),
      },
      gitAccess: () => setup.gitAccess(),
      routeOrigin: (remote: string) => setup.routeOrigin(remote),
    }),
  });
  const body = async <T extends z.ZodType>(c: Context<E>, schema: T): Promise<z.infer<T>> => {
    const r = schema.safeParse(await c.req.json().catch(() => undefined));
    if (!r.success) throw new BadRequestError(r.error.issues.map((i) => i.message).join("; "));
    return r.data;
  };
  app.post("/api/import/scan", async (c) =>
    c.json(await importer.scan(owner(c), await body(c, Scan)), 200),
  );
  // ---- Claude Code from any place (p3.14.2) ----
  app.put("/api/import/claude/archive", async (c) => {
    const length = Number(c.req.header("content-length"));
    const r = await saveUpload(
      importer.tmpDir,
      c.req.raw.body,
      Number.isFinite(length) && length > 0 ? length : undefined,
      ARCHIVE_LIMITS,
    );
    return c.json({ uploadId: r.id, bytes: r.bytes }, 200);
  });
  app.post("/api/import/claude/open", async (c) =>
    c.json(await importer.openClaude(owner(c), (await body(c, Open)).source), 200),
  );
  app.get("/api/import/claude/:id/projects/:project/conversations", async (c) =>
    c.json(
      await importer.claudeConversationList(owner(c), c.req.param("id"), c.req.param("project")),
      200,
    ),
  );
  app.get(
    "/api/import/claude/:id/projects/:project/conversations/:conversation/preview",
    async (c) => {
      const limit = Number(c.req.query("limit"));
      return c.json(
        await importer.claudeConversationPreview(
          owner(c),
          c.req.param("id"),
          c.req.param("project"),
          c.req.param("conversation"),
          Number.isFinite(limit) && limit > 0 ? limit : undefined,
        ),
        200,
      );
    },
  );
  app.post("/api/import/claude/:id/scan", async (c) =>
    c.json(await importer.scanOpened(owner(c), c.req.param("id")), 200),
  );
  app.delete("/api/import/claude/:id", async (c) => {
    await importer.closeClaude(owner(c), c.req.param("id"));
    return c.body(null, 204);
  });
  app.delete("/api/import/preview/:id", async (c) => {
    await importer.discard(owner(c), c.req.param("id"));
    return c.body(null, 204);
  });
  app.post("/api/import/upload", async (c) => c.json({ id: await importer.newUpload() }, 200));
  app.put("/api/import/upload/:id", async (c) => {
    const path = c.req.query("path") ?? "";
    const length = Number(c.req.header("content-length"));
    const added = await importer.addFile(
      c.req.param("id"),
      path,
      c.req.raw.body,
      Number.isFinite(length) && length > 0 ? length : undefined,
    );
    return c.json({ added }, 200);
  });
  app.post("/api/import/upload/:id/preview", async (c) =>
    c.json(await importer.previewUpload(owner(c), c.req.param("id")), 200),
  );
  app.post("/api/import/apply", async (c) =>
    c.json(importer.apply(owner(c), await body(c, ImportApply)), 202),
  );
  app.get("/api/import/history", async (c) => c.json(await importer.list(owner(c)), 200));
  app.post("/api/import/:id/undo", async (c) =>
    c.json(await importer.undo(owner(c), c.req.param("id")), 200),
  );
  app.post("/api/import/:id/memories", async (c) =>
    c.json(await importer.suggestMemories(owner(c), c.req.param("id")), 200),
  );
  return importer;
}
