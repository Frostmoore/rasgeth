// @vitest-environment jsdom
// p3.20.6: the reasoning in a window of its own. The address (`#reasoning=<id>[&seq=<n>]`), the
// button on each reasoning block, and the window following the live reasoning, whole.
import type { Event } from "@redgiant/protocol";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";

const sent: Record<string, unknown>[] = [];
vi.mock("../src/state.js", async (orig) => ({
  ...(await orig<typeof import("../src/state.js")>()),
  getLive: () => ({ send: (m: Record<string, unknown>) => sent.push(m) }),
  refreshConversations: async () => {},
}));

// The address as the window of its own is opened with, before the page's state is read.
window.history.replaceState(null, "", "/app/index.html#reasoning=s1");
const state = await import("../src/state.js");
const { ReasoningWindow, ReasoningButton } = await import("../src/components/ReasoningWindow.js");
const { Chat } = await import("../src/components/Chat.js");
const { setLang } = await import("../src/i18n.js");
const { sessionView, sessionRows, reasoningOf } = state;

let seq = 100;
const answer = (thinking: string, text = "Fatto"): Event =>
  ({
    id: `e${++seq}`,
    seq,
    ts: new Date(Date.UTC(2026, 11, 26, 10, 0, seq % 60)).toISOString(),
    ownerId: "me",
    projectId: null,
    agentId: "god",
    sessionId: "s1",
    type: "message.assistant",
    payload: {
      stopReason: "end_turn",
      parts: [
        { type: "thinking", text: thinking },
        { type: "text", text },
      ],
      metrics: { inputTokens: 1, outputTokens: 1, cachedTokens: 0, totalMs: 1 },
      model: "m",
      provider: "p",
    },
    hash: "",
    prevHash: "",
  }) as unknown as Event;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sent.length = 0;
  sessionView("s1").value = { events: [], text: "", thinking: "", state: "idle", synced: true };
});

describe("the address", () => {
  it("#reasoning=<id>[&seq=<n>], built and read back", async () => {
    window.history.replaceState(null, "", "/app/index.html");
    expect(state.reasoningWindowUrl("sess_1")).toBe(
      `${location.origin}/app/index.html#reasoning=sess_1`,
    );
    expect(state.reasoningWindowUrl("sess_1", 7)).toBe(
      `${location.origin}/app/index.html#reasoning=sess_1&seq=7`,
    );
    expect(state.reasoningRoute).toEqual({ sessionId: "s1", seq: null });
    for (const [hash, want] of [
      ["#reasoning=sess_1&seq=7", { sessionId: "sess_1", seq: 7 }],
      ["#reasoning=sess_1", { sessionId: "sess_1", seq: null }],
      ["#reasoning=sess_1&seq=x", { sessionId: "sess_1", seq: null }],
      ["#reasoning=a%20b", null],
      ["#reasoning=", null],
      ["#session=sess_1", null],
      ["", null],
    ] as const) {
      vi.doUnmock("../src/state.js");
      vi.resetModules();
      window.history.replaceState(null, "", `/app/index.html${hash}`);
      const fresh = await import("../src/state.js");
      expect(fresh.reasoningRoute, hash).toEqual(want);
      // The conversation's own window is not the reasoning's.
      expect(fresh.soloSession === null, hash).toBe(!hash.startsWith("#session"));
    }
  });

  it("opens a new window on that address, without a link back", () => {
    window.history.replaceState(null, "", "/app/index.html");
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    state.openReasoningWindow("sess_1", 7);
    expect(open).toHaveBeenCalledWith(
      `${location.origin}/app/index.html#reasoning=sess_1&seq=7`,
      "_blank",
      "noopener",
    );
  });
});

describe("the reasoning to show", () => {
  it("the live one, else the newest stored one; a given answer's, only that", () => {
    const events = [answer("Uno"), answer("Due"), answer("", "senza")];
    expect(reasoningOf(events, "")).toBe("Due");
    expect(reasoningOf(events, "In corso")).toBe("In corso");
    expect(reasoningOf(events, "In corso", events[0]?.seq ?? 0)).toBe("Uno");
    expect(reasoningOf(events, "", 99999)).toBe("");
    expect(reasoningOf([], "")).toBe("");
  });
});

describe("the button", () => {
  it("a click opens the reasoning window and does not fold the block", () => {
    setLang("en");
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    render(
      <details open>
        <summary>
          Reasoning
          <ReasoningButton sessionId="s1" seq={7} />
        </summary>
      </details>,
    );
    fireEvent.click(screen.getByTitle("Open the reasoning in a window"));
    expect(open).toHaveBeenCalledTimes(1);
    expect(String(open.mock.calls[0]?.[0])).toMatch(/#reasoning=s1&seq=7$/);
    expect(document.querySelector("details")?.open).toBe(true);
  });

  it("is on the stored reasoning of an answer and on the live one", () => {
    setLang("en");
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    sessionView("s1").value = {
      events: [answer("Perché sì")],
      text: "",
      thinking: "Sto pensando",
      state: "running",
      synced: true,
    };
    const { container } = render(<Chat sessionId="s1" agentId="god" />);
    const buttons = [...container.querySelectorAll<HTMLElement>(".thinking-open")];
    expect(buttons.length).toBe(2);
    for (const b of buttons) fireEvent.click(b);
    const urls = open.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => /#reasoning=s1&seq=\d+$/.test(u))).toBe(true);
    expect(urls.some((u) => u.endsWith("#reasoning=s1"))).toBe(true);
  });
});

describe("the window", () => {
  it("follows the live reasoning whole, then the next turn's; named after the conversation", () => {
    setLang("en");
    sessionRows.value = [
      { id: "s1", agentId: "god", title: "Newsletter", createdAt: "2026-12-26T10:00:00Z" },
    ] as never;
    render(<ReasoningWindow />);
    expect(sent).toContainEqual({ type: "session.follow", sessionId: "s1" });
    expect(document.title).toBe("Reasoning · Newsletter");
    expect(screen.getByText("No reasoning yet.")).toBeTruthy();
    // Longer than the 4000 characters the chat keeps.
    const long = `${"Penso. ".repeat(900)}FINE`;
    act(() => {
      sessionView("s1").value = {
        events: [],
        text: "",
        thinking: long,
        state: "running",
        synced: true,
      };
    });
    expect(screen.getByTestId("reasoning-body").textContent).toContain("FINE");
    expect(screen.getByTestId("reasoning-body").textContent?.length).toBeGreaterThan(6000);
    // The answer is stored, a new turn reasons: the new one replaces the old.
    act(() => {
      sessionView("s1").value = {
        events: [answer(long)],
        text: "",
        thinking: "Secondo giro",
        state: "running",
        synced: true,
      };
    });
    expect(screen.getByTestId("reasoning-body").textContent?.trim()).toBe("Secondo giro");
  });

  it("opened from a past answer it shows that one until «Follow live»", () => {
    setLang("en");
    const first = answer("Vecchio");
    const second = answer("Recente");
    sessionView("s1").value = {
      events: [first, second],
      text: "",
      thinking: "In corso",
      state: "running",
      synced: true,
    };
    const route = state.reasoningRoute;
    if (!route) throw new Error("no route");
    route.seq = first.seq;
    render(<ReasoningWindow />);
    expect(screen.getByTestId("reasoning-body").textContent?.trim()).toBe("Vecchio");
    fireEvent.click(screen.getByTestId("reasoning-follow-live"));
    expect(screen.getByTestId("reasoning-body").textContent?.trim()).toBe("In corso");
    expect(screen.queryByTestId("reasoning-follow-live")).toBeNull();
    route.seq = null;
  });
});
