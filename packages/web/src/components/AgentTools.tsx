// An agent's Tools tab (G34.5, the person: «Ovviamente devo poter scegliere agente per agente»): each
// of its tools as for every agent, always on for it, or off; the essential ones locked, with why.
// On top, what its tools weigh on every message now. New conversations only.
import type {
  AgentEditMode,
  AgentException,
  AgentToolState,
  EditorSettings,
  RequestSettings,
  ToolView,
} from "@redgiant/protocol";
import { useEffect, useState } from "preact/hooks";
import type { Agent } from "../api.js";
import { t } from "../i18n.js";
import { IconArrowRight, IconLock } from "../icons.js";
import { attempt, getApi, openTab } from "../state.js";
import { Seg, SwitchRow } from "./SettingsKit.js";
import { ToolKits } from "./ToolKits.js";
import {
  aboutTokens,
  NewOnly,
  ToolGroups,
  ToolSearch,
  ToolText,
  toolName,
  useToolsView,
} from "./ToolsPage.js";

type Pick = "default" | AgentToolState;

/**
 * The rule for this agent's edits of files open in the Canvas (G37.1): right away (highlighted,
 * undoable) or as proposals the person accepts. A file's own choice, in its editor, wins.
 */
export function AgentEditRule({ agent }: { agent: Agent }) {
  const [s, setS] = useState<EditorSettings>();
  useEffect(() => {
    void getApi()
      .editorSettings()
      .then(
        (r) => setS(r.settings),
        () => {},
      );
  }, [agent.id]);
  if (!s) return null;
  const pick = (mode: AgentEditMode) => {
    const next = { ...s, agents: { ...s.agents } };
    if (mode === "now") delete next.agents[agent.id];
    else next.agents[agent.id] = mode;
    setS(next);
    void attempt(() => getApi().setEditorSettings(next));
  };
  return (
    <section class="tl-section tl-edit-rule">
      <h4>{t("stEditorTitle")}</h4>
      <p class="tl-lead">{t("stEditorLead")}</p>
      <Seg
        value={s.agents[agent.id] ?? "now"}
        label={t("stEditorTitle")}
        options={[
          ["now", t("docModeNow")],
          ["propose", t("docModePropose")],
        ]}
        onChange={pick}
      />
    </section>
  );
}

