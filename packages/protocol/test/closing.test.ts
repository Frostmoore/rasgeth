import { describe, expect, it } from "vitest";
import { closesWithin, closingDefaults, providersByDefault, stillOpen } from "../src/closing.js";
import { MEDIA_PROVIDERS } from "../src/media.js";
import { VOICE_PROVIDERS } from "../src/voice.js";

describe("closesWithin", () => {
  it.each([
    [undefined, "2026-11-29", 90, false],
    ["2027-01-06", "2026-11-29", 90, true],
    ["2027-01-06", "2026-09-01", 90, false],
    ["2027-01-06", "2026-10-08", 90, true],
    ["2027-01-06", "2026-10-07", 90, false],
    ["2027-01-06", "2026-10-06", 90, false],
    ["2026-01-01", "2026-11-29", 90, true],
  ])("%s on %s within %i days: %s", (closes, today, days, want) => {
    expect(closesWithin(closes, today, days)).toBe(want);
  });
});

describe("providersByDefault", () => {
  it("puts providers whose first model closes soon last, keeping the order", () => {
    const list = [
      { id: "a", first: { closes: "2027-01-06" } },
      { id: "b", first: {} },
      { id: "c", first: { closes: "2030-01-01" } },
    ];
    const out = providersByDefault(list, (p) => p.first, "2026-11-29", 90);
    expect(out.map((p) => p.id)).toEqual(["b", "c", "a"]);
  });
});

describe("defaults that close", () => {
  it("never offers a closing model first, on a fixed day", () => {
    const first = closingDefaults("2026-11-29").filter((d) => d.firstOffered);
    expect(first).toEqual([]);
  });

  it("OpenAI's defaults no longer close: the realtime model comes first, the closing ones follow", () => {
    expect(VOICE_PROVIDERS.find((p) => p.id === "openai")?.tts?.[0]?.id).toBe(
      "gpt-realtime-2.1-mini",
    );
    expect(MEDIA_PROVIDERS.find((p) => p.id === "openai")?.models.speech?.[0]?.id).toBe(
      "gpt-realtime-2.1-mini",
    );
    expect(
      closingDefaults("2026-11-29").some((d) => d.provider === "openai" && d.kind !== "stt"),
    ).toBe(false);
  });

  it("still sees a closing default when there is one (so the check is not blind)", () => {
    expect(
      closingDefaults("2027-02-01").some((d) => d.provider === "openai" && d.kind === "stt"),
    ).toBe(false);
    const openai = VOICE_PROVIDERS.find((p) => p.id === "openai");
    const closing = openai?.tts?.filter((m) => m.closes) ?? [];
    expect(closing.length).toBeGreaterThan(0);
    expect(closesWithin(closing[0]?.closes, "2026-11-29", 90)).toBe(true);
  });

  it("stillOpen hides a model on and after its closing day", () => {
    const list = [{ id: "a", closes: "2027-01-06" }, { id: "b" }];
    expect(stillOpen(list, "2027-01-05").map((m) => m.id)).toEqual(["a", "b"]);
    expect(stillOpen(list, "2027-01-06").map((m) => m.id)).toEqual(["b"]);
  });

  it("the page's first provider for speech does not close within 90 days of today's catalog date", () => {
    const tts = providersByDefault(
      VOICE_PROVIDERS.filter((p) => p.tts?.length),
      (p) => p.tts?.[0],
      "2026-11-29",
    );
    expect(tts[0]?.tts?.[0]?.closes).toBeUndefined();
    const speech = providersByDefault(
      MEDIA_PROVIDERS.filter((p) => p.models.speech?.length),
      (p) => p.models.speech?.[0],
      "2026-11-29",
    );
    expect(speech[0]?.models.speech?.[0]?.closes).toBeUndefined();
  });
});
