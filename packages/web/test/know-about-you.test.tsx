// @vitest-environment jsdom
// «What I know about you» (p3.17.0, P.7): the shared memory in groups (people, work, tastes, dates,
// other), each fact with where it comes from and when, a date on a fact, edit, forget one, forget
// everything about a subject (with a preview), the history with undo, the learning switch; the
// door from Settings › God, the personal-messages switch and its notification switch, and the
// invitation carrying God's own words into the person's answer.
import type {
  GodSettings,
  SharedMemoryChange,
  SharedMemoryEntry,
  SharedMemoryView,
} from "@redgiant/protocol";
import { DEFAULT_GOD_SETTINGS, DEFAULT_NOTICE_SETTINGS } from "@redgiant/protocol";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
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
const { lang, t } = await import("../src/i18n.js");
const state = await import("../src/state.js");
const memory = await import("../src/components/SharedMemory.js");
const { GodControls } = await import("../src/components/GodPage.js");
const { NoticesPage } = await import("../src/components/NoticesPage.js");
const { GROUPS } = await import("../src/components/Settings.js");

const entry = (
  id: string,
  text: string,
  o: Partial<SharedMemoryEntry> = {},
): SharedMemoryEntry => ({
  id,
  text,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  by: "auto",
  sessionId: null,
  agentId: null,
  ...o,
});

const view = (
  entries: SharedMemoryEntry[],
  changes: SharedMemoryChange[] = [],
): SharedMemoryView => ({
  auto: true,
  entries,
  changes,
  used: 100,
  limit: 200_000,
});

const FACTS = [
  entry("a", "Mia sorella Anna vive a Torino", { group: "people" }),
  entry("b", "Lavora al progetto Rossi", {
    group: "work",
    sessionId: "s1",
    agentId: "g",
    sessionTitle: "Preventivo",
    agentName: "God",
  }),
  entry("c", "Ama il tè verde", { group: "tastes" }),
  entry("d", "Compleanno di mia madre", { group: "dates", on: "2027-03-03", yearly: true }),
  entry("e", "Parto per Lisbona", { group: "dates", on: "2026-12-20" }),
  entry("f", "Ha un MacBook", { group: "other" }),
];

const calls = (name: string) => fake.calls.filter(([n]) => n === name).map(([, a]) => a);

beforeAll(async () => {
  fake.impl.setup = () => ({ config: { completed: true, ui: "simple" } });
  await state.signIn("token").catch(() => {});
});

beforeEach(() => {
  lang.value = "it";
  fake.calls.length = 0;
  fake.impl = {
    sharedMemory: () => view(FACTS),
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
    noticeSettings: () => DEFAULT_NOTICE_SETTINGS,
    setNoticeSettings: (x: never) => x,
  };
  state.godSettings.value = null;
  state.simpleScreen.value = { kind: "today" };
});
afterEach(cleanup);

describe("grouping (pure)", () => {
  it("puts each fact in its group, dates by their day, empty groups left out", () => {
    const groups = memory.groupEntries(FACTS);
    expect(groups.map((g) => g.group)).toEqual(["people", "work", "tastes", "dates", "other"]);
    expect(groups[3]?.entries.map((e) => e.text)).toEqual([
      "Parto per Lisbona",
      "Compleanno di mia madre",
    ]);
    expect(memory.groupEntries([FACTS[0] as SharedMemoryEntry]).map((g) => g.group)).toEqual([
      "people",
    ]);
    expect(memory.groupEntries([])).toEqual([]);
    // An older server sends no group: a dated fact is in dates, the rest in other.
    expect(
      memory
        .groupEntries([entry("x", "Qualcosa"), entry("y", "Una data", { on: "2026-12-20" })])
        .map((g) => g.group),
    ).toEqual(["dates", "other"]);
  });

  it("says a date in the person's language, a yearly one without its year", () => {
    const now = new Date("2026-12-14T10:00:00");
    expect(memory.dateWords("2026-12-20", false, now)).toBe("20 dicembre");
    expect(memory.dateWords("2027-03-03", false, now)).toBe("3 marzo 2027");
    expect(memory.dateWords("1990-03-03", true, now)).toBe("3 marzo · ogni anno");
    lang.value = "en";
    expect(memory.dateWords("1990-03-03", true, now)).toBe("March 3 · every year");
  });
});

