// `notify_person` (p3.18.0): an agent's notification reaches the person's devices as a message
// that opens its conversation, is capped per agent per day, and is not sent while the person is
// looking at the conversation.
import type { CompletionRequest, InboxResponse } from "@redgiant/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { NOTIFY_PER_DAY } from "../src/notify-tool.js";
import { startServer, wsClient } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
afterEach(async () => {
  await s?.close();
  s = undefined;
});

const resultOf = (req: CompletionRequest) => {
  const part = req.messages.at(-1)?.parts.find((p) => p.type === "tool_result") as
    | { content: string }
    | undefined;
  return part?.content;
};

/** A model that calls notify_person `times` times in a turn, and keeps what each answered. */
function script(times: number) {
  const seen: string[] = [];
  return {
    seen,
    fn: (req: CompletionRequest) => {
      const r = resultOf(req);
      if (r !== undefined) seen.push(r);
      return seen.length < times
        ? {
            toolCalls: [
              {
                name: "notify_person",
                input: {
                  title: "Fattura",
                  text: `La fattura di Aruba scade domani (${seen.length})`,
                },
              },
            ],
          }
        : { text: "Done." };
    },
  };
}

async function boot(times: number) {
  const sc = script(times);
  s = await startServer(sc.fn, { contextWindow: 65_536 }, { push: { retryDelayMs: 0 } as never });
  const srv = s;
  const phone = await srv.core.devices.create("me", { name: "Pixel", platform: "android" });
  const god = await srv.api<{ id: string }>("POST", "/api/agents", {
    kind: "god",
    parentId: null,
    name: "God",
  });
  const a = await srv.api<{ id: string }>("POST", "/api/agents", {
    kind: "assistant",
    parentId: god.body.id,
    name: "Posta",
    role: "Reads the mail",
  });
  const { body } = await srv.api<{ sessionId: string }>("POST", "/api/sessions", {
    agentId: a.body.id,
  });
  const inbox = async () =>
    (
      await srv.api<InboxResponse>("GET", "/api/devices/me/notices?after=0", undefined, phone.token)
    ).body.notices.map((n) => n.notice);
  return { srv, sc, sessionId: body.sessionId, inbox };
}

describe("notify_person", () => {
  it("reaches the phone as the agent's message, opening its conversation", async () => {
    const b = await boot(1);
    await (await b.srv.core.send("me", b.sessionId, "Check the mail"))?.done;
    await b.srv.core.push.idle();
    expect(b.sc.seen[0]).toMatch(/Notification sent/);
    const alerts = (await b.inbox()).filter((n) => n.id.startsWith("alert:"));
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      kind: "message",
      title: "Posta: Fattura",
      body: "La fattura di Aruba scade domani (0)",
      sessionId: b.sessionId,
    });
  });

  it(`stops at ${NOTIFY_PER_DAY} a day for one agent`, async () => {
    const b = await boot(NOTIFY_PER_DAY + 2);
    await (await b.srv.core.send("me", b.sessionId, "Check the mail"))?.done;
    await b.srv.core.push.idle();
    expect(b.sc.seen.filter((x) => /Notification sent/.test(x))).toHaveLength(NOTIFY_PER_DAY);
    expect(b.sc.seen.at(-1)).toMatch(/nothing was sent/);
    expect((await b.inbox()).filter((n) => n.id.startsWith("alert:"))).toHaveLength(NOTIFY_PER_DAY);
  });

  it("sends nothing while the person looks at the conversation", async () => {
    const b = await boot(1);
    const c = await wsClient(b.srv.url);
    c.send({ type: "session.follow", sessionId: b.sessionId });
    await c.waitFor("session.synced");
    await (await b.srv.core.send("me", b.sessionId, "Check the mail"))?.done;
    await b.srv.core.push.idle();
    c.close();
    expect(b.sc.seen[0]).toMatch(/looking at this conversation/);
    expect((await b.inbox()).filter((n) => n.id.startsWith("alert:"))).toEqual([]);
  });
});
