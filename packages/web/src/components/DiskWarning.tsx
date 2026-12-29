// The disk (p3.20.9): how much a project takes (every agent's worktree included) and when the person is told.
import { useEffect, useRef, useState } from "preact/hooks";
import type { DiskWarn, Project } from "../api.js";
import { explain } from "../explain.js";
import { t } from "../i18n.js";
import { getApi } from "../state.js";
import { Slider } from "./SettingsKit.js";

const GB = 1024 ** 3;

/** «73 GB», «2.4 GB», «640 MB». */
export function sizeWord(bytes: number): string {
  if (bytes >= 10 * GB) return `${Math.round(bytes / GB)} GB`;
  if (bytes >= GB) return `${(bytes / GB).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

/** A project's size and its biggest folders; nothing until the server has measured it. */
export function ProjectSize({ project }: { project: Project }) {
  if (project.sizeBytes === undefined) return null;
  const top = (project.sizeTop ?? []).map((f) => `${f.path} ${sizeWord(f.bytes)}`).join(", ");
  return (
    <p class="dim dw-size" data-project-size={project.id}>
      {t("dwSize", { size: sizeWord(project.sizeBytes) })}
      {top && ` · ${t("dwSizeTop", { top })}`}
    </p>
  );
}

const SAVE_AFTER_MS = 700;

/** The two thresholds, saved a moment after the person lets go. */
export function DiskWarningControl() {
  const [now, setNow] = useState<DiskWarn>();
  const [value, setValue] = useState<DiskWarn>();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string>();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    void getApi()
      .diskWarning()
      .then((v) => {
        if (typeof v?.projectGb !== "number" || typeof v.diskPct !== "number") return;
        setNow(v);
        setValue(v);
      })
      .catch(() => {});
    return () => clearTimeout(timer.current);
  }, []);
  if (!value) return null;
  const pick = (next: DiskWarn) => {
    setValue(next);
    setSaved(false);
    setError(undefined);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      void getApi()
        .setDiskWarning(next)
        .then(
          (v) => {
            setNow(v);
            setSaved(true);
          },
          (err) => {
            setError(explain(err));
            if (now) setValue(now);
          },
        );
    }, SAVE_AFTER_MS);
  };
  return (
    <div class="pal dw-control">
      <Slider
        label={t("dwProject")}
        value={value.projectGb}
        min={10}
        max={500}
        step={10}
        onChange={(projectGb) => pick({ ...value, projectGb })}
        format={(n) => t("dwGb", { n: String(n) })}
        help={t("dwProjectHelp")}
      />
      <Slider
        label={t("dwDisk")}
        value={value.diskPct}
        min={50}
        max={95}
        step={5}
        onChange={(diskPct) => pick({ ...value, diskPct })}
        format={(n) => t("dwPct", { n: String(n) })}
        help={t("dwDiskHelp")}
      />
      {saved && (
        <p class="pal-saved" role="status">
          {t("dwSaved")}
        </p>
      )}
      {error && <p class="notice error">{error}</p>}
    </div>
  );
}
