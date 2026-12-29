// p3.20.9: a connection that goes away takes its listeners with it (the 29/12 server warned of
// 11 listeners on HumanApprovals, HumanQuestions and DeviceStore: nothing may pile up).
import { createServer } from "node:http";
import { PROTOCOL_VERSION } from "@redgiant/protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { attachWebSocket } from "../src/ws.js";
import { startServer, TOKEN, wsClient } from "./helpers.js";

let s: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => {
  s = await startServer([{ text: "ok" }]);
});
afterAll(async () => {
  await s.close();
});

const counts = () => ({
  request: s.core.approvals.listenerCount("request"),
  closed: s.core.approvals.listenerCount("closed"),
  qrequest: s.core.questions.listenerCount("request"),
  qclosed: s.core.questions.listenerCount("closed"),
  revoked: s.core.devices.listenerCount("revoked"),
});
const settle = async (want: ReturnType<typeof counts>) => {
  for (let i = 0; i < 100; i++) {
    if (JSON.stringify(counts()) === JSON.stringify(want)) return;
    await new Promise((r) => setTimeout(r, 50));
  }
};

describe("listeners", () => {
  it("opening and closing many connections leaves the counts flat", async () => {
    const base = counts();
    const clients = await Promise.all(Array.from({ length: 25 }, () => wsClient(s.url, TOKEN)));
    await Promise.all(clients.map((c) => c.waitFor("welcome")));
    expect(counts().request).toBe(base.request + 25);
    for (const c of clients) c.close();
    await settle(base);
    expect(counts()).toEqual(base);
  });

  it("a connection that closes while its token is being checked leaves nothing behind", async () => {
    const base = counts();
    // A slow check: the page is gone before the answer comes.
    const slow = {
      authenticate: async () => {
        await new Promise((r) => setTimeout(r, 150));
        return { ownerId: "me" };
      },
    };
    const http = createServer();
    attachWebSocket(http, s.core, slow);
    await new Promise<void>((ok) => http.listen(0, "127.0.0.1", ok));
    const port = (http.address() as { port: number }).port;
    for (let i = 0; i < 10; i++) {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      await new Promise<void>((ok) => ws.once("open", () => ok()));
      ws.send(JSON.stringify({ type: "hello", protocolVersion: PROTOCOL_VERSION, token: TOKEN }));
      await new Promise((r) => setTimeout(r, 30));
      ws.close();
    }
    await new Promise((r) => setTimeout(r, 600));
    expect(counts()).toEqual(base);
    http.closeAllConnections();
    http.close();
  });

  it("the emitters allow a normal number of open pages without a warning", () => {
    expect(s.core.approvals.getMaxListeners()).toBeGreaterThan(10);
    expect(s.core.questions.getMaxListeners()).toBeGreaterThan(10);
    expect(s.core.devices.getMaxListeners()).toBeGreaterThan(10);
  });
});
