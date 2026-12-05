// Generation (G25.3): who makes pictures, videos, speech, music and sound effects, with which
// model and key, one kind per row (shown in Settings, Extensions). The agents' three tools
// (image_generation, video_generation, audio_generation) use what is chosen here.
import {
  MEDIA_PROVIDERS,
  type MediaKind,
  type MediaModel,
  mediaProvider,
  providersByDefault,
  stillOpen,
} from "@redgiant/protocol";
import { useEffect, useState } from "preact/hooks";
import type { SetupState, TriposrStatus } from "../api.js";
import { t } from "../i18n.js";
import { IconDownload } from "../icons.js";
import { getApi } from "../state.js";
import { explain } from "./Brain.js";
import { Choice, DropChoice, Field, JobView, useJob } from "./ui.js";

type Pick = { provider: string; model: string; voice?: string };

/** A provider's key: linked (its own, or the chat key it shares), or a field to paste it. */
function KeyField({
  provider,
  linked,
  onSaved,
}: {
  provider: string;
  linked: boolean;
  onSaved: () => void;
}) {
  const p = mediaProvider(provider);
  const [key, setKey] = useState("");
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState<string>();
  if (!p) return null;
  if (linked && !changing)
    return (
      <div class="row media-key">
        <span class="notice ok">{t("mediaKeyLinked", { name: p.name })}</span>
        <button type="button" class="link" onClick={() => setChanging(true)}>
          {t("remotePasswordChange")}
        </button>
      </div>
    );
  return (
    <form
      class="row media-key"
      onSubmit={(e) => {
        e.preventDefault();
        setError(undefined);
        void getApi()
          .setupMediaKey(provider, key.trim())
          .then(
            () => {
              setKey("");
              setChanging(false);
              onSaved();
            },
            (err: unknown) => setError(explain(err)),
          );
      }}
    >
      <input
        type="password"
        autocomplete="off"
        aria-label={t("mediaKey", { name: p.name })}
        placeholder={p.keyExample}
        value={key}
        onInput={(e) => setKey((e.target as HTMLInputElement).value)}
      />
      <button type="submit" class="primary" disabled={key.trim().length < 8}>
        {t("save")}
      </button>
      <a class="button" href={p.keyUrl} target="_blank" rel="noreferrer">
        {t("mediaGetKey")}
      </a>
      {error && <span class="notice error">{error}</span>}
    </form>
  );
}

/** The words for why the local engine is not offered here. */
const TRIPOSR_WHY = {
  os: "triposrWhy_os",
  arch: "triposrWhy_arch",
  "no-nvidia": "triposrWhy_no_nvidia",
  vram: "triposrWhy_vram",
} as const;
const triposrWhy = (s: TriposrStatus) =>
  t(TRIPOSR_WHY[(s.why ?? "no-nvidia") as keyof typeof TRIPOSR_WHY] ?? "triposrWhy_no_nvidia", {
    vram: String(s.vramGb ?? 0),
    min: String(s.minVramGb),
  });

/**
 * The local 3D engine (G41.14, TripoSR): what it is, its size, and its download with the bar the job
 * reports; or, where it cannot run, why not.
 */
function LocalEngine({ status, onDone }: { status: TriposrStatus; onDone: () => void }) {
  const [jobId, setJobId] = useState<string>();
  const [error, setError] = useState<string>();
  const job = useJob(jobId);
  useEffect(() => {
    if (job?.state === "done") onDone();
  }, [job?.state]);
  const running = job?.state === "running";
  const install = () => {
    setError(undefined);
    getApi()
      .triposrInstall()
      .then(
        (j) => setJobId(j.id),
        (err: unknown) => setError(explain(err)),
      );
  };
  return (
    <div class="media-local" data-testid="triposr-engine">
      <p class="ui-help">{t("triposrIntro", { min: String(status.minVramGb) })}</p>
      <p class="ui-help">
        {t("triposrSizeLine", {
          download: String(status.size.download),
          disk: String(status.size.disk),
        })}
      </p>
      <p class="ui-help">{t("triposrRemoteNote")}</p>
      {!status.offered && (
        <p class="notice error">{t("triposrNotOffered", { why: triposrWhy(status) })}</p>
      )}
      {job && job.state !== "done" && <JobView job={job} cancellable />}
      {error && <p class="notice error">{error}</p>}
      {status.offered && (
        <div class="row">
          <button type="button" class="primary" disabled={running} onClick={install}>
            <IconDownload size={14} />{" "}
            {running
              ? t("triposrDownloading")
              : t("triposrDownload", { download: String(status.size.download) })}
          </button>
        </div>
      )}
    </div>
  );
}

