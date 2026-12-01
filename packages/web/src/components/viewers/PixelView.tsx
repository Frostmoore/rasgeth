// A pixel sprite in the Canvas (G41.11, 3.15.0): a `.pxo` (Pixelorama), `.aseprite` or `.ase` file.
// The server's program exports its frames as a spritesheet PNG (made once, kept in a cache by the
// file's bytes) and that is what is shown here, with the pixels crisp. The bar above has «Apri in
// Pixelorama» (the editor, where the server has a screen), «Esporta i fotogrammi» (one ordinary PNG
// per frame beside the file, editable in the picture editor) and «Atlante per Godot» (the frames
// packed into an atlas PNG, a JSON and the `SpriteFrames` Godot plays). The first time, Pixelorama
// downloads (30-75 MB) with its bar. Aseprite is never downloaded: used only if the person has it.
import { useEffect, useRef, useState } from "preact/hooks";
import type { PixelAtlas, PixelStatus } from "../../api.js";
import { followJobInApp } from "../../embed.js";
import { t } from "../../i18n.js";
import { IconDownload, IconExternal, IconImage, IconSpinner, IconZap } from "../../icons.js";
import { getApi, openCanvas } from "../../state.js";
import { extensionOf } from "../../viewers/kind.js";
import { JobView, useJob } from "../ui.js";

/** The editor that opens this file here: Aseprite for its own files, when the person has it. */
export const editorOf = (path: string, s: PixelStatus | undefined): "Pixelorama" | "Aseprite" =>
  extensionOf(path) !== "pxo" && s?.aseprite ? "Aseprite" : "Pixelorama";

/** Whether a program that can read the file is here. */
export const canRead = (path: string, s: PixelStatus | undefined): boolean =>
  !!s && (s.pixelorama.found || (extensionOf(path) !== "pxo" && s.aseprite));

const baseName = (p: string) => p.split("/").pop() ?? p;

/** A zoom that fills the stage with whole pixels (a 16-pixel sprite is shown big, never blurred). */
export const zoomFor = (width: number, stage = 480): number =>
  Math.max(1, Math.min(16, Math.floor(stage / Math.max(1, width))));

