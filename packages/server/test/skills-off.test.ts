// Skills switched off for every agent (2026-12-02): left out of new conversations (no index line,
// no skill_load for them), recorded in session.started.skillsOff; an open conversation keeps the
// set it started with, also when it is rebuilt from its log.
import type { Event } from "@redgiant/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { startServer } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
afterEach(async () => {
  await s?.close();
  s = undefined;
});

const skill = (name: string) => ({
  projectId: null,
  input: {
    kind: "skill",
    name,
    description: `Does ${name} things`,
    body: "Steps to follow, one after the other, with care.",
    untestableReason: "Instructions only, nothing to run here.",
    summary: "Written by the person.",
  },
});

describe("skills switched off", () => {
  it("leaves them out of new conversations and keeps an open one as it was", async () => {
    s = await startServer(() => ({ text: "ok" }), { contextWindow: 65_536 });
    const god = (
      await s.api<{ id: string }>("POST", "/api/agents", {
        kind: "god",
        parentId: null,
        name: "God",
      })
    ).body.id;
    for (const n of ["alpha-skill", "beta-skill"]) {
      const r = await s.api<{ status: string }>("POST", "/api/extensions/proposals", skill(n));
      expect(r.body, JSON.stringify(r.body)).toMatchObject({ status: "installed" });
    }
    const system = () => s?.provider.requests.at(-1)?.system ?? "";
    const open = await s.core.startSession("me", god);
    await (await s.core.send("me", open, "one")).done;
    expect(system()).toContain("- beta-skill:");

    expect((await s.api("GET", "/api/skills/off")).body).toEqual({ off: [] });
    const put = await s.api("PUT", "/api/skills/off", { off: ["beta-skill", "beta-skill"] });
    expect(put.body).toEqual({ off: ["beta-skill"] });
    expect((await s.api("PUT", "/api/skills/off", { off: [1] })).status).toBe(400);
    await s.api("PUT", "/api/skills/off", { off: ["beta-skill"] });

    // The open one keeps its set, also rebuilt from the log.
    await (await s.core.send("me", open, "two")).done;
    expect(system()).toContain("- beta-skill:");
    s.core.agentModelChanged(god);
    await (await s.core.send("me", open, "three")).done;
    expect(system()).toContain("- beta-skill:");

    // A new one does not get it, and records the choice.
    const fresh = await s.core.startSession("me", god);
    await (await s.core.send("me", fresh, "hi")).done;
    expect(system()).toContain("- alpha-skill:");
    expect(system()).not.toContain("beta-skill");
    const events = (await s.api<Event[]>("GET", `/api/sessions/${fresh}/events`)).body;
    expect(events.find((e) => e.type === "session.started")?.payload).toMatchObject({
      skillsOff: ["beta-skill"],
    });

    // Switched back on: the one that started without it stays without it; a new one has it.
    await s.api("PUT", "/api/skills/off", { off: [] });
    s.core.agentModelChanged(god);
    await (await s.core.send("me", fresh, "again")).done;
    expect(system()).not.toContain("beta-skill");
    const later = await s.core.startSession("me", god);
    await (await s.core.send("me", later, "hi")).done;
    expect(system()).toContain("- beta-skill:");
  });
});
