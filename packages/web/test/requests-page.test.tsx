// @vitest-environment jsdom
// 3.5.3 (collaudo della 3.5.1, punto 9c): beside «Don't ask me anything» the page says that the
// truly dangerous requests always reach the person, in both choices and both languages.
import { DEFAULT_REQUEST_SETTINGS } from "@redgiant/protocol";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dictionaries, lang } from "../src/i18n.js";

const saved: unknown[] = [];
const fakeApi = new Proxy(
  {},
  {
    get: (_t, name: string) => {
      if (name === "then") return undefined;
      if (name === "setRequestSettings")
        return (x: unknown) => (saved.push(x), Promise.resolve({ id: "chg" }));
      return () =>
        Promise.resolve(
          name === "requestSettings"
            ? {
                settings: DEFAULT_REQUEST_SETTINGS,
                defaults: DEFAULT_REQUEST_SETTINGS,
                defaultModel: null,
                critical: [],
              }
            : [],
        );
    },
  },
);
vi.mock("../src/state.js", async (orig) => ({
  ...(await orig<typeof import("../src/state.js")>()),
  getApi: () => fakeApi,
}));

const { RequestsPage } = await import("../src/components/RequestsPage.js");

afterEach(cleanup);

describe("Settings › Requests to you (3.5.3)", () => {
  it("says beside the choice that the truly dangerous requests always reach the person", async () => {
    lang.value = "it";
    const r = render(<RequestsPage />);
    const line =
      /le richieste davvero pericolose arrivano sempre a te, ovunque: cancellazioni definitive, dischi e database, e \(se non li hai spenti qui sotto\) segreti che escono, pagamenti veri e le protezioni di Rasgeth/;
    await waitFor(() => expect(r.getByText(line)).toBeTruthy());
    fireEvent.click(r.getByText("Non chiedermi niente"));
    expect(r.getByText(line)).toBeTruthy();
    expect(dictionaries.en.rqAlwaysYou).toMatch(
      /always reach you, everywhere: deletions for good, disks and databases/,
    );
  });

  it("offers the three switches the person chooses, on by default, and saves a change (2026-12-03)", async () => {
    lang.value = "it";
    const r = render(<RequestsPage />);
    await waitFor(() => expect(r.getByText("Pagamenti veri")).toBeTruthy());
    const switches = r.getAllByRole("switch");
    const pay = r.getByLabelText("Pagamenti veri");
    expect(pay.getAttribute("aria-checked")).toBe("true");
    expect(r.getByLabelText("Chiavi e password che escono").getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(r.getByLabelText("Spegnere le protezioni").getAttribute("aria-checked")).toBe("true");
    expect(switches.length).toBeGreaterThanOrEqual(3);
    fireEvent.click(pay);
    fireEvent.click(r.getByText("Salva"));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect((saved[0] as { criticalAsk: unknown }).criticalAsk).toEqual({
      payments: false,
      secrets: true,
      protections: true,
    });
  });
});
