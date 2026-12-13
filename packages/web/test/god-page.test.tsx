// @vitest-environment jsdom
// God who follows the day (p3.16.0, P.3/P.4) in the page: «Oggi» with the summary and the advices'
// buttons, the answer that opens the right place (a topic, a request, or only the invitation: a
// topic is made when the person writes), Settings › God with the counter, and the wire message.
import type { GodAdvice, GodSettings, GodStats, GodToday } from "@redgiant/protocol";
import { DEFAULT_GOD_SETTINGS } from "@redgiant/protocol";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/preact";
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
const { GROUPS } = await import("../src/components/Settings.js");

/** The settings the page sent last (the call's first argument). */
const lastSaved = () => {
  const call = fake.calls.filter(([n]) => n === "setGodRound").at(-1);
  return (call ? call[1][0] : undefined) as GodSettings;
};

const advice = (o: Partial<GodAdvice> = {}): GodAdvice => ({
  id: "adv1",
  at: "2026-12-14T09:00:00.000Z",
  kind: "morning",
  title: "Buongiorno",
  text: "Il **preventivo** aspetta te.",
  actions: [
    { kind: "open_topic", label: "Riprendi", target: "t1" },
    { kind: "snooze", label: "Rimanda a domani", target: "" },
    { kind: "dismiss", label: "Non adesso", target: "" },
  ],
  subject: "topic:t1",
  status: "open",
  summary: {
    done: ["Orc: Build"],
    broken: ["Backup"],
    today: ["15:00 Dentista"],
    alone: ["Ho ricordato a Orc di riprendere."],
  },
  delivered: ["page"],
  ...o,
});
const today = (a: GodAdvice[] = [advice()]): GodToday => ({
  summary: a[0] ?? null,
  advices: a,
  reminders: [],
  goals: [],
  doing: [],
});
const stats: GodStats = {
  contactsToday: 1,
  maxPerDay: 3,
  accepted: 2,
  dismissed: 1,
  ignored: 3,
  spendTodayUsd: 0.02,
  spendMonthUsd: 0.31,
  dailyCapUsd: 0.2,
  model: "deepseek/chat",
};

beforeAll(async () => {
  fake.impl.setup = () => ({ config: { completed: true, ui: "simple" } });
  await state.signIn("token").catch(() => {});
});

beforeEach(() => {
  lang.value = "it";
  fake.calls.length = 0;
  fake.impl = {
    godToday: () => today(),
    godRound: () => DEFAULT_GOD_SETTINGS,
    godStats: () => stats,
    models: () => [],
    topics: () => ({ topics: [], archived: 0 }),
  };
  state.godToday.value = null;
  state.godSettings.value = null;
  state.simpleScreen.value = { kind: "today" };
  state.nudgeInvite.value = null;
});
afterEach(cleanup);

