// @vitest-environment jsdom
// p3.20.7: a board opens reading its own events only, never the whole conversation.
import { cleanup, render, waitFor } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";

const calls: [string, unknown[]][] = [];
const fakeApi = new Proxy(
  {},
  {
    get: (_t, name: string) => {
      if (name === "then") return undefined;
      return (...args: unknown[]) => {
        calls.push([name, args]);
        if (name === "boardEvents") return Promise.resolve([]);
        if (name === "boardLink") return Promise.resolve({ base: "/preview/x/" });
        return Promise.resolve([]);
      };
    },
  },
);
vi.mock("../src/state.js", async (orig) => ({
  ...(await orig<typeof import("../src/state.js")>()),
  getApi: () => fakeApi,
}));

const { Variants } = await import("../src/components/Variants.js");

afterEach(() => {
  cleanup();
  calls.length = 0;
});

describe("the board's load", () => {
  it("reads the board route and never the whole conversation", async () => {
    render(<Variants sessionId="s1" proposalId="0123456789ab" />);
    await waitFor(() => expect(calls.some(([n]) => n === "boardEvents")).toBe(true));
    expect(calls.find(([n]) => n === "boardEvents")?.[1]).toEqual(["s1", "0123456789ab"]);
    expect(calls.filter(([n]) => n === "events")).toHaveLength(0);
  });
});

describe("an MCP server connected while the conversation is open (p3.20.7)", () => {
  it("says so once in the chat, and says nothing for other tools switched on", async () => {
    const { buildItems } = await import("../src/state.js");
    const ev = (seq: number, payload: unknown) =>
      ({
        seq,
        type: "session.tools_added",
        sessionId: "s1",
        ts: "2026-12-26T10:00:00Z",
        payload,
      }) as never;
    const items = buildItems([
      ev(1, { tools: ["mcp__canva__x"], entry: "canva", why: "w", scope: "session", by: "mcp" }),
      ev(2, { tools: ["ssh_list"], entry: "machines", why: "w", scope: "session", by: "agent" }),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "notice", tone: "info" });
    expect((items[0] as { text: string }).text).toContain("canva");
  });
});
