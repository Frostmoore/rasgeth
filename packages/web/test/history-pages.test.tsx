// @vitest-environment jsdom
// p3.15.15: a big conversation opens from the newest page only. A tail page draws like the end of
// the whole log, older pages join it before, reaching the top asks for the previous one (the view
// stays on what was read), a jump to an old message loads back until it is there, and a picture
// the server left out is fetched when it shows.
import type { Event } from "@redgiant/protocol";
import { act, cleanup, render, screen, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lang } from "../src/i18n.js";

const asked: number[] = [];
let answer: (() => void) | undefined;
vi.mock("../src/state.js", async (orig) => {
  const real = await orig<typeof import("../src/state.js")>();
  return {
    ...real,
    getLive: () => ({ send: () => {} }),
    getApi: () =>
      new Proxy(
        {
          sessionImage: () => Promise.resolve(new Blob(["x"], { type: "image/png" })),
          sessionEvent: (_id: string, seq: number) =>
            Promise.resolve({
              seq,
              type: "tool.result",
              payload: { callId: "c", ok: true, output: "WHOLE" },
            }),
        },
        { get: (t, k) => (t as never)[k] ?? (() => Promise.resolve([])) },
      ) as never,
    loadOlder: (id: string) => {
      asked.push(real.sessionView(id).value.events[0]?.seq ?? -1);
      return new Promise<void>((ok) => {
        answer = ok;
      });
    },
  };
});

const state = await import("../src/state.js");
const { Chat } = await import("../src/components/Chat.js");
const { Images, ImageSession } = await import("../src/components/Images.js");
const { agents, applyMessage, buildItems, sessionView } = state;

let n = 0;
const ev = (type: string, payload: unknown, seq = ++n) =>
  ({ seq, type, payload, ts: "2026-12-11T10:00:00.000Z", sessionId: "s1" }) as unknown as Event;
const metrics = {
  startedAt: "2026-12-11T10:00:00.000Z",
  inputTokens: 1,
  cachedReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 1,
  contextUsed: 1,
  contextWindow: 1000,
  source: "server",
};
const turn = (i: number): Event[] => [
  ev("message.user", { text: `question ${i}` }),
  ev("message.assistant", {
    parts: [{ type: "text", text: `a ${i}` }],
    stopReason: "tool_use",
    provider: "f",
    model: "m",
    metrics,
    costUsd: 0,
  }),
  ev("tool.call", { callId: `c${i}`, tool: "list_files", input: {} }),
  ev("tool.result", { callId: `c${i}`, ok: true, output: "ok" }),
  ev("message.assistant", {
    parts: [{ type: "text", text: `answer ${i}` }],
    stopReason: "end_turn",
    provider: "f",
    model: "m",
    metrics,
    costUsd: 0,
  }),
];

