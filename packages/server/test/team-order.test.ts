// p3.20.2: the Team page's order. «Last use» comes from the server (`lastUsedAt` on each agent,
// one query on the conversations) and «my order» is a per-person setting shared by the page and the
// app (`/api/settings/team-order`), announced to the other clients as `lists.changed` "prefs".
import { afterEach, describe, expect, it } from "vitest";
import { OTHER, startServer, wsClient } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
afterEach(async () => {
  const server = s;
  s = undefined;
  await server?.close();
}, 60_000);

describe("team order (p3.20.2)", () => {
  it("starts on last use, keeps the person's order, tells the other clients, and is per owner", async () => {
    s = await startServer(() => ({ text: "ok" }));
    const server = s;
    const first = await server.api("GET", "/api/settings/team-order");
    expect(first.body).toEqual({ teamOrder: "recent", teamManual: [] });

    const app = await wsClient(server.url);
    await app.waitFor("welcome");
    const put = await server.api("PUT", "/api/settings/team-order", {
      teamOrder: "mine",
      teamManual: ["b", "a"],
    });
    expect(put.status).toBe(200);
    await app.waitFor("lists.changed", (m) => m.lists.includes("prefs"));
    const again = await server.api("GET", "/api/settings/team-order");
    expect(again.body).toEqual({ teamOrder: "mine", teamManual: ["b", "a"] });

    const bad = await server.api("PUT", "/api/settings/team-order", { teamOrder: "random" });
    expect(bad.status).toBe(400);

    const other = await server.api("GET", "/api/settings/team-order", undefined, OTHER);
    expect(other.body).toEqual({ teamOrder: "recent", teamManual: [] });
  });

  it("gives each agent the time of its latest conversation, and none to an unused one", async () => {
    s = await startServer(() => ({ text: "ok" }));
    const server = s;
    const god = await server.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "God",
    });
    const mk = async (name: string) =>
      (
        await server.api<{ id: string }>("POST", "/api/agents", {
          kind: "assistant",
          parentId: god.body.id,
          name,
        })
      ).body.id;
    const used = await mk("Used");
    const idle = await mk("Idle");
    await server.api("POST", "/api/sessions", { agentId: used });
    const list = await server.api<{ id: string; lastUsedAt?: string }[]>("GET", "/api/agents");
    const by = new Map(list.body.map((a) => [a.id, a.lastUsedAt]));
    expect(Date.parse(by.get(used) ?? "")).toBeGreaterThan(Date.now() - 60_000);
    expect(by.get(idle)).toBeUndefined();
  });
});
