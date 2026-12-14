// p3.17.1: a conversation carries a slice of the big shared memory, chosen when it starts; the
// prompt prefix stays the same for every turn of the session, and a resumed conversation keeps it.
import { afterEach, describe, expect, it } from "vitest";
import { MEMORY_SLICE_BUDGET } from "../src/memory-slice.js";
import { startServer } from "./helpers.js";

type Server = Awaited<ReturnType<typeof startServer>>;
let s: Server | undefined;
afterEach(async () => {
  await s?.close();
  s = undefined;
});

describe("the memory slice in a conversation's prompt (p3.17.1)", () => {
  it("carries a bounded selection, says more can be searched, and never moves inside the session", async () => {
    const systems: string[] = [];
    s = await startServer((req) => {
      systems.push(req.system ?? "");
      return { text: "ok" };
    });
    // 60 facts of about 300 characters: 18,000 characters, more than one prompt carries.
    for (let i = 0; i < 60; i++)
      await s.core.sharedMemory.add(
        "me",
        `Fact ${i} number${i} ${"about the person and their day ".repeat(10)}`.slice(0, 300),
        { by: "human" },
      );
    // A fact about a project the agent is named after is chosen by that name.
    await s.core.sharedMemory.add("me", "Zanzibar launch is on the person's mind", { by: "human" });
    const g = await s.api<{ id: string }>("POST", "/api/agents", {
      kind: "god",
      parentId: null,
      name: "Zanzibar",
    });
    const sid = (
      await s.api<{ sessionId: string }>("POST", "/api/sessions", { agentId: g.body.id })
    ).body.sessionId;
    await (await s.core.send("me", sid, "First question about the weather?")).done;
    // Memory changes during the session do not reach it.
    await s.core.sharedMemory.add("me", "A brand new fact added mid-session", { by: "human" });
    await (await s.core.send("me", sid, "Second question about the weather?")).done;
    expect(systems.length).toBeGreaterThanOrEqual(2);
    expect(systems[1]).toBe(systems[0]);
    const sys = systems[0] ?? "";
    expect(sys).toMatch(/holds \d+ more facts?/);
    expect(sys).toContain('action "search"');
    expect(sys).toContain("Zanzibar launch is on the person's mind");
    expect(sys).not.toContain("A brand new fact added mid-session");
    const shown = sys
      .split("\n")
      .filter((l) => l.startsWith("- Fact "))
      .join("\n");
    expect(shown.length).toBeLessThanOrEqual(MEMORY_SLICE_BUDGET);
  });
});
