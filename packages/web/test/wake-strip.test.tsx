// @vitest-environment jsdom
// The agent's wakes (2026-12-07): the line «Woken…» in the conversation, the refusals and the
// stops, and the strip of the wakes still waiting with its «Stop the wakes».
import type { Event } from "@redgiant/protocol";
import { cleanup, fireEvent, render } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lang } from "../src/i18n.js";

const sent: unknown[] = [];
vi.mock("../src/state.js", async (orig) => ({
  ...(await orig<typeof import("../src/state.js")>()),
  getLive: () => ({ send: (m: unknown) => sent.push(m) }),
}));

const state = await import("../src/state.js");
const { WakeStrip } = await import("../src/components/WakeStrip.js");
const { buildItems, sessionView, wakeRows } = state;

let seq = 0;
const ev = (type: string, payload: unknown): Event =>
  ({
    id: `e${++seq}`,
    seq,
    ts: new Date(Date.UTC(2026, 11, 7, 10, 0, seq)).toISOString(),
    ownerId: "me",
    projectId: null,
    agentId: "a",
    sessionId: "s",
    type,
    payload,
  }) as unknown as Event;

const timer = (wakeId: string) =>
  ev("agent.wake_set", {
    wakeId,
    kind: "timer",
    dueAt: "2026-12-07T10:05:00.000Z",
    minutes: 5,
    why: "look at the install",
  });
const watch = (wakeId: string, commandId: string) =>
  ev("agent.wake_set", { wakeId, kind: "command", commandId, onExit: true, pattern: "ERROR" });

beforeEach(() => {
  lang.value = "it";
  sent.length = 0;
});
afterEach(() => cleanup());

describe("the agent's wakes", () => {
  it("draws what woke the agent, the refusals and the stops", () => {
    const items = buildItems([
      ev("agent.woken", {
        kind: "exit",
        wakeIds: [],
        commandId: "cmd_1",
        exitCode: 1,
        failed: true,
        text: "x",
      }),
      ev("agent.woken", { kind: "timer", wakeIds: ["w1"], why: "look at the install", text: "x" }),
      ev("agent.woken", { kind: "lines", wakeIds: [], commandId: "cmd_2", merged: 3, text: "x" }),
      ev("agent.wake_refused", { reason: "cap_hour", text: "x" }),
      ev("agent.wake_cancelled", { by: "person", count: 2 }),
    ]);
    const texts = items.map((i) => (i.kind === "notice" ? i.text : ""));
    expect(texts[0]).toBe("Svegliato: il comando cmd_1 è fallito (codice di uscita 1).");
    expect(texts[1]).toBe("Promemoria: look at the install");
    expect(texts[2]).toContain("ha scritto ciò che si aspettava");
    expect(texts[2]).toContain("altri 2 motivi");
    expect(texts[3]).toContain("troppi risvegli");
    expect(texts[4]).toBe("Hai fermato i risvegli dell'agente (2).");
  });

  it("rebuilds the waiting wakes from the log: woken, ended and cancelled ones are gone", () => {
    const rows = wakeRows([
      timer("w1"),
      timer("w2"),
      watch("w3", "cmd_1"),
      watch("w4", "cmd_2"),
      ev("agent.woken", { kind: "timer", wakeIds: ["w1"], text: "x" }),
      ev("command.ended", { id: "cmd_1", status: "done", exitCode: 0 }),
      ev("agent.wake_cancelled", { wakeId: "w2", by: "agent", count: 1 }),
    ]);
    expect(rows.map((r) => r.wakeId)).toEqual(["w4"]);
    expect(wakeRows([timer("w1"), ev("agent.wake_cancelled", { by: "person", count: 1 })])).toEqual(
      [],
    );
  });

  it("shows the strip with a stop that sends the cancel, and nothing when none waits", () => {
    sessionView("s").value = {
      events: [timer("w1"), watch("w2", "cmd_9")],
      text: "",
      thinking: "",
      state: "idle",
      synced: true,
    };
    const r = render(<WakeStrip sessionId="s" />);
    expect(r.container.textContent).toContain("2 risvegli in attesa");
    expect(r.container.textContent).toContain("look at the install");
    expect(r.container.textContent).toContain("Controlla cmd_9");
    fireEvent.click(r.container.querySelector("button") as Element);
    expect(sent).toEqual([{ type: "wakes.cancel", sessionId: "s" }]);
    cleanup();
    sessionView("s").value = { events: [], text: "", thinking: "", state: "idle", synced: true };
    expect(render(<WakeStrip sessionId="s" />).container.textContent).toBe("");
  });
});

describe("a command that ended with a reason, and the Stop button", () => {
  it("keeps the reason in the row and shows Stop working until the end is written", async () => {
    const { commandRows } = state;
    const rows = commandRows([
      ev("command.started", { id: "c1", command: "x", file: "/f", path: "p", cwd: "/w", by: "a" }),
      ev("command.ended", {
        id: "c1",
        status: "stopped",
        exitCode: null,
        reason: "stopped by the person",
      }),
    ]);
    expect(rows[0]).toMatchObject({ status: "stopped", reason: "stopped by the person" });
    const { CommandStrip } = await import("../src/components/CommandStrip.js");
    sessionView("s").value = {
      events: [
        ev("command.started", {
          id: "c2",
          command: "sleep 9",
          file: "/f",
          path: "p",
          cwd: "/w",
          by: "a",
        }),
      ],
      text: "",
      thinking: "",
      state: "idle",
      synced: true,
    };
    const r = render(<CommandStrip sessionId="s" />);
    const stop = r.container.querySelector(".cmd-stop") as HTMLButtonElement;
    fireEvent.click(stop);
    expect(sent).toContainEqual({ type: "command.stop", sessionId: "s", id: "c2" });
    expect((r.container.querySelector(".cmd-stop") as HTMLButtonElement).disabled).toBe(true);
    expect(r.container.querySelector(".cmd-stop")?.textContent).toContain("Sto fermando");
  });
});
