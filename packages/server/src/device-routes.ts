// The routes of Settings › Devices and of the app's protocol (G40.1, 3.8):
//   GET    /api/app/hello                    open: what this RedGiant is (with a token: whether it is valid)
//   POST   /api/app/pair    {password, code?, name, platform}   open: the password for a device's token
//   POST   /api/devices     {name, platform} a device's token, with a password session (or the
//                                           installation's token); never from a device
//   GET    /api/devices                      the owner's devices (never a token nor its hash)
//   PATCH  /api/devices/:id {name}
//   DELETE /api/devices/:id                  revoked at once: its open connections close
// The token in clear exists only in the answers of the two POSTs.
// Notifications (G40.4):
//   GET    /api/app/push                     what this server sends with: VAPID's public key, APNs on
//   PUT    /api/devices/:id/push            where a device's notifications go (a device: only its own)
//   DELETE /api/devices/:id/push
//   POST   /api/devices/:id/push/test       «Send a test» (Settings › Devices)
//   GET    /api/devices/me/notices?after=<cursor>[&wait=<s≤60>]   the device's inbox (P.1): what is new for it, and
//                                           the person's choices; only with a device's token
//   GET|PUT /api/notices/settings            Settings › Notifications (kinds, quiet hours)
//   POST   /api/notices/test                 «Send a test notification» to every device
//   POST   /api/app/requests/:id/answer {decision}   a notification's quick answer, from the
//                                           device only; never a quick yes to a critical request
import {
  APP_PROTOCOL_VERSION,
  type AppHello,
  appVia,
  type Credential,
  DeviceCreateBody,
  DevicePairBody,
  DeviceRenameBody,
  mayIssueDevice,
  NoticeSettings,
  PRODUCT_NAME,
  PROTOCOL_VERSION,
  PushAnswerBody,
  PushRegisterBody,
  quickAnswerAllowed,
} from "@redgiant/protocol";
import type { Context, Hono } from "hono";
import { type AuthProvider, bearer, type Principal } from "./auth.js";
import type { RedGiantCore } from "./core.js";
import { DEVICE_TOKEN_PREFIX } from "./devices.js";
import type { FirstAccess } from "./first-access.js";
import { LoginError } from "./login.js";
import { PushError } from "./push/service.js";

/** A device paired this recently may still be connecting: never «unused» yet (3.9.8). */
export const UNUSED_PAIRING_GRACE_MS = 10 * 60_000;
/** A new pairing replaces the same app's never-used devices older than this (3.9.8). */
export const PAIRING_REPLACES_AFTER_MS = 2 * 60_000;

export interface DeviceRouteOptions<E extends { Variables: { principal: Principal } }> {
  owner: (c: Context<E>) => string;
  clientAddress: (c: Context<E>) => string;
  /** Whose password signs in (one owner per installation). */
  loginOwner: string;
  auth: AuthProvider;
  /** RedGiant's version (null from the sources). */
  version: string | null;
  /** The first start is completed (true without a setup service). */
  completed: () => boolean;
  /** What the first access offers now (G39.7), or null once there is a password. */
  firstAccess: (c: Context<E>, hasPassword: boolean) => Promise<FirstAccess | null>;
}

/** What the request was signed in with (the device's own, a password session, the installation's). */
export function credentialOf(principal: Principal, token: string | undefined): Credential {
  if (principal.device || token?.startsWith(DEVICE_TOKEN_PREFIX)) return "device";
  return token?.startsWith("rgs_") ? "session" : "installation";
}