export function PixelView({ scope, path }: { scope: string; path: string }) {
  const [status, setStatus] = useState<PixelStatus>();
  const [sheet, setSheet] = useState<{ url: string; width: number; height: number }>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const [busy, setBusy] = useState<"frames" | "atlas">();
  const [frames, setFrames] = useState<{ folder: string; files: string[] }>();
  const [atlas, setAtlas] = useState<PixelAtlas>();
  const [jobId, setJobId] = useState<string>();
  const url = useRef<string | undefined>(undefined);
  const job = useJob(jobId);
  const loadStatus = () =>
    void getApi()
      .pixelStatus()
      .then(setStatus, () => setStatus(undefined));
  useEffect(loadStatus, []);
  useEffect(() => {
    if (job?.state === "done") loadStatus();
  }, [job?.state]);
  const readable = canRead(path, status);
  // The sheet: asked of the server when a program is there (it makes it once, then it is cached).
  // Another file: what was said about the last one goes.
  useEffect(() => {
    setFrames(undefined);
    setAtlas(undefined);
    setNote(undefined);
    setError(undefined);
  }, [scope, path]);
  useEffect(() => {
    setSheet(undefined);
    setFailed(undefined);
    if (!readable) return;
    let live = true;
    setLoading(true);
    void getApi()
      .pixelPreview(scope, path)
      .then(
        (blob) => {
          if (!live) return;
          if (url.current) URL.revokeObjectURL(url.current);
          url.current = URL.createObjectURL(blob);
          const img = new Image();
          img.onload = () => {
            if (live)
              setSheet({ url: url.current as string, width: img.width, height: img.height });
          };
          img.src = url.current;
        },
        (e: unknown) => live && setFailed((e as Error).message),
      )
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [scope, path, readable]);
  useEffect(
    () => () => {
      if (url.current) URL.revokeObjectURL(url.current);
    },
    [],
  );
  const install = async () => {
    setError(undefined);
    try {
      const j = await getApi().pixelInstall();
      setJobId(j.id);
      followJobInApp(j.id, t("job_pixelorama_install"));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const openEditor = async () => {
    setError(undefined);
    try {
      const r = await getApi().openInPixel(scope, path);
      setNote(t("pixelOpened", { app: r.program === "aseprite" ? "Aseprite" : "Pixelorama" }));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const exportFrames = async () => {
    setError(undefined);
    setNote(undefined);
    setBusy("frames");
    try {
      const r = await getApi().pixelFrames(scope, path);
      setFrames(r);
      setNote(t("pixelFramesDone", { n: String(r.files.length), folder: r.folder }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };
  const makeAtlas = async () => {
    setError(undefined);
    setNote(undefined);
    setBusy("atlas");
    try {
      const r = await getApi().pixelAtlas(scope, path);
      setAtlas(r);
      setNote(
        t("pixelAtlasDone", {
          n: String(r.frameCount),
          size: `${r.width}×${r.height}`,
          tres: r.tres,
        }),
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(undefined);
    }
  };
  const open = (p: string) => openCanvas(baseName(p), { kind: "file", scope, path: p });
  const editor = editorOf(path, status);
  const installing = job?.state === "running";
  const px = status?.pixelorama;
  const zoom = sheet ? zoomFor(sheet.width) : 1;
  return (
    <div class="px-view" data-testid="pixel-view">
      <section class="px-bar" aria-label={t("pixelBar")}>
        <div class="px-bar-row">
          {status?.display && readable && (
            <button
              type="button"
              class="vw-btn small"
              title={t("pixelOpenHint", { app: editor })}
              onClick={() => void openEditor()}
            >
              <IconExternal size={13} /> {t("pixelOpen", { app: editor })}
            </button>
          )}
          <button
            type="button"
            class="vw-btn small"
            disabled={!readable || busy !== undefined}
            title={t("pixelFramesHint")}
            onClick={() => void exportFrames()}
          >
            {busy === "frames" ? <IconSpinner size={13} /> : <IconImage size={13} />}{" "}
            {t("pixelFrames")}
          </button>
          <button
            type="button"
            class="vw-btn small primary"
            disabled={!readable || busy !== undefined}
            title={t("pixelAtlasHint")}
            onClick={() => void makeAtlas()}
          >
            {busy === "atlas" ? <IconSpinner size={13} /> : <IconZap size={13} />} {t("pixelAtlas")}
          </button>
          {px?.found && px.version && <span class="dim px-ver">Pixelorama {px.version}</span>}
        </div>
        {status && !readable && px?.canDownload && (
          <div class="px-first">
            <p class="dim px-note">{t("pixelFirstTime", { size: px.size })}</p>
            <button
              type="button"
              class="vw-btn small primary"
              disabled={installing}
              onClick={() => void install()}
            >
              <IconDownload size={13} />{" "}
              {installing ? t("pixelInstalling") : t("pixelInstall", { size: px.size })}
            </button>
          </div>
        )}
        {status && !readable && px && !px.canDownload && (
          <p class="notice error">{t("pixelCannot")}</p>
        )}
        {job && job.state !== "done" && <JobView job={job} cancellable />}
        {error && <p class="notice error">{error}</p>}
        {note && !error && (
          <p class="dim px-note" role="status">
            {note}
          </p>
        )}
        {(frames || atlas) && (
          <div class="px-bar-row">
            {frames?.files[0] && (
              <button
                type="button"
                class="vw-btn small"
                onClick={() => open(frames.files[0] as string)}
              >
                {t("pixelOpenFrame")}
              </button>
            )}
            {atlas && (
              <button type="button" class="vw-btn small" onClick={() => open(atlas.png)}>
                {t("pixelOpenAtlas")}
              </button>
            )}
          </div>
        )}
      </section>
      <div class="px-stage">
        {loading && (
          <p class="dim px-wait">
            <IconSpinner size={14} /> {t("pixelMaking")}
          </p>
        )}
        {sheet && (
          <img
            class="px-sheet"
            src={sheet.url}
            width={sheet.width * zoom}
            height={sheet.height * zoom}
            alt={t("pixelSheetAlt", { name: baseName(path) })}
          />
        )}
        {failed && (
          <div class="notice error px-failed">
            <strong>{t("pixelFailed")}</strong>
            <span class="dim">{failed}</span>
          </div>
        )}
        {!loading && !sheet && !failed && !readable && status && (
          <p class="dim px-wait">{t("pixelNeedsProgram", { name: baseName(path) })}</p>
        )}
        {sheet && <p class="dim px-help">{t("pixelHelp")}</p>}
      </div>
    </div>
  );
}
