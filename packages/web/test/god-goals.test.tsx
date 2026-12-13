// @vitest-environment jsdom
// God's goals, «Fallo tu» and «Sposta in…» in the page (p3.17.1, P.9-P.11): the goals in «Oggi» with
// their bars, add, edit, link and close; what God is doing at a tap; the folder picker of a mail.
import type { GodAdvice, GodGoalView, GodToday } from "@redgiant/protocol";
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

const goal = (o: Partial<GodGoalView> = {}): GodGoalView => ({
  id: "goal_1",
  title: "Finire il sito",
  dueAt: "2026-12-31T22:59:00.000Z",
  rhythm: { kind: "weekly", day: 5 },
  rhythmLabel: "ogni venerdì",
  nextCheckinAt: "2026-12-18T09:00:00.000Z",
  missed: 0,
  links: { topics: [{ id: "t1", label: "Il sito" }], projects: [], tasks: [] },
  progress: {
    percent: 40,
    closed: 2,
    open: 3,
    state: "moving",
    quietDays: 1,
    daysLeft: 18,
    overdue: false,
  },
  ...o,
});
const advice = (o: Partial<GodAdvice> = {}): GodAdvice => ({
  id: "adv_1",
  at: "2026-12-14T09:00:00.000Z",
  kind: "change",
  title: "Preventivo fermo",
  text: "Il preventivo Rossi aspetta.",
  actions: [
    { kind: "open_topic", label: "Parliamone", target: "" },
    { kind: "do_it", label: "Fallo tu", target: "" },
    { kind: "dismiss", label: "Non ora", target: "" },
  ],
  subject: "topic:t1",
  status: "open",
  delivered: ["page"],
  ...o,
});
let current: GodToday;
const today = (o: Partial<GodToday> = {}): GodToday => ({
  summary: null,
  advices: [],
  reminders: [],
  goals: [],
  doing: [],
  ...o,
});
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
  current = today({ goals: [goal()] });
  fake.impl = { godToday: () => current };
  state.godToday.value = null;
  asking.value = [];
});
afterEach(cleanup);

