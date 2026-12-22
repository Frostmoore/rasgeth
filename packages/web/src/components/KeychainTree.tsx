// The keychain as a tree (2026-12-22, the person: «ogni servizio deve poter avere tante
// credenziali, divise per servizi e sottoservizi»): service > group > sub-group > credentials, each
// level collapsible with its count, and the actions of a whole service or group: move or rename it,
// choose who may use all of it, delete it.
import type { Automation, VaultAllow, VaultEntry } from "@redgiant/protocol";
import { groupWithin } from "@redgiant/protocol";
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { Installed } from "../api.js";
import { t } from "../i18n.js";
import { IconPencil, IconShield, IconTrash } from "../icons.js";
import { buildTree, type GroupNode, groupPaths, type ServiceNode } from "../keychain-tree.js";
import { agents, getApi } from "../state.js";
import { explain } from "./Brain.js";
import { askConfirm } from "./dialogs.js";
import { Acts, Chips, SwitchRow } from "./SettingsKit.js";
import { Field, Modal } from "./ui.js";

/** A drawn chevron: points right when closed, down when open. */
function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      class={`icon kc-chev${open ? " open" : ""}`}
    >
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

/** What a service or group is called in the person's words. */
type Scope = { service: string; group: string; count: number };
const nameOf = (s: Scope) =>
  s.group ? `${s.service} / ${s.group.split("/").join(" / ")}` : s.service;

type Action =
  | { kind: "move"; scope: Scope }
  | { kind: "allow"; scope: Scope; sample?: VaultEntry | undefined };

function MoveWindow({
  scope,
  all,
  onClose,
}: {
  scope: Scope;
  all: readonly VaultEntry[];
  onClose: (changed: boolean) => void;
}) {
  const [service, setService] = useState(scope.service);
  const [group, setGroup] = useState(scope.group);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const services = [...new Set(all.map((e) => e.service))].sort();
  const same = service.trim() === scope.service && group.trim() === scope.group;
  const go = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await getApi().vaultGroup({
        action: "move",
        service: scope.service,
        group: scope.group,
        toService: service.trim(),
        toGroup: group,
      });
      onClose(true);
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={t("kcMoveGroupTitle", { what: nameOf(scope) })}
      sub={t("kcMoveGroupText", { n: String(scope.count) })}
      onClose={() => onClose(false)}
      foot={
        <Acts>
          <button type="button" class="wz-btn" onClick={() => onClose(false)}>
            {t("cancel")}
          </button>
          <button
            type="button"
            class="wz-btn primary"
            disabled={busy || same || !service.trim()}
            onClick={() => void go()}
          >
            {t("kcMoveGroupYes")}
          </button>
        </Acts>
      }
    >
      <div class="wz-panel-in kc-form">
        <Field label={t("kcMoveToService")}>
          <input
            class="wz-field"
            data-kc="move-service"
            value={service}
            onInput={(e) => setService((e.target as HTMLInputElement).value)}
          />
        </Field>
        <PathSuggestions paths={services} onPick={setService} />
        <Field label={t("kcMoveToGroup")} help={t("kcGroupHelp")}>
          <input
            class="wz-field"
            data-kc="move-group"
            value={group}
            placeholder={t("kcGroupPlaceholder")}
            onInput={(e) => setGroup((e.target as HTMLInputElement).value)}
          />
        </Field>
        <PathSuggestions paths={groupPaths(all, service)} onPick={setGroup} />
        {error && <p class="notice error">{error}</p>}
      </div>
    </Modal>
  );
}

