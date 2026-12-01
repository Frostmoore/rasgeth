// 3D models in the cloud (G41.8): the adapters over recorded HTTP (shapes from each provider's
// public documentation, read 2026-12-01: see the comments in src/media.ts), polling and cancelling
// with a fake clock, the glTF tidy, and the tool end to end with a fake maker.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readGltf } from "../src/editor/model/gltf.js";
import { type MediaContext, type MediaRequest, makeMedia } from "../src/media.js";
import { tidyGlb } from "../src/model-generation.js";
import { miniGlb } from "./glb.js";
import { startServer } from "./helpers.js";

const GLB = miniGlb();
const json = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
const glbResponse = () => new Response(GLB, { headers: { "content-type": "model/gltf-binary" } });

function recorded(routes: [RegExp, (body: unknown, n: number, method: string) => Response][]) {
  const asked: { url: string; method: string; headers: Record<string, string>; body: unknown }[] =
    [];
  const counts = new Map<RegExp, number>();
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const method = init?.method ?? "GET";
    asked.push({ url, method, headers: Object.fromEntries(new Headers(init?.headers)), body });
    for (const [re, answer] of routes)
      if (re.test(url)) {
        const n = counts.get(re) ?? 0;
        counts.set(re, n + 1);
        return answer(body, n, method);
      }
    return new Response("not recorded", { status: 404 });
  }) as typeof fetch;
  return { f, asked };
}

const KEY = "secret-key-ABC-123456";
const ctx = (f: typeof fetch, extra: Partial<MediaContext> = {}): MediaContext => ({
  key: KEY,
  fetch: f,
  sleep: async () => {},
  ...extra,
});
const PNG = { data: Buffer.from("png"), mime: "image/png" };
const req = (r: Partial<MediaRequest> = {}): MediaRequest => ({
  kind: "model",
  prompt: "a wooden chair",
  ...r,
});

