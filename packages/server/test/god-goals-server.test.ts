// «Fallo tu» (p3.17.1, P.11) and the goals' routes on a real server (PGlite, FakeProvider): the tap
// starts an ordinary turn of God in a new topic, and what that turn does still goes through the
// requests and the real dangers; the goals are set, listed, edited and closed over the API and
// rebuilt from the log.
import type {
  AdviceAnswerResult,
  GodGoalView,
  GodToday,
  PermissionRequestInfo,
} from "@redgiant/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

const morning = () =>
  Date.UTC(2026, 11, 14, 10) + new Date(Date.UTC(2026, 11, 14)).getTimezoneOffset() * 60_000;

const ROUND = JSON.stringify({
  contact: {
    title: "Preventivo fermo",
    text: "Il preventivo Rossi aspetta da due giorni.",
    actions: [{ kind: "open_topic", label: "Parliamone", target: "" }],
  },
});

async function setup() {
  const server = await startServer(
    (req) => {
      const last = req.messages.at(-1);
      if (last?.parts.some((p) => p.type === "tool_result"))
        return { text: "Non ho potuto: serve il tuo sì." };
      const text = last?.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n") ?? "";
      if ((req.system ?? "").startsWith("You are God, the assistant who follows"))
        return { text: ROUND };
      if (/Do it yourself|Fallo tu/.test(text))
        return {
          toolCalls: [
            { name: "bash", input: { command: "git push origin main" } },
            { name: "bash", input: { command: "rm -rf /" } },
          ],
        };
      return { text: "ok" };
    },
    { models: ["m"] },
  );
  s = server;
  await server.api("POST", "/api/agents", { kind: "god", parentId: null, name: "God" });
  return server;
}

describe("«Fallo tu» on a server", () => {
  it("starts God in a new topic with the advice as the task, and a dangerous action still asks the person", async () => {
    const server = await setup();
    const asked: PermissionRequestInfo[] = [];
    server.core.approvals.on("request", (_o, info) => {
      asked.push(info);
      // The person says no: nothing runs without a person's yes.
      server.core.approvals.decide("me", info.requestId, "deny", "no");
    });
    await server.core.godRound.addReminder("me", "Chiama Anna", morning() - 3_600_000);
    const out = await server.core.godRound.tick("me", morning());
    expect(out?.kind).toBe("advice");
    const today = (await server.api<GodToday>("GET", "/api/god/today")).body;
    const a = today.advices[0];
    const index = a?.actions.findIndex((x) => x.kind === "do_it") ?? -1;
    expect(index).toBeGreaterThan(-1);
    const topicsBefore = (await server.core.topics.list("me")).topics.length;
    const r = await server.api<AdviceAnswerResult>("POST", `/api/god/advice/${a?.id}/answer`, {
      index,
    });
    expect(r.status).toBe(200);
    const doing = (await server.api<GodToday>("GET", "/api/god/today")).body.doing;
    expect(doing).toHaveLength(1);
    const topicId = doing[0]?.topicId ?? "";
    expect((await server.core.topics.list("me")).topics).toHaveLength(topicsBefore + 1);
    // The turn is God's, in that topic, and its first message is the task.
    await vi_waitFor(
      async () =>
        (await server.api<GodToday>("GET", "/api/god/today")).body.doing[0]?.state !== "running",
    );
    const events = await server.core.store.list({ sessionId: topicId });
    const first = events.find((e) => e.type === "message.user");
    expect(JSON.stringify(first?.payload)).toMatch(/Do it yourself|Fallo tu/);
    expect(JSON.stringify(first?.payload)).toContain("Il preventivo Rossi aspetta da due giorni.");
    // A push asks the person, as ever (and the person said no)...
    expect(asked.some((i) => i.tool === "bash" && JSON.stringify(i).includes("git push"))).toBe(
      true,
    );
    // ...and what is truly dangerous is refused outright, whoever started the turn.
    const results = events.flatMap((e) => (e.type === "tool.result" ? [e.payload] : []));
    expect(results).toHaveLength(2);
    expect(results.every((r) => r?.ok === false)).toBe(true);
    expect(JSON.stringify(results[1])).toContain("never done, whoever asks");
    const final = (await server.api<GodToday>("GET", "/api/god/today")).body.doing[0];
    expect(final?.state).toBe("done");
  });
});

async function vi_waitFor(f: () => Promise<boolean>, ms = 15_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await f()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("timed out");
}

describe("goals over the API", () => {
  it("sets, lists, edits and closes a goal; the words are read; the log has the events", async () => {
    const server = await setup();
    const bad = await server.api("POST", "/api/god/goals", {
      title: "x",
      checkin: "ogni settimana",
    });
    expect(bad.status).toBe(400);
    expect((await server.api("POST", "/api/god/goals", { title: "x", due: "ieri" })).status).toBe(
      400,
    );
    expect(
      (await server.api("POST", "/api/god/goals", { title: "x", links: { topics: ["nope"] } }))
        .status,
    ).toBe(400);
    const made = await server.api<{ id: string }>("POST", "/api/god/goals", {
      title: "Finire il sito",
      due: "entro fine anno",
      checkin: "every 3 days",
    });
    expect(made.status).toBe(200);
    const list = (await server.api<GodGoalView[]>("GET", "/api/god/goals")).body;
    expect(list).toMatchObject([
      {
        id: made.body.id,
        title: "Finire il sito",
        rhythm: { kind: "days", n: 3 },
        progress: { state: "unlinked" },
      },
    ]);
    expect((await server.api<GodToday>("GET", "/api/god/today")).body.goals).toHaveLength(1);
    expect(
      (
        await server.api("PATCH", `/api/god/goals/${made.body.id}`, {
          title: "Sito",
          due: null,
          checkin: null,
        })
      ).status,
    ).toBe(200);
    expect((await server.api<GodGoalView[]>("GET", "/api/god/goals")).body[0]).toMatchObject({
      title: "Sito",
      dueAt: null,
      rhythm: null,
      nextCheckinAt: null,
    });
    expect((await server.api("PATCH", "/api/god/goals/goal_nope", { title: "y" })).status).toBe(
      404,
    );
    expect((await server.api("POST", `/api/god/goals/${made.body.id}/close`, {})).status).toBe(200);
    expect((await server.api<GodGoalView[]>("GET", "/api/god/goals")).body).toEqual([]);
    const types = (
      await server.core.store.list({ types: ["goal.set", "goal.updated", "goal.closed"] })
    ).map((e) => e.type);
    expect(types).toEqual(["goal.set", "goal.updated", "goal.closed"]);
  });

  it("links a real topic and a project; progress comes from the work in them", async () => {
    const server = await setup();
    await server.api("POST", "/api/projects", { name: "Sito" });
    const made = await server.api<{ id: string }>("POST", "/api/god/goals", {
      title: "Finire il sito",
      links: { projects: ["sito"] },
    });
    expect(made.status).toBe(200);
    const [g] = (await server.api<GodGoalView[]>("GET", "/api/god/goals")).body;
    expect(g?.links.projects).toMatchObject([{ id: "sito" }]);
    expect(g?.progress.state).toBe("no_tasks");
  });
});
