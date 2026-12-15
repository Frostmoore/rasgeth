// P.1: the inbox of notices. Everything the push service would send is also kept for each device
// (same rules, nudges and withdrawals included), read with `GET /api/devices/me/notices`, capped,
// expiring after a week, filtered by the person's choices (kinds, quiet hours), never shared
// between devices or owners, and never carrying a secret.
import type { InboxResponse, NoticeSettings, PushNotice } from "@redgiant/protocol";
import { DEFAULT_NOTICE_SETTINGS, INBOX_CAP, INBOX_TTL_MS } from "@redgiant/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startServer } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
afterEach(async () => {
  await s?.close();
  s = undefined;
});

const request = (id: string, o: Record<string, unknown> = {}) =>
  ({
    requestId: id,
    requester: { id: "a", name: "God", ownerId: "me", projectId: null, kind: "god" },
    call: { callId: "c", name: "bash", input: { command: "ls -la" } },
    reasons: ["runs a command"],
    danger: [],
    ...o,
  }) as never;

const nudge = (id = "2026-12-13-greeting") => ({
  id,
  kind: "greeting" as const,
  topicId: null,
  text: "Good morning",
  at: "2026-12-13T10:00:00.000Z",
});

async function boot(push: Record<string, unknown> = {}) {
  s = await startServer(
    () => ({ text: "ok" }),
    {},
    { push: { retryDelayMs: 0, ...push } as never },
  );
  const srv = s;
  const phone = await srv.core.devices.create("me", { name: "Pixel", platform: "android" });
  const tablet = await srv.core.devices.create("me", { name: "Tablet", platform: "android" });
  const inbox = (token: string, after = 0) =>
    srv.api<InboxResponse>("GET", `/api/devices/me/notices?after=${after}`, undefined, token);
  return { srv, phone, tablet, inbox };
}

