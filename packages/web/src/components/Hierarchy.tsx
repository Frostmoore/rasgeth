// The agents page (2026-11-03, chosen on the board "RedGiant: la pagina degli agenti"): two views
// the person switches between, a tree (an org chart: God on top, the personal agents, each
// project in its own frame) and cards grouped by where they work. Clicking an agent opens all
// its settings in a centred window like every other (2026-11-07; a sheet from below on a
// phone; before, a panel docked on the right or a drawer). Drawn as the wizard since 2026-11-06
// (the person: «tutte le pagine delle impostazioni con lo stesso stile del wizard»): a big
// heading, segments, a switch, nodes and cards lit by border and background (never a check
// mark), and the forms to create an agent in the wizard's windows.
import { hasOwnMascot } from "@redgiant/mascot";
import { useEffect, useState } from "preact/hooks";
import type { Agent, Budget } from "../api.js";
import { roleText, t, tOptional } from "../i18n.js";
import { IconEye, IconPlay, IconPlus } from "../icons.js";
import {
  agents,
  attempt,
  budgets,
  getApi,
  offerPromptRewrite,
  openAgent,
  projects,
  refresh,
  refreshTeamOrder,
  sessionRows,
  teamOrderPref,
} from "../state.js";
import { SysTitle } from "../systems.js";
import { orderAgents, sessionUse } from "../team-order.js";
import { substantialChange } from "../word-diff.js";
import { ConnectionsTab } from "./AgentConnections.js";
import { AgentKnowledge } from "./AgentKnowledge.js";
import { AgentMemory } from "./AgentMemory.js";
import { askInspector } from "./AgentMenu.js";
import { AgentTools } from "./AgentTools.js";
import { AgentWizard } from "./AgentWizard.js";
import { LimitEditor } from "./Budgets.js";
import { ProjectSize } from "./DiskWarning.js";
import { askConfirm } from "./dialogs.js";
import { Mascot } from "./Mascot.js";
import { modelName } from "./ModelMenu.js";
import { ModelSelect, useModels } from "./ModelSelect.js";
import { AgentLimitControl } from "./ProjectAgentLimit.js";
import { PromptEditor } from "./PromptEditor.js";
import { RemoveAgentDialog, RemovedAgentsList, removable, resumeStopped } from "./RemovedAgents.js";
import { Acts, Head, Seg, Sub, Switch } from "./SettingsKit.js";
import { OrderSeg, TileMover, useTileDrag } from "./TeamOrder.js";
import { AtWorkCard } from "./TurnLine.js";
import { DropChoice, Modal } from "./ui.js";

const CHILDREN: Record<Agent["kind"], Agent["kind"][]> = {
  god: ["demigod", "orchestrator", "inspector", "assistant"],
  demigod: [],
  orchestrator: ["agent"],
  agent: ["subagent"],
  subagent: [],
  inspector: [],
  assistant: [],
};
const MODES = ["auto", "manual", "plan", "readonly"] as const;
type View = "tree" | "cards";
type PanelTab =
  | "general"
  | "model"
  | "limits"
  | "behaviour"
  | "memory"
  | "knowledge"
  | "connections"
  | "tools";

const canAddUnder = (a: Agent) =>
  a.status === "active" && CHILDREN[a.kind].some((k) => k !== "subagent");
const projectName = (id: string | null) =>
  (id && projects.value.find((p) => p.id === id)?.name) || id || "";

