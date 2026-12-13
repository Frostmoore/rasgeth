// What «Cosa so di te» groups the facts by (p3.17.0, P.7), as a table, and the shape of a dated fact.
import { describe, expect, it } from "vitest";
import { MemoryDay, memoryGroup, SharedMemoryEntry } from "../src/index.js";

describe("the group of a fact", () => {
  const rows: [string, Parameters<typeof memoryGroup>[0], string][] = [
    [
      "a date wins over everything",
      { text: "Mia madre compie gli anni", on: "2027-03-03" },
      "dates",
    ],
    ["the learner's own word", { text: "Qualcosa", cat: "work" }, "work"],
    ["family", { text: "Mia sorella Anna vive a Torino" }, "people"],
    ["family in English", { text: "His wife is called Sara" }, "people"],
    ["work", { text: "Lavora a un progetto per il cliente Rossi" }, "work"],
    ["tastes", { text: "Ama il tè verde" }, "tastes"],
    ["tastes in English", { text: "Prefers short answers" }, "tastes"],
    ["the rest", { text: "Ha un MacBook" }, "other"],
  ];
  for (const [name, e, want] of rows) it(name, () => expect(memoryGroup(e)).toBe(want));
});

describe("a dated fact", () => {
  it("accepts real days only", () => {
    expect(MemoryDay.safeParse("2027-03-03").success).toBe(true);
    for (const bad of ["2027-02-31", "2027-13-01", "3 marzo", "2027-3-3", ""])
      expect(MemoryDay.safeParse(bad).success, bad).toBe(false);
  });

  it("older entries, with no date, are still entries", () => {
    const old = {
      id: "a",
      text: "Likes tea",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      by: "human",
      sessionId: null,
      agentId: null,
    };
    expect(SharedMemoryEntry.parse(old)).toEqual(old);
    expect(SharedMemoryEntry.parse({ ...old, on: "2027-03-03", yearly: true })).toMatchObject({
      on: "2027-03-03",
      yearly: true,
    });
  });
});