describe("«Oggi» of God's advice", () => {
  it("shows the summary and the advice with its buttons, markdown rendered", async () => {
    const r = render(<GodTodayView />);
    await waitFor(() => expect(r.getByText("Buongiorno")).toBeTruthy());
    expect(r.getByText("Orc: Build")).toBeTruthy();
    expect(r.getByText("Backup")).toBeTruthy();
    expect(r.getByText("15:00 Dentista")).toBeTruthy();
    expect(r.getByText("Ho ricordato a Orc di riprendere.")).toBeTruthy();
    expect(r.container.querySelector(".god-advice-text strong")?.textContent).toBe("preventivo");
    expect(
      within(r.container.querySelector(".god-advice") as HTMLElement)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Riprendi", "Rimanda a domani", "Non adesso"]);
  });

  it("says so when there is nothing to tell", async () => {
    fake.impl.godToday = () => ({ summary: null, advices: [] });
    const r = render(<GodTodayView />);
    await waitFor(() => expect(r.getByText("Per ora non ho niente da dirti.")).toBeTruthy());
  });

  it("a button sends its index; a topic opens (simple interface), nothing else is made", async () => {
    fake.impl.answerAdvice = () => ({ open: { kind: "topic", topicId: "t1" }, actedId: null });
    state.uiChoice.value = "simple";
    const r = render(<GodTodayView />);
    await waitFor(() => r.getByText("Riprendi"));
    fireEvent.click(r.getByText("Riprendi"));
    await waitFor(() =>
      expect(state.simpleScreen.value).toMatchObject({ kind: "topic", id: "t1" }),
    );
    expect(fake.calls.find(([n]) => n === "answerAdvice")?.[1]).toEqual(["adv1", 0]);
    expect(fake.calls.some(([n]) => n === "godMessage")).toBe(false);
  });

  it("an invitation (no topic yet) puts the words in «Oggi»'s box and creates nothing", async () => {
    fake.impl.godToday = () =>
      today([
        advice({
          actions: [
            { kind: "open_topic", label: "Parliamone", target: "" },
            { kind: "dismiss", label: "Non adesso", target: "" },
          ],
        }),
      ]);
    fake.impl.answerAdvice = () => ({
      open: { kind: "invite", text: "Il preventivo aspetta te." },
      actedId: null,
    });
    state.uiChoice.value = "simple";
    state.simpleScreen.value = { kind: "settings" };
    const r = render(<GodTodayView />);
    await waitFor(() => r.getByText("Parliamone"));
    fireEvent.click(r.getByText("Parliamone"));
    await waitFor(() => expect(state.nudgeInvite.value).toBe("Il preventivo aspetta te."));
    expect(state.simpleScreen.value).toEqual({ kind: "today" });
    expect(fake.calls.some(([n]) => n === "godMessage")).toBe(false);
  });

  it("a nudge that announces an advice opens «Oggi», not a topic", () => {
    state.uiChoice.value = "simple";
    state.simpleScreen.value = { kind: "settings" };
    state.openNudge({
      id: "advice-adv1",
      kind: "waiting",
      topicId: "t1",
      text: "x",
      at: "",
      adviceId: "adv1",
    });
    expect(state.simpleScreen.value).toEqual({ kind: "today" });
  });

  describe("a personal word from Satellite", () => {
    const personal = (o: Partial<GodAdvice> = {}) =>
      advice({
        kind: "personal",
        from: "satellite",
        title: "Marco",
        text: "La demo per Marco è domani.",
        subject: "personal",
        summary: undefined,
        actions: [
          { kind: "open_topic", label: "Raccontami", target: "" },
          { kind: "dismiss", label: "Non adesso", target: "" },
        ],
        ...o,
      });

    it("the card carries Satellite's name and moon, work cards stay God's", async () => {
      fake.impl.godToday = () => today([personal(), advice({ id: "adv2", summary: undefined })]);
      const r = render(<GodTodayView />);
      await waitFor(() => r.getByText("Marco"));
      const cards = r.container.querySelectorAll(".god-advice");
      expect(cards[0]?.querySelector(".god-from")?.textContent).toBe("Satellite");
      expect(cards[0]?.querySelector(".god-from svg")).toBeTruthy();
      expect(cards[1]?.querySelector(".god-from")).toBeNull();
    });

    it("the invitation brings Satellite in front, and the first message creates a Chat conversation, never a topic", async () => {
      fake.impl.godToday = () => today([personal()]);
      fake.impl.answerAdvice = () => ({
        open: { kind: "invite", text: "La demo per Marco è domani.", from: "satellite" },
        actedId: null,
      });
      fake.impl.replyAdvice = () => ({ sessionId: "sess_chat1" });
      fake.impl.conversations = () => [];
      state.uiChoice.value = "simple";
      state.simpleScreen.value = { kind: "settings" };
      const r = render(<GodTodayView />);
      await waitFor(() => r.getByText("Raccontami"));
      fireEvent.click(r.getByText("Raccontami"));
      await waitFor(() => expect(state.nudgeInviteSatellite.value).toBe(true));
      expect(state.stageFront.value).toBe("chat");
      expect(state.nudgeInviteAdvice.value).toBe("adv1");
      // Nothing is made by opening.
      expect(fake.calls.some(([n]) => n === "replyAdvice" || n === "godMessage")).toBe(false);
      const sent = await state.replyToSatellite("adv1", "Un po' di ansia");
      expect(sent).toEqual({ sessionId: "sess_chat1" });
      const call = fake.calls.find(([n]) => n === "replyAdvice");
      expect(call?.[1][0]).toBe("adv1");
      expect(call?.[1][1]).toMatchObject({ text: "Un po' di ansia" });
      expect(fake.calls.some(([n]) => n === "godMessage")).toBe(false);
      expect(state.simpleScreen.value).toMatchObject({ kind: "chat", id: "sess_chat1" });
      expect(state.nudgeInvite.value).toBeNull();
      expect(state.nudgeInviteSatellite.value).toBe(false);
    });

    it("a notification opens «Oggi» on the contact, or the chat once answered", async () => {
      state.uiChoice.value = "simple";
      state.simpleScreen.value = { kind: "settings" };
      fake.impl.godAdvice = () => personal();
      state.openNudge({
        id: "advice-adv1",
        kind: "greeting",
        topicId: null,
        text: "x",
        at: "",
        adviceId: "adv1",
        contact: "personal",
        from: "satellite",
      });
      await waitFor(() => expect(state.godFocus.value).toBe("adv1"));
      expect(state.simpleScreen.value).toEqual({ kind: "today" });
      fake.impl.godAdvice = () => personal({ chatId: "sess_chat1", status: "accepted" });
      state.openNudge({
        id: "advice-adv1",
        kind: "greeting",
        topicId: null,
        text: "x",
        at: "",
        adviceId: "adv1",
        contact: "personal",
        from: "satellite",
      });
      await waitFor(() =>
        expect(state.simpleScreen.value).toMatchObject({ kind: "chat", id: "sess_chat1" }),
      );
    });

    it("a live nudge from Satellite is named Satellite in the bell", () => {
      state.notices.value = [];
      state.applyMessage({
        type: "god.nudge",
        nudge: {
          id: "advice-adv9",
          kind: "greeting",
          topicId: null,
          text: "Marco: come va?",
          at: "",
          adviceId: "adv9",
          contact: "personal",
          from: "satellite",
        },
      });
      expect(state.notices.value[0]?.name).toBe("Satellite");
    });
  });

  it("the wire message refreshes «Oggi»", async () => {
    state.applyMessage({ type: "god.advice", advice: advice() });
    await waitFor(() => expect(state.godToday.value?.advices).toHaveLength(1));
  });

  it("offers undo only after God did something at the person's tap", async () => {
    fake.impl.godToday = () =>
      today([
        advice({
          actions: [
            { kind: "nudge_orchestrator", label: "Riparti", target: "o1" },
            { kind: "dismiss", label: "Non adesso", target: "" },
          ],
        }),
      ]);
    fake.impl.answerAdvice = () => ({ open: null, actedId: "act_1" });
    fake.impl.undoGodActed = () => ({ ok: true });
    const r = render(<GodTodayView />);
    await waitFor(() => r.getByText("Riparti"));
    expect(r.queryByText("Annulla quello che ha appena fatto God")).toBeNull();
    fireEvent.click(r.getByText("Riparti"));
    await waitFor(() => r.getByText("Annulla quello che ha appena fatto God"));
    fireEvent.click(r.getByText("Annulla quello che ha appena fatto God"));
    await waitFor(() =>
      expect(fake.calls.find(([n]) => n === "undoGodActed")?.[1]).toEqual(["act_1"]),
    );
  });
});

describe("Settings › God", () => {
  it("is a section of the page", () => {
    expect(GROUPS.flatMap((g) => g.sections.map((s) => s.id))).toContain("god");
  });

  it("«Prova adesso»: two buttons run one round now and a short line says how it went", async () => {
    const answers = [
      { sent: true, reason: "try", adviceId: "adv9", from: "satellite" },
      { sent: false, reason: "cap" },
    ];
    fake.impl.tryGod = () => answers.shift();
    const r = render(<GodPage />);
    const personal = await waitFor(() =>
      r.getByRole("button", { name: "Prova un messaggio di Satellite" }),
    );
    fireEvent.click(personal);
    await waitFor(() => expect(r.getByText("Inviato: ti ha scritto Satellite.")).toBeTruthy());
    expect(fake.calls.find(([n]) => n === "tryGod")?.[1]).toEqual(["personal"]);
    fireEvent.click(r.getByRole("button", { name: "Prova un consiglio di God" }));
    await waitFor(() =>
      expect(r.getByText("Niente inviato: hai raggiunto il limite di spesa di oggi.")).toBeTruthy(),
    );
    expect(fake.calls.filter(([n]) => n === "tryGod").at(-1)?.[1]).toEqual(["work"]);
  });

  it("shows the round's settings and the counter, and saves a change", async () => {
    fake.impl.setGodRound = () => ({ ok: true });
    const r = render(<GodPage />);
    await waitFor(() => expect(r.getByText("Contatti oggi: 1 su 3")).toBeTruthy());
    expect(r.getByText("Accettati 2, non adesso 1, ignorati 3 (30 giorni)")).toBeTruthy();
    expect(r.getByText("Spesa: $0.02 oggi, $0.31 questo mese")).toBeTruthy();
    expect(r.getByText("Modello: deepseek/chat")).toBeTruthy();
    // What to follow: seven switches.
    for (const w of [
      "Argomenti e lavori fermi",
      "Calendario",
      "Posta (solo chi ha scritto e l'oggetto)",
      "Aggiornamenti",
    ])
      expect(r.getByRole("switch", { name: w })).toBeTruthy();
    fireEvent.click(r.getByRole("switch", { name: "Calendario" }));
    const saved = fake.calls.find(([n]) => n === "setGodRound")?.[1][0] as GodSettings;
    expect(saved.follow.calendar).toBe(false);
    expect(saved.follow.mail).toBe(true);
    fireEvent.click(r.getByRole("button", { name: "5" }));
    expect(lastSaved().maxPerDay).toBe(5);
    fireEvent.click(r.getByRole("button", { name: "$1.0" }));
    expect(lastSaved().dailyCapUsd).toBe(1);
    fireEvent.click(r.getByRole("switch", { name: "God segue la mia giornata" }));
    expect(lastSaved().on).toBe(false);
    await act(async () => {});
    expect(r.queryByRole("switch", { name: "Calendario" })).toBeNull();
  });
});