/** The 3D engine's estimated cost with its date, what it takes in and the licence of the output. */
function ModelInfo({ model, local }: { model: MediaModel | undefined; local?: boolean }) {
  if (!model) return null;
  if (local)
    return (
      <div class="media-model-info" data-testid="media-model-info">
        <p class="ui-help">
          {(model.takes ?? []).map((k) => t(`mediaModelTakes_${k}`)).join(" · ")}
        </p>
        <p class="ui-help">{t("triposrFreePrivate")}</p>
      </div>
    );
  return (
    <div class="media-model-info" data-testid="media-model-info">
      {model.takes && (
        <p class="ui-help">{model.takes.map((k) => t(`mediaModelTakes_${k}`)).join(" · ")}</p>
      )}
      <p class="ui-help">
        {model.costUsd !== undefined && model.costOn
          ? t("mediaModelCost", {
              cost: `$${model.costUsd.toFixed(2)}`,
              date: model.costOn.replaceAll("-", "\u2011"),
            })
          : t("mediaModelCostUnknown")}
      </p>
      <p class="ui-help">
        {model.licence === "commercial"
          ? t("mediaModelLicence", { licence: t("mediaModelLicence_commercial") })
          : t("mediaModelLicenceUnknown")}
      </p>
    </div>
  );
}