/** A number a person typed (a comma or a point), or undefined when it is not a positive one. */
const cap = (v: string): number | undefined => {
  const n = Number(v.trim().replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/**
 * What this agent may do without asking, whatever the three switches of Settings > Requests to
 * you say (2026-12-03): pay (with an optional cap for one payment and for a day, above which it
 * asks), send keys, change the protections. Saved in the person's settings, by agent.
 */
export function AgentPermissionRule({ agent }: { agent: Agent }) {
  const [s, setS] = useState<RequestSettings>();
  useEffect(() => {
    void getApi()
      .requestSettings()
      .then(
        (r) => setS(r.settings),
        () => {},
      );
  }, [agent.id]);
  if (!s) return null;
  const mine: AgentException = s.agentExceptions[agent.id] ?? {};
  const save = (next: AgentException) => {
    const agents = { ...s.agentExceptions };
    if (!next.payments?.allow && !next.secrets && !next.protections) delete agents[agent.id];
    else agents[agent.id] = next;
    const all = { ...s, agentExceptions: agents };
    setS(all);
    void attempt(() => getApi().setRequestSettings(all));
  };
  const pay = mine.payments;
  const num = (v: number | undefined) => (v === undefined ? "" : String(v));
  const setCap = (k: "perOperation" | "perDay", v: string) => {
    const { [k]: _was, ...rest } = pay ?? { allow: true };
    const n = cap(v);
    save({ ...mine, payments: { ...rest, allow: true, ...(n !== undefined && { [k]: n }) } });
  };
  return (
    <section class="tl-section tl-perm-rule">
      <h4>{t("agPermTitle")}</h4>
      <p class="tl-lead">{t("agPermLead")}</p>
      <SwitchRow
        title={t("agPermPay")}
        on={pay?.allow === true}
        onChange={(on) =>
          save({ ...mine, payments: on ? { ...(pay ?? {}), allow: true } : { allow: false } })
        }
      />
      {pay?.allow === true && (
        <div class="tl-perm-caps">
          {(
            [
              ["perOperation", "agPermPerOp"],
              ["perDay", "agPermPerDay"],
            ] as const
          ).map(([k, label]) => (
            <label key={k} class="st-field">
              <span class="wz-lb">{t(label)}</span>
              <input
                type="text"
                inputMode="decimal"
                placeholder={t("agPermNoCap")}
                value={num(pay[k])}
                onChange={(e) => setCap(k, (e.target as HTMLInputElement).value)}
              />
            </label>
          ))}
        </div>
      )}
      <SwitchRow
        title={t("agPermKeys")}
        on={mine.secrets === true}
        onChange={(on) => save({ ...mine, secrets: on })}
      />
      <SwitchRow
        title={t("agPermProt")}
        on={mine.protections === true}
        onChange={(on) => save({ ...mine, protections: on })}
      />
    </section>
  );
}

export function AgentTools({ agent }: { agent: Agent }) {
  const { view, setView, error, setError, load } = useToolsView(agent.id);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const choose = async (e: ToolView, pick: Pick) => {
    if (!view || e.essential) return;
    const own = pick === "default" ? null : pick;
    const kit = view.kits.find((k) => k.id === e.kit)?.state ?? "auto";
    const state = own ?? (e.global ? kit : "off");
    const entries = view.entries.map((x) =>
      x.id === e.id ? { ...x, own, state, on: state !== "off" } : x,
    );
    setView({
      ...view,
      entries,
      total: entries.filter((x) => x.state === "on").reduce((n, x) => n + x.tokens, 0),
      saved: entries.filter((x) => x.state !== "on").reduce((n, x) => n + x.tokens, 0),
    });
    setBusy(true);
    try {
      await getApi().setAgentTools(agent.id, { [e.id]: pick });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      await load();
    }
  };
  return (
    <div class="tl-agent">
      <p class="tl-lead">{t("toolsAgentLead")}</p>
      {error && <p class="tl-error">{t("toolsError", { error })}</p>}
      {!view && !error && <p class="tl-loading">{t("toolsLoading")}</p>}
      {view && (
        <>
          <div class="tl-sum">
            <div class="tl-sum-box">
              <b>{t("toolsAgentTotal", { name: agent.name, n: aboutTokens(view.total) })}</b>
              <span>
                {view.saved > 0
                  ? t("kitRest", { n: aboutTokens(view.saved) })
                  : t("toolsNoneSaved")}
              </span>
            </div>
          </div>
          <NewOnly />
          <ToolKits
            view={view}
            setView={setView}
            setError={setError}
            load={load}
            agentName={agent.name}
          />
          <AgentEditRule agent={agent} />
          <AgentPermissionRule agent={agent} />
          <button
            type="button"
            class="wz-btn small tl-all"
            onClick={() =>
              openTab({ id: "settings", type: "settings", title: t("settings"), section: "tools" })
            }
          >
            {t("toolsOpenAll")} <IconArrowRight size={16} />
          </button>
          <ToolSearch q={q} onChange={setQ} />
          <ToolGroups
            entries={view.entries}
            q={q}
            row={(e) => (
              <div
                key={e.id}
                class={`tl-row tl-row-agent${e.on ? " on" : ""}${e.essential ? " locked" : ""}`}
                data-tool={e.id}
              >
                <ToolText e={e} />
                {e.essential ? (
                  <span class="tl-locked">
                    <IconLock size={16} /> {t("toolsLocked")}
                  </span>
                ) : (
                  <div class={`tl-pick${busy ? " busy" : ""}`}>
                    <Seg<Pick>
                      label={toolName(e.id)}
                      value={e.own ?? "default"}
                      onChange={(p) => void choose(e, p)}
                      options={[
                        [
                          "default",
                          !e.global
                            ? t("toolsDefaultOff")
                            : view.kits.find((k) => k.id === e.kit)?.state === "auto"
                              ? t("kitAsAll", { state: t("kitAuto") })
                              : t("toolsDefaultOn"),
                        ],
                        ["on", t("toolsAlways")],
                        ["off", t("toolsOff")],
                      ]}
                    />
                  </div>
                )}
              </div>
            )}
          />
        </>
      )}
    </div>
  );
}
