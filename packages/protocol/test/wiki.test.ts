import { describe, expect, it } from "vitest";
import {
  DEFAULT_WIKI_SCHEMA,
  foldWiki,
  mergeWikiNotes,
  parseLintOps,
  parseWikiOps,
  parseWikiPage,
  renderWikiPage,
  WIKI_MAX_OPS,
  wikiIndex,
  wikiLinks,
  wikiLog,
  wikiPageCheck,
  wikiPageViews,
  wikiSlug,
} from "../src/wiki.js";

describe("wikiSlug", () => {
  const table: [string, string][] = [
    ["Magazzino MAG-4471", "magazzino-mag-4471"],
    ["  Città  e Perché! ", "citta-e-perche"],
    ["", "page"],
    ["!!!", "page"],
    ["Index", "index-page"],
    ["log", "log-page"],
    ["a".repeat(100), "a".repeat(60)],
  ];
  it.each(table)("%j -> %s", (title, slug) => expect(wikiSlug(title)).toBe(slug));
});

describe("wikiLinks", () => {
  it("finds page links, relative links and cited pieces once each", () => {
    const l = wikiLinks(
      "A [[Alpha Beta]] and [[Alpha Beta|again]], [x](gamma.md), [y](./delta-one.md#top), " +
        "[web](https://x.org/z.md), [s](#kb:12) [t](#kb:12) [u](#kb:7).",
    );
    expect(l.pages).toEqual(["alpha-beta", "gamma", "delta-one"]);
    expect(l.chunks).toEqual(["12", "7"]);
  });
});

describe("page files", () => {
  const meta = {
    title: "Alpha",
    summary: "One line",
    sources: ["1", "2"],
    updated: "2026-11-29T10:00:00.000Z",
    by: "curator" as const,
  };
  it("round trips", () => {
    const text = renderWikiPage({ meta, body: "Claim [s](#kb:1).\n" });
    expect(parseWikiPage(text)).toEqual({ meta, body: "Claim [s](#kb:1)." });
  });
  it("reads a hand-made file as the person's", () => {
    const p = parseWikiPage("# Mine\n\nFirst para.\n\nSecond [[Other]].");
    expect(p?.meta).toMatchObject({ title: "Mine", summary: "First para.", by: "human" });
  });
  it("refuses an empty file or one with no title", () => {
    expect(parseWikiPage("")).toBeUndefined();
    expect(parseWikiPage("just words")).toBeUndefined();
  });
});

describe("wikiPageCheck", () => {
  const ok = { title: "T", summary: "s", body: "Fact [s](#kb:3)." };
  const table: [string, Parameters<typeof wikiPageCheck>[0], string | undefined][] = [
    ["good", ok, undefined],
    ["page link only", { ...ok, body: "See [[Other]]." }, undefined],
    ["no citation", { ...ok, body: "Plain claim." }, "cites no source"],
    ["empty", { ...ok, body: "  " }, "empty body"],
    [
      "secret",
      { ...ok, body: "Key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 [s](#kb:1)" },
      "secret",
    ],
    ["long", { ...ok, body: `${"x".repeat(20_001)} #kb:1` }, "too long"],
    ["no title", { ...ok, title: " " }, "no title"],
  ];
  it.each(table)("%s", (_n, page, problem) => {
    const r = wikiPageCheck(page);
    expect(r.ok).toBe(problem === undefined);
    if (problem) expect(r.problems.join()).toContain(problem);
  });
  it("lists dead links when the known pages are given", () => {
    const r = wikiPageCheck({ ...ok, body: "[[Here]] [[Gone]] #kb:1" }, new Set(["here"]));
    expect(r.deadLinks).toEqual(["gone"]);
  });
});

