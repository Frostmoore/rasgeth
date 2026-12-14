import type { SharedMemoryEntry } from "@redgiant/protocol";
import { describe, expect, it } from "vitest";
import { MEMORY_SLICE_BUDGET, renderSlice, searchFacts, sliceMemory } from "../src/memory-slice.js";
import { Notes } from "../src/notes.js";

let n = 0;
const fact = (text: string, o: Partial<SharedMemoryEntry> = {}): SharedMemoryEntry => {
  n++;
  const ts = new Date(Date.UTC(2026, 0, 1, 0, 0, 0, n)).toISOString();
  return {
    id: `id${String(n).padStart(4, "0")}`,
    text,
    createdAt: ts,
    updatedAt: ts,
    by: "auto",
    sessionId: null,
    agentId: null,
    ...o,
  };
};

describe("the slice of the memory a conversation carries (p3.17.1)", () => {
  it("everything goes in when it fits, oldest first", () => {
    const e = [fact("Likes tea"), fact("Lives in Turin")];
    const s = sliceMemory({ entries: [...e].reverse(), today: "2026-12-14" });
    expect(s.facts.map((x) => x.text)).toEqual(["Likes tea", "Lives in Turin"]);
    expect(renderSlice(s)).toEqual({ text: "- Likes tea\n- Lives in Turin", more: 0 });
  });

  it("chooses by tiers within the budget: dated, named, confirmed, newest", () => {
    const filler = Array.from({ length: 30 }, (_, i) => fact(`Filler ${i} ${"x".repeat(60)}`));
    const dated = fact("Mother's birthday is March 3rd", { on: "2020-12-16", yearly: true });
    const far = fact("Trip to Rome", { on: "2026-03-03" });
    const named = fact("Marta works on Orion at the bank");
    const confirmed = fact("Confirmed old fact about cats", { updatedAt: "2026-06-01T00:00:00Z" });
    const all = [dated, far, named, confirmed, ...filler];
    const s = sliceMemory({
      entries: all,
      today: "2026-12-14",
      hints: ["Orion planning"],
      budget: 200,
    });
    expect(s.why.get(dated.id)).toBe("dated");
    expect(s.why.get(far.id)).not.toBe("dated");
    expect(s.why.get(named.id)).toBe("named");
    expect(s.why.get(confirmed.id)).toBe("confirmed");
    const used = s.facts.reduce((t, f) => t + f.text.length + 3, 0);
    expect(used).toBeLessThanOrEqual(200);
    const last = filler[filler.length - 1] as SharedMemoryEntry;
    expect(s.why.get(last.id)).toBe("newest");
    expect(renderSlice(s).more).toBe(all.length - s.facts.length);
  });

  it("a yearly date counts by month and day; a fact that does not fit lets a shorter one in", () => {
    const y = fact("Anniversary", { on: "2019-12-20", yearly: true });
    const big = fact("B".repeat(120), { on: "2026-12-15" });
    const small = fact("Small");
    const s = sliceMemory({ entries: [big, y, small], today: "2026-12-14", budget: 40 });
    expect(s.why.get(y.id)).toBe("dated");
    expect(s.why.has(big.id)).toBe(false);
    expect(s.why.get(small.id)).toBe("newest");
  });

  it("is deterministic: same inputs, same text, whatever the input order", () => {
    const e = Array.from({ length: 80 }, (_, i) => fact(`Fact ${i} ${"y".repeat(100)}`));
    const a = renderSlice(sliceMemory({ entries: e, today: "2026-12-14", hints: ["fact"] }));
    const b = renderSlice(
      sliceMemory({ entries: [...e].reverse(), today: "2026-12-14", hints: ["fact"] }),
    );
    expect(a).toEqual(b);
    expect(a.text.length).toBeLessThanOrEqual(MEMORY_SLICE_BUDGET);
    expect(a.more).toBeGreaterThan(0);
  });

  it("search scores words, stems and phrases", () => {
    const e = [fact("Marta lives in Lisbon"), fact("Loves long trips"), fact("Lisbon trip in May")];
    expect(
      searchFacts(e, "Lisbon")
        .map((x) => x.text)
        .sort(),
    ).toEqual(["Lisbon trip in May", "Marta lives in Lisbon"]);
    expect(searchFacts(e, "trip lisbon")[0]?.text).toBe("Lisbon trip in May");
    expect(searchFacts(e, "trips").length).toBe(2);
    expect(searchFacts(e, "xylophone")).toEqual([]);
    expect(searchFacts(e, "lisbon", 1).length).toBe(1);
  });
});

describe("Notes.prompt carries a slice (p3.17.1)", () => {
  const shared = (entries: SharedMemoryEntry[]) =>
    ({ entries: async () => entries, text: async () => "" }) as never;
  const who = { ownerId: "me", agentId: "a1" };
  const dir = () => "./no-notes-here";

  it("says more is remembered and can be looked up; identical inputs give an identical prompt", async () => {
    const e = Array.from({ length: 120 }, (_, i) => fact(`Fact ${i} ${"z".repeat(150)}`));
    const ctx = { today: "2026-12-14", hints: ["Fact 5"] };
    const a = await new Notes(dir, shared(e)).prompt(who, ctx);
    const b = await new Notes(dir, shared([...e].reverse())).prompt(who, ctx);
    expect(a).toBe(b);
    expect(a).toMatch(/holds \d+ more facts/);
    expect(a).toContain('action "search"');
  });

  it("a small memory is all there, with no note about more", async () => {
    const p = await new Notes(dir, shared([fact("Likes tea")])).prompt(who, {
      today: "2026-12-14",
    });
    expect(p).toContain("- Likes tea");
    expect(p).not.toMatch(/more fact/);
  });
});