describe("the goals in «Oggi»", () => {
  it("lists them with a drawn bar read from the work, the due day and the rhythm", async () => {
    const r = render(<GodTodayView />);
    await waitFor(() => r.getByText("Finire il sito"));
    const bar = r.getByRole("progressbar", { name: "Avanzamento di «Finire il sito»" });
    expect(bar.getAttribute("aria-valuenow")).toBe("40");
    expect(r.getByText(/40% · si muove · entro il .* · ogni venerdì/)).toBeTruthy();
    expect(r.getByText("Il sito")).toBeTruthy();
    // No native checkbox, radio or select anywhere in it.
    expect(r.container.querySelector("input[type=checkbox], input[type=radio], select")).toBeNull();
  });

  it("a goal with nothing to count has a bar with no number, and an overdue one says so", async () => {
    current = today({
      goals: [
        goal({
          progress: {
            percent: null,
            closed: 0,
            open: 0,
            state: "unlinked",
            quietDays: null,
            daysLeft: -3,
            overdue: true,
          },
        }),
      ],
    });
    const r = render(<GodTodayView />);
    await waitFor(() => r.getByText("Finire il sito"));
    expect(r.getByRole("progressbar").getAttribute("aria-valuenow")).toBeNull();
    expect(r.getByText(/nessun lavoro collegato · era per il/)).toBeTruthy();
  });

  it("adds one from words: the title, the due day and the rhythm", async () => {
    fake.impl.addGodGoal = () => ({ id: "goal_2" });
    const r = render(<GodTodayView />);
    await waitFor(() => r.getByText("Finire il sito"));
    const form = r.container.querySelectorAll(".god-rem-add")[0] as HTMLElement;
    const inputs = form.querySelectorAll("input");
    fireEvent.input(inputs[0] as Element, { target: { value: "Imparare il piano" } });
    fireEvent.input(inputs[1] as Element, { target: { value: "entro fine mese" } });
    fireEvent.input(inputs[2] as Element, { target: { value: "ogni venerdì" } });
    fireEvent.click(form.querySelector("button[type=submit]") as Element);
    await waitFor(() =>
      expect(calls("addGodGoal")).toEqual([
        [{ title: "Imparare il piano", due: "entro fine mese", checkin: "ogni venerdì" }],
      ]),
    );
  });

  it("says why when the server did not understand the words", async () => {
    fake.impl.addGodGoal = () => {
      throw new Error("which day of the week?");
    };
    const r = render(<GodTodayView />);
    await waitFor(() => r.getByText("Finire il sito"));
    const form = r.container.querySelectorAll(".god-rem-add")[0] as HTMLElement;
    const inputs = form.querySelectorAll("input");
    fireEvent.input(inputs[0] as Element, { target: { value: "X" } });
    fireEvent.input(inputs[2] as Element, { target: { value: "ogni settimana" } });
    fireEvent.click(form.querySelector("button[type=submit]") as Element);
    await waitFor(() => r.getByText("Non ci sono riuscito: which day of the week?"));
  });

  it("edits the words, takes a link away, links a topic, and closes it only after our window", async () => {
    fake.impl.editGodGoal = () => ({ ok: true });
    fake.impl.closeGodGoal = () => ({ ok: true });
    state.topics.value = [
      { id: "t2", title: "Altro argomento" } as unknown as (typeof state.topics.value)[number],
    ];
    const r = render(<GodTodayView />);
    await waitFor(() => r.getByText("Finire il sito"));
    fireEvent.click(r.getByRole("button", { name: "Scollega Il sito" }));
    await waitFor(() =>
      expect(calls("editGodGoal")).toEqual([
        ["goal_1", { links: { topics: [], projects: [], tasks: [] } }],
      ]),
    );
    fireEvent.click(r.getByRole("button", { name: "Collega lavoro" }));
    fireEvent.click(r.getByText("Altro argomento"));
    await waitFor(() =>
      expect(calls("editGodGoal").at(-1)).toEqual([
        "goal_1",
        { links: { topics: ["t1", "t2"], projects: [], tasks: [] } },
      ]),
    );
    fireEvent.click(r.getByRole("button", { name: "Cambia l'obiettivo" }));
    const editForm = r.container.querySelector(".god-goal-edit") as HTMLElement;
    fireEvent.input(editForm.querySelectorAll("input")[1] as Element, {
      target: { value: "entro venerdì" },
    });
    fireEvent.click(r.getByRole("button", { name: "Salva" }));
    await waitFor(() =>
      expect(calls("editGodGoal").at(-1)).toEqual(["goal_1", { due: "entro venerdì" }]),
    );
    const confirm = vi.spyOn(window, "confirm");
    fireEvent.click(r.getByRole("button", { name: "Chiudi l'obiettivo" }));
    await waitFor(() => expect(asking.value).toHaveLength(1));
    expect(calls("closeGodGoal")).toEqual([]);
    reply(true);
    await waitFor(() => expect(calls("closeGodGoal")).toEqual([["goal_1", "done"]]));
    expect(confirm).not.toHaveBeenCalled();
  });

  it("a check-in's buttons are ours: «Vediamo» leads, the others are quiet", async () => {
    current = today({
      advices: [
        advice({
          kind: "goal",
          title: "A che punto siamo: Sito",
          subject: "goal:goal_1",
          actions: [
            { kind: "goal_look", label: "Vediamo", target: "goal_1" },
            { kind: "goal_later", label: "Rimanda", target: "goal_1" },
            { kind: "goal_close", label: "Chiudi l'obiettivo", target: "goal_1" },
            { kind: "do_it", label: "Fallo tu", target: "goal_1" },
          ],
        }),
      ],
    });
    fake.impl.answerAdvice = () => ({ open: null, actedId: null });
    const r = render(<GodTodayView />);
    await waitFor(() => r.getByRole("button", { name: "Vediamo" }));
    expect(r.getByRole("button", { name: "Vediamo" }).className).toBe("primary");
    expect(r.getByRole("button", { name: "Rimanda" }).className).toBe("ghost");
    fireEvent.click(r.getByRole("button", { name: "Rimanda" }));
    await waitFor(() => expect(calls("answerAdvice")).toEqual([["adv_1", 1]]));
  });
});

