import { type Key, t } from "../i18n.js";
import { TEXT_SIZES, type TextSize, setTextSize, textSize } from "../textsize.js";
import { Seg } from "./SettingsKit.js";

const NAMES: Record<TextSize, Key> = {
  small: "textSizeSmall",
  normal: "textSizeNormal",
  large: "textSizeLarge",
  xlarge: "textSizeXLarge",
};

/** The text size (3.14.2): four drawn choices and a line of text that follows the choice at once. */
export function TextSizePicker() {
  return (
    <div class="textsize-pick" data-text-size={textSize.value}>
      <Seg
        label={t("textSizeTitle")}
        value={textSize.value}
        onChange={setTextSize}
        options={TEXT_SIZES.map((s) => [s, t(NAMES[s])] as const)}
      />
      <p class="textsize-preview">{t("textSizePreview")}</p>
    </div>
  );
}
