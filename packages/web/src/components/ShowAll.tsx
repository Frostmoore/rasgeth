import { useContext, useState } from "preact/hooks";
import { t } from "../i18n.js";
import { expandCut } from "../state.js";
import { ImageSession } from "./Images.js";

/** «Show all»: a text or a tool's data was cut for the page; the whole of it is read on demand. */
export function ShowAll({ seqs }: { seqs: readonly number[] }) {
  const sessionId = useContext(ImageSession);
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState(false);
  if (seqs.length === 0 || !sessionId) return null;
  return (
    <div class="show-all">
      <span class="dim">{t("showAllCut")}</span>{" "}
      <button
        type="button"
        class="link"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setBad(false);
          expandCut(sessionId, seqs)
            .catch(() => setBad(true))
            .finally(() => setBusy(false));
        }}
      >
        {t("showWhole")}
      </button>
      {bad && <span class="dim"> !</span>}
    </div>
  );
}
