// @vitest-environment jsdom
// A key that stopped working (2026-12-11): the conversation says so and has a button that opens
// Settings at that provider's key; the provider's own card says when it was refused.
import { cleanup, fireEvent, render } from "@testing-library/preact";
import { afterEach, describe, expect, it } from "vitest";
import type { SetupState } from "../src/api.js";
import { NoticeLine } from "../src/components/Chat.js";
import { setLang } from "../src/i18n.js";
import { buildItems, keyFocus, tabs } from "../src/state.js";

afterEach(() => {
  cleanup();
  keyFocus.value = undefined;
  setLang("en");
});

const failed = {
  seq: 1,
  ts: 0,
  ownerId: "me",
  agentId: "a",
  sessionId: "s",
  projectId: null,
  type: "turn.failed",
  payload: { provider: "anthropic", model: "m", why: "key_rejected", detail: "HTTP 401" },
} as never;

describe("the notice", () => {
  it("shows the product words and a button that opens that provider's key in Settings", () => {
    const item = buildItems([failed])[0];
    if (item?.kind !== "notice") throw new Error("not a notice");
    const { getByText, container } = render(<NoticeLine item={item} />);
    expect(container.textContent).toContain("The Anthropic (Claude) key is no longer valid.");
    fireEvent.click(getByText("Renew or remove the key"));
    expect(keyFocus.value).toBe("anthropic");
    expect(tabs.value.some((x) => x.type === "settings")).toBe(true);
  });
  it("speaks Italian", () => {
    setLang("it");
    const item = buildItems([failed])[0];
    if (item?.kind !== "notice") throw new Error("not a notice");
    const { getByText, container } = render(<NoticeLine item={item} />);
    expect(container.textContent).toContain("La chiave di Anthropic (Claude) non è più valida.");
    expect(getByText("Rinnova o rimuovi la chiave")).toBeTruthy();
  });
  it("has no button for an ordinary notice", () => {
    const { container } = render(
      <NoticeLine item={{ kind: "notice", key: "k", tone: "info", text: "x" }} />,
    );
    expect(container.querySelector("button")).toBeNull();
  });
});

describe("the provider's card", () => {
  it("says when the key was refused, only for that provider", async () => {
    const { refusedText } = await import("../src/components/Brain.js");
    const s = {
      keysRefused: [{ provider: "openai", at: Date.UTC(2026, 11, 11, 10, 0) }],
    } as unknown as SetupState;
    expect(refusedText(s, ["openai"])).toContain("Key refused on");
    expect(refusedText(s, ["anthropic"])).toBeUndefined();
    expect(refusedText({} as SetupState, ["openai"])).toBeUndefined();
  });
});