function NewAgentForm({ parent, onDone }: { parent: Agent | null; onDone: () => void }) {
  const kinds = parent
    ? CHILDREN[parent.kind].filter((k) => k !== "subagent")
    : (["god"] as Agent["kind"][]);
  const models = useModels();
  const [kind, setKind] = useState<Agent["kind"]>(kinds[0] ?? "god");
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [project, setProject] = useState(parent?.projectId ?? projects.value[0]?.id ?? "");
  const [model, setModel] = useState<Agent["model"] | null>(null);
  const [mode, setMode] = useState("auto");
  const submit = async (e: Event) => {
    e.preventDefault();
    const created = await attempt(() =>
      getApi().createAgent({
        kind,
        name,
        parentId: parent?.id ?? null,
        ...(role && { role }),
        ...((kind === "orchestrator" || kind === "inspector") && { projectId: project }),
        ...(model && { model }),
        mode,
      }),
    );
    if (created) {
      await refresh();
      onDone();
    }
  };
  return (
    <form class="st-form" onSubmit={(e) => void submit(e)}>
      {kinds.length > 1 && (
        // biome-ignore lint/a11y/noLabelWithoutControl: the control is the DropChoice inside it.
        <label class="st-field">
          <span class="wz-lb">{t("kind")}</span>
          <DropChoice<Agent["kind"]>
            class="field"
            label={t("kind")}
            value={kind}
            options={kinds.map((k) => ({ id: k, label: t(`kind_${k}`) }))}
            onChange={setKind}
          />
        </label>
      )}
      <label class="st-field">
        <span class="wz-lb">{t("name")}</span>
        <input
          class="wz-field"
          required
          value={name}
          onInput={(e) => setName((e.target as HTMLInputElement).value)}
        />
      </label>
      <label class="st-field">
        <span class="wz-lb">{t("agentWhatItDoes")}</span>
        <input
          class="wz-field"
          value={role}
          onInput={(e) => setRole((e.target as HTMLInputElement).value)}
        />
      </label>
      {(kind === "orchestrator" || kind === "inspector") && (
        // biome-ignore lint/a11y/noLabelWithoutControl: the control is the DropChoice inside it.
        <label class="st-field">
          <span class="wz-lb">{t("projects")}</span>
          <DropChoice
            class="field"
            label={t("projects")}
            value={project}
            options={projects.value.map((p) => ({ id: p.id, label: p.name }))}
            onChange={setProject}
          />
        </label>
      )}
      {models && (
        <div class="st-field">
          <span class="wz-lb">{t("model")}</span>
          <ModelSelect
            models={models}
            value={model ?? null}
            label={t("model")}
            empty={kind === "god" ? t("agentModelDefault") : t("agentModelInherit")}
            onChange={setModel}
          />
        </div>
      )}
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the control is the DropChoice inside it. */}
      <label class="st-field">
        <span class="wz-lb">{t("mode")}</span>
        <DropChoice
          class="field"
          label={t("mode")}
          value={mode}
          options={MODES.map((x) => ({ id: x, label: t(`agentMode_${x}`) }))}
          onChange={setMode}
        />
      </label>
      <Acts>
        <button type="button" class="wz-btn quiet" onClick={onDone}>
          {t("cancel")}
        </button>
        <button type="submit" class="wz-btn primary">
          {t("create")}
        </button>
      </Acts>
    </form>
  );
}

