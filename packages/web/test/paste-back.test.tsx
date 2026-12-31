// @vitest-environment jsdom
// 3.20.10: the step after a loopback sign-in. The person pastes the address the browser landed
// on; it goes to the server, a refusal is shown in words, and nothing uses a native control.
import { cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lang } from "../src/i18n.js";

const finish = vi.fn();
const fakeApi = { mcpFinish: (...a: unknown[]) => finish(...a) };
vi.mock("../src/state.js", async (orig) => ({
  ...(await orig<typeof import("../src/state.js")>()),
  getApi: () => fakeApi,
}));

const { PasteBack } = await import("../src/components/Extensions.js");

beforeEach(() => {
  lang.value = "it";
  finish.mockReset();
});
afterEach(() => cleanup());

const back = "http://localhost:7600/api/extensions/oauth/callback?code=c1&state=s1";

describe("the pasted address after a loopback sign-in", () => {
  it("explains the step, keeps the button off while empty and sends the address", async () => {
    finish.mockResolvedValue({ connected: true, name: "canva", tools: 42 });
    const done = vi.fn();
    const r = render(<PasteBack name="canva" onDone={done} onClose={() => {}} />);
    expect(r.container.textContent).toContain("una pagina che non si carica");
    const btn = r.getByText("Concludi") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(r.container.querySelector('input[type="checkbox"], input[type="radio"]')).toBeNull();
    fireEvent.input(r.container.querySelector("input") as HTMLInputElement, {
      target: { value: `  ${back}  ` },
    });
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(finish).toHaveBeenCalledWith("canva", back);
  });

  it("shows the server's words when the address is not valid and stays open", async () => {
    finish.mockRejectedValue(new Error("Questo collegamento è scaduto: riavvia il collegamento."));
    const done = vi.fn();
    const r = render(<PasteBack name="canva" onDone={done} onClose={() => {}} />);
    fireEvent.input(r.container.querySelector("input") as HTMLInputElement, {
      target: { value: back },
    });
    fireEvent.click(r.getByText("Concludi"));
    await waitFor(() => expect(r.container.textContent).toContain("riavvia il collegamento"));
    expect(done).not.toHaveBeenCalled();
  });
});