describe("3D adapters (G41.8)", () => {
  it("fal TRELLIS: queue, polling with a fake clock, the file downloaded without the key", async () => {
    const Q = "https://queue.fal.run/fal-ai";
    const { f, asked } = recorded([
      [
        /queue\.fal\.run\/fal-ai\/trellis$/,
        () =>
          json({
            request_id: "r1",
            status_url: `${Q}/trellis/requests/r1/status`,
            response_url: `${Q}/trellis/requests/r1`,
            cancel_url: `${Q}/trellis/requests/r1/cancel`,
            queue_position: 0,
          }),
      ],
      [
        /requests\/r1\/status$/,
        (_b, n) => json({ status: n === 0 ? "IN_QUEUE" : n === 1 ? "IN_PROGRESS" : "COMPLETED" }),
      ],
      [
        /requests\/r1$/,
        () =>
          json({
            model_mesh: {
              url: "https://v3.fal.media/files/x/chair.glb",
              content_type: "model/gltf-binary",
            },
            timings: {},
          }),
      ],
      [/fal\.media/, () => glbResponse()],
    ]);
    const sleeps: number[] = [];
    const percent: number[] = [];
    const r = await makeMedia(
      { provider: "fal", model: "fal-ai/trellis" },
      req({ image: PNG, quality: "high" }),
      ctx(f, {
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        progress: (p) => percent.push(p),
      }),
    );
    expect(r).toMatchObject({ mime: "model/gltf-binary", ext: "glb", costUsd: 0.02 });
    expect(r.data.equals(GLB)).toBe(true);
    expect(asked[0]?.headers.authorization).toBe(`Key ${KEY}`);
    expect(asked[0]?.body).toMatchObject({
      image_url: `data:image/png;base64,${PNG.data.toString("base64")}`,
      texture_size: "2048",
    });
    expect(sleeps).toEqual([3000, 3000]);
    expect(percent.length).toBeGreaterThan(1);
    // The key goes to fal's queue only: not to the CDN that serves the file.
    const cdn = asked.find((a) => a.url.includes("fal.media"));
    expect(cdn?.headers.authorization).toBeUndefined();
    // The key is nowhere in what came back.
    expect(JSON.stringify({ ...r, data: undefined })).not.toContain(KEY);
  });

  it("fal Hunyuan3D v3: its own input and output names; geometry only without texture", async () => {
    const Q = "https://queue.fal.run/fal-ai/hunyuan3d-v3";
    const { f, asked } = recorded([
      [
        /image-to-3d$/,
        () =>
          json({
            status_url: `${Q}/requests/h1/status`,
            response_url: `${Q}/requests/h1`,
            cancel_url: `${Q}/requests/h1/cancel`,
          }),
      ],
      [/h1\/status$/, () => json({ status: "COMPLETED" })],
      [
        /requests\/h1$/,
        () =>
          json({
            model_glb: { url: "https://v3.fal.media/h.glb" },
            model_urls: { glb: { url: "https://v3.fal.media/h.glb" } },
          }),
      ],
      [/fal\.media/, () => glbResponse()],
    ]);
    const r = await makeMedia(
      { provider: "fal", model: "fal-ai/hunyuan3d-v3/image-to-3d" },
      req({ image: PNG, texture: false, quality: "draft" }),
      ctx(f),
    );
    expect(r.costUsd).toBeNull();
    expect(asked[0]?.url).toBe("https://queue.fal.run/fal-ai/hunyuan3d-v3/image-to-3d");
    expect(asked[0]?.body).toMatchObject({
      generate_type: "Geometry",
      enable_pbr: false,
      face_count: 40000,
    });
  });

  it("fal: stopping the job tells fal to cancel, and a failure or a foreign address is refused", async () => {
    const Q = "https://queue.fal.run/fal-ai";
    const routes: [RegExp, (b: unknown, n: number, m: string) => Response][] = [
      [
        /trellis$/,
        () =>
          json({
            status_url: `${Q}/trellis/requests/r2/status`,
            response_url: `${Q}/trellis/requests/r2`,
            cancel_url: `${Q}/trellis/requests/r2/cancel`,
          }),
      ],
      [/r2\/status$/, () => json({ status: "IN_PROGRESS" })],
      [/r2\/cancel$/, () => json({ status: "CANCELLATION_REQUESTED" }, 202)],
    ];
    const { f, asked } = recorded(routes);
    const stop = new AbortController();
    let rounds = 0;
    await expect(
      makeMedia(
        { provider: "fal", model: "fal-ai/trellis" },
        req({ image: PNG }),
        ctx(f, {
          signal: stop.signal,
          sleep: async () => {
            if (++rounds === 3) stop.abort();
          },
        }),
      ),
    ).rejects.toThrow();
    expect(rounds).toBe(3);
    const cancel = asked.find((a) => a.url.endsWith("/cancel"));
    expect(cancel?.method).toBe("PUT");
    expect(cancel?.headers.authorization).toBe(`Key ${KEY}`);

    const evil = recorded([
      [
        /trellis$/,
        () =>
          json({ status_url: "https://evil.example/s", response_url: "https://evil.example/r" }),
      ],
    ]);
    await expect(
      makeMedia({ provider: "fal", model: "fal-ai/trellis" }, req({ image: PNG }), ctx(evil.f)),
    ).rejects.toThrow(/outside its own address/);
    expect(evil.asked.every((a) => !a.url.includes("evil"))).toBe(true);

    const bad = recorded([[/trellis$/, () => json({ detail: "Invalid API key" }, 401)]]);
    const err = await makeMedia(
      { provider: "fal", model: "fal-ai/trellis" },
      req({ image: PNG }),
      ctx(bad.f),
    ).catch((e: Error) => e);
    expect((err as Error).message).toContain("HTTP 401");
    expect((err as Error).message).not.toContain(KEY);
    // Without a picture it says so.
    await expect(
      makeMedia({ provider: "fal", model: "fal-ai/trellis" }, req(), ctx(bad.f)),
    ).rejects.toThrow(/picture/);
  });

  it("Meshy: a picture is one task; a description is a preview, then a refine", async () => {
    const B = "https://api.meshy.ai/openapi";
    const { f, asked } = recorded([
      [/v1\/image-to-3d$/, () => json({ result: "mi1" })],
      [
        /v1\/image-to-3d\/mi1$/,
        (_b, n) =>
          n === 0
            ? json({ status: "IN_PROGRESS", progress: 40 })
            : json({
                status: "SUCCEEDED",
                progress: 100,
                model_urls: { glb: "https://assets.meshy.ai/a.glb" },
              }),
      ],
      [
        /v2\/text-to-3d$/,
        (b) => json({ result: (b as { mode: string }).mode === "preview" ? "mp1" : "mr1" }),
      ],
      [
        /v2\/text-to-3d\/(mp1|mr1)$/,
        () =>
          json({
            status: "SUCCEEDED",
            progress: 100,
            model_urls: { glb: "https://assets.meshy.ai/t.glb" },
          }),
      ],
      [/assets\.meshy\.ai/, () => glbResponse()],
    ]);
    const a = await makeMedia(
      { provider: "meshy", model: "meshy-latest" },
      req({ image: PNG }),
      ctx(f),
    );
    expect(a.ext).toBe("glb");
    expect(asked[0]).toMatchObject({
      url: `${B}/v1/image-to-3d`,
      headers: { authorization: `Bearer ${KEY}` },
      body: { should_texture: true, enable_pbr: true },
    });
    const t = await makeMedia({ provider: "meshy", model: "meshy-latest" }, req(), ctx(f));
    expect(t.ext).toBe("glb");
    const posts = asked.filter((x) => x.url.endsWith("/v2/text-to-3d") && x.method === "POST");
    expect(posts.map((p) => (p.body as { mode: string }).mode)).toEqual(["preview", "refine"]);
    expect(posts[1]?.body).toMatchObject({ preview_task_id: "mp1" });
    expect(
      asked.find((x) => x.url.includes("assets.meshy"))?.headers.authorization,
    ).toBeUndefined();

    const failing = recorded([
      [/v2\/text-to-3d$/, () => json({ result: "bad" })],
      [/bad$/, () => json({ status: "FAILED", task_error: { message: "prompt refused" } })],
    ]);
    await expect(
      makeMedia({ provider: "meshy", model: "meshy-latest" }, req(), ctx(failing.f)),
    ).rejects.toThrow(/prompt refused/);
  });

  it("Tripo: text to model, polled, the short-lived link taken at once; a picture is refused", async () => {
    const B = "https://openapi.tripo3d.ai/v3";
    const { f, asked } = recorded([
      [/generation\/text-to-model$/, () => json({ data: { task_id: "t1" } })],
      [
        /tasks\/t1$/,
        (_b, n) =>
          json({
            data:
              n === 0
                ? { status: "running", progress: 30 }
                : {
                    status: "success",
                    progress: 100,
                    output: { model_url: "https://tripo-data.example/m.glb" },
                  },
          }),
      ],
      [/tripo-data/, () => glbResponse()],
    ]);
    const r = await makeMedia(
      { provider: "tripo", model: "v3.1-20260211" },
      req({ quality: "high" }),
      ctx(f),
    );
    expect(r.ext).toBe("glb");
    expect(asked[0]).toMatchObject({
      url: `${B}/generation/text-to-model`,
      body: {
        prompt: "a wooden chair",
        model: "v3.1-20260211",
        texture: true,
        pbr: true,
        texture_quality: "detailed",
      },
    });
    await expect(
      makeMedia({ provider: "tripo", model: "v3.1-20260211" }, req({ image: PNG }), ctx(f)),
    ).rejects.toThrow(/text only/);
    const dead = recorded([
      [/text-to-model$/, () => json({ data: { task_id: "t2" } })],
      [/tasks\/t2$/, () => json({ data: { status: "failed" } })],
    ]);
    await expect(
      makeMedia({ provider: "tripo", model: "v3.1-20260211" }, req(), ctx(dead.f)),
    ).rejects.toThrow(/failed/);
  });

  it("refuses a file that is not a GLB", async () => {
    const { f } = recorded([
      [
        /trellis$/,
        () =>
          json({
            status_url: "https://queue.fal.run/a/s",
            response_url: "https://queue.fal.run/a/r",
          }),
      ],
      [/\/s$/, () => json({ status: "COMPLETED" })],
      [/\/r$/, () => json({ model_mesh: { url: "https://v3.fal.media/x.glb" } })],
      [/fal\.media/, () => new Response("<html>")],
    ]);
    await expect(
      makeMedia({ provider: "fal", model: "fal-ai/trellis" }, req({ image: PNG }), ctx(f)),
    ).rejects.toThrow(/not a GLB/);
  });
});