/** Name and what it does; for working agents, the projects it also works for. */
function GeneralTab({ agent }: { agent: Agent }) {
  const [name, setName] = useState(agent.name);
  // A built-in description is shown, and kept, in the interface's language.
  const shownRole = roleText(agent.role) ?? "";
  const [role, setRole] = useState(shownRole);
  const [saved, setSaved] = useState(false);
  const changed = name.trim() !== agent.name || role.trim() !== shownRole;
  const save = async () => {
    const ok = await attempt(() =>
      getApi().configureAgent(agent.id, {
        ...(name.trim() && name.trim() !== agent.name && { name: name.trim() }),
        ...(role.trim() && role.trim() !== shownRole && { role: role.trim() }),
      }),
    );
    if (ok) {
      // A new job (G36.14): offer to have God rewrite its instructions.
      if (role.trim() && substantialChange(shownRole, role.trim()))
        offerPromptRewrite(agent.id, true);
      await refresh();
      setSaved(true);
    }
  };
  const assignable = agent.kind === "agent" || agent.kind === "assistant";
  const assign = (id: string, on: boolean) => {
    const next = new Set(agent.projects ?? []);
    if (on) next.add(id);
    else next.delete(id);
    void attempt(() => getApi().configureAgent(agent.id, { projects: [...next] })).then(refresh);
  };
  const [newFace, setNewFace] = useState(false);
  // «Change mascot» (G40.2): explicit, confirmed; renaming never changes the face.
  const changeMascot = async () => {
    if (!(await askConfirm(t("mascotChangeAsk", { name: agent.name }), { yes: t("mascotChange") })))
      return;
    if (await attempt(() => getApi().changeMascot(agent.id))) {
      await refresh();
      setNewFace(true);
    }
  };
  return (
    <div class="st-form">
      <div class="st-field mascot-field">
        <Mascot agent={agent} size={128} />
        <div class="mascot-field-text">
          <span class="wz-lb">{t("mascotTitle")}</span>
          <span class="ui-help">
            {t(
              agent.kind === "god"
                ? "mascotGodHelp"
                : hasOwnMascot(agent)
                  ? "mascotHelp"
                  : "mascotSubHelp",
            )}
          </span>
          {agent.kind !== "god" && hasOwnMascot(agent) && agent.status === "active" && (
            <div class="st-save">
              {newFace && <span class="st-on">{t("mascotChanged")}</span>}
              <button type="button" class="wz-btn small" onClick={() => void changeMascot()}>
                {t("mascotChange")}
              </button>
            </div>
          )}
        </div>
      </div>
      <label class="st-field">
        <span class="wz-lb">{t("name")}</span>
        <input
          class="wz-field"
          value={name}
          onInput={(e) => {
            setName((e.target as HTMLInputElement).value);
            setSaved(false);
          }}
        />
      </label>
      <label class="st-field">
        <span class="wz-lb">{t("agentWhatItDoes")}</span>
        <span class="ui-help">{t("agentWhatItDoesHelp")}</span>
        <textarea
          class="wz-field"
          rows={3}
          value={role}
          onInput={(e) => {
            setRole((e.target as HTMLTextAreaElement).value);
            setSaved(false);
          }}
        />
      </label>
      <div class="st-save">
        {saved && <span class="st-on">{t("agentSaved")}</span>}
        <button
          type="button"
          class="wz-btn small primary"
          disabled={!changed}
          onClick={() => void save()}
        >
          {t("save")}
        </button>
      </div>
      {assignable && projects.value.length > 0 && (
        <fieldset class="st-field st-projects">
          <legend class="wz-lb">{t("asstProjects")}</legend>
          <span class="ui-help">{t("asstProjectsHelp", { name: agent.name })}</span>
          <div class="wz-chips">
            {projects.value
              .filter((p) => p.id !== agent.projectId)
              .map((p) => (
                <button
                  type="button"
                  key={p.id}
                  class={`wz-chip ${agent.projects?.includes(p.id) ? "on" : ""}`}
                  aria-pressed={agent.projects?.includes(p.id) ?? false}
                  onClick={() => assign(p.id, !agent.projects?.includes(p.id))}
                >
                  {p.name}
                </button>
              ))}
          </div>
        </fieldset>
      )}
    </div>
  );
}

function ModelTab({ agent }: { agent: Agent }) {
  const models = useModels();
  const [saved, setSaved] = useState(false);
  if (!models) return <p class="dim">{t("loading")}</p>;
  return (
    <div class="st-form">
      <p class="ui-help">{agent.kind === "god" ? t("agentModelGodHelp") : t("agentModelHelp")}</p>
      <ModelSelect
        models={models}
        value={agent.model ?? null}
        empty={agent.kind === "god" ? t("agentModelDefault") : t("agentModelInherit")}
        label={`${t("model")}: ${agent.name}`}
        onChange={(m) =>
          void attempt(() => getApi().configureAgent(agent.id, { model: m })).then(async (r) => {
            if (r === undefined) return;
            await refresh();
            setSaved(true);
          })
        }
      />
      {saved && <span class="st-on">{t("agentModelSaved")}</span>}
    </div>
  );
}

function LimitsTab({ agent }: { agent: Agent }) {
  const row: Budget = budgets.value.find((b) => b.scope === "agent" && b.id === agent.id) ?? {
    scope: "agent",
    id: agent.id,
    limit: {},
    used: { usd: 0, tokens: 0 },
  };
  return (
    <div class="st-form">
      <p class="ui-help">{t("agentLimitHelp")}</p>
      <div class="st-field">
        <span class="wz-lb">{t("agentSpent")}</span>
        <strong class="st-big">${row.used.usd.toFixed(2)}</strong>
      </div>
      <div class="st-field">
        <span class="wz-lb">{t("limit")}</span>
        <LimitEditor row={row} onSaved={() => void refresh()} />
      </div>
    </div>
  );
}