describe("a device's inbox of notices", () => {
  it("keeps what push would send, with the same rules, for each device only", async () => {
    const { srv, phone, tablet, inbox } = await boot();
    void srv.core.approvals.ask(request("r1"), new AbortController().signal);
    srv.core.push.nudge("me", nudge(), "God");
    await srv.core.push.idle();
    const a = await inbox(phone.token);
    expect(a.status).toBe(200);
    expect(a.body.notices.map((n) => n.notice.id)).toEqual(["req:r1", "nudge:2026-12-13-greeting"]);
    expect(a.body.notices[0]?.notice).toMatchObject({
      kind: "request",
      actions: ["allow", "deny"],
    });
    expect(a.body.notices[1]?.notice).toMatchObject({ kind: "nudge", title: "God" });
    // The other device has its own copy; another owner's device sees nothing of it.
    expect((await inbox(tablet.token)).body.notices).toHaveLength(2);
    const other = await srv.core.devices.create("someone-else", { name: "X", platform: "android" });
    expect((await inbox(other.token)).body.notices).toEqual([]);
  });

  it("pages by cursor, and a withdrawal follows the notice it takes away", async () => {
    const { srv, phone, inbox } = await boot();
    void srv.core.approvals.ask(request("r2"), new AbortController().signal);
    await srv.core.push.idle();
    const first = await inbox(phone.token);
    expect(first.body.notices).toHaveLength(1);
    expect(await inbox(phone.token, first.body.cursor).then((r) => r.body.notices)).toEqual([]);
    srv.core.approvals.decide("me", "r2", "deny", undefined, "the page");
    await srv.core.push.idle();
    const next = await inbox(phone.token, first.body.cursor);
    expect(next.body.notices).toHaveLength(1);
    expect(next.body.notices[0]?.notice).toMatchObject({
      id: "req:r2",
      closed: { via: "the page" },
    });
    expect(next.body.cursor).toBeGreaterThan(first.body.cursor);
    // Asking again from the end keeps the cursor where it was.
    const again = await inbox(phone.token, next.body.cursor);
    expect(again.body.cursor).toBe(next.body.cursor);
  });

  it("answers only to a device's token", async () => {
    const { srv } = await boot();
    const r = await srv.api("GET", "/api/devices/me/notices");
    expect(r.status).toBe(403);
  });

  it("keeps at most the cap, and drops what is older than a week", async () => {
    let now = Date.parse("2026-12-01T12:00:00Z");
    const { srv, phone, inbox } = await boot({ now: () => now });
    srv.core.push.nudge("me", nudge("old"), "God");
    await srv.core.push.idle();
    now += INBOX_TTL_MS + 60_000;
    for (let i = 0; i < INBOX_CAP + 5; i++) srv.core.push.nudge("me", nudge(`n${i}`), "God");
    await srv.core.push.idle();
    const r = await inbox(phone.token);
    expect(r.body.notices).toHaveLength(INBOX_CAP);
    expect(r.body.notices.map((n) => n.notice.id)).not.toContain("nudge:old");
    expect(r.body.notices.at(-1)?.notice.id).toBe(`nudge:n${INBOX_CAP + 4}`);
    // Past a week from the last one, nothing is read any more.
    now += INBOX_TTL_MS + 60_000;
    expect((await inbox(phone.token)).body.notices).toEqual([]);
  });

  it("applies the person's choices: kinds and quiet hours (a critical request breaks them)", async () => {
    let minute = 22 * 60;
    const { srv, phone, inbox } = await boot({ minuteOfDay: () => minute });
    srv.core.push.nudge("me", nudge("night"), "God");
    await srv.core.push.idle();
    expect((await inbox(phone.token)).body.notices).toEqual([]);
    // A truly dangerous request still reaches the person at night.
    void srv.core.approvals.ask(
      request("crit", {
        danger: ["critical-delete"],
        critical: [{ id: "critical-delete", action: "delete-forever", target: "/home" }],
      }),
      new AbortController().signal,
    );
    await srv.core.push.idle();
    const night = (await inbox(phone.token)).body.notices;
    expect(night.map((n) => n.notice.id)).toEqual(["req:crit"]);
    expect(night[0]?.notice.critical).toBe(true);

    minute = 12 * 60;
    const settings: NoticeSettings = { ...DEFAULT_NOTICE_SETTINGS, advice: false };
    const put = await srv.api("PUT", "/api/notices/settings", settings);
    expect(put.status).toBe(200);
    srv.core.push.nudge("me", nudge("off"), "God");
    await srv.core.push.idle();
    expect((await inbox(phone.token)).body.notices.map((n) => n.notice.id)).toEqual(["req:crit"]);
    const got = await inbox(phone.token);
    expect(got.body.settings.advice).toBe(false);
    expect(got.body.settings.quiet).toEqual({ on: true, from: "21:00", to: "09:00" });
    expect((await srv.api("GET", "/api/notices/settings")).body).toMatchObject({ advice: false });
    // A bad value is refused.
    const bad = await srv.api("PUT", "/api/notices/settings", {
      ...settings,
      quiet: { on: true, from: "9", to: "x" },
    });
    expect(bad.status).toBe(400);
  });

  it("holds what falls in the quiet hours and lets it out when they end (one per conversation and kind)", async () => {
    let now = Date.parse("2026-12-13T22:00:00Z");
    const { srv, phone, tablet, inbox } = await boot({
      now: () => now,
      minuteOfDay: () => new Date(now).getUTCHours() * 60 + new Date(now).getUTCMinutes(),
    });
    const pushed = vi.spyOn(srv.core.push as never, "push" as never) as unknown as {
      mock: { calls: [string, PushNotice][] };
    };
    const message = (body: string): PushNotice => ({
      v: 1,
      id: "msg:conv1",
      kind: "message",
      title: "Agent",
      body,
      server: "Rasgeth",
      sessionId: "conv1",
    });
    // 22:00 UTC is in the quiet hours (21:00-09:00): a nudge, two answers of one conversation
    // and a request are held, none reaches a device or a push.
    srv.core.push.nudge("me", nudge("night"), "God");
    void srv.core.approvals.ask(request("held1"), new AbortController().signal);
    await srv.core.push.send("me", message("first"));
    await srv.core.push.send("me", message("second"));
    await srv.core.push.idle();
    for (const d of [phone, tablet]) expect((await inbox(d.token)).body.notices).toEqual([]);
    expect(pushed.mock.calls).toHaveLength(0);
    const held = await srv.core.db.query<{ not_before: Date | string }>(
      "SELECT not_before FROM rg_app_notices WHERE not_before IS NOT NULL",
    );
    expect(held).toHaveLength(8);
    expect(new Date(held[0]?.not_before as string).toISOString()).toBe("2026-12-14T09:00:00.000Z");
    // The request is answered during the night: its held copy is taken away; only the
    // withdrawal (which only dismisses) is in the inbox.
    srv.core.approvals.decide("me", "held1", "deny", undefined, "the page");
    await srv.core.push.idle();
    const night = (await inbox(phone.token)).body.notices;
    expect(night.map((n) => [n.notice.id, Boolean(n.notice.closed)])).toEqual([
      ["req:held1", true],
    ]);
    // Before the end, the topics' clock lets out nothing.
    now = Date.parse("2026-12-14T08:59:00Z");
    await srv.core.topicsTick(now);
    expect((await inbox(phone.token, night[0]?.cursor)).body.notices).toEqual([]);
    // At the end: one answer for the conversation (the last), the nudge; one push each.
    now = Date.parse("2026-12-14T09:00:30Z");
    await srv.core.topicsTick(now);
    await srv.core.push.idle();
    const morning = (await inbox(phone.token, night[0]?.cursor)).body.notices.map((n) => n.notice);
    expect(morning.map((n) => n.id).sort()).toEqual(["msg:conv1", "nudge:night"]);
    expect(morning.find((n) => n.kind === "message")?.body).toBe("second");
    expect((await inbox(tablet.token)).body.notices.map((n) => n.notice.id).sort()).toEqual([
      "msg:conv1",
      "nudge:night",
      "req:held1",
    ]);
    // Pushed: the withdrawal at once (it only dismisses), the two others once, at the end.
    expect(pushed.mock.calls.map((c) => c[1].id).sort()).toEqual([
      "msg:conv1",
      "nudge:night",
      "req:held1",
    ]);
    // Released once: nothing comes out a second time.
    await srv.core.topicsTick(now + 60_000);
    expect(pushed.mock.calls).toHaveLength(3);
  });

  it("«Send a test notification» reaches every device even in quiet hours", async () => {
    const { srv, phone, tablet, inbox } = await boot({ minuteOfDay: () => 23 * 60 });
    const r = await srv.api("POST", "/api/notices/test", {});
    expect(r.status).toBe(200);
    await srv.core.push.idle();
    for (const d of [phone, tablet])
      expect((await inbox(d.token)).body.notices[0]?.notice).toMatchObject({ kind: "test" });
  });

  it("never carries a secret: only the short notice, nothing of the call's input", async () => {
    const { srv, phone, inbox } = await boot();
    void srv.core.approvals.ask(
      request("sec", {
        call: {
          callId: "c",
          name: "bash",
          input: { command: "curl -H 'Authorization: Bearer sk-SECRET123' x" },
        },
      }),
      new AbortController().signal,
    );
    await srv.core.push.idle();
    const text = JSON.stringify((await inbox(phone.token)).body);
    expect(text).not.toContain("SECRET123");
    expect(text).not.toContain(phone.token);
  });

  it("forgets a revoked device's inbox", async () => {
    const { srv, phone } = await boot();
    srv.core.push.nudge("me", nudge(), "God");
    await srv.core.push.idle();
    await srv.core.devices.revoke("me", phone.device.id);
    await new Promise((r) => setTimeout(r, 50));
    const rows = await srv.core.push.inbox("me", phone.device.id, 0);
    expect(rows.notices).toEqual([]);
  });
});