describe("tidyGlb (without Blender)", () => {
  it("puts the base on the floor, the centre on the axis and the largest side at one metre", () => {
    const { data, box } = tidyGlb(miniGlb([1, 2, 3], [3, 6, 4]));
    expect(box).toEqual([1, 2, 3, 3, 6, 4]);
    const root = readGltf(data).json.root as {
      scenes: { nodes: number[] }[];
      nodes: { children?: number[]; scale?: number[]; translation?: number[] }[];
    };
    const top = root.nodes[root.scenes[0]?.nodes[0] ?? -1];
    expect(top?.children).toEqual([0]);
    expect(top?.scale).toEqual([0.25, 0.25, 0.25]);
    // Centre x = 2, base y = 2, centre z = 3.5.
    expect(top?.translation).toEqual([-0.5, -0.5, -0.875]);
    // The geometry is untouched.
    expect(readGltf(data).bin?.length).toBe(36);
  });

  it("follows the node's own transform", () => {
    const { box } = tidyGlb(
      miniGlb([0, 0, 0], [1, 1, 1], { translation: [10, 0, 0], scale: [2, 2, 2] }),
    );
    expect(box).toEqual([10, 0, 0, 12, 2, 2]);
  });

  it("refuses what is not a GLB", () => {
    expect(() => tidyGlb(Buffer.from("nope nope nope"))).toThrow();
  });
});