export function deviceRoutes<E extends { Variables: { principal: Principal } }>(
  app: Hono<E>,
  core: RedGiantCore,
  o: DeviceRouteOptions<E>,
): void {
  const body = async (c: Context<E>) => c.req.json().catch(() => ({}));

  app.get("/api/app/hello", async (c) => {
    const status = await core.logins.status(o.loginOwner);
    const first = await o.firstAccess(c, status.password);
    // A token is optional: a wrong or revoked one is not an error, only «not signed in».
    const who = await o.auth.authenticate(bearer(c.req.header("authorization"))).catch(() => null);
    const fingerprint = core.nodes.knownFingerprint(o.loginOwner);
    const hello: AppHello = {
      app: "redgiant",
      version: o.version,
      appProtocol: APP_PROTOCOL_VERSION,
      protocolVersion: PROTOCOL_VERSION,
      machine: await core.nodes.machineName(o.loginOwner).catch(() => PRODUCT_NAME),
      firstStartCompleted: o.completed(),
      access: {
        password: status.password,
        code: status.code,
        token: true,
        ...(first && { firstAccess: first }),
      },
      ...(fingerprint && { nodeFingerprint: fingerprint }),
      signedIn: Boolean(who),
      ...(who?.device && { device: { id: who.device.id, name: who.device.name } }),
    };
    return c.json(hello, 200);
  });

  // The app signs in with the password once and keeps only the device's token (no session left
  // behind). Same limits as a sign-in: five wrong tries per address every 15 minutes.
  app.post("/api/app/pair", async (c) => {
    const b = DevicePairBody.safeParse(await body(c));
    if (!b.success)
      return c.json({ error: "A password, a name and a platform are needed", code: "bad" }, 400);
    try {
      await core.logins.check(o.loginOwner, b.data.password, b.data.code, o.clientAddress(c));
    } catch (err) {
      if (err instanceof LoginError)
        return c.json(
          { error: err.message, code: err.code },
          err.code === "too_many" ? 429 : err.code === "no_password" ? 409 : 401,
        );
      throw err;
    }
    // The same app pairing again replaces its own leftovers: devices with its name and platform
    // that never signed in once (an app that could not keep its token, 3.9.8).
    await core.devices
      .forgetUnused(o.loginOwner, PAIRING_REPLACES_AFTER_MS, {
        name: b.data.name,
        platform: b.data.platform,
      })
      .catch(() => 0);
    return c.json(
      await core.devices.create(o.loginOwner, { name: b.data.name, platform: b.data.platform }),
      200,
    );
  });

  // «Togli quelli mai usati» (Settings › Devices, 3.9.8): every device that never signed in once,
  // except one paired in the last minutes (its app may be connecting right now).
  app.post("/api/devices/forget-unused", async (c) => {
    const removed = await core.devices.forgetUnused(o.owner(c), UNUSED_PAIRING_GRACE_MS);
    return c.json({ removed }, 200);
  });

  app.post("/api/devices", async (c) => {
    const by = credentialOf(c.get("principal"), bearer(c.req.header("authorization")));
    if (!mayIssueDevice(by))
      return c.json(
        { error: "A device cannot make another: sign in with the password", code: "device" },
        403,
      );
    const b = DeviceCreateBody.safeParse(await body(c));
    if (!b.success) return c.json({ error: "A name and a platform are needed" }, 400);
    return c.json(await core.devices.create(o.owner(c), b.data), 200);
  });

  app.get("/api/devices", async (c) => {
    const current = c.get("principal").device?.id;
    const list = await core.devices.list(o.owner(c));
    const push = await core.push.views(o.owner(c));
    return c.json(
      list.map((d) => ({
        ...d,
        ...(d.id === current && { current: true }),
        push: push.get(d.id) ?? null,
      })),
      200,
    );
  });

  app.patch("/api/devices/:id", async (c) => {
    const b = DeviceRenameBody.safeParse(await body(c));
    if (!b.success) return c.json({ error: "A name of 1 to 60 characters is needed" }, 400);
    const d = await core.devices.rename(o.owner(c), c.req.param("id"), b.data.name);
    return d ? c.json(d, 200) : c.json({ error: "No such device" }, 404);
  });

  app.delete("/api/devices/:id", async (c) => {
    if (!(await core.devices.revoke(o.owner(c), c.req.param("id"))))
      return c.json({ error: "No such device" }, 404);
    return c.json({ ok: true }, 200);
  });

  // --- Notifications (G40.4) ---

  /** A device changes only its own channel; the page (a session) any of the owner's. */
  const mayTouch = (c: Context<E>) => {
    const device = c.get("principal").device;
    return !device || device.id === c.req.param("id");
  };

  app.get("/api/app/push", async (c) => {
    const vapid = await core.push.vapid(o.owner(c)).catch(() => null);
    return c.json({ vapidPublicKey: vapid?.publicKey ?? null, apns: core.push.relayOn }, 200);
  });

  app.put("/api/devices/:id/push", async (c) => {
    if (!mayTouch(c)) return c.json({ error: "Another device's notifications" }, 403);
    const b = PushRegisterBody.safeParse(await body(c));
    if (!b.success)
      return c.json({ error: "An endpoint or a token, and the keys", code: "bad" }, 400);
    try {
      return c.json(await core.push.register(o.owner(c), c.req.param("id"), b.data), 200);
    } catch (err) {
      if (err instanceof PushError)
        return c.json({ error: err.message, code: err.code }, err.code === "not_found" ? 404 : 400);
      throw err;
    }
  });

  app.delete("/api/devices/:id/push", async (c) => {
    if (!mayTouch(c)) return c.json({ error: "Another device's notifications" }, 403);
    if (!(await core.push.unregister(o.owner(c), c.req.param("id"))))
      return c.json({ error: "No notifications registered" }, 404);
    return c.json({ ok: true }, 200);
  });

  // The device's inbox (P.1): the app asks when it wakes, with no distributor. `me` is the token's
  // own device: a device never reads another's.
  app.get("/api/devices/me/notices", async (c) => {
    const device = c.get("principal").device;
    if (!device) return c.json({ error: "Only a device has an inbox" }, 403);
    const after = Number(c.req.query("after") ?? 0);
    const cursor = Number.isSafeInteger(after) && after > 0 ? after : 0;
    // `wait=<seconds>` holds the request until something is queued (the app's always-open link).
    const wait = Number(c.req.query("wait") ?? 0);
    const waitMs = Number.isFinite(wait) && wait > 0 ? Math.min(wait, 60) * 1000 : 0;
    return c.json(
      await core.push.inboxWait(o.owner(c), device.id, cursor, waitMs, c.req.raw.signal),
      200,
    );
  });

  app.get("/api/notices/settings", async (c) =>
    c.json(await core.push.noticeSettings(o.owner(c)), 200),
  );
  app.put("/api/notices/settings", async (c) => {
    const b = NoticeSettings.safeParse(await body(c));
    if (!b.success) return c.json({ error: b.error.message }, 400);
    return c.json(await core.push.setNoticeSettings(o.owner(c), b.data), 200);
  });
  app.post("/api/notices/test", async (c) => {
    await core.push.testAll(o.owner(c));
    return c.json({ ok: true }, 200);
  });

  app.post("/api/devices/:id/push/test", async (c) => {
    if (!mayTouch(c)) return c.json({ error: "Another device's notifications" }, 403);
    const r = await core.push.test(o.owner(c), c.req.param("id"));
    if (!r) return c.json({ error: "No notifications registered" }, 404);
    return c.json(r.ok ? { ok: true } : { ok: false, error: r.error, gone: r.gone }, 200);
  });

  // The Yes / No of a notification. It decides only an open request, with the device's name as
  // where it was answered, through the same `decide` as every channel: nothing here turns a
  // failure into a yes, and a truly dangerous request takes no quick yes (its full screen does).
  app.post("/api/app/requests/:id/answer", async (c) => {
    const device = c.get("principal").device;
    if (!device) return c.json({ error: "Only a device answers from a notification" }, 403);
    const b = PushAnswerBody.safeParse(await body(c));
    if (!b.success) return c.json({ error: "allow or deny" }, 400);
    const owner = o.owner(c);
    const id = c.req.param("id");
    const pending = core.approvals.list(owner).find((r) => r.requestId === id);
    if (!pending) return c.json({ error: "No such open request", code: "not_found" }, 404);
    if (!quickAnswerAllowed(pending, b.data.decision))
      return c.json(
        { error: "This request is answered from its own screen", code: "open_app" },
        403,
      );
    const via = appVia(core.devices.nameOf(device.id) ?? device.name);
    if (!core.approvals.decide(owner, id, b.data.decision, undefined, via))
      return c.json({ error: "No such open request", code: "not_found" }, 404);
    return c.json({ ok: true }, 200);
  });
}