function AllowWindow({
  scope,
  sample,
  onClose,
}: {
  scope: Scope;
  sample: VaultEntry | undefined;
  onClose: (changed: boolean) => void;
}) {
  const start = sample?.allow;
  const [allAgents, setAllAgents] = useState(start?.allAgents ?? true);
  const [who, setWho] = useState<string[]>(start?.agents ?? []);
  const [toolsOn, setToolsOn] = useState<string[]>(start?.tools ?? []);
  const [autosOn, setAutosOn] = useState<string[]>(start?.automations ?? []);
  const [tools, setTools] = useState<Installed[]>([]);
  const [autos, setAutos] = useState<Automation[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    void getApi()
      .installed()
      .then((l) => setTools(l.filter((x) => x.kind === "tool")))
      .catch(() => {});
    void getApi()
      .automations()
      .then(setAutos)
      .catch(() => {});
  }, []);
  const workers = agents.value.filter((a) => a.kind !== "demigod" && a.kind !== "inspector");
  const go = async () => {
    setBusy(true);
    setError(undefined);
    const allow: VaultAllow = {
      allAgents,
      god: true,
      agents: who,
      tools: toolsOn,
      automations: autosOn,
    };
    try {
      await getApi().vaultGroup({
        action: "allow",
        service: scope.service,
        group: scope.group,
        allow,
      });
      onClose(true);
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={t("kcAllowGroupTitle", { what: nameOf(scope) })}
      sub={t("kcAllowGroupText", { n: String(scope.count) })}
      onClose={() => onClose(false)}
      foot={
        <Acts>
          <button type="button" class="wz-btn" onClick={() => onClose(false)}>
            {t("cancel")}
          </button>
          <button type="button" class="wz-btn primary" disabled={busy} onClick={() => void go()}>
            {t("kcAllowGroupYes", { n: String(scope.count) })}
          </button>
        </Acts>
      }
    >
      <div class="wz-panel-in kc-form">
        <SwitchRow
          title={t("kcAllAgents")}
          help={t("kcAllAgentsHelp")}
          on={allAgents}
          onChange={setAllAgents}
        />
        <p class="kc-note">{t("kcGodAlways")}</p>
        {!allAgents && workers.length > 0 && (
          <>
            <span class="wz-lb">{t("kcSomeAgents")}</span>
            <Chips
              multiple
              options={workers.map((a) => ({ id: a.id, label: a.name }))}
              value={who}
              onChange={setWho}
            />
          </>
        )}
        {tools.length > 0 && (
          <>
            <span class="wz-lb">{t("kcTools")}</span>
            <p class="kc-note">{t("kcToolsHelp")}</p>
            <Chips
              multiple
              options={tools.map((x) => ({ id: x.name, label: x.name }))}
              value={toolsOn}
              onChange={setToolsOn}
            />
          </>
        )}
        {autos.length > 0 && (
          <>
            <span class="wz-lb">{t("kcAutos")}</span>
            <Chips
              multiple
              options={autos.map((a) => ({ id: a.id, label: a.recipe.description || a.name }))}
              value={autosOn}
              onChange={setAutosOn}
            />
          </>
        )}
        {error && <p class="notice error">{error}</p>}
      </div>
    </Modal>
  );
}

/** The three actions of a whole service or group. */
function ScopeActions({
  scope,
  onAction,
  onDeleted,
  onError,
}: {
  scope: Scope;
  onAction: (a: Action) => void;
  onDeleted: () => void;
  onError: (message: string) => void;
}) {
  const remove = async () => {
    const yes = await askConfirm(t("kcDelGroupTitle", { what: nameOf(scope) }), {
      text: t("kcDelGroupText", { n: String(scope.count) }),
      yes: t("kcDelGroupYes"),
      danger: true,
    });
    if (!yes) return;
    try {
      await getApi().vaultGroup({ action: "delete", service: scope.service, group: scope.group });
      onDeleted();
    } catch (err) {
      onError(explain(err));
    }
  };
  const what = nameOf(scope);
  return (
    <span class="kc-scope-acts">
      <button
        type="button"
        class="wz-btn small quiet"
        title={t("kcGroupMove")}
        aria-label={`${t("kcGroupMove")}: ${what}`}
        onClick={() => onAction({ kind: "move", scope })}
      >
        <IconPencil size={16} />
      </button>
      <button
        type="button"
        class="wz-btn small quiet"
        title={t("kcGroupAllow")}
        aria-label={`${t("kcGroupAllow")}: ${what}`}
        onClick={() => onAction({ kind: "allow", scope })}
      >
        <IconShield size={16} />
      </button>
      <button
        type="button"
        class="wz-btn small quiet kc-del"
        title={t("kcGroupDelete")}
        aria-label={`${t("kcGroupDelete")}: ${what}`}
        onClick={() => void remove()}
      >
        <IconTrash size={16} />
      </button>
    </span>
  );
}

