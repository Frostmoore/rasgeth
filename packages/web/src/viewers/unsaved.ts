// Text that waits for «Salva» (p3.20.0): closing a tab with typing not saved asks first (Salva /
// Non salvare / Annulla), and leaving the page asks through the browser's own `beforeunload`.
import type { DocFile } from "@redgiant/protocol";
import { askChoice } from "../components/dialogs.js";
import { t } from "../i18n.js";
import {
  closeSide,
  discardDoc,
  docView,
  type SideView,
  saveDocAndWait,
  sideViews,
  unsavedDocs,
} from "../state.js";

/** The text file a side tab shows, when it is one. */
export function fileOfView(v: SideView | undefined): DocFile | undefined {
  return v?.type === "canvas" && v.target.kind === "file"
    ? { scope: v.target.scope, path: v.target.path }
    : undefined;
}

const nameOf = (f: DocFile) => f.path.split(/[\\/]/).pop() ?? f.path;

/**
 * Asks what to do with typing not saved: true when the file may go (saved or let go), false when
 * the person cancelled or the save did not go through.
 */
export async function settleUnsaved(file: DocFile): Promise<boolean> {
  if (!docView(file).value.unsaved) return true;
  const name = nameOf(file);
  const answer = await askChoice(t("docCloseAsk", { name }), {
    text: t("docCloseText"),
    choices: [
      { id: "save", label: t("docSave"), primary: true },
      { id: "discard", label: t("docCloseDiscard"), danger: true },
      { id: "cancel", label: t("cancel") },
    ],
  });
  if (answer === "discard") {
    discardDoc(file);
    return true;
  }
  if (answer !== "save") return false;
  let out = await saveDocAndWait(file);
  if (out === "conflict") {
    const again = await askChoice(t("docConflictAsk", { name }), {
      text: t("docConflictText"),
      choices: [
        { id: "overwrite", label: t("docOverwrite"), primary: true },
        { id: "reload", label: t("docReload"), danger: true },
        { id: "cancel", label: t("cancel") },
      ],
    });
    if (again === "reload") {
      discardDoc(file);
      return true;
    }
    if (again !== "overwrite") return false;
    out = await saveDocAndWait(file, true);
  }
  return out === "saved";
}

/** Closes a side tab; a text with typing not saved asks first. */
export async function closeSideSafely(id: string): Promise<void> {
  const file = fileOfView(sideViews.value.find((v) => v.id === id));
  if (file && !(await settleUnsaved(file))) return;
  closeSide(id);
}

/** Leaving or reloading the page with typing not saved asks (the browser's own question). */
export function installUnsavedGuard(target: Window = window): () => void {
  const on = (e: BeforeUnloadEvent) => {
    if (unsavedDocs().length === 0) return;
    e.preventDefault();
    // Older browsers read the return value.
    e.returnValue = "";
  };
  target.addEventListener("beforeunload", on);
  return () => target.removeEventListener("beforeunload", on);
}
