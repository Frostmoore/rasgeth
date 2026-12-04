// @vitest-environment jsdom
// The simple interface's box and Satellite's list (2026-12-05): the hint lines up with the buttons,
// a microphone dictates into the box (never sends), «Archiviate» opens the older chats with a
// search (title and content), and the side the person chose (God or Satellite) is remembered.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { lang } from "../src/i18n.js";

const { fake, sent } = vi.hoisted(() => ({
  fake: {
    impl: {} as Record<string, (...a: never[]) => unknown>,
    calls: [] as [string, unknown[]][],
  },
  sent: [] as Record<string, unknown>[],
}));
vi.mock("../src/api.js", async (orig) => {
  const real = await orig<typeof import("../src/api.js")>();
  class Api {
    constructor() {
      // biome-ignore lint/correctness/noConstructorReturn: a stand-in for the whole API
      return new Proxy(
        {},
        {
          get:
            (_t, name: string) =>
            (...args: unknown[]) => {
              fake.calls.push([name, args]);
              const f = fake.impl[name] as ((...a: unknown[]) => unknown) | undefined;
              return Promise.resolve(f ? f(...args) : []);
            },
        },
      );
    }
  }
  class Live {
    send(m: Record<string, unknown>) {
      sent.push(m);
    }
    close() {}
  }
  return { ...real, Api, Live };
});
const state = await import("../src/state.js");
const { SimpleApp } = await import("../src/components/Simple.js");

type Row = import("../src/state.js").SessionRow;
const row = (id: string, day: number, o: Partial<Row> = {}) =>
  ({
    id,
    agentId: "chat",
    projectId: null,
    createdAt: new Date(Date.UTC(2026, 10, day, 10)).toISOString(),
    lastAt: null,
    title: `Chat ${id}`,
    pinned: false,
    archived: false,
    running: false,
    ...o,
  }) as Row;

/** A recorder that gives one chunk when stopped, and a microphone that is always allowed. */
class FakeRecorder {
  mimeType = "audio/webm";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start() {}
  stop() {
    this.ondataavailable?.({ data: new Blob(["voice"]) });
    this.onstop?.();
  }
}

beforeAll(async () => {
  fake.impl.setup = () => ({ config: { completed: true, ui: "simple" } });
  await state.signIn("token").catch(() => {});
});

beforeEach(() => {
  lang.value = "it";
  localStorage.clear();
  sent.length = 0;
  fake.calls.length = 0;
  fake.impl.topics = () => ({ topics: [], archived: 0 });
  state.topics.value = [];
  state.topicsLoaded.value = true;
  state.chatAgentId.value = "chat";
  state.simpleScreen.value = { kind: "today" };
  state.stageFront.value = "chat";
  state.platformInfo.value = null;
  // Newest first: c8 .. c1 (c8 the newest); the five latest are c8..c4.
  state.sessionRows.value = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => row(`c${n}`, 10 + n));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the box lines up", () => {
  it("one line is as tall as the buttons with the text in the middle; more lines grow, buttons stay at the bottom", () => {
    const css = readFileSync(join(__dirname, "../src/styles.css"), "utf8");
    const block = (sel: string) =>
      new RegExp(`^${sel.replace(/[.]/g, "\\.")} \\{([^}]*)\\}`, "m").exec(css)?.[1] ?? "";
    const area = block(".smp-ask textarea");
    expect(area).toContain("min-height: var(--smp-h)");
    expect(area).toMatch(/padding: calc\(\(var\(--smp-h\) - 1\.45em\) \/ 2\) 0/);
    expect(area).toContain("line-height: 1.45");
    expect(block(".smp-ask-row")).toContain("align-items: flex-end");
    for (const sel of [".smp-attach", ".smp-mic", ".smp-send"])
      expect(block(sel)).toContain("var(--smp-h");
  });
});

