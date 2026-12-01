import { afterEach, describe, expect, it } from "vitest";
import { startServer } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
afterEach(async () => {
  await s?.close();
  s = undefined;
});

type State = { id: string; skills: string[]; installed: string[] };

describe("skill packs over the API (G41.12)", () => {
  it("lists the Design pack, installs it with one call, and removes it", async () => {
    s = await startServer(() => ({ text: "ok" }));
    const list = await s.api<State[]>("GET", "/api/extensions/packs");
    expect(list.body).toHaveLength(1);
    expect(list.body[0]?.id).toBe("design");
    expect(list.body[0]?.skills).toHaveLength(8);
    expect(list.body[0]?.installed).toEqual([]);

    const done = await s.api<{ installed: string[]; kept: string[]; state: State }>(
      "POST",
      "/api/extensions/packs/design/install",
      {},
    );
    expect(done.status).toBe(201);
    expect(done.body.installed).toHaveLength(8);
    expect(done.body.state.installed).toHaveLength(8);
    const installed = await s.api<{ kind: string; name: string; scope: string }[]>(
      "GET",
      "/api/extensions/installed",
    );
    expect(installed.body.filter((x) => x.name.startsWith("design-")).map((x) => x.scope)).toEqual(
      Array(8).fill("platform"),
    );

    const again = await s.api<{ installed: string[]; kept: string[] }>(
      "POST",
      "/api/extensions/packs/design/install",
      {},
    );
    expect(again.body.installed).toEqual([]);
    expect(again.body.kept).toHaveLength(8);

    const gone = await s.api<{ removed: string[]; state: State }>(
      "DELETE",
      "/api/extensions/packs/design",
    );
    expect(gone.body.removed).toHaveLength(8);
    expect(gone.body.state.installed).toEqual([]);
    expect((await s.api("POST", "/api/extensions/packs/nope/install", {})).status).toBe(404);
  });
});
