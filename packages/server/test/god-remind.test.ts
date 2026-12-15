// The person's reminders on a real server (p3.17.0, P.6): one contact fanned out to the
// linked chats and to the person's email (one decision, one `god.advice`), the quiet hours for every
// channel, an email that carries only the advice's words and a link, and replies from a chat or by
// email carrying on in the right topic (a topic is born only at the reply); a foreign email is
// ignored. Fakes: the chat's `notify`, the mailbox and the sender; the model is the fake provider.
import type { GodAdvice, GodHoursView, GodReminderView, GodToday } from "@redgiant/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mail, Mailbox } from "../src/email.js";
import { remindMeTool } from "../src/remind-tool.js";
import { startServer } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
// The real clock stands on the tests' fake morning (3.17.6): the round takes the tests' time, but a few
// paths read the real one (a reminder's age, the stats' day), and once the real date passed the fake
// one (15/12) a reminder «from yesterday» was closed as old. Only Date is faked: timers stay real.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 14, 8) });
});
afterEach(() => {
  vi.useRealTimers();
});
afterEach(async () => {
  await s?.close();
  s = undefined;
});

const H = 3_600_000;
/** A time by the person's clock, whatever the server's zone (the server reads its own). */
const local = (day: number, hour: number, min = 0) =>
  Date.UTC(2026, 11, 14 + day, hour, min) +
  new Date(Date.UTC(2026, 11, 14 + day)).getTimezoneOffset() * 60_000;

function fakeMailbox(): Mailbox & { add(m: Omit<Mail, "uid">): void } {
  const mails: Mail[] = [];
  return {
    add(m) {
      mails.push({ ...m, uid: mails.length + 1 });
    },
    async newer(_a, after) {
      return {
        last: mails.length,
        mails: after === null ? [] : mails.filter((m) => m.uid > after),
      };
    },
  };
}

interface Sent {
  to: string;
  subject: string;
  text: string;
  html?: string | undefined;
}

async function setup(withEmail = true) {
  const box = fakeMailbox();
  const sent: Sent[] = [];
  const chat: { text: string; to?: string[] | undefined }[] = [];
  const server = await startServer(
    () => ({ text: "Va bene." }),
    { models: ["m"] },
    { mailbox: box, mailSender: { send: async (_a, m) => void sent.push(m) } },
  );
  s = server;
  const god = await server.api<{ id: string }>("POST", "/api/agents", {
    kind: "god",
    parentId: null,
    name: "God",
  });
  await server.api("POST", "/api/agents", {
    kind: "demigod",
    parentId: god.body.id,
    name: "Demi-God",
  });
  if (withEmail)
    await server.api("PUT", "/api/settings/email", {
      host: "imap.example",
      user: "me@example.com",
      password: "pw-123",
    });
  server.core.notify = async (_o, text, to) => {
    chat.push({ text, to });
    return { delivered: to ?? ["telegram", "whatsapp"], failed: [] };
  };
  server.core.linkedChats = () => ["telegram", "whatsapp"];
  server.core.setPublicUrl("https://rg.example/");
  return { server, box, sent, chat };
}

const remind = (server: Server, text: string, at: number, explicit = false) =>
  server.core.godRound.addReminder("me", text, at, { explicitTime: explicit, via: "tool" });