describe("model_generation, the tool (G41.8)", () => {
  let cleanup: (() => Promise<unknown>)[] = [];
  afterEach(async () => {
    for (const c of cleanup) await c();
    cleanup = [];
  });

  /** A fake maker: a minimal valid GLB for models, a PNG for pictures; it keeps what it was asked. */
  function fakeMaker() {
    const asked: { kind: string; provider: string; hasImage: boolean; key: string }[] = [];
    const maker: typeof makeMedia = async (choice, r, c) => {
      asked.push({ kind: r.kind, provider: choice.provider, hasImage: !!r.image, key: c.key });
      c.progress?.(50);
      return r.kind === "model"
        ? {
            data: GLB,
            mime: "model/gltf-binary",
            ext: "glb",
            costUsd: choice.provider === "fal" ? 0.02 : 0.5,
          }
        : { data: Buffer.from(PNG.data), mime: "image/png", ext: "png", costUsd: 0.04 };
    };
    return { maker, asked };
  }

  async function run(
    prompt: string,
    setup: (s: Awaited<ReturnType<typeof startServer>>) => void,
    maker: typeof makeMedia,
    input: Record<string, unknown>,
  ) {
    const s = await startServer(
      (r) => {
        const last = r.messages.at(-1);
        if (last?.parts.some((p) => p.type === "tool_result")) return { text: "done" };
        return { toolCalls: [{ name: "model_generation", input }] };
      },
      {},
      { mediaMaker: maker },
    );
    cleanup.push(s.close);
    setup(s);
    const god = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    const sid = (
      await s.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: god.body.id })
    ).body.sessionId;
    await (await s.core.send("me", sid, prompt)).done;
    const log = await s.core.history("me", sid);
    return { s, log };
  }

  it("says where to set it up when no engine is chosen", async () => {
    const { maker } = fakeMaker();
    const { log } = await run("a chair", () => {}, maker, { prompt: "a chair" });
    const res = log.find((e) => e.type === "tool.result");
    expect(res?.type === "tool.result" && res.payload).toMatchObject({
      ok: false,
      output: expect.stringMatching(/Not set up yet/),
    });
  });

  it("text to 3D on an engine that takes text: one step, one .glb saved, tidied and sent", async () => {
    const { maker, asked } = fakeMaker();
    const { s, log } = await run(
      "a chair",
      (s) =>
        s.core.setMedia({
          choices: { model: { provider: "meshy", model: "meshy-latest" } },
          keys: { meshy: KEY },
          native: false,
        }),
      maker,
      { prompt: "a wooden chair", quality: "draft" },
    );
    expect(asked.map((a) => a.kind)).toEqual(["model"]);
    const res = log.find((e) => e.type === "tool.result");
    expect(res?.type === "tool.result" && res.payload.ok).toBe(true);
    const out = res?.type === "tool.result" ? res.payload.output : "";
    const rel = out.match(/Saved (models\/\S+\.glb)/)?.[1] ?? "";
    expect(rel).toMatch(/^models\/\d{4}-\d{2}-\d{2}\/\d{6}-a-wooden-chair\.glb$/);
    const saved = await readFile(join(s.core.platformPath("me"), rel));
    // Tidied here (no Blender in the test): a wrapper node over the original.
    const tidy = readGltf(saved).json.root as { nodes: unknown[] };
    expect(tidy.nodes).toHaveLength(2);
    const sent = log.find((e) => e.type === "file.sent");
    expect(sent?.type === "file.sent" && sent.payload).toMatchObject({ mime: "model/gltf-binary" });
    // The key is nowhere in the log.
    expect(JSON.stringify(log)).not.toContain(KEY);
  });

  it("text to 3D on a picture-only engine: a picture first, then the model, two costs said and recorded", async () => {
    const { maker, asked } = fakeMaker();
    const { s, log } = await run(
      "a chair",
      (s) =>
        s.core.setMedia({
          choices: {
            model: { provider: "fal", model: "fal-ai/trellis" },
            image: { provider: "bfl", model: "flux-2-pro" },
          },
          keys: { fal: KEY, bfl: "bfl-key-ZZZ-999999" },
          native: false,
        }),
      maker,
      { prompt: "a wooden chair" },
    );
    expect(asked.map((a) => [a.kind, a.provider, a.hasImage])).toEqual([
      ["image", "bfl", false],
      ["model", "fal", true],
    ]);
    const res = log.find((e) => e.type === "tool.result");
    const out = res?.type === "tool.result" ? res.payload.output : "";
    expect(out).toMatch(/two steps/);
    expect(out).toMatch(/two costs/);
    expect(out).toContain("$0.040");
    expect(out).toContain("$0.020");
    expect(log.filter((e) => e.type === "file.sent")).toHaveLength(2);
    const budget = (
      await s.api<{ scope: string; used: { usd: number } }[]>("GET", "/api/budgets")
    ).body.find((b) => b.scope === "global");
    expect(budget?.used.usd).toBeCloseTo(0.06, 5);
    expect(JSON.stringify(log)).not.toContain(KEY);
    expect(JSON.stringify(log)).not.toContain("bfl-key-ZZZ");
  });

  it("without a picture engine, an image-only 3D engine says what is missing; and engine picks a provider with a key", async () => {
    const { maker, asked } = fakeMaker();
    const { log } = await run(
      "a chair",
      (s) =>
        s.core.setMedia({
          choices: { model: { provider: "fal", model: "fal-ai/trellis" } },
          keys: { fal: KEY, tripo: "tsk-key-1234567" },
          native: false,
        }),
      maker,
      { prompt: "a chair" },
    );
    const res = log.find((e) => e.type === "tool.result");
    expect(res?.type === "tool.result" && res.payload).toMatchObject({
      ok: false,
      output: expect.stringMatching(/no picture engine/),
    });
    expect(asked).toHaveLength(0);

    const again = fakeMaker();
    const r2 = await run(
      "a chair",
      (s) =>
        s.core.setMedia({
          choices: { model: { provider: "fal", model: "fal-ai/trellis" } },
          keys: { fal: KEY, tripo: "tsk-key-1234567" },
          native: false,
        }),
      again.maker,
      { prompt: "a chair", engine: "tripo" },
    );
    expect(again.asked.map((a) => a.provider)).toEqual(["tripo"]);
    expect(r2.log.some((e) => e.type === "file.sent")).toBe(true);
  });
});
