// @vitest-environment jsdom
// 3.14.2: the text size (four steps, per device, applied through `--text-scale`), offered in the
// simple interface's settings as well as in the full Settings.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TextSizePicker } from "../src/components/TextSizePicker.js";
import { lang } from "../src/i18n.js";
import { applyTextSize, setTextSize, TEXT_SCALE, TEXT_SIZES, textSize } from "../src/textsize.js";

const css = readFileSync(join(import.meta.dirname, "..", "src", "styles.css"), "utf8");
const simple = readFileSync(
  join(import.meta.dirname, "..", "src", "components", "Simple.tsx"),
  "utf8",
);
const general = readFileSync(
  join(import.meta.dirname, "..", "src", "components", "General.tsx"),
  "utf8",
);

const scale = () => document.documentElement.style.getPropertyValue("--text-scale");

describe("the text size", () => {
  beforeEach(() => {
    lang.value = "it";
    localStorage.clear();
    setTextSize("normal");
  });
  afterEach(cleanup);

  it("has four steps: 90, 100, 115 and 130 per cent", () => {
    expect(TEXT_SIZES.map((s) => TEXT_SCALE[s])).toEqual([0.9, 1, 1.15, 1.3]);
  });

  it("saves the choice and sets the variable at once, normal leaving nothing behind", () => {
    const r = render(<TextSizePicker />);
    fireEvent.click(r.getByText("Molto grande"));
    expect(textSize.value).toBe("xlarge");
    expect(localStorage.getItem("rg.textSize")).toBe("xlarge");
    expect(scale()).toBe("1.3");
    fireEvent.click(r.getByText("Piccolo"));
    expect(scale()).toBe("0.9");
    fireEvent.click(r.getByText("Normale"));
    expect(scale()).toBe("");
    expect(r.getByText("Normale").getAttribute("aria-pressed")).toBe("true");
  });

  it("is applied again at start from what was saved", () => {
    localStorage.setItem("rg.textSize", "large");
    textSize.value = "large";
    applyTextSize();
    expect(scale()).toBe("1.15");
  });

  it("speaks English too, with a preview line", () => {
    lang.value = "en";
    const r = render(<TextSizePicker />);
    expect(r.getByText("Extra large")).toBeTruthy();
    expect(r.container.querySelector(".textsize-preview")).toBeTruthy();
  });

  it("is offered in both the simple interface and the full settings", () => {
    expect(simple).toContain("<TextSizePicker />");
    expect(general).toContain("<TextSizePicker />");
  });

  it("scales every pixel font size and the root, none left fixed", () => {
    expect(css).toContain("font-size: calc(16px * var(--text-scale, 1));");
    expect(css.match(/font-size:\s*[0-9.]+px/g)).toBeNull();
  });
});
