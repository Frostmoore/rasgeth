// Asking the person about the document reader (3.14.0): when documents wait for reading (scans
// and photos, `needs_ocr`) and no reader is ready, a card says what happened and offers the two
// readers with what each downloads and does. One button downloads the chosen one (its bar is the
// same job view as every download); when it is ready the documents are read by themselves.
// The same two choices, drawn the same way, sit in Settings > Knowledge (`OcrChoice`).
import { type Job, type KnowledgeStatus, OCR_MODEL } from "@redgiant/protocol";
import { useEffect, useState } from "preact/hooks";
import { ApiError } from "../api.js";
import { lang, t, tOptional } from "../i18n.js";
import { IconImage } from "../icons.js";
import { getApi } from "../state.js";
import { Acts, BoxButton } from "./SettingsKit.js";
import { JobView } from "./ui.js";

export type OcrEngineId = "simple" | "model";

/** The job kinds of a reader's download (the simple one's and the model's). */
export const OCR_JOB_KINDS = ["download_ocr", "download_ocr_model"] as const;
export const isOcrJob = (j: Job) => (OCR_JOB_KINDS as readonly string[]).includes(j.kind);

const gb = (mb: number) =>
  (mb / 1000).toLocaleString(lang.value === "it" ? "it-IT" : "en-US", {
    maximumFractionDigits: 1,
  });

const why = (err: unknown) =>
  (err instanceof ApiError && err.code && tOptional(`kbErr_${err.code}`)) || (err as Error).message;

/** The languages the simple reader is given when the person had not chosen any. */
export const simpleLanguages = (have: string[]) =>
  have.length === 1 && have[0] === "eng" ? ["ita", "eng"] : have;

/** The two readers as two drawn boxes: the one with a model (recommended) and the simple one. */
export function OcrChoice({
  value,
  onChange,
}: {
  value: OcrEngineId | undefined;
  onChange: (engine: OcrEngineId) => void;
}) {
  return (
    <fieldset class="kb-ocr-choice" aria-label={t("ocAskChoose")}>
      <BoxButton
        on={value === "model"}
        title={t("ocModelTitle")}
        pill={t("ocRecommended")}
        onClick={() => onChange("model")}
      >
        <span class="sb-box-p">
          {t("ocModelWhat", { size: gb(OCR_MODEL.sizeMb), license: "Apache 2.0" })}
        </span>
        <span class="sb-box-p">{t("ocModelDoes")}</span>
        <span class="sb-box-p kb-dim">{t("ocModelSlow")}</span>
      </BoxButton>
      <BoxButton
        on={value === "simple"}
        title={t("ocSimpleTitle")}
        pill={t("ocSmall")}
        onClick={() => onChange("simple")}
      >
        <span class="sb-box-p">{t("ocSimpleWhat", { size: String(OCR_MODEL.simpleSizeMb) })}</span>
        <span class="sb-box-p">{t("ocSimpleDoes")}</span>
      </BoxButton>
    </fieldset>
  );
}

/**
 * The card: shown while documents wait and no reader is ready (or while the one chosen downloads).
 * It follows the server by itself, so it can sit in the collection's window as well as the page.
 */
export function OcrAsk({ onChanged }: { onChanged?: () => void | Promise<void> }) {
  const [st, setSt] = useState<KnowledgeStatus>();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [engine, setEngine] = useState<OcrEngineId>("model");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const [s, all] = await Promise.all([
        getApi()
          .knowledgeStatus()
          .catch(() => undefined),
        getApi()
          .jobs()
          .catch(() => [] as Job[]),
      ]);
      if (stop) return;
      if (s?.ocr) setSt(s);
      setJobs(
        (Array.isArray(all) ? all : []).filter(
          (j) => isOcrJob(j) && (j.state === "running" || j.state === "failed"),
        ),
      );
      const going = (Array.isArray(all) ? all : []).some(
        (j) => isOcrJob(j) && j.state === "running",
      );
      timer = setTimeout(() => void tick(), going ? 1000 : 5000);
    };
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, []);
  if (!st) return null;
  const o = st.ocr;
  const running = jobs.some((j) => j.state === "running");
  const ready = o.on && o.ready;
  if (!running && !o.downloading && (o.waiting === 0 || ready)) return null;
  const downloading = running || o.downloading;
  const start = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await getApi().setKnowledgeSettings({
        ocr: {
          on: true,
          engine,
          languages:
            engine === "simple"
              ? simpleLanguages(st.settings.ocr.languages)
              : st.settings.ocr.languages,
        },
      });
      const next = await getApi().knowledgeStatus();
      setSt(next);
      setJobs((await getApi().jobs()).filter(isOcrJob));
      await onChanged?.();
    } catch (err) {
      setError(why(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section class="kb-meaning kb-ocr-ask" aria-label={t("ocAskTitle", { n: String(o.waiting) })}>
      <div class="kb-meaning-hd">
        <span class="kb-meaning-ico">
          <IconImage size={22} />
        </span>
        <div>
          <b>{t("ocAskTitle", { n: String(o.waiting) })}</b>
          <span class="kb-p">{t("ocAskText", { n: String(o.waiting) })}</span>
        </div>
      </div>
      {!downloading && <OcrChoice value={engine} onChange={setEngine} />}
      {error && (
        <p class="kb-error" role="alert">
          {error}
        </p>
      )}
      {downloading ? (
        <>
          <p class="kb-p kb-dim">{t("ocAskGoing")}</p>
          {jobs
            .filter((j) => j.state === "running")
            .map((j) => (
              <JobView key={j.id} job={j} />
            ))}
        </>
      ) : (
        <Acts>
          <button type="button" class="wz-btn primary" disabled={busy} onClick={() => void start()}>
            {engine === "model"
              ? t("ocAskGoModel", { size: gb(OCR_MODEL.sizeMb) })
              : t("ocAskGoSimple")}
          </button>
        </Acts>
      )}
    </section>
  );
}
