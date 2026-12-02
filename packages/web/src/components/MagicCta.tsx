// The magic card (G33.3, G38.3): the orange orb with sparkles, a bold title and one line, the look
// shared by the magic automation, integration, extension and rule (`mg-cta` in styles.css).
import { IconSpark } from "../icons.js";

export function MagicCta({
  title,
  tile,
  onClick,
  id,
}: {
  title: string;
  tile: string;
  onClick: () => void;
  id?: string;
}) {
  return (
    <button type="button" class="mg-cta" id={id} onClick={onClick}>
      <span class="mg-orb big">
        <IconSpark size={26} />
      </span>
      <span class="mg-cta-text">
        <b>{title}</b>
        <span>{tile}</span>
      </span>
    </button>
  );
}
