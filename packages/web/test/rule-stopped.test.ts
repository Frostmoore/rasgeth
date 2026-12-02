// @vitest-environment jsdom
// A turn refused by a rule of the person says which rule and why, in the conversation.
import type { Event } from "@redgiant/protocol";
import { describe, expect, it } from "vitest";
import { setLang } from "../src/i18n.js";
import { buildItems } from "../src/state.js";

const stopped = (seq: number) =>
  ({
    seq,
    ts: 0,
    ownerId: "me",
    agentId: "a",
    sessionId: "s",
    projectId: null,
    type: "rule.stopped",
    payload: { ruleName: "Weekly margin: stop", reason: "margin +1 points" },
  }) as unknown as Event;

describe("rule.stopped", () => {
  it("shows an error notice with the rule's name and reason", () => {
    setLang("en");
    const items = buildItems([stopped(3)]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "notice", tone: "error" });
    const text = (items[0] as { text: string }).text;
    expect(text).toContain("Weekly margin: stop");
    expect(text).toContain("margin +1 points");
    setLang("it");
    expect((buildItems([stopped(4)])[0] as { text: string }).text).toContain(
      "Fermato dalla regola",
    );
  });
});