describe("the inbox held open (long-poll)", () => {
  it("answers at once when something is there, and without wait does not hold", async () => {
    const { srv, phone } = await boot();
    srv.core.push.nudge("me", nudge("now"), "God");
    await srv.core.push.idle();
    const t0 = Date.now();
    const r = await srv.api<InboxResponse>(
      "GET",
      "/api/devices/me/notices?after=0&wait=30",
      undefined,
      phone.token,
    );
    expect(r.body.notices).toHaveLength(1);
    expect(Date.now() - t0).toBeLessThan(5000);
    const empty = await srv.api<InboxResponse>(
      "GET",
      `/api/devices/me/notices?after=${r.body.cursor}`,
      undefined,
      phone.token,
    );
    expect(empty.body.notices).toEqual([]);
  });

  it("wakes when a notice is queued, and a withdrawal wakes it too", async () => {
    const { srv, phone } = await boot();
    const ask = srv.core.push;
    const waiting = ask.inboxWait("me", phone.device.id, 0, 50_000);
    await new Promise((r) => setTimeout(r, 20));
    void srv.core.approvals.ask(request("w1"), new AbortController().signal);
    const got = await waiting;
    expect(got.notices.map((n) => n.notice.id)).toEqual(["req:w1"]);
    const next = ask.inboxWait("me", phone.device.id, got.cursor, 50_000);
    await new Promise((r) => setTimeout(r, 20));
    srv.core.approvals.decide("me", "w1", "deny", undefined, "the page");
    const closed = await next;
    expect(closed.notices).toHaveLength(1);
    expect(closed.notices[0]?.notice.closed).toBeTruthy();
  });

  it("times out with an empty list at the end of the wait (fake clock)", async () => {
    const { srv, phone } = await boot();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const waiting = srv.core.push.inboxWait("me", phone.device.id, 0, 55_000);
      let done = false;
      void waiting.then(() => {
        done = true;
      });
      await vi.advanceTimersByTimeAsync(54_000);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(2_000);
      const r = await waiting;
      expect(r.notices).toEqual([]);
      expect(r.cursor).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps one wait per device: a new one ends the old one, which answers empty", async () => {
    const { srv, phone, tablet } = await boot();
    const old = srv.core.push.inboxWait("me", phone.device.id, 0, 50_000);
    const other = srv.core.push.inboxWait("me", tablet.device.id, 0, 50_000);
    await new Promise((r) => setTimeout(r, 20));
    const fresh = srv.core.push.inboxWait("me", phone.device.id, 0, 50_000);
    expect((await old).notices).toEqual([]);
    srv.core.push.nudge("me", nudge("both"), "God");
    expect((await fresh).notices).toHaveLength(1);
    expect((await other).notices).toHaveLength(1);
  });

  it("ends when the request goes away, and a held notice wakes it once released", async () => {
    let now = Date.parse("2026-12-13T20:00:00Z");
    let minute = 22 * 60;
    const { srv, phone } = await boot({ now: () => now, minuteOfDay: () => minute });
    const gone = new AbortController();
    const w = srv.core.push.inboxWait("me", phone.device.id, 0, 50_000, gone.signal);
    gone.abort();
    expect((await w).notices).toEqual([]);
    // Held for the quiet hours: nothing yet; the morning's release wakes the waiting device.
    srv.core.push.nudge("me", nudge("held"), "God");
    await srv.core.push.idle();
    const waiting = srv.core.push.inboxWait("me", phone.device.id, 0, 50_000);
    await new Promise((r) => setTimeout(r, 20));
    minute = 9 * 60 + 1;
    now += 13 * 3600_000;
    await srv.core.push.releaseHeld();
    expect((await waiting).notices.map((n) => n.notice.id)).toEqual(["nudge:held"]);
  });
});