function BehaviourTab({ agent }: { agent: Agent }) {
  const mode = agent.mode ?? "auto";
  const set = (m: string) =>
    void attempt(() => getApi().configureAgent(agent.id, { mode: m })).then(refresh);
  return (
    <div class="st-form">
      <p class="ui-help">{t("agentModeHelp")}</p>
      <div class="wz-opt">
        {MODES.map((m) => (
          <button
            type="button"
            key={m}
            class={mode === m ? "on" : ""}
            aria-pressed={mode === m}
            onClick={() => set(m)}
          >
            <b>{t(`agentMode_${m}`)}</b>
            <small>{t(`agentModeExplain_${m}`)}</small>
          </button>
        ))}
      </div>
      {/* Its instructions, built-in or its own, always shown (2026-11-06). */}
      <PromptEditor
        key={`${agent.id}-${agent.name}-${agent.role ?? ""}`}
        load={() => getApi().agentPrompt(agent.id)}
        save={(text) => getApi().setAgentPrompt(agent.id, text)}
        target={{ agentId: agent.id }}
        help={t("agentInstructionsHelp")}
      />
    </div>
  );
}

/**
 * Everything that can change in an agent, in tabs, in a centred window like every other (2026-11-07,
 * the person: «facci una modale, e uniforma l'interfaccia col resto delle modali»); a sheet from
 * below on a phone. Its buttons stay in the window's bottom bar.
 */
export function AgentPanel({
  agent,
  onClose,
  onAdd,
}: {
  agent: Agent;
  onClose: () => void;
  /** Opens the window to add an agent under this one. */
  onAdd: (a: Agent) => void;
}) {
  const [tab, setTab] = useState<PanelTab>("general");
  const [removing, setRemoving] = useState(false);
  /** What «Stop» or «Resume» did (p3.8.9), in words. */
  const [said, setSaid] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);
  const active = agent.status === "active";
  const tabs: PanelTab[] =
    agent.kind === "demigod"
      ? ["general", "model", "limits", "behaviour", "tools"]
      : ["general", "model", "limits", "behaviour", "memory", "knowledge", "connections", "tools"];
  // «Remove» (p3.8.9): for a stopped agent too; never God, Demi-God or the Chat.
  const remove = removable(agent) && (
    <button type="button" class="wz-btn quiet st-danger" onClick={() => setRemoving(true)}>
      {t("agentRemove")}
    </button>
  );
  const foot = active ? (
    <>
      {agent.kind !== "god" && (
        <button
          type="button"
          class="wz-btn quiet st-danger"
          onClick={async () => {
            // A pause (p3.8.9): the window says so, and that «Remove» is another thing.
            if (
              !(await askConfirm(t("agentStopAsk", { name: agent.name }), {
                text: t("agentStopConfirm"),
                danger: true,
                yes: t("agentStopYes"),
              }))
            )
              return;
            const r = await attempt(() => getApi().stopAgent(agent.id));
            if (r)
              setSaid({
                ok: true,
                text:
                  r.waiting > 0
                    ? t("agentStoppedTasks", { name: agent.name, n: String(r.waiting) })
                    : t("agentStoppedNone", { name: agent.name }),
              });
            await refresh();
          }}
        >
          {t("stop")}
        </button>
      )}
      {remove}
      <span class="spacer" />
      {canAddUnder(agent) && (
        <button type="button" class="wz-btn" onClick={() => onAdd(agent)}>
          <IconPlus size={16} /> {t("agentAddShort")}
        </button>
      )}
      <button
        type="button"
        class="wz-btn primary"
        onClick={() => void attempt(() => openAgent(agent))}
      >
        {t("agentOpenChat")}
      </button>
    </>
  ) : (
    <>
      {remove}
      <span class="spacer" />
      {/* Stopped is a pause (p3.8.9): «Resume» brings it back, its open tasks go on. */}
      <button
        type="button"
        class="wz-btn primary"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void resumeStopped(agent).then((r) => {
            setBusy(false);
            setSaid(r);
          });
        }}
      >
        <IconPlay size={14} /> {t("agentResume")}
      </button>
    </>
  );
  return (
    <>
      <Modal
        wide
        class="agent-panel-modal"
        title={agent.name}
        icon={<Mascot agent={agent} size={48} />}
        sub={
          <>
            {t(`kind_${agent.kind}`)}
            {agent.projectId ? ` · ${projectName(agent.projectId)}` : ""}
            {!active && <span class="chip muted">{t("stopped")}</span>}
          </>
        }
        onClose={onClose}
        foot={foot}
      >
        {said && (
          <p class={`notice ${said.ok ? "ok" : "error"} st-said`} role="status">
            {said.text}
          </p>
        )}
        {!active && !said && (
          <p class="notice st-paused" role="status">
            {t("agentStoppedLead")}
          </p>
        )}
        <div
          class="agent-panel-tabs wz-seg st-tabs"
          role="tablist"
          aria-label={t("agentSettingsOf", { name: agent.name })}
        >
          {tabs.map((x) => (
            <button
              type="button"
              role="tab"
              key={x}
              aria-selected={tab === x}
              class={tab === x ? "on" : ""}
              onClick={() => setTab(x)}
            >
              {t(`agentTab_${x}`)}
            </button>
          ))}
        </div>
        <div class="agent-panel-body" key={`${agent.id}-${tab}`}>
          {tab === "general" && <GeneralTab agent={agent} />}
          {tab === "model" && <ModelTab agent={agent} />}
          {tab === "limits" && <LimitsTab agent={agent} />}
          {tab === "behaviour" && <BehaviourTab agent={agent} />}
          {tab === "memory" && <AgentMemory agent={agent} />}
          {tab === "knowledge" && <AgentKnowledge agent={agent} />}
          {tab === "connections" && <ConnectionsTab agent={agent} />}
          {tab === "tools" && <AgentTools agent={agent} />}
        </div>
      </Modal>
      {/* After the panel, on top of it (a window of its own, never inside another). */}
      {removing && (
        <RemoveAgentDialog
          agent={agent}
          onClose={(removed) => {
            setRemoving(false);
            if (removed) onClose();
          }}
        />
      )}
    </>
  );
}

