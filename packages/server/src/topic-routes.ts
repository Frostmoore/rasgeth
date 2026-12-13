// God's conversations by topic (3.12), for the page and the apps («Oggi»):
//   GET  /api/god/topics[?archived=true&q=]        → TopicList (active, pinned first; or the archive)
//   POST /api/god/messages                         → 202 GodMessageResponse (routed, then sent)
//   POST /api/sessions/:id/messages/:seq/move      → MoveResponse («Move»: God answers again there)
//   POST /api/god/topics/:id/archive | /restore | /read → { ok: true } (404: not a topic of God)
//   GET  /api/god/topics/settings                  → { model, defaultModel } (the routing model)
//   PUT  /api/god/topics/settings { model | null } → { ok: true }
//   GET  /api/god/today → GodToday; GET|PUT /api/god/round → GodSettings; GET /api/god/stats → GodStats (p3.16.0)
//   POST /api/god/advice/:id/answer { index } → AdviceAnswerResult; POST /api/god/acted/:id/undo
//   POST /api/god/try {kind: work|personal} → {sent, reason} (one round now, «Prova adesso»)
//   GET /api/god/advice/:id → GodAdvice; POST /api/god/advice/:id/reply { text } → { sessionId } (Satellite's words, a Chat conversation)
//   GET|POST /api/god/reminders, PATCH|DELETE /api/god/reminders/:id, POST …/done, POST …/snooze {how} (P.6)
//   GET|PUT /api/god/hours (P.6)
//   PATCH /api/god/advice/:id/draft {body}, POST …/draft/send, GET /api/god/mail/:id, GET|PUT /api/god/mail-settings (P.9)
//   GET  /api/god/nudges → NudgeSettings; PUT /api/god/nudges NudgeSettings → { ok: true } (3.12.1)
// Shapes in `@redgiant/protocol` (`topics.ts`). The old apps' `POST /api/agents/:id/work-session`
// gives God's latest active topic.

import {
  AdviceAnswerRequest,
  AdviceReplyRequest,
  type GoalRhythm,
  GodGoalEdit,
  GodGoalNew,
  GodHours,
  GodMailSettings,
  GodMessageRequest,
  GodReminderEdit,
  GodSettings,
  GodTryRequest,
  ModelSpec,
  MoveRequest,
  NudgeSettings,
  parseGoalDue,
  parseRhythm,
  parseWhen,
  REMIND_IN,
  TopicListQuery,
} from "@redgiant/protocol";
import type { Context, Hono } from "hono";
import { z } from "zod";
import type { RedGiantCore } from "./core.js";
import { GodAdviceError } from "./god-round.js";
import { TopicError } from "./topics.js";