describe("«Fallo tu»", () => {
  it("the tap asks God to do it; «Oggi» then shows God working with a way to the topic", async () => {
    current = today({ advices: [advice()] });
    fake.impl.answerAdvice = () => {
      current = today({
        doing: [
          {
            adviceId: "adv_1",
            title: "Preventivo fermo",
            topicId: "topic_new",
            startedAt: "2026-12-14T09:00:00.000Z",
            state: "running",
          },
        ],
      });
      return { open: null, actedId: null };
    };
    const r = render(<GodTodayView />);
    await waitFor(() => r.getByRole("button", { name: "Fallo tu" }));
    fireEvent.click(r.getByRole("button", { name: "Fallo tu" }));
    await waitFor(() => expect(calls("answerAdvice")).toEqual([["adv_1", 1]]));
    await waitFor(() => r.getByText("God ci sta lavorando"));
    expect(r.getByRole("button", { name: "Apri l'argomento" })).toBeTruthy();
  });

  it("shows how it ended, short", async () => {
    current = today({
      doing: [
        {
          adviceId: "adv_1",
          title: "Preventivo fermo",
          topicId: "topic_new",
          startedAt: "2026-12-14T09:00:00.000Z",
          endedAt: "2026-12-14T09:05:00.000Z",
          state: "done",
          outcome: "Ho scritto al cliente.",
        },
      ],
    });
    const r = render(<GodTodayView />);
    await waitFor(() => r.getByText("God ha finito"));
    expect(r.getByText("Ho scritto al cliente.")).toBeTruthy();
  });
});

describe("«Sposta in…»", () => {
  const mailAdvice = () =>
    advice({
      title: "Una mail",
      subject: "mail:b:1",
      actions: [
        { kind: "mail_move", label: "Sposta in…", target: "b:1" },
        { kind: "mail_archive", label: "Archivia", target: "b:1" },
      ],
    });
  it("opens our own list of the mailbox's folders, and the pick moves the mail there", async () => {
    current = today({ advices: [mailAdvice()] });
    fake.impl.godMailFolders = () => [
      { path: "Clienti", name: "Clienti" },
      { path: "Archive", name: "Archive" },
    ];
    fake.impl.answerAdvice = () => ({ open: null, actedId: "act_1" });
    const r = render(<GodTodayView />);
    await waitFor(() => r.getByRole("button", { name: "Sposta in…" }));
    fireEvent.click(r.getByRole("button", { name: "Sposta in…" }));
    await waitFor(() => r.getByRole("button", { name: "Clienti" }));
    expect(r.container.querySelector("select")).toBeNull();
    expect(calls("answerAdvice")).toEqual([]);
    fireEvent.click(r.getByRole("button", { name: "Clienti" }));
    await waitFor(() => expect(calls("answerAdvice")).toEqual([["adv_1", 0, "Clienti"]]));
    // The undo is offered, as for the Archive.
    await waitFor(() => r.getByRole("button", { name: "Annulla quello che ha appena fatto God" }));
  });

  it("can be put away without moving anything", async () => {
    current = today({ advices: [mailAdvice()] });
    fake.impl.godMailFolders = () => [{ path: "Clienti", name: "Clienti" }];
    const r = render(<GodTodayView />);
    await waitFor(() => r.getByRole("button", { name: "Sposta in…" }));
    fireEvent.click(r.getByRole("button", { name: "Sposta in…" }));
    await waitFor(() => r.getByRole("button", { name: "Clienti" }));
    fireEvent.click(r.getByRole("button", { name: "Annulla" }));
    await waitFor(() => expect(r.queryByRole("button", { name: "Clienti" })).toBeNull());
    expect(calls("answerAdvice")).toEqual([]);
  });
});
