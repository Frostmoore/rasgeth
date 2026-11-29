import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  WikiHistoryEntry,
  WikiPageFull,
  WikiPageView,
  WikiProposalView,
  WikiStatus,
} from "@redgiant/protocol";
import type { CompletionRequest, FakeTurn } from "@redgiant/providers";
import { afterEach, describe, expect, it } from "vitest";
import { LocalEmbedServers } from "../src/knowledge/local-embed.js";
import { KnowledgeService } from "../src/knowledge/service.js";
import type { WikiCurator } from "../src/knowledge/wiki.js";
import { OTHER, startServer } from "./helpers.js";

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const c of cleanup.splice(0)) await c();
});

const answer = (req: CompletionRequest): FakeTurn => {
  const text = req.messages
    .at(-1)
    ?.parts.flatMap((p) => (p.type === "text" ? [p.text] : []))
    .join("");
  const id = /<chunk id="(\d+)">/.exec(text ?? "")?.[1];
  return {
    text: JSON.stringify({
      ops: id
        ? [
            {
              op: "create",
              title: "Lighthouse",
              summary: "Lamp",
              body: `Lit at dusk [s](#kb:${id}).`,
            },
          ]
        : [],
    }),
  };
};

describe("the wiki's HTTP routes (3.14.0)", () => {
  it("status, pages, page, history, undo, proposals, schema, run, lint, rebuild", async () => {
    let k: KnowledgeService | undefined;
    let wiki: WikiCurator | undefined;
    const docs = await mkdtemp(join(tmpdir(), "rg-wiki-docs-"));
    cleanup.push(() => rm(docs, { recursive: true, force: true }));
    await mkdir(docs, { recursive: true });
    await writeFile(join(docs, "faro.md"), "# Faro\n\nIl faro si accende al tramonto.\n");
    const server = await startServer(answer, {}, {}, undefined, undefined, async (core, sdir) => {
      k = new KnowledgeService({
        db: core.db,
        store: core.store,
        jobs: core.jobs,
        dataDir: sdir,
        local: new LocalEmbedServers({ dataDir: join(sdir, "models"), jobs: core.jobs }),
        keyedFetch: () => async () => new Response("no", { status: 404 }),
        scopeRoot: (o, scope) => core.scopeFolder(o, scope),
        manual: true,
      });
      await k.start();
      core.knowledge = k;
      wiki = core.attachKnowledgeWiki(k);
      return {};
    });
    cleanup.push(async () => {
      await k?.stop();
      await server.close();
    });
    const base = "/api/knowledge/collections";
    const made = await server.api<{ id: string; wiki?: { on: boolean } }>("POST", base, {
      name: "Faro",
      wiki: { on: true, lintEvery: "week" },
    });
    expect(made.status).toBe(201);
    expect(made.body.wiki?.on).toBe(true);
    const id = made.body.id;
    const w = `${base}/${id}/wiki`;
    await server.api("POST", `${base}/${id}/sources`, { kind: "folder", path: docs });
    await k?.indexer.drain();
    await wiki?.idle();

    const st = await server.api<WikiStatus>("GET", w);
    expect(st.body).toMatchObject({ pages: 1, settings: { on: true, lintEvery: "week" } });
    const list = await server.api<{ pages: WikiPageView[] }>("GET", `${w}/pages`);
    expect(list.body.pages.map((p) => p.slug)).toEqual(["lighthouse"]);
    const page = await server.api<WikiPageFull>("GET", `${w}/pages/lighthouse`);
    expect(page.body.body).toMatch(/Lit at dusk/);
    expect((await server.api("GET", `${w}/pages/none`)).status).toBe(404);

    // The person edits the page: theirs from now on; then undoes it.
    const put = await server.api<WikiPageFull>("PUT", `${w}/pages/lighthouse`, {
      body: "Lit at dusk and dawn [[Lighthouse]]",
    });
    expect(put.body.by).toBe("human");
    const hist = await server.api<{ history: WikiHistoryEntry[] }>(
      "GET",
      `${w}/history?slug=lighthouse`,
    );
    expect(hist.body.history.map((h) => h.kind)).toEqual(["update", "create"]);
    expect((await server.api("POST", `${w}/undo`, { seq: hist.body.history[1]?.seq })).status).toBe(
      400,
    );
    expect((await server.api("POST", `${w}/undo`, { seq: hist.body.history[0]?.seq })).status).toBe(
      200,
    );
    expect((await server.api<WikiPageFull>("GET", `${w}/pages/lighthouse`)).body.by).toBe(
      "curator",
    );

    expect(
      (await server.api<{ text: string }>("PUT", `${w}/schema`, { text: "Be brief." })).body.text,
    ).toBe("Be brief.");
    expect((await server.api<{ text: string }>("GET", `${w}/schema`)).body.text).toBe("Be brief.");
    expect(
      (await server.api<{ proposals: WikiProposalView[] }>("GET", `${w}/proposals`)).body.proposals,
    ).toEqual([]);
    expect((await server.api("POST", `${w}/proposals/nope`, { decision: "approved" })).status).toBe(
      404,
    );
    expect((await server.api<{ queued: number }>("POST", `${w}/run`)).body.queued).toBe(1);
    await wiki?.idle();
    expect((await server.api("POST", `${w}/lint`)).status).toBe(202);
    await wiki?.idle();
    expect(
      (await server.api<{ reports: unknown[] }>("GET", `${w}/reports`)).body.reports.length,
    ).toBe(1);
    const gen = await server.api<{ index: string; log: string }>("GET", `${w}/generated`);
    expect(gen.body.index).toContain("[Lighthouse](lighthouse.md)");
    expect((await server.api<{ pages: number }>("POST", `${w}/rebuild`)).body.pages).toBe(1);
    // Another person sees nothing of it.
    expect((await server.api("GET", `${w}/pages`, undefined, OTHER)).status).toBe(404);
  });
});
