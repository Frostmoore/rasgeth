// A Godot project in the Canvas (G41.10, 3.15.0): the bar above `project.godot` with «Prova il
// gioco» (the web export, single thread, opened here in the Canvas in its isolated frame, so the
// agent sees it with canvas_look too) and «Apri in Godot» (the editor, where the server has a
// screen). The first time Godot downloads, and the export templates (1.3 GB) only after a yes.
import { useEffect, useRef, useState } from "preact/hooks";
import type { GodotInfo } from "../../api.js";
import { followJobInApp } from "../../embed.js";
import { lang, t } from "../../i18n.js";
import { IconExternal, IconPlay } from "../../icons.js";
import { getApi, openCanvas } from "../../state.js";
import { askConfirm } from "../dialogs.js";
import { JobView, useJob } from "../ui.js";

/** A Godot project's own file: the one the bar belongs to. */
export const isGameProject = (path: string) => /(^|\/)project\.godot$/i.test(path);

export function GameBar({ scope, path }: { scope: string; path: string }) {
  const [info, setInfo] = useState<GodotInfo>();
  const [jobId, setJobId] = useState<string>();
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const [asking, setAsking] = useState(false);
  const opened = useRef<string | undefined>(undefined);
  const load = () =>
    void getApi()
      .godotInfo(scope, path)
      .then(setInfo, () => setInfo(undefined));
  useEffect(load, [scope, path]);
  const job = useJob(jobId);
  const running = job?.state === "running" || asking;
  // The export is done: the page opens in the Canvas, once.
  useEffect(() => {
    if (job?.state !== "done" || opened.current === job.id) return;
    opened.current = job.id;
    const r = job.result as { path?: string } | undefined;
    if (r?.path) {
      openCanvas(info?.name ?? path.split("/").slice(-2, -1)[0] ?? "game", {
        kind: "file",
        scope,
        path: r.path,
      });
      setNote(t("gameOpened"));
    }
    load();
  }, [job?.state, job?.id]);
  const start = async () => {
    setError(undefined);
    setNote(undefined);
    setAsking(true);
    try {
      let r = await getApi().godotPreview(scope, path, false);
      if ("needs" in r) {
        const size = lang.value === "it" ? r.size.replace(".", ",") : r.size;
        const yes = await askConfirm(t("gameTemplatesTitle"), {
          text: t("gameTemplatesText", { size }),
          yes: t("gameTemplatesYes", { size }),
        });
        if (!yes) return;
        r = await getApi().godotPreview(scope, path, true);
      }
      if ("needs" in r) return;
      setJobId(r.id);
      followJobInApp(r.id, t("job_godot_preview", { name: info?.name ?? path }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAsking(false);
    }
  };
  const openEditor = async () => {
    setError(undefined);
    try {
      await getApi().openInGodot(scope, path);
      setNote(t("gameOpenedGodot"));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const have = info?.version ?? info?.wanted ?? "";
  return (
    <section class="game-bar" aria-label={t("gameBar")}>
      <div class="game-bar-row">
        <button
          type="button"
          class="vw-btn small primary"
          disabled={running || (info !== undefined && !info.found && !info.canDownload)}
          title={t("gameTryHint")}
          onClick={() => void start()}
        >
          <IconPlay size={13} /> {t("gameTry")}
        </button>
        {info?.display && (
          <button
            type="button"
            class="vw-btn small"
            disabled={!info.found}
            title={t("gameOpenGodotHint")}
            onClick={() => void openEditor()}
          >
            <IconExternal size={13} /> {t("gameOpenGodot")}
          </button>
        )}
        {info?.found && info.version && <span class="dim game-bar-ver">Godot {info.version}</span>}
      </div>
      {info && !info.found && info.canDownload && !job && (
        <p class="dim game-bar-note">{t("gameFirstTime", { size: info.size })}</p>
      )}
      {info && !info.found && !info.canDownload && <p class="notice error">{t("gameNoGodot")}</p>}
      {info?.projectVersion && info.advice && (
        <p class="notice game-bar-warn" role="status">
          {t("gameVersionWarn", { asked: info.projectVersion, have })}
        </p>
      )}
      {job && job.state !== "done" && <JobView job={job} cancellable />}
      {error && <p class="notice error">{error}</p>}
      {note && !error && <p class="dim game-bar-note">{note}</p>}
    </section>
  );
}