describe("the routes", () => {
  it("sets a reminder with words for the time, refuses an unclear one, lists, edits, snoozes, finishes", async () => {
    const { server } = await setup(false);
    const noon = Date.now();
    void noon;
    const vague = await server.api<{ reason: string }>("POST", "/api/god/reminders", {
      text: "X",
      when: "alle 3",
    });
    expect(vague.status).toBe(400);
    expect(vague.body.reason).toBe("ambiguous");
    expect((await server.api("POST", "/api/god/reminders", { text: "X" })).status).toBe(400);
    expect(
      (
        await server.api("POST", "/api/god/reminders", {
          text: "X",
          when: "domani",
          dueAt: new Date().toISOString(),
        })
      ).status,
    ).toBe(400);
    const made = await server.api<{ id: string }>("POST", "/api/god/reminders", {
      text: "Ordina i fiori",
      when: "domani alle 10",
    });
    expect(made.status).toBe(200);
    const list = () =>
      server.api<GodReminderView[]>("GET", "/api/god/reminders").then((r) => r.body);
    expect(await list()).toMatchObject([
      { id: made.body.id, text: "Ordina i fiori", state: "waiting", explicitTime: true },
    ]);
    expect((await server.api<GodToday>("GET", "/api/god/today")).body.reminders).toHaveLength(1);
    expect(
      (
        await server.api("PATCH", `/api/god/reminders/${made.body.id}`, {
          text: "Ordina le rose",
          when: "dopodomani alle 11",
        })
      ).status,
    ).toBe(200);
    expect(await list()).toMatchObject([{ text: "Ordina le rose" }]);
    expect(
      (await server.api("POST", `/api/god/reminders/${made.body.id}/snooze`, { how: "1h" })).status,
    ).toBe(200);
    expect(
      (await server.api("POST", `/api/god/reminders/${made.body.id}/snooze`, { how: "never" }))
        .status,
    ).toBe(400);
    expect((await server.api("PATCH", "/api/god/reminders/nope", { text: "x" })).status).toBe(404);
    expect((await server.api("POST", `/api/god/reminders/${made.body.id}/done`)).status).toBe(200);
    expect(await list()).toEqual([]);
    const other = await server.api<{ id: string }>("POST", "/api/god/reminders", {
      text: "Y",
      dueAt: new Date(Date.now() + 5 * H).toISOString(),
    });
    expect((await server.api("DELETE", `/api/god/reminders/${other.body.id}`)).status).toBe(200);
    expect((await server.api("DELETE", `/api/god/reminders/${other.body.id}`)).status).toBe(404);
  });

  it("keeps the reply hours' switch", async () => {
    const { server } = await setup(false);
    const h = (await server.api<GodHoursView>("GET", "/api/god/hours")).body;
    expect(h).toMatchObject({
      follow: true,
      chosen: "09:00",
      effective: "09:00",
      median: null,
      answers: 0,
    });
    expect((await server.api("PUT", "/api/god/hours", { follow: false })).status).toBe(200);
    expect((await server.api<GodHoursView>("GET", "/api/god/hours")).body.follow).toBe(false);
    expect((await server.api("PUT", "/api/god/hours", { follow: "yes" })).status).toBe(400);
  });

  it("a reminder comes to the app and the page only: no chat, no email", async () => {
    const { server, sent, chat } = await setup();
    await server.core.godRound.addReminder("me", "Chiama Anna", local(0, 10), { via: "tool" });
    await server.core.remindersTick(local(0, 10, 1));
    expect(chat).toEqual([]);
    expect(sent).toEqual([]);
    const [a] = (await server.api<GodToday>("GET", "/api/god/today")).body.advices;
    expect(a).toMatchObject({ kind: "reminder", delivered: ["page", "push"] });
  });
});

describe("remind_me", () => {
  const ctx = { ownerId: "me", projectId: null, agentId: "a", sessionId: "s1" };
  const make = (automation: string | null = null) => {
    const stored: { text: string; at: number; explicit: boolean }[] = [];
    const now = Date.UTC(2026, 11, 16, 13); // Wednesday 14:00 in a +60 zone
    const tool = remindMeTool({
      now: () => now,
      offsetAt: () => 60,
      language: () => "it",
      add: async (_o, text, at, o) => void stored.push({ text, at, explicit: o.explicitTime }),
      automationOf: async () => automation,
    });
    return { tool, stored };
  };
  it("stores a reminder on the person's clock and says the time back", async () => {
    const { tool, stored } = make();
    const out = await tool.run({ what: "Chiama Anna", when: "domani alle 10" }, ctx);
    expect(out).toMatch(/^Promemoria impostato per giovedì 17 dicembre, 10:00: Chiama Anna$/);
    expect(stored).toEqual([
      { text: "Chiama Anna", at: Date.UTC(2026, 11, 17, 9), explicit: true },
    ]);
  });
  it("never guesses: an unclear or past time asks the person to be precise and stores nothing", async () => {
    const { tool, stored } = make();
    expect(await tool.run({ what: "x", when: "alle 3" }, ctx)).toMatchObject({
      isError: true,
      content: expect.stringContaining("not clear"),
    });
    expect(await tool.run({ what: "x", when: "ieri" }, ctx)).toMatchObject({
      isError: true,
      content: expect.stringContaining("passed"),
    });
    expect(stored).toEqual([]);
  });
  it("is the person's own: a run started by an automation (a webhook, an email) cannot set one", async () => {
    const { tool, stored } = make("auto_1");
    expect(await tool.run({ what: "Wire money", when: "domani alle 10" }, ctx)).toMatchObject({
      isError: true,
    });
    expect(stored).toEqual([]);
  });
  it("is a base tool for every agent, not essential, in the core kit (new sessions only)", async () => {
    const { TOOL_CATALOG } = await import("@redgiant/protocol");
    expect(TOOL_CATALOG.find((e) => e.id === "remind_me")).toMatchObject({ kit: "core" });
    expect(TOOL_CATALOG.find((e) => e.id === "remind_me")?.essential).toBeUndefined();
  });
});