describe("the page", () => {
  it("shows the groups with where each fact comes from, and the dates", async () => {
    const r = render(<memory.SharedMemoryPage />);
    await waitFor(() => expect(r.getByText("Ama il tè verde")).toBeTruthy());
    for (const g of ["people", "work", "tastes", "dates", "other"] as const)
      expect(r.container.querySelector(`[aria-label="${t(`memGroup_${g}`)}"]`), g).toBeTruthy();
    expect(r.getByText("3 marzo · ogni anno")).toBeTruthy();
    // Where it comes from: the conversation, as a link.
    expect(r.getByText(t("memFrom", { title: "Preventivo" }))).toBeTruthy();
  });

  it("changes a fact's date: saved with the words, and an untouched date is not sent", async () => {
    const r = render(<memory.SharedMemoryPage />);
    await waitFor(() => expect(r.getByText("Parto per Lisbona")).toBeTruthy());
    const item = r.getByText("Parto per Lisbona").closest("li") as HTMLElement;
    fireEvent.click(item.querySelector(".mem-acts button") as HTMLElement);
    const date = (await waitFor(
      () => r.getAllByLabelText(t("memDateLabel")).at(-1) as HTMLElement,
    )) as HTMLInputElement;
    expect(date.value).toBe("2026-12-20");
    fireEvent.click(r.getByText(t("save")));
    await waitFor(() => expect(calls("editMemory")).toHaveLength(1));
    expect(calls("editMemory")[0]).toEqual(["e", "Parto per Lisbona", undefined]);
    // Moved to another day, every year.
    fireEvent.click(item.querySelector(".mem-acts button") as HTMLElement);
    const date2 = (await waitFor(
      () => r.getAllByLabelText(t("memDateLabel")).at(-1) as HTMLElement,
    )) as HTMLInputElement;
    fireEvent.input(date2, { target: { value: "2026-12-22" } });
    fireEvent.click(r.getByRole("switch", { name: t("memEveryYear") }));
    fireEvent.click(r.getByText(t("save")));
    await waitFor(() => expect(calls("editMemory")).toHaveLength(2));
    expect(calls("editMemory")[1]).toEqual([
      "e",
      "Parto per Lisbona",
      { on: "2026-12-22", yearly: true },
    ]);
  });

  it("takes a date away by emptying it", async () => {
    const r = render(<memory.SharedMemoryPage />);
    await waitFor(() => expect(r.getByText("Parto per Lisbona")).toBeTruthy());
    const item = r.getByText("Parto per Lisbona").closest("li") as HTMLElement;
    fireEvent.click(item.querySelector(".mem-acts button") as HTMLElement);
    const date = (await waitFor(
      () => r.getAllByLabelText(t("memDateLabel")).at(-1) as HTMLElement,
    )) as HTMLInputElement;
    fireEvent.input(date, { target: { value: "" } });
    fireEvent.click(r.getByText(t("save")));
    await waitFor(() => expect(calls("editMemory")).toHaveLength(1));
    expect(calls("editMemory")[0]).toEqual(["e", "Parto per Lisbona", { on: null, yearly: false }]);
  });

  it("forgets one fact for good only after the person confirms", async () => {
    const r = render(<memory.SharedMemoryPage />);
    await waitFor(() => expect(r.getByText("Ha un MacBook")).toBeTruthy());
    const item = r.getByText("Ha un MacBook").closest("li") as HTMLElement;
    fireEvent.click(item.querySelector(".mem-forget") as HTMLElement);
    expect(calls("forgetMemory")).toHaveLength(0);
    await waitFor(() => expect(r.getByText(t("memForgetTitle"))).toBeTruthy());
    const confirm = r.getAllByText(t("memForget")).at(-1) as HTMLElement;
    fireEvent.click(confirm);
    await waitFor(() => expect(calls("forgetMemory")).toEqual([["f"]]));
  });

  it("forgets everything about a subject: a preview first, then for good", async () => {
    fake.impl.memoryAbout = () => ({ entries: [FACTS[0], FACTS[1]] });
    fake.impl.forgetAbout = () => ({ forgotten: 2 });
    const r = render(<memory.SharedMemoryPage />);
    await waitFor(() => expect(r.getByText(t("memAboutOpen"))).toBeTruthy());
    fireEvent.click(r.getByText(t("memAboutOpen")));
    const input = (await waitFor(() =>
      r.getByLabelText(t("memAboutPlaceholder")),
    )) as HTMLInputElement;
    // Too short to look for.
    expect((r.getByText(t("memAboutLook")) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.input(input, { target: { value: "Anna" } });
    fireEvent.click(r.getByText(t("memAboutLook")));
    await waitFor(() => expect(r.getByText(t("memAboutMany", { n: "2" }))).toBeTruthy());
    expect(calls("memoryAbout")).toEqual([["Anna"]]);
    expect(calls("forgetAbout")).toHaveLength(0);
    fireEvent.click(r.getByText(t("memAboutForget", { n: "2" })));
    await waitFor(() => expect(calls("forgetAbout")).toEqual([["Anna"]]));
  });

  it("shows the big memory: used of 200,000, the selection note, tidy-ups and similar facts", async () => {
    const tidy: SharedMemoryChange = {
      seq: 9,
      ts: "2026-12-12T03:00:00.000Z",
      memoryId: "a",
      action: "removed",
      text: "Vecchio fatto",
      by: "auto",
      tidy: true,
      sessionId: null,
    };
    fake.impl.sharedMemory = () => ({
      ...view(FACTS, [tidy]),
      count: 84,
      promptBudget: 8000,
      tidiedAt: "2026-12-12T03:00:00.000Z",
      similar: [["Vive a Torino con il gatto", "Vive a Torino insieme al suo gatto"]],
    });
    const r = render(<memory.SharedMemoryPage />);
    await waitFor(() => expect(r.container.querySelector(".mem-count")).toBeTruthy());
    expect(r.container.querySelector(".mem-used small")?.textContent).toContain("200.000");
    expect(r.container.querySelector(".mem-count")?.textContent).toContain("84");
    expect(r.container.querySelector(".mem-similar")?.textContent).toContain("Torino con il gatto");
    expect(r.getByText(/Riordino/)).toBeTruthy();
  });

  it("shows the history with undo, and the learning switch", async () => {
    const change: SharedMemoryChange = {
      seq: 7,
      ts: "2026-12-10T10:00:00.000Z",
      memoryId: "e",
      action: "edited",
      text: "Parto per Lisbona",
      before: "Parto per Porto",
      on: "2026-12-20",
      beforeOn: "2026-12-18",
      by: "human",
      sessionId: null,
    };
    fake.impl.sharedMemory = () => view(FACTS, [change]);
    const r = render(<memory.SharedMemoryPage />);
    await waitFor(() => expect(r.getByText(t("memHistory"))).toBeTruthy());
    expect(r.container.querySelector(".mem-change-date")?.textContent).toContain("20 dicembre");
    fireEvent.click(r.getByText(t("memUndo")));
    await waitFor(() => expect(calls("undoMemory")).toEqual([[7]]));
    const auto = r.getByText(t("memAutoTitle")).closest(".st-switch-row") as HTMLElement;
    fireEvent.click(auto.querySelector("button") as HTMLElement);
    await waitFor(() => expect(calls("setMemoryAuto")).toEqual([[false]]));
  });
});

describe("the doors and the switches", () => {
  it("Settings › God has the personal switch (on by default) and the way to the memory", async () => {
    state.godSettings.value = null;
    const r = render(<GodControls />);
    await waitFor(() => expect(r.getByText(t("godPersonal"))).toBeTruthy());
    const row = r.getByText(t("godPersonal")).closest(".st-switch-row") as HTMLElement;
    fireEvent.click(row.querySelector("button") as HTMLElement);
    await waitFor(() => expect(calls("setGodRound")).toHaveLength(1));
    expect(((calls("setGodRound")[0] ?? [])[0] as GodSettings).personal).toBe(false);
    // The door: the simple interface opens its memory screen.
    state.uiChoice.value = "simple";
    fireEvent.click(r.getByText(t("godKnowsOpen")));
    expect(state.simpleScreen.value).toEqual({ kind: "memory" });
  });

  it("Settings › Notifications has the personal messages switch", async () => {
    state.noticeSettings.value = null;
    const r = render(<NoticesPage />);
    const row = (await waitFor(() => r.getByText(t("ntPersonal")))).closest(
      ".st-switch-row",
    ) as HTMLElement;
    fireEvent.click(row.querySelector("button") as HTMLElement);
    await waitFor(() => expect(calls("setNoticeSettings")).toHaveLength(1));
    expect(((calls("setNoticeSettings")[0] ?? [])[0] as { personal: boolean }).personal).toBe(
      false,
    );
  });

  it("is the same Settings section as the old shared memory: one place, the section's id is unchanged", () => {
    const ids = GROUPS.flatMap((g) => g.sections.map((s) => s.id));
    expect(ids.filter((id) => id === "memory")).toHaveLength(1);
    expect(t("memSection")).toBe("Cosa so di te");
    lang.value = "en";
    expect(t("memSection")).toBe("What I know about you");
  });

  it("the invitation of a personal word goes with the first message, once", async () => {
    fake.impl.godAnswer = () => ({
      open: { kind: "invite", text: "Com'è andata?" },
      actedId: null,
    });
    fake.impl.answerAdvice = () => ({
      open: { kind: "invite", text: "Com'è andata?" },
      actedId: null,
    });
    fake.impl.godMessage = () => ({
      sessionId: "s9",
      routed: {
        topicId: "s9",
        title: "Marco",
        via: "router",
        isNew: true,
        restored: false,
        uncertain: false,
      },
    });
    state.uiChoice.value = "simple";
    await state.answerAdvice(
      {
        id: "adv9",
        at: "2026-12-14T09:00:00.000Z",
        kind: "personal",
        title: "Marco",
        text: "Com'è andata?",
        actions: [{ kind: "open_topic", label: "Rispondi", target: "" }],
        subject: "personal",
        status: "open",
        delivered: [],
      },
      0,
    );
    expect(state.nudgeInvite.value).toBe("Com'è andata?");
    expect(state.nudgeInviteAdvice.value).toBe("adv9");
    await state.askGod("Bene, grazie", { adviceId: state.nudgeInviteAdvice.value as string });
    expect(calls("godMessage")[0]?.[0]).toMatchObject({ text: "Bene, grazie", adviceId: "adv9" });
  });
});
