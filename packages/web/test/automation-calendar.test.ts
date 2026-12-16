// @vitest-environment jsdom
// The editor's «Before an appointment» start (p3.18.0): a draft becomes the recipe the server
// reads, and that recipe becomes the same draft again, with its sentence.
import { Recipe } from "@redgiant/protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { blankDraft, fromRecipe, sentence, toYaml } from "../src/components/AutomationEditor.js";
import { lang } from "../src/i18n.js";

/** What the server reads of a recipe's YAML. */
const parseRecipe = (yaml: string) => Recipe.parse(parse(yaml));

beforeEach(() => {
  lang.value = "it";
});

describe("before an appointment in the editor", () => {
  it("goes to the recipe and back, and says when it starts", () => {
    const d = blankDraft({
      title: "Cosa portare",
      starts: ["calendar"],
      instructions: "Dimmi cosa portare.",
      calendar: { minutes: 45, calendars: ["Google anna@example.com"], allDay: true },
    });
    const yaml = toYaml(d, "cosa-portare");
    const r = parseRecipe(yaml);
    expect(r.on.calendar).toEqual({
      minutes: 45,
      calendars: ["Google anna@example.com"],
      allDay: true,
    });
    const back = fromRecipe(r);
    expect(back.starts).toEqual(["calendar"]);
    expect(back.calendar).toEqual(d.calendar);
    expect(sentence(back)[0]).toContain("45 minuti prima di ogni appuntamento");
  });

  it("every calendar when none is chosen, whole days off by default", () => {
    const r = parseRecipe(
      toYaml(blankDraft({ title: "x", starts: ["calendar"], instructions: "x" }), "x"),
    );
    expect(r.on.calendar).toEqual({ minutes: 30, allDay: false });
  });
});