/** One agent in the tree. */
/** A project's Inspector (p3.20.6): its mascot when it exists, else a drawn eye; a click opens its
 * floating chat (the inspector is made on first use, so it works before it exists). */
function InspectorEntry({ projectId, card }: { projectId: string; card?: boolean }) {
  const agent = agents.value.find(
    (a) => a.kind === "inspector" && a.projectId === projectId && !a.subprojectId,
  );
  return (
    <button
      type="button"
      class={`${card ? "agent-tile" : "org-node"} inspector`}
      data-testid={`inspector-entry-${projectId}`}
      title={t("askInspectorMenu")}
      onClick={() => askInspector(projectId)}
    >
      {agent ? (
        <Mascot agent={agent} size={card ? 48 : 32} />
      ) : (
        <span class="inspector-face" aria-hidden="true">
          <IconEye size={card ? 24 : 16} />
        </span>
      )}
      <span class={card ? "agent-tile-name" : "org-node-text"}>
        <strong>{t("inspector")}</strong>
        <span class="dim">{t("askInspectorMenu")}</span>
      </span>
    </button>
  );
}

function OrgNode({
  agent,
  selected,
  select,
  assigned,
}: {
  agent: Agent;
  selected: string | null;
  select: (a: Agent) => void;
  assigned?: boolean;
}) {
  return (
    <button
      type="button"
      class={`org-node ${agent.kind} ${agent.status} ${selected === agent.id ? "selected" : ""} ${assigned ? "assigned" : ""}`}
      aria-pressed={selected === agent.id}
      title={roleText(agent.role)}
      onClick={() => select(agent)}
    >
      <Mascot agent={agent} size={32} />
      <span class="org-node-text">
        <strong>{agent.name}</strong>
        <span class="dim">
          {assigned ? t("assignedChip") : roleText(agent.role) || t(`kind_${agent.kind}`)}
        </span>
      </span>
    </button>
  );
}

function Subtree({
  agent,
  list,
  selected,
  select,
  add,
}: {
  agent: Agent;
  list: Agent[];
  selected: string | null;
  select: (a: Agent) => void;
  add: (a: Agent) => void;
}) {
  const kids = list.filter(
    (a) => a.parentId === agent.id && a.kind !== "orchestrator" && a.kind !== "inspector",
  );
  // Agents of other places assigned to this project hang under its orchestrator, dashed.
  const assigned =
    agent.kind === "orchestrator"
      ? list.filter(
          (a) =>
            a.projectId !== agent.projectId &&
            agent.projectId !== null &&
            a.projects?.includes(agent.projectId),
        )
      : [];
  const plus = agent.kind === "orchestrator" && agent.status === "active";
  return (
    <>
      <OrgNode agent={agent} selected={selected} select={select} />
      {(kids.length > 0 || assigned.length > 0 || plus) && (
        <ul>
          {kids.map((k) => (
            <li key={k.id}>
              <Subtree agent={k} list={list} selected={selected} select={select} add={add} />
            </li>
          ))}
          {assigned.map((k) => (
            <li key={`as-${k.id}`}>
              <OrgNode agent={k} selected={selected} select={select} assigned />
            </li>
          ))}
          {plus && (
            <li>
              <button type="button" class="org-add" onClick={() => add(agent)}>
                <IconPlus size={13} /> {t("agentAddShort")}
              </button>
            </li>
          )}
        </ul>
      )}
    </>
  );
}