describe("the microphone", () => {
  beforeEach(() => {
    state.platformInfo.value = { voice: true } as never;
    vi.stubGlobal("MediaRecorder", FakeRecorder);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: async () => ({ getTracks: () => [] }) },
    });
    fake.impl.transcribe = () => "ciao dettato";
  });

  it("records, then the transcript is in the box and nothing is sent", async () => {
    const r = render(<SimpleApp />);
    const mic = r.getByRole("button", { name: "Detta" });
    fireEvent.click(mic);
    await waitFor(() => expect(r.getByRole("button", { name: "Smetti di dettare" })).toBeTruthy());
    expect(r.container.querySelector(".smp-mic.recording")).not.toBeNull();
    fireEvent.click(r.getByRole("button", { name: "Smetti di dettare" }));
    const box = r.getByPlaceholderText("Scrivi a Satellite...") as HTMLTextAreaElement;
    await waitFor(() => expect(box.value).toBe("ciao dettato"));
    expect(fake.calls.some(([n]) => n === "startSession")).toBe(false);
    expect(sent).toEqual([]);
    // Dictating again adds to what is there.
    fireEvent.click(r.getByRole("button", { name: "Detta" }));
    await waitFor(() => r.getByRole("button", { name: "Smetti di dettare" }));
    fireEvent.click(r.getByRole("button", { name: "Smetti di dettare" }));
    await waitFor(() => expect(box.value).toBe("ciao dettato ciao dettato"));
  });

  it("is hidden where the full composer hides it (no transcription, no speech recognition)", () => {
    state.platformInfo.value = { voice: false } as never;
    const r = render(<SimpleApp />);
    expect(r.queryByRole("button", { name: "Detta" })).toBeNull();
  });
});

describe("«Archiviate»", () => {
  it("opens the older chats, newest first, and a search finds by title and by content", async () => {
    const r = render(<SimpleApp />);
    // The recent list keeps the latest five.
    expect(r.queryByText("Chat c3")).toBeNull();
    fireEvent.click(r.getByRole("button", { name: "Archiviate" }));
    expect(state.simpleScreen.value).toEqual({ kind: "chatArchive" });
    const rows = () =>
      [...r.container.querySelectorAll(".smp-archived b")].map((b) => b.textContent);
    expect(rows()).toEqual(["Chat c3", "Chat c2", "Chat c1"]);
    // By title: all the Chat's conversations are searched, not only the older ones.
    const search = r.getByPlaceholderText("Cerca nelle tue chiacchierate");
    fireEvent.input(search, { target: { value: "c7" } });
    await waitFor(() => expect(rows()).toEqual(["Chat c7"]));
    // By content: the server's conversation search says which ones.
    fake.impl.searchConversations = () => [
      { sessionId: "c2", agentId: "chat" },
      { sessionId: "other", agentId: "x" },
    ];
    fireEvent.input(search, { target: { value: "formaggio" } });
    await waitFor(() => expect(rows()).toEqual(["Chat c2"]));
    fireEvent.input(search, { target: { value: "zzz" } });
    fake.impl.searchConversations = () => [];
    await waitFor(() => r.getByText("Niente con queste parole."));
    // Opening one opens it as the recent ones do.
    fireEvent.input(search, { target: { value: "c1" } });
    await waitFor(() => expect(rows()).toEqual(["Chat c1"]));
    fireEvent.click(r.getByText("Chat c1"));
    expect(state.simpleScreen.value).toMatchObject({ kind: "chat", id: "c1" });
  });

  it("lists the older chats purely: archived ones too, none of the latest five", () => {
    const rows = [
      ...[1, 2, 3, 4, 5, 6].map((n) => row(`c${n}`, 10 + n)),
      row("old", 1, { archived: true }),
      row("mine", 2, { agentId: "other" }),
    ];
    expect(state.archivedChats(rows, "chat").map((x) => x.id)).toEqual(["c1", "old"]);
    expect(state.archivedChats(rows, null)).toEqual([]);
    expect(state.archivedChats(rows, "chat", "OLD").map((x) => x.id)).toEqual(["old"]);
  });
});

describe("God or Satellite is remembered", () => {
  it("writes the side on this device and reopens on it", async () => {
    state.stageFront.value = "god";
    await waitFor(() => expect(localStorage.getItem(state.SIDE_KEY)).toBe("god"));
    state.stageFront.value = "chat";
    await waitFor(() => expect(localStorage.getItem(state.SIDE_KEY)).toBe("chat"));
    vi.resetModules();
    const again = await import("../src/state.js");
    expect(again.stageFront.value).toBe("chat");
    localStorage.setItem(state.SIDE_KEY, "god");
    vi.resetModules();
    expect((await import("../src/state.js")).stageFront.value).toBe("god");
    localStorage.removeItem(state.SIDE_KEY);
    vi.resetModules();
    expect((await import("../src/state.js")).stageFront.value).toBe("god");
  });
});
