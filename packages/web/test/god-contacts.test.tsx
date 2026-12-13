// @vitest-environment jsdom
// God's reminders and reply hours in the page (p3.17.0, P.6): the list in «Oggi»
// with add, edit, delete and «Done»; «Ti scrivo verso le 9:40» with its switch
import type { GodHoursView, GodReminderView, GodToday } from "@redgiant/protocol";
import { DEFAULT_GOD_SETTINGS } from "@redgiant/protocol";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { fake } = vi.hoisted(() => ({
  fake: {
    impl: {} as Record<string, (...a: never[]) => unknown>,
    calls: [] as [string, unknown[]][],
  },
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
    send() {}
    close() {}
  }
  return { ...real, Api, Live };
});
const { lang } = await import("../src/i18n.js");
const state = await import("../src/state.js");
const { GodPage, GodTodayView } = await import("../src/components/GodPage.js");
const { asking } = await import("../src/components/dialogs.js");

const rem = (o: Partial<GodReminderView> = {}): GodReminderView => ({
  id: "rem_1",
  text: "Chiama Anna",
  dueAt: "2026-12-17T09:00:00.000Z",
  explicitTime: true,
  state: "waiting",
  ...o,
});
let reminders: GodReminderView[];
const today = (): GodToday => ({ summary: null, advices: [], reminders });
/** The person's answer to the window on top. */
const reply = (v: unknown) =>
  (asking.value[0] as unknown as { done: (v: unknown) => void }).done(v);
const calls = (name: string) => fake.calls.filter(([n]) => n === name).map(([, a]) => a);

beforeAll(async () => {
  fake.impl.setup = () => ({ config: { completed: true, ui: "simple" } });
  await state.signIn("token").catch(() => {});
});
beforeEach(() => {
  lang.value = "it";
  fake.calls.length = 0;
  reminders = [rem()];
  fake.impl = {
    godToday: () => today(),
    godRound: () => DEFAULT_GOD_SETTINGS,
    godStats: () => ({
      contactsToday: 0,
      maxPerDay: 3,
      accepted: 0,
      dismissed: 0,
      ignored: 0,
      spendTodayUsd: 0,
      spendMonthUsd: 0,
      dailyCapUsd: 0.2,
      model: null,
    }),
    models: () => [],
    godHours: (): GodHoursView => ({
      follow: true,
      chosen: "09:00",
      effective: "09:40",
      median: "09:40",
      answers: 8,
    }),
  };
  state.godToday.value = null;
  state.godSettings.value = null;
  asking.value = [];
});
afterEach(cleanup);

describe("the reminders in «Oggi»", () => {
  it("lists them, with their time, and adds one from words", async () => {
    fake.impl.addGodReminder = () => ({ id: "rem_2" });
    const r = render(<GodTodayView />);
    await waitFor(() => r.getByText("Chiama Anna"));
    expect(r.getByText("I tuoi promemoria")).toBeTruthy();
    fireEvent.input(r.getByLabelText("Cosa ricordarti"), { target: { value: "Ordina i fiori" } });
    fireEvent.input(r.getByLabelText("Quando (per esempio domani alle 10)"), {
      target: { value: "domani alle 10" },
    });
    fireEvent.click(r.getByRole("button", { name: "Aggiungi" }));
    await waitFor(() =>
      expect(calls("addGodReminder")).toEqual([["Ordina i fiori", "domani alle 10"]]),
    );
  });

  it("says what was not understood when the server refuses the time", async () => {
    fake.impl.addGodReminder = () => {
      throw new Error("at 3: morning or afternoon?");
    };
    const r = render(<GodTodayView />);
    await waitFor(() => r.getByText("Chiama Anna"));
    fireEvent.input(r.getByLabelText("Cosa ricordarti"), { target: { value: "X" } });
    fireEvent.input(r.getByLabelText("Quando (per esempio domani alle 10)"), {
      target: { value: "alle 3" },
    });
    fireEvent.click(r.getByRole("button", { name: "Aggiungi" }));
    await waitFor(() =>
      expect(r.getByRole("alert").textContent).toContain("at 3: morning or afternoon?"),
    );
  });

  it("deletes after a window of ours, never the browser's", async () => {
    fake.impl.deleteGodReminder = () => ({ ok: true });
    const confirm = vi.spyOn(window, "confirm");
    const r = render(<GodTodayView />);
    await waitFor(() => r.getByText("Chiama Anna"));
    fireEvent.click(r.getByRole("button", { name: "Elimina" }));
    await waitFor(() => expect(asking.value).toHaveLength(1));
    expect(asking.value[0]).toMatchObject({
      kind: "confirm",
      title: "Eliminare questo promemoria?",
    });
    reply(true);
    await waitFor(() => expect(calls("deleteGodReminder")).toEqual([["rem_1"]]));
    expect(confirm).not.toHaveBeenCalled();
  });

  it("edits the words and the time in our windows; the time only when one is written", async () => {
    fake.impl.editGodReminder = () => ({ ok: true });
    const r = render(<GodTodayView />);
    await waitFor(() => r.getByText("Chiama Anna"));
    fireEvent.click(r.getByRole("button", { name: "Cambia il promemoria" }));
    await waitFor(() => expect(asking.value).toHaveLength(1));
    reply("Chiama Anna e Luca");
    await waitFor(() => expect(asking.value).toHaveLength(2));
    expect(asking.value[1]?.title).toContain("Nuova ora");
    // The second window starts empty: leaving it so keeps the time.
    expect((asking.value[1] as { value: string }).value).toBe("");
    (asking.value[1] as unknown as { done: (v: unknown) => void }).done("");
    await waitFor(() =>
      expect(calls("editGodReminder")).toEqual([["rem_1", { text: "Chiama Anna e Luca" }]]),
    );
  });

  it("a reminder that came waits for «Fatto»", async () => {
    reminders = [rem({ state: "fired" })];
    fake.impl.doneGodReminder = () => ({ ok: true });
    const r = render(<GodTodayView />);
    await waitFor(() => r.getByText("Chiama Anna"));
    expect(r.getByText("È arrivato: aspetta «Fatto»")).toBeTruthy();
    fireEvent.click(r.getByRole("button", { name: "Fatto" }));
    await waitFor(() => expect(calls("doneGodReminder")).toEqual([["rem_1"]]));
  });
});

describe("the hour God writes at", () => {
  it("says it, and the switch keeps the exact time", async () => {
    fake.impl.setGodHours = () => ({ ok: true });
    const r = render(<GodPage />);
    await waitFor(() => r.getByText("Ti scrivo verso le 09:40, quando di solito rispondi."));
    fireEvent.click(r.getByRole("switch", { name: "Tieni l'ora esatta" }));
    await waitFor(() => expect(calls("setGodHours")).toEqual([[{ follow: false }]]));
  });

  it("is silent about it until it has learnt something", async () => {
    fake.impl.godHours = () => ({
      follow: true,
      chosen: "09:00",
      effective: "09:00",
      median: null,
      answers: 2,
    });
    const r = render(<GodPage />);
    await waitFor(() => r.getByRole("switch", { name: "Tieni l'ora esatta" }));
    expect(r.queryByText(/Ti scrivo verso/)).toBeNull();
    expect(
      r.getByText("God impara l'ora in cui rispondi dopo cinque risposte (finora 2)."),
    ).toBeTruthy();
  });
});
