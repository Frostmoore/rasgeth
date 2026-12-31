// «Import from…» (G36.7): bring in what another agent knew (Claude Code, Codex, Cursor, Gemini,
// opencode, Hermes) and the conversations exported from ChatGPT and Claude. Three ways in, as
// the wizard's squares: RedGiant looks in the known folders (only after the person says yes), a
// folder picked, or an export's .zip. Then everything found is shown, kind by kind, each with its
// switch; names already taken ask what to do; nothing changes before «Import». Every import can be
// taken back. In Settings › Import and as the wizard's optional step «Coming from another agent?».
import type {
  ImportChoice,
  ImportItem,
  ImportKind,
  ImportNote,
  ImportPreview,
  ImportRecord,
  ImportSource,
} from "@redgiant/protocol";
import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { lang, t } from "../i18n.js";
import {
  IconBook,
  IconChat,
  IconFolder,
  IconKey,
  IconSearch,
  IconServer,
  IconSpark,
  IconUpload,
  IconUser,
} from "../icons.js";
import { agents, attempt, getApi, lastError, projects } from "../state.js";
import { type ClaudePicked, ClaudeWindow } from "./ImportClaude.js";
import { Acts, Head, Seg, Sub, Switch, SwitchRow, Tile, Tiles, WzPage } from "./SettingsKit.js";
import { Advanced, DropChoice, Field, JobView, Modal, Progress, useJob } from "./ui.js";

const SOURCE: Record<ImportSource, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  gemini: "Gemini",
  opencode: "opencode",
  hermes: "Hermes",
  chatgpt: "ChatGPT",
  claude: "Claude",
};
const KINDS: ImportKind[] = ["project", "instructions", "skill", "mcp", "memory", "conversation"];
const KIND_ICON: Record<ImportKind, JSX.Element> = {
  project: <IconFolder size={18} />,
  instructions: <IconUser size={18} />,
  skill: <IconBook size={18} />,
  mcp: <IconServer size={18} />,
  memory: <IconSpark size={18} />,
  conversation: <IconChat size={18} />,
};
const kindName = (k: ImportKind) => t(`impKind_${k}` as "impKind_skill");
const noteText = (n: ImportNote) => t(`impNote_${n.code}` as "impNote_sse", { arg: n.arg ?? "" });
/** The server's words about one item, in the person's language when known. */
function doneWords(text: string): string {
  const keys = text.match(/^keys still to add: (.+)$/);
  if (keys) return t("impKeysLater", { names: keys[1] ?? "" });
  if (text === "already remembered") return t("impAlready");
  if (/^A skill with this name is there already/.test(text)) return t("impSkippedSkill");
  if (/^A server with this name is there already/.test(text)) return t("impSkippedMcp");
  if (/^The instructions for every agent would pass/.test(text)) return t("impTooLong");
  if (text === "No such agent") return t("impNoAgent");
  return text;
}
const when = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(lang.value) : "");

/** The person's choice for one item, kept apart from what the server found. */
type Choice = Omit<ImportChoice, "id">;