describe("parseWikiOps", () => {
  it("reads ops inside chatter, drops the invalid ones", () => {
    const ops = parseWikiOps(
      'Sure! {"ops":[{"op":"create","title":"Alpha","summary":"s\\nx","body":"b #kb:1"},' +
        '{"op":"delete","title":"X","body":"b"},{"op":"create","body":"no title"},' +
        '{"op":"update","slug":"beta","title":"Beta","body":"c #kb:2"},"junk",{"op":"create","title":"E","body":""}]} bye',
    );
    expect(ops.map((o) => [o.op, o.slug, o.summary])).toEqual([
      ["create", "alpha", "s x"],
      ["update", "beta", ""],
    ]);
  });
  it("caps and keeps the last op of a page", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      op: "create",
      title: `P${i}`,
      body: "b",
    }));
    expect(parseWikiOps(JSON.stringify({ ops: many }))).toHaveLength(WIKI_MAX_OPS);
    const two = parseWikiOps(
      JSON.stringify({
        ops: [
          { op: "create", title: "A", body: "one" },
          { op: "update", title: "A", body: "two" },
        ],
      }),
    );
    expect(two).toHaveLength(1);
    expect(two[0]?.body).toBe("two");
  });
  it.each(["", "no json", "{bad", '{"ops":"x"}'])("%j is nothing", (a) =>
    expect(parseWikiOps(a)).toEqual([]),
  );
});

describe("parseLintOps", () => {
  it("reads updates and notes", () => {
    const ops = parseLintOps(
      JSON.stringify({
        ops: [
          { op: "update", slug: "a", body: "fixed" },
          { op: "note", kind: "orphan", slugs: ["B C"], text: "nobody links here" },
          { op: "note", kind: "weird", text: "x" },
          { op: "note", kind: "orphan", text: "" },
        ],
      }),
    );
    expect(ops).toEqual([
      { op: "update", slug: "a", title: "a", summary: "", body: "fixed" },
      { op: "note", kind: "orphan", slugs: ["b-c"], text: "nobody links here" },
    ]);
  });
});

describe("foldWiki, index, log", () => {
  const C = "kc_1";
  const page = (seq: number, p: Record<string, unknown>) => ({
    seq,
    ts: `2026-11-29T10:0${seq}:00.000Z`,
    type: "knowledge.wiki_page",
    payload: {
      collectionId: C,
      slug: "alpha",
      title: "Alpha",
      summary: "s",
      body: "b #kb:1",
      sources: ["1"],
      before: null,
      by: "curator",
      ...p,
    },
  });
  const events = [
    page(1, { from: "9" }),
    page(2, {
      body: "b2 [[Beta]]",
      before: { title: "Alpha", summary: "s", body: "b #kb:1", sources: ["1"], by: "curator" },
    }),
    page(3, { slug: "other", title: "Other", collectionId: "kc_2" }),
    {
      seq: 4,
      ts: "2026-11-29T10:04:00.000Z",
      type: "knowledge.wiki_run",
      payload: { collectionId: C, kind: "ingest", written: 1, proposed: 0, costUsd: 0.25 },
    },
    {
      seq: 5,
      ts: "2026-11-29T10:05:00.000Z",
      type: "knowledge.wiki_run",
      payload: { collectionId: C, kind: "lint", written: 0, proposed: 0, costUsd: 0.5, error: "x" },
    },
    {
      seq: 6,
      ts: "2026-11-29T10:06:00.000Z",
      type: "knowledge.wiki_proposal",
      payload: {
        collectionId: C,
        proposalId: "p1",
        slug: "a",
        title: "A",
        summary: "",
        body: "b",
        sources: [],
        reason: "ask_first",
      },
    },
    {
      seq: 7,
      ts: "2026-11-29T10:07:00.000Z",
      type: "knowledge.wiki_decided",
      payload: { collectionId: C, proposalId: "p1", decision: "rejected" },
    },
    {
      seq: 8,
      ts: "2026-11-29T10:08:00.000Z",
      type: "knowledge.wiki_schema",
      payload: { collectionId: C, text: "my rules", by: "human" },
    },
    { seq: 9, ts: "2026-11-29T10:09:00.000Z", type: "message", payload: null },
  ];
  const s = foldWiki(events, C);
  it("folds one collection", () => {
    expect([...s.pages.keys()]).toEqual(["alpha"]);
    expect(s.pages.get("alpha")).toMatchObject({ body: "b2 [[Beta]]", changes: 2 });
    expect(s.spentUsd).toBeCloseTo(0.75);
    expect(s.lastLintAt).toBe("2026-11-29T10:05:00.000Z");
    expect(s.lastError).toBe("x");
    expect(s.proposals.get("p1")?.state).toBe("rejected");
    expect(s.schema).toBe("my rules");
    expect(s.history.map((h) => h.kind)).toEqual(["create", "update"]);
  });
  it("a removal and an undo", () => {
    const more = [...events, page(10, { removed: true, undoes: true, before: null })];
    expect(foldWiki(more, C).pages.size).toBe(0);
    expect(foldWiki(more, C).history.at(-1)?.kind).toBe("remove");
    expect(DEFAULT_WIKI_SCHEMA).toContain("Cite every claim");
  });
  it("views have links and backlinks; index and log are plain", () => {
    const v = wikiPageViews([
      {
        slug: "a",
        title: "A",
        summary: "x",
        body: "[[B]] #kb:1",
        sources: ["1"],
        by: "curator",
        updated: "",
        changes: 1,
      },
      {
        slug: "b",
        title: "B",
        summary: "",
        body: "#kb:2",
        sources: ["2"],
        by: "human",
        updated: "",
        changes: 1,
      },
    ]);
    expect(v[0]?.links).toEqual(["b"]);
    expect(v[1]?.backlinks).toEqual(["a"]);
    expect(wikiIndex(v)).toBe("# Index\n\n- [A](a.md) — x\n- [B](b.md)\n");
    expect(wikiIndex([])).toContain("(no pages yet)");
    expect(wikiLog(s.history)).toBe(
      "# Log\n\n- 2026-11-29 10:02 update [Alpha](alpha.md) by curator\n- 2026-11-29 10:01 create [Alpha](alpha.md) by curator from document 9\n",
    );
  });
});

