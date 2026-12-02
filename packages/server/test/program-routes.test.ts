// The generic program routes (2026-12-02): what Blender, LibreOffice, ffmpeg and Scribus are on this
// computer (found, version, where, weight, whether they can be downloaded) and the install job.
// Fake programs and a fake runner: nothing downloads.
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { BadRequestError, NotFoundError } from "../src/core.js";
import { Jobs } from "../src/jobs.js";
import { programRoutes, sizeOf } from "../src/program-routes.js";

function setup(o: { here?: string[]; cannot?: string[] } = {}) {
  const here = new Set(o.here ?? ["blender"]);
  const ensured: string[] = [];
  const jobs = new Jobs();
  const core = {
    jobs,
    programs: {
      find: (id: string) => (here.has(id) ? `/opt/${id}/${id}` : undefined),
      canDownload: (id: string) => !(o.cannot ?? []).includes(id),
      ensure: async (_o: string, id: string) => {
        ensured.push(id);
        here.add(id);
        return `/opt/${id}/${id}`;
      },
    },
  };
  const app = new Hono();
  app.onError((err, c) =>
    err instanceof BadRequestError
      ? c.json({ error: err.message }, 400)
      : err instanceof NotFoundError
        ? c.json({ error: err.message }, 404)
        : c.json({ error: String(err) }, 500),
  );
  programRoutes(app as never, core as never, () => "me", {
    run: async (file) => ({
      exitCode: 0,
      stdout: file.endsWith("blender") ? "Blender 5.2.3\n\tbuild date" : "",
      stderr: "",
    }),
  });
  const call = async (method: string, path: string) => {
    const r = await app.request(path, { method });
    return { status: r.status, body: (await r.json()) as never };
  };
  const jobOf = async (id: string) => {
    for (let i = 0; i < 200; i++) {
      const j = jobs.get("me", id);
      if (j && j.state !== "running") return j;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("the job did not end");
  };
  return { call, jobOf, ensured };
}

describe("program routes", () => {
  it("lists each program: found with its version and place, or not, with its weight", async () => {
    const a = await setup({ here: ["blender"], cannot: ["scribus"] });
    const r = await a.call("GET", "/api/programs");
    expect(r.status).toBe(200);
    const list = r.body as { id: string; found: boolean; canDownload: boolean }[];
    expect(list.map((p) => p.id)).toEqual(["blender", "libreoffice", "ffmpeg", "scribus"]);
    expect(list[0]).toMatchObject({
      id: "blender",
      name: "Blender",
      found: true,
      version: "5.2.3",
      where: "/opt/blender/blender",
      size: "275-410 MB",
      canDownload: true,
    });
    expect(list[1]).toMatchObject({ id: "libreoffice", found: false, size: "290-380 MB" });
    expect(list[1]).not.toHaveProperty("version");
    expect(list[3]).toMatchObject({ id: "scribus", found: false, canDownload: false });
  });

  it("installs as a job, once; refuses unknown programs and those that cannot be downloaded", async () => {
    const a = await setup({ here: [], cannot: ["scribus"] });
    const r = await a.call("POST", "/api/programs/ffmpeg/install");
    expect(r.status).toBe(202);
    expect((await a.jobOf(String((r.body as { id: string }).id))).state).toBe("done");
    expect(a.ensured).toEqual(["ffmpeg"]);
    const again = await a.call("POST", "/api/programs/ffmpeg/install");
    await a.jobOf(String((again.body as { id: string }).id));
    expect(a.ensured).toEqual(["ffmpeg"]);
    expect((await a.call("POST", "/api/programs/scribus/install")).status).toBe(400);
    expect((await a.call("POST", "/api/programs/gimp/install")).status).toBe(404);
    expect(a.ensured).toEqual(["ffmpeg"]);
  });

  it("reads the weight out of the program's description", () => {
    expect(sizeOf("ffmpeg")).toBe("60-200 MB");
    expect(sizeOf("godot")).toBe("78-170 MB");
  });
});