const sizeText = (bytes: number) =>
  bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(1)} MB`;

/** What a project would bring:its repository, instructions, notes, memory, and the lines to adapt. */
function ProjectFacts({ p }: { p: NonNullable<ImportItem["project"]> }) {
  return (
    <div class="imp-project">
      <small>
        {p.remote
          ? `${t("impProjRemote")}: ${p.remote}`
          : p.git
            ? t("impProjGitLocal")
            : t("impProjNoGit")}
      </small>
      <small>
        {t("impProjFacts", {
          instructions: p.instructions.length
            ? p.instructions.join(", ")
            : t("impProjNoInstructions"),
          notes: String(p.notes),
          memory: String(p.memory),
          conversations: String(p.conversations),
          size: `${Math.max(1, Math.round(p.bytes / 1e6))} MB`,
        })}
      </small>
      {p.secrets.length > 0 && (
        <small class="imp-hint">
          <IconKey size={14} /> {t("impProjSecrets", { files: p.secrets.slice(0, 6).join(", ") })}
        </small>
      )}
      {p.machine.length > 0 && (
        <details class="imp-preview">
          <summary>{t("impProjMachine", { n: String(p.machine.length) })}</summary>
          <pre>{p.machine.map((m) => `${m.file}:${m.line}  ${m.text}`).join("\n")}</pre>
        </details>
      )}
    </div>
  );
}

/** A project item: a new project, or one that exists already (3.20.10). */
function WherePicker({
  item,
  choice,
  set,
  mode,
}: {
  item: ImportItem;
  choice: Choice;
  set: (c: Choice) => void;
  mode: string;
}) {
  const have = projects.value.filter((p) => !p.archivedAt);
  const existing = item.project?.existing;
  if (have.length === 0) return null;
  const into = choice.intoProject;
  const folder = mode === "adopt" ? "adopt" : into === existing?.id ? existing?.folder : "other";
  return (
    <div class="imp-where">
      {existing && <p class="imp-hint">{t("impWhereTaken", { name: existing.name })}</p>}
      <Seg
        label={t("impWhere")}
        value={into ? "existing" : "new"}
        options={[
          ["new", t("impWhereNew")],
          ["existing", t("impWhereExisting")],
        ]}
        onChange={(w) => {
          if (w === "new") {
            const { intoProject: _drop, ...rest } = choice;
            set(rest);
          } else set({ ...choice, intoProject: existing?.id ?? have[0]?.id ?? "" });
        }}
      />
      {into && (
        <>
          <Field label={t("impWhereWhich")}>
            <DropChoice
              class="field"
              label={t("impWhereWhich")}
              value={into}
              options={have.map((p) => ({ id: p.id, label: p.name }))}
              onChange={(id) => set({ ...choice, intoProject: id })}
            />
          </Field>
          <p class="ui-help">
            {t("impWhereHelp", {
              made: existing?.id === into && existing.orchestrator ? "" : t("impWhereMade"),
              folder: t(`impWhereFolder_${folder ?? "other"}` as "impWhereFolder_empty"),
            })}
          </p>
        </>
      )}
    </div>
  );
}

/** One thing found: its switch, where it comes from and, when on, what is still to choose. */
function ItemRow({
  item,
  choice,
  set,
}: {
  item: ImportItem;
  choice: Choice;
  set: (c: Choice) => void;
}) {
  const others = agents.value.filter((a) => a.kind !== "demigod" && a.kind !== "inspector");
  return (
    <div class={`imp-item${choice.on ? " on" : ""}`}>
      <div class="imp-item-hd">
        <span class="imp-item-ico" aria-hidden="true">
          {KIND_ICON[item.kind]}
        </span>
        <div class="imp-item-text">
          <b>{item.name}</b>
          <small>
            {SOURCE[item.source]} · {item.from}
            {item.conversation &&
              ` · ${t("impMessages", { n: String(item.conversation.messages) })}${item.conversation.updatedAt ? ` · ${when(item.conversation.updatedAt)}` : ""}`}
          </small>
        </div>
        {item.exists && (
          <span class={`imp-pill${item.exists === "taken" ? " warn" : ""}`}>
            {t(item.exists === "same" ? "impSame" : "impTaken")}
          </span>
        )}
        <Switch on={choice.on} label={item.name} onChange={(on) => set({ ...choice, on })} />
      </div>
      {item.project && <ProjectFacts p={item.project} />}
      {item.kind !== "memory" && item.preview && (
        <details class="imp-preview">
          <summary>{t("impShow")}</summary>
          <pre>{item.preview}</pre>
          {item.skill && item.skill.files.length > 0 && (
            <p class="imp-files">
              {t("impFiles")}: {item.skill.files.join(", ")}
            </p>
          )}
        </details>
      )}
      {item.notes.length > 0 && (
        <ul class="imp-notes">
          {item.notes.map((n) => (
            <li key={n.code}>{noteText(n)}</li>
          ))}
        </ul>
      )}
      {choice.on && (
        <div class="imp-item-more">
          {item.project && item.project.modes.length > 0 && (
            <>
              <WherePicker
                item={item}
                choice={choice}
                set={set}
                mode={choice.mode ?? item.project.modes[0] ?? "copy"}
              />
              <Seg
                label={t("impProjMode")}
                value={choice.mode ?? item.project.modes[0] ?? "copy"}
                options={item.project.modes.map(
                  (m) => [m, t(`impProjMode_${m}` as "impProjMode_copy")] as const,
                )}
                onChange={(mode) => set({ ...choice, mode })}
              />
              <p class="ui-help">
                {t(
                  `impProjModeHelp_${choice.mode ?? item.project.modes[0] ?? "copy"}` as "impProjModeHelp_copy",
                )}
              </p>
              {(item.project.notes > 0 || item.project.memory > 0) && (
                <SwitchRow
                  title={t("impProjKnowledge")}
                  help={t("impProjKnowledgeHelp")}
                  on={choice.knowledge ?? true}
                  onChange={(knowledge) => set({ ...choice, knowledge })}
                />
              )}
              {item.project.conversations > 0 && choice.conversationIds && (
                <p class="imp-hint">
                  <IconChat size={14} />{" "}
                  {t("impClPickedLine", { n: String(choice.conversationIds.length) })}
                </p>
              )}
              {item.project.conversations > 0 && !choice.conversationIds && (
                <SwitchRow
                  title={t("impProjConversations", {
                    n: String(item.project.conversations),
                    size: sizeText(item.project.conversationBytes),
                  })}
                  help={t("impProjConversationsHelp")}
                  on={choice.conversations ?? false}
                  onChange={(conversations) => set({ ...choice, conversations })}
                />
              )}
            </>
          )}
          {item.kind === "instructions" && (
            <Field label={t("impForWhom")}>
              <DropChoice
                class="field"
                label={t("impForWhom")}
                value={choice.target ?? "everyone"}
                options={[
                  { id: "everyone", label: t("impEveryone") },
                  ...others.map((a) => ({ id: a.id, label: a.name })),
                ]}
                onChange={(target) => set({ ...choice, target })}
              />
            </Field>
          )}
          {item.kind === "memory" && (
            <Field label={t("impMemoryText")}>
              <input
                class="wz-field"
                maxLength={400}
                value={choice.text ?? item.text ?? ""}
                onInput={(e) => set({ ...choice, text: (e.target as HTMLInputElement).value })}
              />
            </Field>
          )}
          {item.exists === "taken" && (item.kind === "skill" || item.kind === "mcp") && (
            <div class="imp-conflict">
              <span>{t(item.kind === "skill" ? "impTakenSkill" : "impTakenMcp")}</span>
              <Seg
                label={t("impTaken")}
                value={choice.conflict ?? "skip"}
                options={[
                  ["skip", t("impSkip")],
                  ...(item.kind === "skill" ? ([["replace", t("impReplace")]] as const) : []),
                  ["rename", t("impKeepBoth")],
                ]}
                onChange={(conflict) => set({ ...choice, conflict })}
              />
            </div>
          )}
          {item.skill && item.skill.scripts.length > 0 && (
            <p class="imp-hint">{t("impScripts", { files: item.skill.scripts.join(", ") })}</p>
          )}
          {item.mcp && item.mcp.held.length > 0 && (
            <p class="imp-hint">
              <IconKey size={14} /> {t("impHeld", { names: item.mcp.held.join(", ") })}
            </p>
          )}
          {item.mcp?.missing.map((name) => (
            <Field key={name} label={t("impKeyFor", { name })} help={t("impKeyHelp")}>
              <input
                class="wz-field"
                type="password"
                autoComplete="off"
                value={choice.secrets?.[name] ?? ""}
                onInput={(e) =>
                  set({
                    ...choice,
                    secrets: { ...choice.secrets, [name]: (e.target as HTMLInputElement).value },
                  })
                }
              />
            </Field>
          ))}
        </div>
      )}
    </div>
  );
}

const PAGE = 60;

/** Everything found, kind by kind: the person chooses, then «Import». */
function PreviewWindow({
  preview,
  picked,
  onClose,
  onStarted,
}: {
  preview: ImportPreview;
  /** From the Claude Code explorer: the conversations ticked one by one and the projects brought empty. */
  picked?: ClaudePicked | undefined;
  onClose: () => void;
  onStarted: (jobId: string) => void;
}) {
  const [choices, setChoices] = useState<Record<string, Choice>>(() =>
    Object.fromEntries(
      preview.items.map((i) => {
        const base: Choice = { on: i.on, ...(i.target && { target: i.target }) };
        const cid = i.project?.claudeId;
        if (!picked || !cid) return [i.id, base];
        const ids = picked.ids[cid] ?? [];
        const empty = picked.empty[cid] === true;
        return [
          i.id,
          {
            ...base,
            conversationIds: ids,
            ...(empty && { mode: "empty" as const }),
            ...((empty || ids.length > 0) && { on: true }),
          },
        ];
      }),
    ),
  );
  const leave = () => {
    if (picked)
      void getApi()
        .importDiscard(preview.id)
        .catch(() => {});
    onClose();
  };
  const present = KINDS.filter((k) => preview.items.some((i) => i.kind === k));
  const [kind, setKind] = useState<ImportKind | "all">("all");
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [chatAgent, setChatAgent] = useState("");
  // 3.20.10: every conversation and memory of this import into one existing project.
  const [intoProject, setIntoProject] = useState("");
  const [busy, setBusy] = useState(false);
  const list = preview.items.filter(
    (i) =>
      (kind === "all" || i.kind === kind) &&
      (!query.trim() ||
        `${i.name} ${i.from} ${i.text ?? ""}`.toLowerCase().includes(query.trim().toLowerCase())),
  );
  const chosen = preview.items.filter((i) => choices[i.id]?.on);
  const setAll = (on: boolean) =>
    setChoices((c) => {
      const next = { ...c };
      for (const i of list) next[i.id] = { ...(next[i.id] as Choice), on };
      return next;
    });
  const go = async () => {
    setBusy(true);
    const job = await attempt(() =>
      getApi().importApply({
        id: preview.id,
        choices: chosen.map((i) => ({
          id: i.id,
          ...(choices[i.id] as Choice),
          ...(i.kind === "conversation" && chatAgent && { agentId: chatAgent }),
          ...((i.kind === "conversation" || i.kind === "memory") && intoProject && { intoProject }),
        })),
      }),
    );
    setBusy(false);
    if (job) onStarted(job.id);
  };
  const assistants = agents.value.filter((a) => a.kind !== "demigod" && a.kind !== "inspector");
  return (
    <Modal
      wide
      class="imp-window"
      title={t("impFoundTitle")}
      sub={t("impFoundSub", { n: String(preview.items.length), files: String(preview.read) })}
      onClose={leave}
      foot={
        <Acts>
          <button type="button" class="wz-btn quiet" onClick={leave}>
            {t("cancel")}
          </button>
          <button
            type="button"
            class="wz-btn primary"
            disabled={busy || chosen.length === 0}
            onClick={() => void go()}
          >
            {t("impDo", { n: String(chosen.length) })}
          </button>
        </Acts>
      }
    >
      {preview.items.length === 0 ? (
        <p class="wz-lead2">{t("impNothing")}</p>
      ) : (
        <>
          <p class="wz-lead2">{t("impFoundLead")}</p>
          <div class="wz-chips st-chips imp-kinds">
            {(["all", ...present] as const).map((k) => {
              const n =
                k === "all"
                  ? preview.items.length
                  : preview.items.filter((i) => i.kind === k).length;
              return (
                <button
                  key={k}
                  type="button"
                  class={`wz-chip${kind === k ? " on" : ""}`}
                  aria-pressed={kind === k}
                  onClick={() => {
                    setKind(k);
                    setShown(PAGE);
                  }}
                >
                  {k === "all" ? t("impAll") : kindName(k)} ({n})
                </button>
              );
            })}
          </div>
          <div class="imp-tools">
            {preview.items.length > 12 && (
              <input
                class="wz-field"
                type="search"
                aria-label={t("impSearch")}
                placeholder={t("impSearch")}
                value={query}
                onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
              />
            )}
            <button type="button" class="wz-btn small" onClick={() => setAll(true)}>
              {t("impAllOn")}
            </button>
            <button type="button" class="wz-btn small quiet" onClick={() => setAll(false)}>
              {t("impAllOff")}
            </button>
          </div>
          {(kind === "all" || kind === "conversation" || kind === "memory") &&
            preview.items.some((i) => i.kind === "conversation" || i.kind === "memory") &&
            projects.value.some((p) => !p.archivedAt) && (
              <Field label={t("impConvProject")} help={t("impConvProjectHelp")}>
                <DropChoice
                  class="field"
                  label={t("impConvProject")}
                  value={intoProject}
                  options={[
                    { id: "", label: t("impConvProjectNone") },
                    ...projects.value
                      .filter((p) => !p.archivedAt)
                      .map((p) => ({ id: p.id, label: p.name })),
                  ]}
                  onChange={setIntoProject}
                />
              </Field>
            )}
          {(kind === "all" || kind === "conversation") &&
            preview.items.some((i) => i.kind === "conversation") && (
              <Field label={t("impConvTo")} help={t("impConvHelp")}>
                <DropChoice
                  class="field"
                  label={t("impConvTo")}
                  value={chatAgent}
                  options={[
                    { id: "", label: t("impConvChat") },
                    ...assistants
                      .filter((a) => a.name !== "Chat")
                      .map((a) => ({ id: a.id, label: a.name })),
                  ]}
                  onChange={setChatAgent}
                />
              </Field>
            )}
          <div class="imp-list">
            {list.slice(0, shown).map((i) => (
              <ItemRow
                key={i.id}
                item={i}
                choice={choices[i.id] as Choice}
                set={(c) => setChoices((x) => ({ ...x, [i.id]: c }))}
              />
            ))}
          </div>
          {list.length > shown && (
            <button type="button" class="wz-btn small" onClick={() => setShown((n) => n + PAGE)}>
              {t("impMore", { n: String(list.length - shown) })}
            </button>
          )}
        </>
      )}
      {(preview.left.length > 0 || preview.unreadable.length > 0) && (
        <Advanced label={t("impLeftTitle")}>
          <p class="ui-help">{t("impLeftLead")}</p>
          <ul class="imp-left">
            {preview.left.map((l) => (
              <li key={l.from}>
                <code>{l.from}</code> {l.what}
              </li>
            ))}
            {preview.unreadable.map((l) => (
              <li key={`u${l.from}`}>
                <code>{l.from}</code> {t("impUnreadable")}: {l.why}
              </li>
            ))}
          </ul>
        </Advanced>
      )}
    </Modal>
  );
}

/** The import running, then what went and what did not, with undo and the memories offer. */
function DoneWindow({
  jobId,
  onClose,
  onPreview,
  onChanged,
}: {
  jobId: string;
  onClose: () => void;
  onPreview: (p: ImportPreview) => void;
  onChanged: () => void;
}) {
  const job = useJob(jobId);
  const [rec, setRec] = useState<ImportRecord>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (job?.state === "done") {
      setRec(job.result as ImportRecord);
      onChanged();
    }
  }, [job?.state]);
  const ok = rec?.done.filter((d) => d.ok) ?? [];
  const bad = rec?.done.filter((d) => !d.ok) ?? [];
  const convs = ok.filter((d) => d.kind === "conversation").length;
  const undo = async () => {
    if (!rec) return;
    setBusy(true);
    const r = await attempt(() => getApi().importUndo(rec.id));
    setBusy(false);
    if (r) {
      setRec(r);
      onChanged();
    }
  };
  const memories = async () => {
    if (!rec) return;
    setBusy(true);
    const p = await attempt(() => getApi().importMemories(rec.id));
    setBusy(false);
    if (p) onPreview(p);
  };
  return (
    <Modal title={t("impDoneTitle")} onClose={onClose}>
      {!rec && job && job.state !== "done" && <JobView job={job} />}
      {!rec && !job && (
        <Progress progress={{ done: 0, total: null, rate: 0, secondsLeft: null }} unit="count" />
      )}
      {rec && (
        <div class="imp-done">
          <p class="wz-lead2">
            {rec.undoneAt
              ? t("impUndone")
              : t("impDoneLead", { ok: String(ok.length), n: String(rec.done.length) })}
          </p>
          {rec.undoProblems && rec.undoProblems.length > 0 && (
            <ul class="imp-notes">
              {rec.undoProblems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {!rec.undoneAt && (
            <ul class="imp-result">
              {KINDS.map((k) => {
                const n = ok.filter((d) => d.kind === k).length;
                return n > 0 ? (
                  <li key={k}>
                    {KIND_ICON[k]} {kindName(k)}: {n}
                  </li>
                ) : null;
              })}
            </ul>
          )}
          {!rec.undoneAt &&
            ok
              .filter((d) => d.note)
              .map((d) => (
                <p key={d.itemId} class="imp-hint">
                  <span>
                    <b>{d.name}</b>: {doneWords(d.note ?? "")}
                  </span>
                </p>
              ))}
          {!rec.undoneAt && bad.length > 0 && (
            <>
              <h4>{t("impNotDone")}</h4>
              <ul class="imp-notes">
                {bad.map((d) => (
                  <li key={d.itemId}>
                    <b>{d.name}</b>: {doneWords(d.error ?? "")}
                  </li>
                ))}
              </ul>
            </>
          )}
          {!rec.undoneAt && convs > 0 && (
            <div class="wz-card wz-left imp-offer">
              <b>{t("impMemOfferTitle")}</b>
              <p class="ui-help">{t("impMemOfferText")}</p>
              <button
                type="button"
                class="wz-btn small"
                disabled={busy}
                onClick={() => void memories()}
              >
                <IconSpark size={16} /> {t("impMemOfferBtn")}
              </button>
            </div>
          )}
        </div>
      )}
      <Acts>
        {rec && !rec.undoneAt && (
          <button
            type="button"
            class="wz-btn quiet xw-danger"
            disabled={busy}
            onClick={() => void undo()}
          >
            {t("impUndo")}
          </button>
        )}
        <button type="button" class="wz-btn primary" onClick={onClose}>
          {t("wzDoneBtn")}
        </button>
      </Acts>
    </Modal>
  );
}

/** «Look on my computer»: what will be read, asked before anything is. */
function ScanWindow({
  onClose,
  onPreview,
}: {
  onClose: () => void;
  onPreview: (p: ImportPreview) => void;
}) {
  const [home, setHome] = useState(true);
  const [projects, setProjects] = useState(true);
  const [claudeProjects, setClaudeProjects] = useState(true);
  const [repos, setRepos] = useState("");
  const repoList = repos
    .split(/\s+/)
    .map((x) => x.trim())
    .filter((x) => /^https?:\/\//.test(x));
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const scan = async () => {
    setBusy(true);
    const p = await attempt(() =>
      getApi().importScan({
        home,
        projects,
        claudeProjects,
        ...(repoList.length > 0 && { repos: repoList }),
        ...(folder.trim() && { folder: folder.trim() }),
      }),
    );
    setBusy(false);
    if (p) onPreview(p);
  };
  return (
    <Modal
      title={t("impScanTitle")}
      onClose={onClose}
      foot={
        <Acts>
          <button type="button" class="wz-btn quiet" onClick={onClose}>
            {t("cancel")}
          </button>
          <button
            type="button"
            class="wz-btn primary"
            disabled={
              busy ||
              (!home && !projects && !claudeProjects && !folder.trim() && repoList.length === 0)
            }
            onClick={() => void scan()}
          >
            <IconSearch size={18} /> {busy ? t("impLooking") : t("impScanGo")}
          </button>
        </Acts>
      }
    >
      <p class="wz-lead2">{t("impScanLead")}</p>
      <SwitchRow
        title={t("impScanHome")}
        help={t("impScanHomeHelp")}
        on={home}
        onChange={setHome}
      />
      <SwitchRow
        title={t("impScanClaude")}
        help={t("impScanClaudeHelp")}
        on={claudeProjects}
        onChange={setClaudeProjects}
      />
      <SwitchRow
        title={t("impScanProjects")}
        help={t("impScanProjectsHelp")}
        on={projects}
        onChange={setProjects}
      />
      <Field label={t("impScanRepos")} help={t("impScanReposHelp")}>
        <textarea
          class="wz-field"
          rows={2}
          value={repos}
          placeholder="https://git.example.org/ana/site.git"
          onInput={(e) => setRepos((e.target as HTMLTextAreaElement).value)}
        />
      </Field>
      <Field label={t("impScanFolder")} help={t("impScanFolderHelp")}>
        <input
          class="wz-field"
          value={folder}
          placeholder="C:\\Users\\Anna\\work\\shop"
          onInput={(e) => setFolder((e.target as HTMLInputElement).value)}
        />
      </Field>
      <p class="ui-help">{t("impScanPromise")}</p>
    </Modal>
  );
}

/**
 * The three ways in and the imports done; `compact` in the wizard (no history, no page frame).
 */
export function ImportFrom({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState<
    | null
    | { scan: true }
    | { uploading: { done: number; total: number } }
    | { preview: ImportPreview; picked?: ClaudePicked }
    | { claude: true }
    | { job: string }
  >(null);
  const [history, setHistory] = useState<ImportRecord[]>([]);
  const folderInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const reload = () => {
    if (!compact)
      void getApi()
        .importHistory()
        .then(setHistory, () => {});
  };
  useEffect(reload, []);
  const upload = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const files = [...list];
    const total = files.reduce((n, f) => n + f.size, 0);
    setOpen({ uploading: { done: 0, total } });
    try {
      const api = getApi();
      const { id } = await api.importUpload();
      let before = 0;
      for (const f of files) {
        const path = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        await api.importFile(id, path, f, (done) =>
          setOpen({ uploading: { done: before + done, total } }),
        );
        before += f.size;
      }
      setOpen({ preview: await api.importPreview(id) });
    } catch (err) {
      lastError.value = (err as Error).message;
      setOpen(null);
    }
  };
  const tiles = (
    <Tiles class="imp-ways">
      <Tile
        on={false}
        icon={<IconSearch />}
        title={t("impWayScan")}
        text={t("impWayScanText")}
        onClick={() => setOpen({ scan: true })}
      />
      <Tile
        on={false}
        icon={<IconChat />}
        title={t("impWayClaude")}
        text={t("impWayClaudeText")}
        onClick={() => setOpen({ claude: true })}
      />
      <Tile
        on={false}
        icon={<IconFolder />}
        title={t("impWayFolder")}
        text={t("impWayFolderText")}
        onClick={() => folderInput.current?.click()}
      />
      <Tile
        on={false}
        icon={<IconUpload />}
        title={t("impWayExport")}
        text={t("impWayExportText")}
        onClick={() => fileInput.current?.click()}
      />
    </Tiles>
  );
  const windows = (
    <>
      <input
        ref={folderInput}
        type="file"
        class="imp-hidden"
        // @ts-expect-error: the folder picker's attribute, not in the DOM types.
        webkitdirectory=""
        multiple
        onChange={(e) => {
          void upload((e.target as HTMLInputElement).files);
          (e.target as HTMLInputElement).value = "";
        }}
      />
      <input
        ref={fileInput}
        type="file"
        class="imp-hidden"
        multiple
        accept=".zip,.json,.jsonl,.jsonc,.md,.mdc,.toml,.yaml,.yml"
        onChange={(e) => {
          void upload((e.target as HTMLInputElement).files);
          (e.target as HTMLInputElement).value = "";
        }}
      />
      {open && "scan" in open && (
        <ScanWindow onClose={() => setOpen(null)} onPreview={(p) => setOpen({ preview: p })} />
      )}
      {open && "claude" in open && (
        <ClaudeWindow
          onClose={() => setOpen(null)}
          onPreview={(p, from) => setOpen({ preview: p, picked: from.picked })}
        />
      )}
      {open && "uploading" in open && (
        <Modal title={t("impUploading")} onClose={() => {}}>
          <Progress
            progress={{
              done: open.uploading.done,
              total: open.uploading.total,
              rate: 0,
              secondsLeft: null,
            }}
          />
        </Modal>
      )}
      {open && "preview" in open && (
        <PreviewWindow
          preview={open.preview}
          picked={open.picked}
          onClose={() => setOpen(null)}
          onStarted={(job) => setOpen({ job })}
        />
      )}
      {open && "job" in open && (
        <DoneWindow
          jobId={open.job}
          onClose={() => setOpen(null)}
          onPreview={(p) => setOpen({ preview: p })}
          onChanged={reload}
        />
      )}
    </>
  );
  const howTo = (
    <Advanced label={t("impHowExport")}>
      <ol class="imp-how">
        <li>{t("impHowChatgpt")}</li>
        <li>{t("impHowClaude")}</li>
      </ol>
    </Advanced>
  );
  if (compact)
    return (
      <div class="imp-compact">
        {tiles}
        {howTo}
        {windows}
      </div>
    );
  const undo = async (id: string) => {
    if (await attempt(() => getApi().importUndo(id))) reload();
  };
  return (
    <WzPage class="imp-page" after={windows}>
      <Head eyebrow={t("impEyebrow")} q={t("impQ")} lead={t("impLead")} />
      {tiles}
      {howTo}
      {history.length > 0 && (
        <>
          <Sub title={t("impHistory")} lead={t("impHistoryLead")} />
          <div class="wz-card wz-left st-box imp-history">
            {history.map((h) => (
              <div key={h.id} class="st-row">
                <div class="st-row-text">
                  <b>{h.sources.map((s) => SOURCE[s]).join(", ")}</b>
                  <small>
                    {new Date(h.createdAt).toLocaleString(lang.value)} ·{" "}
                    {t("impHistoryItems", { n: String(h.done.filter((d) => d.ok).length) })}
                    {h.undoneAt && ` · ${t("impUndoneShort")}`}
                  </small>
                </div>
                {!h.undoneAt && (
                  <div class="st-row-ctl">
                    <button
                      type="button"
                      class="wz-btn small quiet"
                      onClick={() => void undo(h.id)}
                    >
                      {t("impUndo")}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </WzPage>
  );
}