export function KindRow({
  kind,
  s,
  onChange,
}: {
  kind: MediaKind;
  s: SetupState;
  onChange: () => void;
}) {
  const saved = s.config.media?.[kind];
  const able = providersByDefault(
    MEDIA_PROVIDERS.filter((p) => p.models[kind]?.length),
    (p) => p.models[kind]?.[0],
  );
  const [voices, setVoices] = useState<{ id: string; label: string }[]>();
  const [error, setError] = useState<string>();
  const [changing, setChanging] = useState(false);
  const [tri, setTri] = useState<TriposrStatus>();
  const loadTri = () =>
    void getApi()
      .triposrStatus()
      .then(setTri, () => {});
  useEffect(() => {
    if (kind === "model") loadTri();
  }, [kind]);
  const linked = (id: string) => s.secretsSet.media?.includes(id) ?? false;
  const save = (c: Pick | null) => {
    setError(undefined);
    void getApi()
      .setupMedia(kind, c)
      .then(
        () => {
          setChanging(false);
          onChange();
        },
        (err: unknown) => setError(explain(err)),
      );
  };
  const pick = (id: string) => {
    const p = mediaProvider(id);
    const first = p?.models[kind]?.[0];
    // The local engine is chosen only where it can run: otherwise the reason is said.
    if (p?.local && tri && !tri.offered)
      return setError(t("triposrNotOffered", { why: triposrWhy(tri) }));
    if (p && first)
      save({ provider: id, model: first.id, ...(p.voices?.[0] && { voice: p.voices[0].id }) });
  };
  useEffect(() => {
    if (kind !== "speech" || !saved || !linked(saved.provider)) return setVoices(undefined);
    void getApi()
      .mediaVoices(saved.provider)
      .then(setVoices, () => setVoices([]));
  }, [kind, saved?.provider, linked(saved?.provider ?? "")]);
  const provider = saved ? mediaProvider(saved.provider) : undefined;
  const models = saved
    ? (provider?.models[kind] ?? []).filter(
        (m) => m.id === saved.model || stillOpen([m]).length > 0,
      )
    : [];
  const chosen = models.find((m) => m.id === saved?.model);
  const ready = saved !== undefined && linked(saved.provider);
  // Step 1: who makes it; step 2: its key, with where to get it; then the model (and voice).
  const step = !saved || changing ? 1 : !ready ? 2 : 3;
  return (
    <div class="brain-panel media-kind">
      <div class="row media-kind-head">
        <h3>{t(`media_${kind}`)}</h3>
        <span class={`chip ${ready ? "ok" : "muted"}`}>
          {ready
            ? `${provider?.local ? `${provider.name} (${t("mediaLocal")})` : provider?.name} · ${chosen?.label ?? saved?.model}`
            : saved
              ? t("mediaNeedsKey")
              : t("mediaOff")}
        </span>
      </div>
      <p class="ui-help">{t(`media_${kind}_help`)}</p>
      {chosen?.closes && <p class="ui-help">{t("vcModelCloses", { date: chosen.closes })}</p>}
      {step === 1 && (
        <>
          <p class="media-step">{t("mediaStep1")}</p>
          <Choice<string>
            value={saved ? [saved.provider] : []}
            onChange={([id]) => id && pick(id)}
            options={able.map((p) => ({
              id: p.id,
              title: p.local ? `${p.name} (${t("mediaLocal")})` : p.name,
              description: p.local
                ? tri && !tri.offered
                  ? t("triposrNotOffered", { why: triposrWhy(tri) })
                  : t("triposrChoiceHelp", { download: String(p.localSizeGb?.download ?? 5) })
                : (p.models[kind] ?? [])
                    .map((m) => (m.closes ? `${m.label} (${m.closes})` : m.label))
                    .join(" · "),
              ...(linked(p.id) && {
                badge: p.local ? t("triposrReady", { gpu: "" }) : t("mediaHasKey"),
              }),
            }))}
          />
          {saved && (
            <button type="button" class="link" onClick={() => setChanging(false)}>
              {t("cancel")}
            </button>
          )}
        </>
      )}
      {step === 2 && provider?.local && tri && (
        <>
          <p class="media-step">{t("mediaStep2", { name: provider.name })}</p>
          <LocalEngine status={tri} onDone={onChange} />
          <div class="row">
            <button type="button" class="link" onClick={() => setChanging(true)}>
              {t("mediaOtherProvider")}
            </button>
          </div>
        </>
      )}
      {step === 2 && provider && !provider.local && (
        <>
          <p class="media-step">{t("mediaStep2", { name: provider.name })}</p>
          <ol class="brain-steps">
            <li>
              {t("mediaKeyStep1", { name: provider.name })}{" "}
              <a class="button" href={provider.keyUrl} target="_blank" rel="noreferrer">
                {t("mediaGetKey")}
              </a>
            </li>
            <li>{t("mediaKeyStep2")}</li>
            <li>
              {t("mediaKeyStep3")}
              <KeyField provider={provider.id} linked={false} onSaved={onChange} />
            </li>
          </ol>
          <div class="row">
            <button type="button" class="link" onClick={() => setChanging(true)}>
              {t("mediaOtherProvider")}
            </button>
          </div>
        </>
      )}
      {step === 3 && saved && (
        <>
          <div class="form">
            <Field label={t("model")}>
              <DropChoice
                class="field"
                label={t("model")}
                value={saved.model}
                options={models.map((m) => ({ id: m.id, label: m.label }))}
                onChange={(model) => save({ ...saved, model })}
              />
            </Field>
            {kind === "model" && <ModelInfo model={chosen} local={provider?.local === true} />}
            {kind === "speech" && voices && voices.length > 0 && (
              <Field label={t("mediaVoice")}>
                <DropChoice
                  class="field"
                  label={t("mediaVoice")}
                  value={saved.voice ?? ""}
                  options={[
                    ...(saved.voice ? [] : [{ id: "", label: t("mediaVoiceFirst") }]),
                    ...voices.map((v) => ({ id: v.id, label: v.label })),
                  ]}
                  onChange={(voice) => save({ ...saved, voice })}
                />
              </Field>
            )}
          </div>
          {provider?.local ? (
            <p class="notice ok">{t("triposrReady", { gpu: tri?.gpu ? ` (${tri.gpu})` : "" })}</p>
          ) : (
            <KeyField provider={saved.provider} linked onSaved={onChange} />
          )}
          <div class="row">
            <button type="button" class="link" onClick={() => setChanging(true)}>
              {t("mediaOtherProvider")}
            </button>
            <button type="button" class="link" onClick={() => save(null)}>
              {t("mediaTurnOff")}
            </button>
          </div>
        </>
      )}
      {error && <p class="notice error">{error}</p>}
    </div>
  );
}