/** A project's frame in the tree: its orchestrator's team and its inspector. */
function ProjectFrame(props: {
  projectId: string;
  list: Agent[];
  selected: string | null;
  select: (a: Agent) => void;
  add: (a: Agent) => void;
  framed: boolean;
}) {
  const leads = props.list.filter(
    (a) => a.projectId === props.projectId && a.kind === "orchestrator",
  );
  const inner = (
    <ul>
      {leads.map((a) => (
        <li key={a.id}>
          <Subtree
            agent={a}
            list={props.list}
            selected={props.selected}
            select={props.select}
            add={props.add}
          />
        </li>
      ))}
    </ul>
  );
  if (!props.framed)
    return (
      <>
        {inner}
        <InspectorEntry projectId={props.projectId} />
      </>
    );
  return (
    <div class="org-project">
      <span class="org-project-name">{projectName(props.projectId)}</span>
      {leads.length ? inner : <p class="dim">{t("noOrchestrator")}</p>}
      <InspectorEntry projectId={props.projectId} />
    </div>
  );
}

function TreeView({
  list,
  projectId,
  selected,
  select,
  add,
}: {
  list: Agent[];
  projectId: string | null;
  selected: string | null;
  select: (a: Agent) => void;
  add: (a: Agent) => void;
}) {
  if (projectId)
    return (
      <div class="org">
        <ProjectFrame
          projectId={projectId}
          list={list}
          selected={selected}
          select={select}
          add={add}
          framed={false}
        />
      </div>
    );
  const roots = list.filter((a) => a.parentId === null);
  const projectIds = [
    ...new Set(
      list
        .filter((a) => a.kind === "orchestrator" || a.kind === "inspector")
        .map((a) => a.projectId)
        .filter((p): p is string => !!p),
    ),
  ];
  return (
    <div class="org">
      <ul>
        {roots.map((root) => (
          <li key={root.id}>
            <OrgNode agent={root} selected={selected} select={select} />
            <ul>
              {/* Demi-God and the personal agents in one column: the tree stays narrow. */}
              {(() => {
                const near = list.filter(
                  (a) =>
                    a.parentId === root.id && a.kind !== "orchestrator" && a.kind !== "inspector",
                );
                return near.length > 0 ? (
                  <li key="near">
                    <div class="org-project org-group">
                      <span class="org-project-name">{t("agentsGroupNear")}</span>
                      <div class="org-stack">
                        {near.map((a) => (
                          <OrgNode key={a.id} agent={a} selected={selected} select={select} />
                        ))}
                      </div>
                    </div>
                  </li>
                ) : null;
              })()}
              {root.kind === "god" &&
                projectIds.map((p) => (
                  <li key={`p-${p}`}>
                    <ProjectFrame
                      projectId={p}
                      list={list}
                      selected={selected}
                      select={select}
                      add={add}
                      framed
                    />
                  </li>
                ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Card({
  agent,
  selected,
  select,
  assigned,
}: {
  agent: Agent;
  selected: string | null;
  select: (a: Agent) => void;
  assigned?: boolean;
}) {
  return (
    <button
      type="button"
      class={`agent-tile ${agent.status} ${selected === agent.id ? "selected" : ""} ${assigned ? "assigned" : ""}`}
      title={roleText(agent.role)}
      onClick={() => select(agent)}
    >
      <span class="agent-tile-head">
        <Mascot agent={agent} size={48} />
        <span class="agent-tile-name">
          <strong>{agent.name}</strong>
          <span class="dim">{assigned ? t("assignedChip") : t(`kind_${agent.kind}`)}</span>
        </span>
      </span>
      {agent.role && <span class="agent-tile-role">{roleText(agent.role)}</span>}
      <span class="agent-tile-chips">
        <span class="chip">{agent.model ? modelName(agent.model.model) : t("agentModelNone")}</span>
        <span class="chip">{tOptional(`agentMode_${agent.mode ?? "auto"}`) ?? agent.mode}</span>
        {agent.status === "stopped" && <span class="chip muted">{t("stopped")}</span>}
      </span>
    </button>
  );
}

function CardsView({
  list,
  projectId,
  selected,
  select,
}: {
  list: Agent[];
  projectId: string | null;
  selected: string | null;
  select: (a: Agent) => void;
}) {
  const { drag, start } = useTileDrag();
  const manual = teamOrderPref.value.teamOrder === "mine";
  const groups: {
    title: string;
    agents: Agent[];
    assigned?: Agent[];
    project?: boolean;
    projectId?: string;
  }[] = [];
  if (!projectId) {
    groups.push({
      title: t("agentsGroupLead"),
      agents: list.filter((a) => a.kind === "god" || a.kind === "demigod"),
    });
    groups.push({
      title: t("agentsGroupPersonal"),
      agents: list.filter((a) => a.kind === "assistant"),
    });
  }
  const ids = projectId
    ? [projectId]
    : [...new Set(list.map((a) => a.projectId).filter((p): p is string => !!p))];
  for (const p of ids)
    groups.push({
      title: projectName(p),
      agents: list.filter(
        (a) => a.projectId === p && a.kind !== "assistant" && a.kind !== "inspector",
      ),
      assigned: list.filter((a) => a.projectId !== p && a.projects?.includes(p)),
      project: true,
      projectId: p,
    });
  // The projects' groups follow their agents' order, so the arrow keys move a tile across them too
  // (p3.20.3): with one agent per project that is how a project moves.
  const across = groups.filter((g) => g.project).flatMap((g) => g.agents.map((x) => x.id));
  return (
    <div class="agent-groups">
      {groups
        .filter((g) => g.agents.length || g.assigned?.length || g.project)
        .map((g) => (
          <section key={g.title} class="agent-group">
            <h3>{g.title}</h3>
            <div class="agent-tiles">
              {g.agents.map((a) => (
                <div
                  key={a.id}
                  class={`agent-tile-wrap${manual ? " ordering" : ""}${drag?.id === a.id ? " dragging" : ""}${drag?.target?.id === a.id ? (drag.target.after ? " drop-after" : " drop-before") : ""}`}
                  data-agent-id={a.id}
                >
                  <Card agent={a} selected={selected} select={select} />
                  {manual && (
                    <TileMover
                      agent={a}
                      group={g.project ? across : g.agents.map((x) => x.id)}
                      startDrag={start}
                    />
                  )}
                </div>
              ))}
              {g.assigned?.map((a) => (
                <Card key={`as-${a.id}`} agent={a} selected={selected} select={select} assigned />
              ))}
              {g.project && g.projectId && <InspectorEntry projectId={g.projectId} card />}
            </div>
          </section>
        ))}
    </div>
  );
}

const savedView = (): View =>
  localStorage.getItem("rg.agentsView") === "cards" ? "cards" : "tree";

/** The agents page; with a project, only that project's agents (its page in the left bar). */
function AgentsPage({ projectId = null }: { projectId?: string | null }) {
  const [view, setView] = useState<View>(savedView);
  const [filter, setFilter] = useState<string>("");
  const [showStopped, setShowStopped] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [wizard, setWizard] = useState(false);
  const [creatingGod, setCreatingGod] = useState(false);
  const [addUnder, setAddUnder] = useState<Agent | null>(null);
  const scope = projectId ?? (filter || null);
  const all = agents.value.filter((a) => showStopped || a.status === "active");
  const scoped = scope
    ? all.filter((a) => a.projectId === scope || a.projects?.includes(scope))
    : all;
  // The person's order (p3.20.2): last use by default; the groups and the tree keep it inside.
  const list = orderAgents(scoped, teamOrderPref.value, sessionUse(sessionRows.value));
  useEffect(() => {
    const again = () => void refreshTeamOrder().catch(() => {});
    again();
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, []);
  const selected = agents.value.find((a) => a.id === selectedId) ?? null;
  const pickView = (v: View) => {
    setView(v);
    localStorage.setItem("rg.agentsView", v);
  };
  const select = (a: Agent) => setSelectedId(a.id === selectedId ? null : a.id);
  const hasGod = agents.value.some((a) => a.parentId === null);
  const project = projectId ? projects.value.find((p) => p.id === projectId) : undefined;
  return (
    <div class={`agents-page settings-section wz-look st-page st-agents view-${view}`}>
      <header class="agents-head">
        {projectId ? (
          <Head
            eyebrow={<SysTitle id="constellation" />}
            q={t("agentsOf", { project: projectName(projectId) })}
            lead={t("projectAgentsPurpose")}
          />
        ) : (
          <Head
            eyebrow={<SysTitle id="constellation" />}
            q={t("stAgQ")}
            lead={t("agentsPurpose")}
          />
        )}
        <div class="agents-tools">
          <OrderSeg />
          <Seg
            label={t("agentsView")}
            value={view}
            onChange={pickView}
            options={(["tree", "cards"] as const).map((v) => [v, t(`agentsView_${v}`)] as const)}
          />
          {!projectId && projects.value.length > 0 && (
            <DropChoice
              class="st-filter"
              label={t("projects")}
              value={filter}
              options={[
                { id: "", label: t("agentsAllProjects") },
                ...projects.value.map((p) => ({ id: p.id, label: p.name })),
              ]}
              onChange={setFilter}
            />
          )}
          <span class="st-inline-switch">
            <Switch
              small
              on={showStopped}
              onChange={setShowStopped}
              label={t("agentsShowStopped")}
            />
            <span aria-hidden="true">{t("agentsShowStopped")}</span>
          </span>
          {hasGod && !projectId && (
            <button type="button" class="wz-btn small primary" onClick={() => setWizard(true)}>
              <IconPlus size={16} /> {t("agentNew")}
            </button>
          )}
        </div>
      </header>
      {/* How many may work together (3.8.10): where the person sees the whole team. */}
      {!projectId && hasGod && <AtWorkCard />}
      {/* How many agents the project may have (2026-11-18): where its team is. */}
      {project && (
        <div class="wz-card wz-left st-box pal-box">
          <AgentLimitControl project={project} />
          <ProjectSize project={project} />
        </div>
      )}
      {/* Before the other windows: «Agent under it» opens on top of it. */}
      {selected && (
        <AgentPanel
          key={selected.id}
          agent={selected}
          onClose={() => setSelectedId(null)}
          onAdd={setAddUnder}
        />
      )}
      {wizard && (
        <Modal wide title={t("agentNew")} onClose={() => setWizard(false)}>
          <div class="wz-panel-in st-agent-wizard">
            <AgentWizard onDone={() => setWizard(false)} />
          </div>
        </Modal>
      )}
      {!hasGod && !creatingGod && (
        <div class="wz-card st-empty">
          <p class="wz-lead2">{t("createGodFirst")}</p>
          <button type="button" class="wz-btn primary" onClick={() => setCreatingGod(true)}>
            {t("createGod")}
          </button>
        </div>
      )}
      {creatingGod && (
        <Modal title={t("createGod")} onClose={() => setCreatingGod(false)}>
          <div class="wz-panel-in">
            <NewAgentForm parent={null} onDone={() => setCreatingGod(false)} />
          </div>
        </Modal>
      )}
      {addUnder && (
        <Modal
          title={t("agentAddUnder", { name: addUnder.name })}
          onClose={() => setAddUnder(null)}
        >
          <div class="wz-panel-in">
            <NewAgentForm parent={addUnder} onDone={() => setAddUnder(null)} />
          </div>
        </Modal>
      )}
      <div class="agents-layout">
        <div class="agents-main">
          {projectId && !list.some((a) => a.kind === "orchestrator") && (
            <p class="wz-center dim">{t("noOrchestrator")}</p>
          )}
          {view === "tree" ? (
            <TreeView
              list={list}
              projectId={scope}
              selected={selectedId}
              select={select}
              add={setAddUnder}
            />
          ) : (
            <CardsView list={list} projectId={scope} selected={selectedId} select={select} />
          )}
          {/* Out of the team, with their history (p3.8.9): read them or bring them back. */}
          <section class="ra-section">
            <Sub title={t("raTitle")} lead={t("raLead")} />
            <RemovedAgentsList projectId={scope} />
          </section>
        </div>
      </div>
    </div>
  );
}

/** Settings, Agents. */
export function Hierarchy() {
  return <AgentsPage />;
}

/** The agents of one project only: its tree, from its orchestrator (and its inspector) down. */
export function ProjectAgents({ projectId }: { projectId: string }) {
  return <AgentsPage projectId={projectId} />;
}
