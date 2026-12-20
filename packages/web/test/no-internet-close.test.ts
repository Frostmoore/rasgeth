// @vitest-environment jsdom
// The «cannot be reached» banner can be closed (p3.18.5): closed for the parts it named, back when another one waits.
import { describe, expect, it } from "vitest";
import { closeNoInternet, noInternetClosed, waitingKey } from "../src/state.js";

describe("closing the «cannot be reached» banner", () => {
  it("stays closed for the same parts, in any order, and comes back for a new one", () => {
    const deepseek = [{ id: "key:deepseek", label: "DeepSeek" }];
    closeNoInternet(waitingKey(deepseek));
    expect(noInternetClosed.value).toBe(waitingKey(deepseek));
    expect(localStorage.getItem("rg.noInternetClosed")).toBe("key:deepseek");
    const two = [{ id: "telegram", label: "Telegram" }, ...deepseek];
    expect(waitingKey(two)).not.toBe(noInternetClosed.value);
    expect(waitingKey([...two].reverse())).toBe(waitingKey(two));
  });
});