// biome-ignore lint/suspicious/noExplicitAny: the app's own Env, kept private in app.ts
export function topicRoutes<E extends { Variables: any }>(
  app: Hono<E>,
  core: RedGiantCore,
  owner: (c: Context<E>) => string,
): void {
  const failed = (c: Context<E>, err: unknown) => {
    if (err instanceof TopicError) return c.json({ error: err.message }, err.status);
    const name = (err as Error)?.name ?? "";
    if (name === "NotFoundError") return c.json({ error: (err as Error).message }, 404);
    if (/Archived|Inactive|UpdateRequired|Busy/.test(name))
      return c.json({ error: (err as Error).message }, 409);
    throw err;
  };

  // God's friendly nudges (3.12.1): on or off and how often (Settings, and the simple interface).
  app.get("/api/god/nudges", async (c) => c.json(await core.nudges.settings(owner(c)), 200));
  app.put("/api/god/nudges", async (c) => {
    const b = NudgeSettings.safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.message }, 400);
    await core.nudges.setSettings(owner(c), b.data);
    return c.json({ ok: true }, 200);
  });

  // God's advice (p3.16.0): «Oggi», the round's settings and counter, the buttons, the undo.
  app.get("/api/god/today", async (c) => c.json(await core.godRound.today(owner(c)), 200));
  app.get("/api/god/round", async (c) => c.json(await core.godRound.settings(owner(c)), 200));
  app.put("/api/god/round", async (c) => {
    const b = GodSettings.safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.message }, 400);
    await core.godRound.setSettings(owner(c), b.data);
    return c.json({ ok: true }, 200);
  });
  app.get("/api/god/stats", async (c) => c.json(await core.godRound.stats(owner(c)), 200));
  app.post("/api/god/advice/:id/answer", async (c) => {
    const b = AdviceAnswerRequest.safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.message }, 400);
    try {
      return c.json(
        await core.godRound.answer(owner(c), c.req.param("id"), b.data.index, b.data.folder),
        200,
      );
    } catch (err) {
      if (err instanceof GodAdviceError) return c.json({ error: err.message }, err.status);
      throw err;
    }
  });
  // One contact by id (a notification of Satellite opens «Oggi» on it, or its conversation).
  app.get("/api/god/advice/:id", (c) =>
    guard(c, () => core.godRound.adviceOf(owner(c), c.req.param("id"))),
  );
  // The reply to a personal word (from Satellite) starts a Chat conversation, never a God topic.
  app.post("/api/god/advice/:id/reply", async (c) => {
    const b = AdviceReplyRequest.safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.message }, 400);
    return guard(c, () => core.godRound.replyPersonal(owner(c), c.req.param("id"), b.data));
  });
  // «Prova adesso»: one round now, of the kind asked, outside the schedule (the person asked).
  app.post("/api/god/try", async (c) => {
    const b = GodTryRequest.safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.message }, 400);
    return guard(c, async () => {
      const out = await core.godRound.tryNow(owner(c), b.data.kind);
      return out?.kind === "advice"
        ? {
            sent: true,
            reason: "try",
            adviceId: out.advice.id,
            from: out.advice.from ?? "god",
          }
        : { sent: false, reason: out?.kind === "silence" ? out.reason : "nothing_to_say" };
    });
  });
  app.post("/api/god/acted/:id/undo", async (c) => {
    try {
      await core.godRound.undo(owner(c), c.req.param("id"));
      return c.json({ ok: true }, 200);
    } catch (err) {
      if (err instanceof GodAdviceError) return c.json({ error: err.message }, err.status);
      throw err;
    }
  });
  // The person's own reminders (p3.17.0, P.6): listed, set (a time, or words for one), changed, done,
  // snoozed, deleted. They come as God's contacts at their time, outside the day's cap.
  const offsetAt = (ms: number) => -new Date(ms).getTimezoneOffset();
  const guard = async (c: Context<E>, run: () => Promise<unknown>) => {
    try {
      return c.json((await run()) ?? { ok: true }, 200);
    } catch (err) {
      if (err instanceof GodAdviceError) return c.json({ error: err.message }, err.status);
      throw err;
    }
  };
  app.get("/api/god/reminders", async (c) =>
    c.json(await core.godRound.reminderViews(owner(c)), 200),
  );
  app.post("/api/god/reminders", async (c) => {
    const b = z
      .object({
        text: z.string().min(1).max(300),
        dueAt: z.iso.datetime().optional(),
        when: z.string().min(1).max(120).optional(),
      })
      .refine((v) => (v.dueAt === undefined) !== (v.when === undefined), "dueAt or when")
      .safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.message }, 400);
    let due = b.data.dueAt ? Date.parse(b.data.dueAt) : 0;
    let explicit = true;
    if (b.data.when) {
      const r = parseWhen(b.data.when, Date.now(), offsetAt);
      if (!r.ok) return c.json({ error: r.hint, reason: r.reason }, 400);
      due = r.at;
      explicit = r.explicitTime;
    }
    return guard(c, () =>
      core.godRound.addReminder(owner(c), b.data.text, due, {
        explicitTime: explicit,
        via: "page",
      }),
    );
  });
  app.patch("/api/god/reminders/:id", async (c) => {
    const b = GodReminderEdit.safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.message }, 400);
    let when: { dueAt: number; explicitTime: boolean } | undefined;
    if (b.data.when) {
      const r = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(b.data.when)
        ? { ok: true as const, at: Date.parse(b.data.when), explicitTime: true }
        : parseWhen(b.data.when, Date.now(), offsetAt);
      if (!r.ok) return c.json({ error: r.hint, reason: r.reason }, 400);
      when = { dueAt: r.at, explicitTime: r.explicitTime };
    }
    return guard(c, () =>
      core.godRound.editReminder(owner(c), c.req.param("id"), {
        ...(b.data.text !== undefined && { text: b.data.text }),
        ...when,
      }),
    );
  });
  app.delete("/api/god/reminders/:id", (c) =>
    guard(c, () => core.godRound.deleteReminder(owner(c), c.req.param("id"))),
  );
  app.post("/api/god/reminders/:id/done", (c) =>
    guard(c, () => core.godRound.doneReminder(owner(c), c.req.param("id"))),
  );
  app.post("/api/god/reminders/:id/snooze", async (c) => {
    const b = z.object({ how: z.enum(REMIND_IN) }).safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.message }, 400);
    return guard(c, () => core.godRound.snoozeReminder(owner(c), c.req.param("id"), b.data.how));
  });

  // The reply hours (P.6).
  // God and the person's mail (P.9): the draft's edit and send, the mail shown, the switch.
  app.patch("/api/god/advice/:id/draft", async (c) => {
    const b = z
      .object({ body: z.string().min(1).max(20_000) })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.message }, 400);
    return guard(c, () => core.godRound.updateDraft(owner(c), c.req.param("id"), b.data.body));
  });
  app.post("/api/god/advice/:id/draft/send", (c) =>
    guard(c, async () => ({
      ok: true,
      said: await core.godRound.sendDraft(owner(c), c.req.param("id")),
    })),
  );
  app.get("/api/god/mail/:id", (c) =>
    guard(c, () => core.godRound.mailView(owner(c), decodeURIComponent(c.req.param("id")))),
  );
  app.get("/api/god/mail/:id/folders", (c) =>
    guard(c, () => core.godRound.mailFolders(owner(c), decodeURIComponent(c.req.param("id")))),
  );
  // The person's goals (p3.17.1, P.10): listed with their progress, set, edited, closed.
  app.get("/api/god/goals", async (c) => c.json(await core.godRound.goalViews(owner(c)), 200));
  const goalWords = (
    c: Context<E>,
    b: { due?: string | null | undefined; checkin?: string | null | undefined },
  ) => {
    const out: { dueAt?: number | null; rhythm?: GoalRhythm | null } = {};
    if (b.due === null) out.dueAt = null;
    else if (b.due) {
      const r = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(b.due)
        ? { ok: true as const, at: Date.parse(b.due) }
        : parseGoalDue(b.due, Date.now(), offsetAt);
      if (!r.ok) return c.json({ error: r.hint, reason: r.reason }, 400);
      out.dueAt = r.at;
    }
    if (b.checkin === null) out.rhythm = null;
    else if (b.checkin) {
      const r = parseRhythm(b.checkin);
      if (!r.ok) return c.json({ error: r.hint, reason: r.reason }, 400);
      out.rhythm = r.rhythm;
    }
    return out;
  };
  app.post("/api/god/goals", async (c) => {
    const b = GodGoalNew.safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.message }, 400);
    const w = goalWords(c, b.data);
    if (w instanceof Response) return w;
    return guard(c, async () => {
      const g = await core.godRound.addGoal(owner(c), {
        title: b.data.title,
        ...(w.dueAt && { dueAt: w.dueAt }),
        ...(w.rhythm && { rhythm: w.rhythm }),
        ...(b.data.links && { links: b.data.links }),
        via: "page",
      });
      return { id: g.id };
    });
  });
  app.patch("/api/god/goals/:id", async (c) => {
    const b = GodGoalEdit.safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.message }, 400);
    const w = goalWords(c, b.data);
    if (w instanceof Response) return w;
    return guard(c, async () => {
      await core.godRound.editGoal(owner(c), c.req.param("id"), {
        ...(b.data.title !== undefined && { title: b.data.title }),
        ...w,
        ...(b.data.links && { links: b.data.links }),
      });
    });
  });
  app.post("/api/god/goals/:id/close", async (c) => {
    const b = z
      .object({ how: z.enum(["done", "dropped"]).optional() })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.message }, 400);
    return guard(c, () =>
      core.godRound.closeGoal(owner(c), c.req.param("id"), b.data.how ?? "done"),
    );
  });
  app.get("/api/god/mail-settings", async (c) =>
    c.json(await core.godRound.mailSettings(owner(c)), 200),
  );
  app.put("/api/god/mail-settings", async (c) => {
    const b = GodMailSettings.safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.message }, 400);
    await core.godRound.setMailSettings(owner(c), b.data);
    return c.json({ ok: true }, 200);
  });
  app.get("/api/god/hours", async (c) => c.json(await core.godRound.hoursView(owner(c)), 200));
  app.put("/api/god/hours", async (c) => {
    const b = GodHours.safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.message }, 400);
    await core.godRound.setHoursSettings(owner(c), b.data);
    return c.json({ ok: true }, 200);
  });

  app.get("/api/god/topics", async (c) => {
    const q = TopicListQuery.safeParse(c.req.query());
    if (!q.success) return c.json({ error: q.error.message }, 400);
    return c.json(
      await core.topics.list(owner(c), {
        archived: q.data.archived,
        ...(q.data.q && { q: q.data.q }),
      }),
      200,
    );
  });

  app.post("/api/god/messages", async (c) => {
    const b = GodMessageRequest.safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.message }, 400);
    try {
      const { sessionId, routed, queued } = await core.topics.send(owner(c), b.data, {
        watch: true,
      });
      return c.json({ sessionId, routed, ...(queued && { queued: true }) }, 202);
    } catch (err) {
      return failed(c, err);
    }
  });

  app.post("/api/sessions/:id/messages/:seq/move", async (c) => {
    const seq = Number(c.req.param("seq"));
    if (!Number.isInteger(seq) || seq < 0) return c.json({ error: "A message's seq" }, 400);
    const b = MoveRequest.safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.message }, 400);
    try {
      const { done: _done, ...r } = await core.topics.move(
        owner(c),
        c.req.param("id"),
        seq,
        b.data,
      );
      return c.json(r, 200);
    } catch (err) {
      return failed(c, err);
    }
  });

  const act = (what: "archive" | "restore" | "read") => async (c: Context<E>) => {
    const o = owner(c);
    const id = c.req.param("id") ?? "";
    await core.topics.prepare(o);
    if (!core.topics.isTopic(id)) return c.json({ error: "Not one of God's topics" }, 404);
    if (what === "archive") await core.topics.archive(o, id, "person");
    else if (what === "restore") await core.topics.restore(o, id, "person");
    else await core.topics.read(o, id);
    return c.json({ ok: true as const }, 200);
  };
  app.post("/api/god/topics/:id/archive", act("archive"));
  app.post("/api/god/topics/:id/restore", act("restore"));
  app.post("/api/god/topics/:id/read", act("read"));

  app.get("/api/god/topics/settings", async (c) => {
    const o = owner(c);
    const [kept] = await core.db.query<{ value: unknown }>(
      "SELECT value FROM rg_settings WHERE owner_id = $1 AND key = 'topics_model'",
      [o],
    );
    const v = kept?.value;
    const model = ModelSpec.safeParse(typeof v === "string" ? JSON.parse(v) : v);
    return c.json(
      { model: model.success ? model.data : null, defaultModel: core.memoryModel ?? null },
      200,
    );
  });
  app.put("/api/god/topics/settings", async (c) => {
    const b = z
      .object({ model: ModelSpec.nullable() })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!b.success) return c.json({ error: b.error.message }, 400);
    await core.topics.setRoutingModel(owner(c), b.data.model);
    return c.json({ ok: true as const }, 200);
  });
}