const countText = (n: number) => (n === 1 ? t("kcCountOne") : t("kcCountMany", { n: String(n) }));

/**
 * The tree. `all` is every credential (the suggestions for a move come from it), `entries` those
 * shown; `search` opens every level. `row` draws one credential.
 */
export function KeychainTree({
  entries,
  all,
  search,
  row,
  onChanged,
  onError,
}: {
  entries: readonly VaultEntry[];
  all: readonly VaultEntry[];
  search: boolean;
  row: (e: VaultEntry) => ComponentChildren;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const tree = buildTree(entries);
  // A long list starts closed at its services; a short one opens.
  const startClosed = entries.length > 30;
  const [flipped, setFlipped] = useState<Set<string>>(() => new Set());
  const [action, setAction] = useState<Action>();
  const isOpen = (key: string) => search || (startClosed ? flipped.has(key) : !flipped.has(key));
  const flip = (key: string) =>
    setFlipped((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  const act = (a: Action) => {
    if (a.kind === "allow") {
      const sample = all.find(
        (e) => e.service === a.scope.service && groupWithin(e.group ?? "", a.scope.group),
      );
      setAction({ ...a, sample });
    } else setAction(a);
  };

  const groupNode = (service: string, g: GroupNode, depth: number): JSX.Element => {
    const key = `g:${service}\u0000${g.path}`;
    const open = isOpen(key);
    const scope = { service, group: g.path, count: g.count };
    return (
      <div key={key} class="kc-node kc-group" style={{ "--kc-depth": String(depth) }}>
        <div class="kc-node-head">
          <button
            type="button"
            class="kc-node-toggle"
            aria-expanded={open}
            onClick={() => flip(key)}
          >
            <Chevron open={open} />
            <b>{g.name}</b>
            <small>{countText(g.count)}</small>
          </button>
          <ScopeActions scope={scope} onAction={act} onDeleted={onChanged} onError={onError} />
        </div>
        {open && (
          <div class="kc-node-body">
            {g.children.map((c) => groupNode(service, c, depth + 1))}
            {g.entries.map((e) => (
              <div key={e.id}>{row(e)}</div>
            ))}
          </div>
        )}
      </div>
    );
  };

  const serviceNode = (s: ServiceNode) => {
    const key = `s:${s.service}`;
    const open = isOpen(key);
    const scope = { service: s.service, group: "", count: s.count };
    return (
      <div key={key} class="kc-node kc-service">
        <div class="kc-node-head">
          <button
            type="button"
            class="kc-node-toggle"
            aria-expanded={open}
            onClick={() => flip(key)}
          >
            <Chevron open={open} />
            <b>{s.service}</b>
            <small>{countText(s.count)}</small>
          </button>
          <ScopeActions scope={scope} onAction={act} onDeleted={onChanged} onError={onError} />
        </div>
        {open && (
          <div class="kc-node-body">
            {s.children.map((g) => groupNode(s.service, g, 1))}
            {s.entries.map((e) => (
              <div key={e.id}>{row(e)}</div>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div class="kc-tree">
      {tree.map(serviceNode)}
      {action?.kind === "move" && (
        <MoveWindow
          scope={action.scope}
          all={all}
          onClose={(changed) => {
            setAction(undefined);
            if (changed) onChanged();
          }}
        />
      )}
      {action?.kind === "allow" && (
        <AllowWindow
          scope={action.scope}
          sample={action.sample}
          onClose={(changed) => {
            setAction(undefined);
            if (changed) onChanged();
          }}
        />
      )}
    </div>
  );
}

/** Values already used, as small buttons under a field: a click fills it (our own control, never a datalist). */
export function PathSuggestions({
  paths,
  onPick,
}: {
  paths: string[];
  onPick: (p: string) => void;
}) {
  if (!paths.length) return null;
  return (
    <div class="kc-suggest">
      {paths.slice(0, 24).map((p) => (
        <button key={p} type="button" class="chip" onClick={() => onPick(p)}>
          {p}
        </button>
      ))}
    </div>
  );
}