beforeEach(() => {
  lang.value = "it";
  n = 0;
  asked.length = 0;
  answer = undefined;
  agents.value = [{ id: "a1", name: "Alfa", kind: "orchestrator" }] as never;
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => cleanup());

describe("a tail page", () => {
  it("draws as the end of the whole log, with no tool result left without its call", () => {
    const log = Array.from({ length: 20 }, (_, i) => turn(i)).flat();
    const tail = log.slice(50);
    expect(tail[0]?.type).toBe("message.user");
    const whole = buildItems(log);
    const part = buildItems(tail);
    expect(part.map((i) => i.key)).toEqual(
      whole.slice(whole.length - part.length).map((i) => i.key),
    );
    for (const i of part) if (i.kind === "tool") expect(i.result).toBeDefined();
  });
});

describe("pages in the view", () => {
  const view = () => sessionView("s1");
  const reset = () => {
    view().value = { events: [], text: "", thinking: "", state: "idle", synced: false };
  };

  it("remembers there is more, merges an older page before, and says when it ends", () => {
    reset();
    const log = Array.from({ length: 6 }, (_, i) => turn(i)).flat();
    applyMessage({
      type: "session.history",
      sessionId: "s1",
      events: log.slice(15),
      lastSeq: 30,
      incremental: false,
      hasMore: true,
    });
    expect(view().value.more).toBe(true);
    applyMessage({
      type: "session.history",
      sessionId: "s1",
      lastSeq: 0,
      incremental: true,
      beforeSeq: 16,
      events: log.slice(5, 15),
      hasMore: true,
    });
    expect(view().value.events.map((e) => e.seq)).toEqual(log.slice(5).map((e) => e.seq));
    expect(view().value.more).toBe(true);
    applyMessage({
      type: "session.history",
      sessionId: "s1",
      lastSeq: 0,
      incremental: true,
      beforeSeq: 6,
      events: log.slice(0, 5),
      hasMore: false,
    });
    expect(view().value.events).toHaveLength(30);
    expect(view().value.more).toBe(false);
    // A reconnection that adds what came since keeps what it knew.
    applyMessage({
      type: "session.history",
      sessionId: "s1",
      events: [],
      lastSeq: 30,
      incremental: true,
    });
    expect(view().value.more).toBe(false);
  });

  it("asks for the page before the first event and loads back until a message is there", async () => {
    reset();
    const log = Array.from({ length: 6 }, (_, i) => turn(i)).flat();
    const sent: Record<string, unknown>[] = [];
    // The real functions, with a server that answers from `log` in pages of two turns.
    const real = await vi.importActual<typeof import("../src/state.js")>("../src/state.js");
    real.sessionView("s1").value = {
      events: log.slice(20),
      text: "",
      thinking: "",
      state: "idle",
      synced: true,
      more: true,
    };
    const send = (m: unknown) => {
      const q = m as { sessionId: string; beforeSeq: number };
      sent.push(q);
      const upto = log.findIndex((e) => e.seq >= q.beforeSeq);
      const from = Math.max(0, upto - 10);
      queueMicrotask(() =>
        real.applyMessage({
          type: "session.history",
          sessionId: q.sessionId,
          lastSeq: 0,
          incremental: true,
          beforeSeq: q.beforeSeq,
          events: log.slice(from, upto),
          hasMore: from > 0,
        }),
      );
    };
    expect(await real.ensureLoaded("s1", 3, send)).toBe(true);
    expect(sent.map((m) => m.beforeSeq)).toEqual([21, 11]);
    expect(real.sessionView("s1").value.events[0]?.seq).toBe(1);
    expect(real.sessionView("s1").value.more).toBe(false);
    // Nothing older and the seq not there: false, no request.
    expect(await real.ensureLoaded("s1", -5, send)).toBe(false);
    expect(sent).toHaveLength(2);
  });
});

describe("the chat's top", () => {
  const setup = (more: boolean) => {
    const log = Array.from({ length: 4 }, (_, i) => turn(i)).flat();
    sessionView("s1").value = {
      events: log.slice(10),
      text: "",
      thinking: "",
      state: "idle",
      synced: true,
      more,
    };
    return log;
  };

  it("reaching the top asks for the older page and keeps the view where it was", async () => {
    const log = setup(true);
    const { container } = render(<Chat sessionId="s1" agentId="a1" />);
    const scroller = container.querySelector(".chat-scroll") as HTMLElement;
    // An empty scroller asks at once (nothing fills it): that answer comes, nothing older changes.
    expect(asked).toEqual([11]);
    await act(async () => answer?.());
    // A scroller with a height of its own, 300 px of text, the person at the top.
    let height = 300;
    Object.defineProperty(scroller, "scrollHeight", { get: () => height, configurable: true });
    Object.defineProperty(scroller, "clientHeight", { value: 100, configurable: true });
    asked.length = 0;
    // The person was reading at the bottom and scrolls up to the top.
    scroller.scrollTop = 200;
    await act(async () => {
      scroller.dispatchEvent(new window.Event("scroll"));
    });
    expect(asked).toEqual([]);
    scroller.scrollTop = 10;
    await act(async () => {
      scroller.dispatchEvent(new window.Event("scroll"));
    });
    expect(asked).toEqual([11]);
    // «Carico i messaggi precedenti…» while it loads.
    await act(async () => {
      sessionView("s1").value = { ...sessionView("s1").value, loadingOlder: true };
    });
    expect(screen.getByText("Carico i messaggi precedenti…")).toBeTruthy();
    // The page came: 200 px more above, the view moves down by as much.
    await act(async () => {
      height = 500;
      sessionView("s1").value = {
        ...sessionView("s1").value,
        events: log,
        more: false,
        loadingOlder: false,
      };
      answer?.();
    });
    expect(scroller.scrollTop).toBe(210);
    expect(screen.queryByText("Carico i messaggi precedenti…")).toBe(null);
  });

  it("does not ask when there is nothing older", async () => {
    setup(false);
    const { container } = render(<Chat sessionId="s1" agentId="a1" />);
    const scroller = container.querySelector(".chat-scroll") as HTMLElement;
    asked.length = 0;
    scroller.scrollTop = 0;
    await act(async () => {
      scroller.dispatchEvent(new window.Event("scroll"));
    });
    expect(asked).toEqual([]);
  });
});

describe("a picture left out of the history", () => {
  it("is fetched from its conversation when drawn", async () => {
    URL.createObjectURL = vi.fn(() => "blob:picture");
    const { container } = render(
      <ImageSession.Provider value="s1">
        <Images
          images={[{ type: "image", mediaType: "image/png", data: "", ref: "7/0", bytes: 9 }]}
        />
      </ImageSession.Provider>,
    );
    await waitFor(() =>
      expect(container.querySelector("img")?.getAttribute("src")).toBe("blob:picture"),
    );
  });
});

describe("«Mostra tutto» (cut fields)", () => {
  it("marks the items whose events were cut, and reads them whole on demand", async () => {
    const cutEvents = [
      ev("message.user", { text: "go", truncated: true }, 1),
      ev("tool.call", { callId: "c", tool: "bash", input: { command: "x" }, truncated: true }, 2),
      ev("tool.result", { callId: "c", ok: true, output: "cut…", truncated: true }, 3),
    ];
    const items = buildItems(cutEvents);
    expect(items.map((i) => (i as { cut?: number[] }).cut)).toEqual([[1], [2, 3]]);
    sessionView("s1").value = {
      events: cutEvents,
      text: "",
      thinking: "",
      state: "idle",
      synced: true,
    };
    await state.expandCut("s1", [3], (seq) =>
      Promise.resolve(ev("tool.result", { callId: "c", ok: true, output: "WHOLE" }, seq)),
    );
    const out = sessionView("s1").value.events.find((e) => e.seq === 3);
    expect((out?.payload as { output?: string } | undefined)?.output).toBe("WHOLE");
    expect(sessionView("s1").value.events).toHaveLength(3);
  });
});
