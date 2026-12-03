// @vitest-environment jsdom
// 2026-12-03: an agent's own exception (its Tools tab): may pay without asking, with a cap for one
// payment and for a day, may send keys, may change the protections. Saved in the person's settings.
import { DEFAULT_REQUEST_SETTINGS } from "@redgiant/protocol";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lang } from "../src/i18n.js";

const saved: { agentExceptions: Record<string, unknown> }[] = [];
const fakeApi = {
  requestSettings: () => Promise.resolve({ settings: DEFAULT_REQUEST_SETTINGS }),
  setRequestSettings: (s: { agentExceptions: Record<string, unknown> }) => {
    saved.push(s);
    return Promise.resolve({ id: "c" });
  },
};
vi.mock("../src/state.js", async (orig) => ({
  ...(await orig<typeof import("../src/state.js")>()),
  getApi: () => fakeApi,
  attempt: (f: () => Promise<unknown>) => f(),
}));

const { AgentPermissionRule } = await import("../src/components/AgentTools.js");

afterEach(() => {
  cleanup();
  saved.length = 0;
});

const agent = { id: "trader", name: "Trader" } as never;

describe("an agent's exception (2026-12-03)", () => {
  it("may pay, with caps, and switching it off leaves nothing behind", async () => {
    lang.value = "it";
    const r = render(<AgentPermissionRule agent={agent} />);
    await waitFor(() => expect(r.getByText("Può fare senza chiedere")).toBeTruthy());
    fireEvent.click(r.getByLabelText("Può pagare senza chiedermi"));
    expect(saved.at(-1)?.agentExceptions).toEqual({ trader: { payments: { allow: true } } });
    const perDay = r.getByLabelText("Al massimo in un giorno");
    (perDay as HTMLInputElement).value = "500";
    fireEvent.change(perDay);
    expect(saved.at(-1)?.agentExceptions).toEqual({
      trader: { payments: { allow: true, perDay: 500 } },
    });
    const perOp = r.getByLabelText("Al massimo per un pagamento");
    (perOp as HTMLInputElement).value = "20,5";
    fireEvent.change(perOp);
    expect(saved.at(-1)?.agentExceptions).toEqual({
      trader: { payments: { allow: true, perDay: 500, perOperation: 20.5 } },
    });
    fireEvent.click(r.getByLabelText("Può pagare senza chiedermi"));
    expect(saved.at(-1)?.agentExceptions).toEqual({});
  });

  it("keys and protections are their own switches, in English too", async () => {
    lang.value = "en";
    const r = render(<AgentPermissionRule agent={agent} />);
    await waitFor(() => expect(r.getByText("May do without asking")).toBeTruthy());
    fireEvent.click(r.getByLabelText("May send keys and passwords without asking"));
    expect(saved.at(-1)?.agentExceptions).toEqual({ trader: { secrets: true } });
    fireEvent.click(r.getByLabelText(/May change .* protections without asking/));
    expect(saved.at(-1)?.agentExceptions).toEqual({
      trader: { secrets: true, protections: true },
    });
  });
});