describe("mergeWikiNotes (3.14.1)", () => {
  const prog = { kind: "orphan" as const, slugs: ["a"], text: "No page links to this one." };
  const model = { kind: "orphan" as const, slugs: ["a"], text: "Link it from [[B]]." };
  it.each([
    ["the same orphan from both: once, in the model's words", [prog], [model], [model]],
    [
      "different kinds stay apart",
      [prog],
      [{ ...model, kind: "superseded" as const }],
      [prog, { ...model, kind: "superseded" as const }],
    ],
    [
      "the same pages in another order are the same note",
      [{ ...prog, slugs: ["a", "b"] }],
      [{ ...model, slugs: ["b", "a"] }],
      [{ ...model, slugs: ["b", "a"] }],
    ],
    ["the model's own repeats: the first one", [], [model, { ...model, text: "again" }], [model]],
    ["nothing from the model: the program's", [prog], [], [prog]],
  ])("%s", (_w, program, fromModel, want) => {
    expect(mergeWikiNotes(program, fromModel)).toEqual(want);
  });

  it("sums the tokens of every run and keeps the last model", () => {
    const run = (n: number, model: string) => ({
      seq: n,
      ts: `2026-11-30T00:0${n}:00Z`,
      type: "knowledge.wiki_run",
      payload: {
        collectionId: "c",
        kind: "ingest",
        written: 1,
        proposed: 0,
        costUsd: 0,
        model,
        provider: "p",
        tokensIn: 100 * n,
        tokensOut: 10 * n,
      },
    });
    const s = foldWiki(
      [
        run(1, "a"),
        run(2, "b"),
        {
          ...run(3, "c"),
          payload: { collectionId: "c", kind: "lint", written: 0, proposed: 0, costUsd: 0 },
        },
      ],
      "c",
    );
    expect([s.tokensIn, s.tokensOut, s.lastModel]).toEqual([300, 30, "b"]);
  });
});
