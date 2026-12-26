import { signal, useComputed } from "@preact/signals";
import {
  ARTIFACT_GRANT_TOOL,
  type AssistantPart,
  criticalSentences,
  type Event,
  isCriticalRequest,
  offersWorkAllow,
  ownWords,
  type PermissionRequestInfo,
  requestReasons,
  requestSentence,
} from "@redgiant/protocol";
import { useEffect, useRef, useState } from "preact/hooks";
import { duration, kTokens } from "../format.js";
import { danger, findTimingText, lang, t, tOptional } from "../i18n.js";
import {
  IconAlert,
  IconArrowDown,
  IconAside,
  IconCanvas,
  IconChevron,
  IconClose,
  IconFile,
  IconInfo,
  IconLayers,
  IconMic,
  IconNewWindow,
  IconNodes,
  IconPlay,
  IconServer,
  IconShield,
  IconSpinner,
  IconStop,
  IconTree,
  IconUsers,
} from "../icons.js";
import { renderAnswer, renderMarkdown, renderStreamingMarkdown } from "../markdown.js";
import { agentMascotState } from "../mascot-state.js";
import {
  agents,
  approvals,
  archivedProjects,
  attempt,
  buildItems,
  type ChatItem,
  ensureLoaded,
  generatingNow,
  getApi,
  getLive,
  inheritedModel,
  isArchived,
  lastError,
  markSubSeen,
  openBoard,
  openCanvas,
  openProviderKey,
  openSession,
  openSessionById,
  openSessionWindow,
  openSubPath,
  openTab,
  pendingJump,
  projects,
  questions,
  quietWork,
  refresh,
  refreshRooms,
  removalOf,
  type SubTab,
  sessionRows,
  sessionView,
  status,
  streamingWithoutWidgets,
  subagentTabs,
  subPath,
  subSeen,
  subStatus,
} from "../state.js";
import { canvasKind } from "../viewers/canvas-kind.js";
import { WidgetCard } from "./ArtifactFrame.js";
import { ArtifactGrantCard } from "./ArtifactGrantCard.js";
import { noEnter, useArmed } from "./armed.js";
import { ChatImage } from "./ChatImage.js";
import {
  AsidePanel,
  addQuote,
  ContinueHere,
  EraseForever,
  eraseForGood,
  ForkMark,
  ImportProposal,
  jumpToQuote,
  type PickedPassage,
  type QuoteDraft,
  QuoteDrafts,
  QuotePicker,
  QuoteRefs,
} from "./ChatTools.js";
import { CommandStrip } from "./CommandStrip.js";
import { Composer, packMessage, uploadTo } from "./Composer.js";
import { askText } from "./dialogs.js";
import { FoundCard } from "./FoundWidgets.js";
import { useFollow } from "./follow-hook.js";
import { ImageSession, Images } from "./Images.js";
import { MailRequestPreview, MailToolCard, mailSummary } from "./MailCards.js";
import { Mascot } from "./Mascot.js";
import { MetricsBar } from "./MetricsBar.js";
import { ModelMenu, modelName } from "./ModelMenu.js";
import { useOlder } from "./older-hook.js";
import { PermissionGrantCard, PermissionGrantedCard } from "./PermissionGrantCard.js";
import { ProductCards } from "./ProductCards.js";
import { ArchivedNotice } from "./ProjectArchive.js";
import { QuestionCard } from "./QuestionCard.js";
import { ReasoningButton } from "./ReasoningWindow.js";
import { RemovedNotice, StoppedNotice } from "./RemovedAgents.js";
import { SaveMessage, saveDraft } from "./Saved.js";
import { ShowAll } from "./ShowAll.js";
import { ToolRequestCard } from "./ToolRequestCard.js";
import { QueuedNotice } from "./TurnLine.js";
import { QuietWork, TurnProgress } from "./TurnProgress.js";
import { FileIcon } from "./viewers/FileIcon.js";
import { WakeStrip } from "./WakeStrip.js";

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function Parts({
  parts,
  sessionId,
  seq,
}: {
  parts: AssistantPart[];
  sessionId?: string;
  seq?: number;
}) {
  return (
    <>
      {parts.map((p, i) =>
        p.type === "thinking" ? (
          p.text ? (
            <details class="thinking" key={i}>
              <summary>
                {t("thinking")}
                {sessionId && (
                  <ReasoningButton sessionId={sessionId} {...(seq !== undefined && { seq })} />
                )}
              </summary>
              <div class="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(p.text) }} />
            </details>
          ) : null
        ) : p.type === "text" ? (
          <div
            class="md md-read"
            key={i}
            dangerouslySetInnerHTML={{ __html: renderAnswer(p.text) }}
          />
        ) : null,
      )}
    </>
  );
}

/** A tool call in one line (name and a summary of its input); its input and result unfold. */
/** Where an agent's files are, for the pictures it draws: its project, or God's platform. */
const scopeOf = (agentId: string) => {
  const projectId = agents.value.find((a) => a.id === agentId)?.projectId;
  return projectId ? `project:${projectId}` : "platform";
};

/**
 * The list the panel shows (3.5.7): the latest `update_todos` call as soon as it is recorded,
 * its result only confirming it. Results are recorded once every call of the same message has
 * run, so waiting for it left the panel one update behind while a long command ran beside it.
 * A call the tool refused (or would refuse: two steps in progress) leaves the previous list.
 * A list written before the latest message to the agent counts only while it has open steps
 * (3.12.5): once a new piece of work begins, a finished list is no longer the agent's plan.
 */
export function latestTodos(items: ChatItem[]): { content: string; status: string }[] {
  let afterMessage = false;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it?.kind === "user") afterMessage = true;
    if (it?.kind !== "tool" || it.tool !== "update_todos") continue;
    if (it.result && !it.result.ok) continue;
    const todos = (it.input as { todos?: unknown } | null | undefined)?.todos;
    if (!Array.isArray(todos)) continue;
    const steps = todos.filter(
      (x): x is { content: string; status: string } =>
        !!x &&
        typeof x === "object" &&
        typeof (x as { content?: unknown }).content === "string" &&
        typeof (x as { status?: unknown }).status === "string",
    );
    if (steps.filter((x) => x.status === "in_progress").length > 1) continue;
    if (afterMessage && steps.every((x) => x.status === "completed")) return [];
    return steps;
  }
  return [];
}

/**
 * The agent's list of steps (update_todos, 2026-11-05), pinned above the composer: the latest
 * list of the conversation, until every step is done and the agent has stopped.
 */
function Todos({ items, running }: { items: ChatItem[]; running: boolean }) {
  const [folded, setFolded] = useState(false);
  const todos = latestTodos(items);
  const done = todos.filter((x) => x.status === "completed").length;
  if (todos.length === 0 || (done === todos.length && !running)) return null;
  return (
    <div class="todos">
      <button
        type="button"
        class="todos-head"
        onClick={() => setFolded(!folded)}
        aria-expanded={!folded}
      >
        <IconChevron size={12} open={!folded} />
        {t("todosTitle", { done: String(done), all: String(todos.length) })}
      </button>
      {!folded && (
        <ol>
          {todos.map((x, i) => (
            <li key={i} class={x.status}>
              <span class="todo-mark">
                {x.status === "completed" ? (
                  <i class="todo-dot done" />
                ) : x.status === "in_progress" ? (
                  <IconSpinner size={12} />
                ) : (
                  <i class="todo-dot" />
                )}
              </span>
              {x.content}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * A message of the person's, with "Edit": the edited text goes to a copy of the conversation up
 * to that point (2026-11-05, as LibreChat, Zed and Claude Code's /branch); the original stays.
 */
function UserItem({
  item,
  agentId,
  sessionId,
  actions,
}: {
  item: Extract<ChatItem, { kind: "user" }>;
  agentId: string;
  sessionId: string;
  actions?: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const seq = Number(item.key.replace(/^e/, ""));
  const fork = async (text: string) => {
    const r = await attempt(() => getApi().forkSession(sessionId, { beforeSeq: seq }));
    if (!r) return;
    openSession({ id: r.sessionId, agentId, title: null });
    getLive().send({ type: "session.send", sessionId: r.sessionId, text });
    setEditing(null);
  };
  if (editing !== null)
    return (
      <form
        class="bubble user editing"
        onSubmit={(e) => {
          e.preventDefault();
          if (editing.trim()) void fork(editing.trim());
        }}
      >
        <textarea
          value={editing}
          rows={3}
          onInput={(e) => setEditing((e.target as HTMLTextAreaElement).value)}
        />
        <div class="row">
          <span class="ui-help">{t("editForks")}</span>
          <div class="spacer" />
          <button type="button" class="link" onClick={() => setEditing(null)}>
            {t("cancel")}
          </button>
          <button type="submit" class="primary" disabled={!editing.trim()}>
            {t("editSend")}
          </button>
        </div>
      </form>
    );
  return (
    <>
      {item.from && <div class="from">{item.from}</div>}
      {item.via === "voice" && (
        <div class="from via-voice" title={t("viaVoiceHint")}>
          <IconMic size={11} />
          {t("viaVoice")}
        </div>
      )}
      {item.via === "artifact" && (
        <div class="from via-artifact" title={t("viaArtifactHint")}>
          <IconCanvas size={11} />
          {t("viaArtifact")}
        </div>
      )}
      <div class="bubble user">
        {item.quotes && <QuoteRefs quotes={item.quotes} />}
        <Images images={item.images} />
        {splitAttachments(item.text).text}
        {item.cut && <ShowAll seqs={item.cut} />}
        {splitAttachments(item.text).files.length > 0 && (
          <div class="attachments">
            {splitAttachments(item.text).files.map((f) =>
              f.path ? (
                // Saved in the workspace (a pasted text, a file): it opens in the canvas.
                <button
                  key={f.name}
                  type="button"
                  class="attachment openable"
                  title={t("attachmentOpen")}
                  onClick={() => {
                    const projectId = agents.value.find((a) => a.id === agentId)?.projectId;
                    openCanvas(f.name, {
                      kind: "file",
                      scope: projectId ? `project:${projectId}` : "platform",
                      path: f.path as string,
                    });
                  }}
                >
                  <IconFile size={13} />
                  <span>{f.name}</span>
                </button>
              ) : (
                <span key={f.name} class="attachment">
                  <IconFile size={13} />
                  <span>{f.name}</span>
                </span>
              ),
            )}
          </div>
        )}
      </div>
      <div class="time">{time(item.ts)}</div>
      {actions && Number.isFinite(seq) && (
        <div class="msg-actions user-actions">
          {!item.from && (
            <button
              type="button"
              class="link msg-action"
              onClick={() => setEditing(splitAttachments(item.text).text)}
            >
              {t("editMessage")}
            </button>
          )}
          <ContinueHere sessionId={sessionId} agentId={agentId} seq={seq} />
          <EraseForever sessionId={sessionId} seq={seq} />
        </div>
      )}
    </>
  );
}

/** An external ACP agent (G38.6): no «reading the context» line, its program does not tell. */
const externalAgent = (id: string) => agents.value.find((a) => a.id === id)?.external === "acp";

/**
 * A tool call's head in the chat: its name and the gist of its input. An external ACP agent's own
 * actions (G38.6, `acp_<kind>`) show their kind in words and the title the agent gave them.
 */
export function toolHead(tool: string, raw: unknown): { name: string; summary: string } {
  const input = typeof raw === "object" && raw ? (raw as Record<string, unknown>) : undefined;
  const acp = tool.match(/^acp_([a-z_]+)$/)?.[1];
  const first = (...v: unknown[]) => v.find((x) => typeof x === "string" && x.length > 0);
  if (acp) {
    const name = tOptional(`acpKind_${acp}`) ?? t("acpKind_other");
    return { name, summary: String(first(input?.title, input?.command, input?.path) ?? "") };
  }
  const summary = input
    ? String(
        input.command ??
          input.path ??
          input.pattern ??
          input.query ??
          input.url ??
          JSON.stringify(input),
      )
    : "";
  return { name: tool, summary };
}

export function ToolLine({
  item,
  agentId,
}: {
  item: Extract<ChatItem, { kind: "tool" }>;
  agentId: string;
}) {
  const [open, setOpen] = useState(false);
  const head = toolHead(item.tool, item.input);
  const input = item.input as Record<string, unknown> | undefined;
  // A copy to or from one of the person's machines (G38.2): which way, from where to where.
  const copy =
    item.tool === "ssh_copy" && input
      ? input.direction === "download"
        ? `${String(input.remote ?? "")} -> ${String(input.local ?? "")}`
        : `${String(input.local ?? "")} -> ${String(input.remote ?? "")}`
      : undefined;
  // The machine a remote call works on, beside the tool's name.
  const machine =
    item.tool.startsWith("ssh_") && typeof input?.machine === "string" ? input.machine : undefined;
  // The node a command runs on (G39.4): the one named, or the pinned one its answer names.
  const node =
    item.tool === "node_run"
      ? typeof input?.node === "string"
        ? input.node
        : item.result?.output.match(/^Node: ([^\n,]+)/)?.[1]
      : undefined;
  const summary = item.tool.startsWith("acp_")
    ? head.summary
    : (mailSummary(item.tool, input) ??
      (typeof input === "object" && input
        ? String(
            copy ??
              input.command ??
              input.path ??
              input.pattern ??
              input.query ??
              input.url ??
              JSON.stringify(input),
          )
        : ""));
  const state = !item.result ? "running" : item.result.ok ? "done" : "failed";
  const picture = item.result?.output.match(/^Saved (images\/\S+\.png)/)?.[1];
  // What a file tool changed (2026-11-05): its diff, shown at once, and how many lines.
  const diff = item.result?.output.match(/```diff\n([\s\S]*?)```/)?.[1];
  const added = diff?.split("\n").filter((l) => l.startsWith("+")).length ?? 0;
  const removed = diff?.split("\n").filter((l) => l.startsWith("-")).length ?? 0;
  // Sub-agents' conversations, even once they are stopped (their reports end with this line).
  const talks = [...(item.result?.output.matchAll(/^Conversation: (\S+) \((\S+)\)$/gm) ?? [])];
  // How find_files searched and how long it took (3.5.5), in the page's language.
  const took =
    item.tool === "find_files" && item.result ? findTimingText(item.result.output) : undefined;
  return (
    <div class={`tool ${state}${item.viaScript ? " via-script" : ""}`}>
      <button type="button" class="tool-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span class="mark">
          {/* Done is a green dot, failed a red X (no check marks, 2026-11-07). */}
          {state === "running" ? (
            <IconSpinner />
          ) : state === "done" ? (
            <i class="tool-dot" />
          ) : (
            <IconClose />
          )}
        </span>
        <span class="tname">{head.name}</span>
        {machine && (
          <span class="tmachine" title={t("toolOnMachine", { name: machine })}>
            <IconServer size={12} />
            {machine}
          </span>
        )}
        {node && (
          <span class="tmachine tnode" title={t("toolOnNode", { name: node })}>
            <IconNodes size={12} />
            {t("toolOnNode", { name: node })}
          </span>
        )}
        {item.viaScript && <span class="tvia">{t("viaScript")}</span>}
        <span class="tsum">{summary.replace(/\s+/g, " ").slice(0, 140)}</span>
        {took && <span class="ttook">{took}</span>}
        {diff && (
          <span class="tdiff">
            <span class="plus">+{added}</span> <span class="minus">-{removed}</span>
          </span>
        )}
      </button>
      {item.cut && <ShowAll seqs={item.cut} />}
      {item.result?.images && (
        <div class="tool-seen">
          <span class="dim">{t("toolSeen")}</span>
          <Images images={item.result.images} />
        </div>
      )}
      {item.result?.ok && item.tool.startsWith("mail_") && (
        <MailToolCard tool={item.tool} output={item.result.output} />
      )}
      {diff && (
        <div
          class="md tool-diff"
          dangerouslySetInnerHTML={{ __html: renderMarkdown(`\`\`\`diff\n${diff}\`\`\``) }}
        />
      )}
      {open && (
        <>
          <pre>{JSON.stringify(item.input, null, 2)}</pre>
          {item.result && <pre>{item.result.output}</pre>}
        </>
      )}
      {talks.length > 0 && (
        <div class="row tool-links">
          {talks.map(([, sessionId, subId]) => (
            <button
              type="button"
              class="link"
              key={sessionId}
              onClick={() =>
                openSession({
                  id: sessionId ?? "",
                  agentId: subId ?? "",
                  title: agents.value.find((a) => a.id === subId)?.name ?? null,
                })
              }
            >
              {t("openSubagentChat", {
                name: agents.value.find((a) => a.id === subId)?.name ?? t("kind_subagent"),
              })}
            </button>
          ))}
        </div>
      )}
      {item.tool === "generate_image" && item.result?.ok && picture && (
        <div class="generated">
          <ChatImage
            scope={scopeOf(agentId)}
            path={picture}
            alt={picture}
            onOpen={() =>
              openCanvas(picture, { kind: "file", scope: scopeOf(agentId), path: picture })
            }
          />
        </div>
      )}
    </div>
  );
}

/**
 * One line about the same agent at work in another of its conversations (p3.5.3: a task handed
 * to an orchestrator while the person watched another of its tasks), with the way there.
 */
function Elsewhere({
  agentId,
  sessionId,
  asks,
  fallbackTitle,
}: {
  agentId: string;
  sessionId: string;
  asks?: boolean;
  /** What to call it while the list does not have it yet (a task just handed over). */
  fallbackTitle?: string;
}) {
  const title =
    sessionRows.value.find((r) => r.id === sessionId)?.title ??
    fallbackTitle ??
    t("elsewhereUntitled");
  const name = agents.value.find((a) => a.id === agentId)?.name ?? "";
  return (
    <div class="notice elsewhere">
      <IconInfo size={13} />
      <span>{t(asks ? "elsewhereAsks" : "elsewhereWorking", { name, title })}</span>
      <button type="button" class="link" onClick={() => void openSessionById(sessionId, agentId)}>
        {t("open")}
      </button>
    </div>
  );
}

/** An agent and every agent under it (its orchestrators, their workers…). */
function teamOf(agentId: string): Set<string> {
  const out = new Set([agentId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const a of agents.value)
      if (a.parentId && out.has(a.parentId) && !out.has(a.id)) {
        out.add(a.id);
        grew = true;
      }
  }
  return out;
}

/**
 * The sub-agents this conversation handed work to that are still at it, by their tabs here: no
 * end recorded, and the list either says their conversation runs or does not know it yet (then
 * only while this conversation's turn runs: a tab left open by a restart is not work).
 */
export function handedOver(events: Event[], parentRunning: boolean): SubTab[] {
  return subagentTabs(events).filter((tab) => {
    if (tab.ended) return false;
    const row = sessionRows.value.find((r) => r.id === tab.childSessionId);
    return row ? row.running : parentRunning;
  });
}

/** One agent at work (or asking) in another conversation, a row of the pill above the composer. */
export interface ElsewhereEntry {
  sessionId: string;
  agentId: string;
  title?: string | null;
  asks: boolean;
}

/**
 * What the agent of this chat, and the agents under it, do in their other conversations: the ones
 * asking (a question or a request) and the ones working now, one entry per conversation.
 */
export function elsewhereEntries(sessionId: string, agentId: string): ElsewhereEntry[] {
  // This agent and the agents under it (p3.5.4: God's chat said nothing while the orchestrator it
  // handed a task to worked or asked; only the same agent's other conversations were shown).
  const mine = teamOf(agentId);
  const out = new Map<string, ElsewhereEntry>();
  const titleOf = (id: string) => sessionRows.value.find((r) => r.id === id)?.title;
  for (const q of questions.value)
    if (mine.has(q.agentId) && q.sessionId !== sessionId)
      out.set(q.sessionId, {
        sessionId: q.sessionId,
        agentId: q.agentId,
        title: titleOf(q.sessionId),
        asks: true,
      });
  for (const r of approvals.value)
    if (mine.has(r.agentId) && r.sessionId && r.sessionId !== sessionId)
      out.set(r.sessionId, {
        sessionId: r.sessionId,
        agentId: r.agentId,
        title: titleOf(r.sessionId),
        asks: true,
      });
  for (const r of sessionRows.value)
    if (mine.has(r.agentId) && r.id !== sessionId && r.running && !out.has(r.id))
      out.set(r.id, { sessionId: r.id, agentId: r.agentId, title: r.title, asks: false });
  // A task this conversation just handed over (p3.5.6: the line came only once the list learned
  // of it): its tab opened here says it at once, while the list has not caught up yet.
  const here = sessionView(sessionId).value;
  for (const tab of handedOver(here.events, here.state === "running"))
    if (!out.has(tab.childSessionId))
      out.set(tab.childSessionId, {
        sessionId: tab.childSessionId,
        agentId: tab.childAgentId,
        title: tab.title,
        asks: false,
      });
  return [...out.values()];
}

/** Open or closed, for this visit of the page only (nothing is stored). */
const elsewhereOpen = signal(false);

/**
 * One pill just above the composer for every agent of the team at work, or asking, in another
 * conversation (p3.20.8: a line each took half a phone's screen); tapped, it lists them upward,
 * each with the way there.
 */
export function ElsewherePill({ sessionId, agentId }: { sessionId: string; agentId: string }) {
  const entries = elsewhereEntries(sessionId, agentId);
  const button = useRef<HTMLButtonElement>(null);
  const open = elsewhereOpen.value;
  // Esc closes it and gives the focus back to the pill.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      elsewhereOpen.value = false;
      button.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  if (entries.length === 0) return null;
  const asking = entries.filter((e) => e.asks).length;
  const nameOf = (id: string) => agents.value.find((a) => a.id === id)?.name ?? "";
  const first = entries[0] as ElsewhereEntry;
  const label =
    asking > 0 && entries.length > 1
      ? t(asking === 1 ? "elsewherePillMixedOne" : "elsewherePillMixedMany", {
          count: String(entries.length),
          asking: String(asking),
        })
      : entries.length === 1
        ? t(first.asks ? "elsewherePillOneAsks" : "elsewherePillOne", {
            name: nameOf(first.agentId),
          })
        : t("elsewherePillMany", { count: String(entries.length) });
  return (
    <div class={`elsewhere-pill${open ? " open" : ""}${asking > 0 ? " asks" : ""}`}>
      {open && (
        <ul class="elsewhere-list">
          {entries.map((e) => (
            <li key={e.sessionId} class={e.asks ? "asks" : ""}>
              <span class="who">{nameOf(e.agentId)}</span>
              <span class="what">{e.title ?? t("elsewhereUntitled")}</span>
              {e.asks && <span class="tag">{t("elsewhereRowAsks")}</span>}
              <button
                type="button"
                class="link"
                onClick={() => void openSessionById(e.sessionId, e.agentId)}
              >
                {t("open")}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        ref={button}
        type="button"
        class="elsewhere-toggle"
        aria-expanded={open}
        onClick={() => {
          elsewhereOpen.value = !elsewhereOpen.value;
        }}
      >
        {asking > 0 ? <IconAlert size={13} /> : <IconTree size={13} />}
        <span>{label}</span>
        <IconChevron open={!open} size={12} />
      </button>
    </div>
  );
}

/**
 * Questions asked in another conversation of the team, with the line saying where and the card
 * folded under it: answerable here, the first answer closes every copy.
 */
function OtherWork({ sessionId, agentId }: { sessionId: string; agentId: string }) {
  const mine = teamOf(agentId);
  const asked = questions.value.filter((q) => mine.has(q.agentId) && q.sessionId !== sessionId);
  if (asked.length === 0) return null;
  return (
    <>
      {asked.map((q) => (
        <div key={q.requestId} class="elsewhere-card">
          <Elsewhere agentId={q.agentId} sessionId={q.sessionId} asks />
          <details class="elsewhere-answer">
            <summary>{t("elsewhereAnswerHere")}</summary>
            <QuestionCard requestId={q.requestId} questions={q.questions} plan={q.plan} open />
          </details>
        </div>
      ))}
    </>
  );
}

/** A request waiting for the human, inside the conversation it belongs to. */
export function PermissionCard({ r }: { r: PermissionRequestInfo }) {
  // A switched-off tool asked back (G36.15) has its own words and choices.
  if (r.tool === "request_tool") return <ToolRequestCard r={r} />;
  // A key, a machine or an action the agent may not use yet (2026-12-03): allowed from here.
  if (r.tool === "request_permission") return <PermissionGrantCard r={r} />;
  // An artifact's first use of a capability (3.6, G38.7): its own words and the spending cap.
  if (r.tool === ARTIFACT_GRANT_TOOL) return <ArtifactGrantCard r={r} />;
  return <ToolPermission r={r} />;
}

/** A project's or agent's name, from the request itself or from what the page knows. */
const knownName = (r: PermissionRequestInfo) => (id: string) =>
  r.names?.[id] ??
  agents.value.find((a) => a.id === id)?.name ??
  [...projects.value, ...archivedProjects.value].find((p) => p.id === id)?.name;

function ToolPermission({ r }: { r: PermissionRequestInfo }) {
  const [all, setAll] = useState(false);
  // Denied with words the agent reads (2026-11-05).
  const [why, setWhy] = useState<string | null>(null);
  // Off for a moment once in view (3.5.6): a click meant for something else decides nothing.
  const { ref, armed } = useArmed<HTMLDivElement>(r.requestId);
  const input = JSON.stringify(r.input, null, 2);
  const resolve = (
    decision: "allow" | "deny",
    scope: "once" | "session" | "always" | "work" = "once",
    reason?: string,
  ) => {
    if (!armed) return;
    getLive().send({
      type: "permission.resolve",
      requestId: r.requestId,
      decision,
      remember: scope === "always",
      scope,
      ...(reason?.trim() && { reason: reason.trim() }),
    });
  };
  // A truly dangerous request (G36.17b) is red and says what happens, in words (p3.5.4: an
  // approval given in four seconds without noticing it). One click still decides: no second step.
  const critical = isCriticalRequest(r);
  // Every request says first what happens, with its arguments, in the person's language (3.5.6);
  // the policy's English reasons and the raw input stay folded in the details.
  const what = requestSentence(lang.value, r.tool, r.input, knownName(r));
  const reasons = requestReasons(lang.value, r);
  return (
    <div class={critical ? "permission permission-critical" : "permission"}>
      {critical && (
        <div class="critical-head" role="alert">
          <IconAlert size={22} />
          <strong>{t("criticalTitle")}</strong>
        </div>
      )}
      {critical && (
        <div class="critical-what">
          <span class="critical-what-label">{t("criticalWhat")}</span>
          <ul>
            {criticalSentences(lang.value, r).map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      )}
      <div class="row permission-who">
        <IconShield />
        <span>{t("permAsks", { agent: r.agentName })}</span>
      </div>
      <p class="permission-what">{what}</p>
      {r.tool === "mail_send" && <MailRequestPreview input={r.input} />}
      {(reasons.length > 0 || r.danger.length > 0) && (
        <div class="dim permission-because">
          {reasons.length > 0 && (
            <span>
              {t("permWhy")}: {reasons.join("; ")}
            </span>
          )}
          {r.danger.map((d) => (
            <span key={d} class="chip danger">
              {danger(d).name}
            </span>
          ))}
        </div>
      )}
      <details class="permission-details">
        <summary>{t("permDetails")}</summary>
        <div class="dim">
          {t("permTool")}: <code>{r.tool}</code>
        </div>
        {r.reasons.length > 0 && (
          <div class="dim">
            {t("permRawReasons")}: {r.reasons.join("; ")}
          </div>
        )}
        <pre style={all ? { maxHeight: "none" } : undefined}>{input}</pre>
        {input.split("\n").length > 8 && (
          <button type="button" class="link" onClick={() => setAll(!all)}>
            {all ? t("showLess") : t("showAllInput")}
          </button>
        )}
      </details>
      <div
        ref={ref}
        class={armed ? "permission-actions" : "permission-actions arming"}
        style={{ marginTop: "8px" }}
      >
        <button
          type="button"
          class={critical ? "yes critical-yes" : "yes"}
          disabled={!armed}
          onKeyDown={noEnter}
          onClick={() => resolve("allow")}
        >
          {t("allow")}
        </button>
        {offersWorkAllow(r) && (
          <button
            type="button"
            class="always"
            disabled={!armed}
            onKeyDown={noEnter}
            title={t("allowWorkHint")}
            onClick={() => resolve("allow", "work")}
          >
            {t("allowWork")}
          </button>
        )}
        {r.danger.length === 0 && r.sessionId && (
          <button
            type="button"
            class="always"
            disabled={!armed}
            onKeyDown={noEnter}
            title={t("thisChatHint", { tool: r.tool })}
            onClick={() => resolve("allow", "session")}
          >
            {t("thisChat")}
          </button>
        )}
        {r.danger.length === 0 && (
          <button
            type="button"
            class="always"
            disabled={!armed}
            onKeyDown={noEnter}
            title={t("alwaysHint", { tool: r.tool })}
            onClick={() => resolve("allow", "always")}
          >
            {t("always")}
          </button>
        )}
        <button type="button" class="no" disabled={!armed} onClick={() => resolve("deny")}>
          {t("deny")}
        </button>
        {why === null && (
          <button type="button" class="link" disabled={!armed} onClick={() => setWhy("")}>
            {t("denyWhy")}
          </button>
        )}
      </div>
      {why !== null && (
        <form
          class="row permission-why"
          onSubmit={(e) => {
            e.preventDefault();
            resolve("deny", "once", why);
          }}
        >
          <input
            value={why}
            placeholder={t("denyWhyPlaceholder")}
            onInput={(e) => setWhy((e.target as HTMLInputElement).value)}
          />
          <button type="submit" class="no" disabled={!why.trim()}>
            {t("deny")}
          </button>
        </form>
      )}
    </div>
  );
}

/**
 * The attachments travel inside the text; the bubble shows their names instead, and those saved
 * in the workspace (`path`) open in the canvas.
 */
export const splitAttachments = (text: string) => {
  const cut = text.search(/\n\n<attachment name="/);
  if (cut < 0) return { text, files: [] as { name: string; path?: string }[] };
  const files = [
    ...text.slice(cut).matchAll(/<attachment name="([^"]*)"(?: path="([^"]*)")?/g),
  ].map((m) => ({ name: m[1] ?? "", ...(m[2] && { path: m[2] }) }));
  return { text: text.slice(0, cut), files };
};

/** "The conversation was summarised here" (G24.14): the summary opens; a manual one undoes. */
function CompactionMark({
  item,
  sessionId,
}: {
  item: Extract<ChatItem, { kind: "compaction" }>;
  sessionId: string;
}) {
  return (
    <details class={`compaction-mark${item.undone ? " undone" : ""}`}>
      <summary>
        <IconLayers size={13} />{" "}
        {item.undone ? t("compactionUndone") : t(`compaction_${item.reason}`)}
        {item.undoable && (
          <button
            type="button"
            class="tiny"
            onClick={(e) => {
              e.preventDefault();
              // The "undone" event arrives live and marks this summary.
              void attempt(() => getApi().undoCompaction(sessionId));
            }}
          >
            {t("undo")}
          </button>
        )}
      </summary>
      <div class="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(item.summary) }} />
    </details>
  );
}

/**
 * Under the closing summary at the step limit (3.5.6): one click says «Go on» for the person.
 * It goes away once anything is written after the summary (`buildItems`).
 */
function GoOn({ sessionId }: { sessionId: string }) {
  const [sent, setSent] = useState(false);
  return (
    <div class="step-limit">
      <button
        type="button"
        class="step-continue"
        title={t("stepLimitContinueHint")}
        disabled={sent}
        onClick={() => {
          setSent(true);
          getLive().send({
            type: "session.send",
            sessionId,
            text: t("stepLimitGoOn"),
            clientId: `p${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
          });
        }}
      >
        <IconPlay size={11} />
        {t("stepLimitContinue")}
      </button>
    </div>
  );
}

type ItemProps = {
  item: ChatItem;
  agentId: string;
  sessionId: string;
  /** The conversation's own view: quotes, «Continua da qui», «Modifica» (not a sub-agent's tab). */
  actions?: boolean;
};

/** One line of the conversation; its pictures that the server left out are fetched from `sessionId`. */
function Item(p: ItemProps) {
  return (
    <ImageSession.Provider value={p.sessionId}>
      <ItemBody {...p} />
    </ImageSession.Provider>
  );
}

function ItemBody({ item, agentId, sessionId, actions }: ItemProps) {
  switch (item.kind) {
    case "user":
      return <UserItem item={item} agentId={agentId} sessionId={sessionId} actions={actions} />;
    case "assistant":
      return (
        <>
          <div class="bubble assistant" data-seq={item.seq} data-at={item.ts}>
            <Parts parts={item.parts} sessionId={sessionId} seq={item.seq} />
            {item.cut && <ShowAll seqs={item.cut} />}
            {!item.imported && (
              <MetricsBar
                m={item.metrics}
                costUsd={item.costUsd}
                {...(item.costUnknown && { costUnknown: true })}
                model={item.model}
                compactAt={agents.value.find((a) => a.id === agentId)?.compaction?.at ?? 0.8}
              />
            )}
          </div>
          {actions && item.parts.some((p) => p.type === "text" && p.text.trim()) && (
            <div class="msg-actions">
              <ContinueHere sessionId={sessionId} agentId={agentId} seq={item.seq} />
              <SaveMessage
                draft={{
                  body: { source: { kind: "session", sessionId, seq: item.seq } },
                  preview: item.parts
                    .flatMap((p) => (p.type === "text" ? [p.text] : []))
                    .join("")
                    .trim(),
                }}
              />
            </div>
          )}
          {actions && item.stepLimit && <GoOn sessionId={sessionId} />}
        </>
      );
    case "fork":
      return (
        <ForkMark
          fromSessionId={item.fromSessionId}
          fromTitle={item.fromTitle}
          how={item.how}
          agentId={agentId}
        />
      );
    case "tool": {
      const file = (item.input as { path?: unknown } | null)?.path;
      // An agent's proposal to put a password export in the keychain (3.9.8).
      return item.tool === "import_passwords" &&
        item.result?.ok &&
        actions &&
        typeof file === "string" ? (
        <>
          <ToolLine item={item} agentId={agentId} />
          <ImportProposal sessionId={sessionId} callId={item.callId} file={file} />
        </>
      ) : (
        <ToolLine item={item} agentId={agentId} />
      );
    }
    case "question":
      return (
        <QuestionCard
          requestId={item.requestId}
          questions={item.questions}
          plan={item.plan}
          answers={item.answers}
          open={
            item.answers === undefined &&
            questions.value.some((q) => q.requestId === item.requestId)
          }
        />
      );
    case "compaction":
      return <CompactionMark item={item} sessionId={sessionId} />;
    // God's topics (3.12): the routing line belongs to the simple view; a move is said here too.
    case "routed":
      return null;
    case "moved":
      return <div class="notice info">{t("smpMovedElsewhere")}</div>;
    case "cache":
      return (
        <div class="notice warn">
          <IconAlert size={13} />
          {t("cacheMissed", { cached: kTokens(item.cached), expected: kTokens(item.expected) })}
        </div>
      );
    case "file":
      return <FileCard item={item} />;
    case "products":
      return <ProductCards title={item.title} products={item.products} />;
    case "found":
      return <FoundCard widget={item.widget} sessionId={sessionId} />;
    case "widget":
      return (
        <WidgetCard
          sessionId={item.sessionId}
          seq={item.seq}
          index={item.index}
          title={item.title}
        />
      );
    case "variants":
      return (
        <button
          type="button"
          class="canvas-card"
          title={t("boardOpen")}
          onClick={() => openBoard(item.sessionId, item.proposalId, item.title)}
        >
          <IconCanvas size={16} />
          <span>
            <strong>{item.title}</strong>
            <span class="dim">
              {item.chosen === null
                ? t("boardWaiting", { n: String(item.count) })
                : t("boardDone", { n: String(item.chosen) })}
            </span>
          </span>
        </button>
      );
    case "canvas": {
      // A line in the agent's message (G34.1): «Opened <file> in the canvas», pressed to see it again.
      const [before, after] = t("canvasOpened", { name: "\u0000" }).split("\u0000");
      return (
        <button
          type="button"
          class="canvas-line"
          title={t("canvasShown")}
          onClick={() => openCanvas(item.title, item.target)}
        >
          {item.target.kind === "file" ? (
            <FileIcon name={item.target.path} size={15} />
          ) : (
            <IconCanvas size={15} />
          )}
          <span>
            {before}
            <strong>{item.title}</strong>
            {after}
          </span>
        </button>
      );
    }
    case "grant":
      return <PermissionGrantedCard {...item} />;
    case "notice":
      return <NoticeLine item={item} />;
    case "flagged":
      return <FlaggedLine sessionId={sessionId} targetSeq={item.targetSeq} />;
  }
}

/**
 * After the fact (2026-12-14): the person's message was sent as written and looks like it holds a
 * secret. Their choice: take the message out of everything (the erase path) or leave it.
 */
function FlaggedLine({ sessionId, targetSeq }: { sessionId: string; targetSeq: number }) {
  const mark = `rg-flag-left:${sessionId}:${targetSeq}`;
  const [gone, setGone] = useState(() => {
    try {
      return localStorage.getItem(mark) === "1";
    } catch {
      return false;
    }
  });
  if (gone) return null;
  return (
    <div class="notice warn" data-testid="secret-flagged">
      <IconAlert size={13} />
      {t("flaggedText")}
      <button
        type="button"
        class="link"
        data-testid="flagged-remove"
        onClick={() => void eraseForGood(sessionId, targetSeq).then((ok) => ok && setGone(true))}
      >
        {t("flaggedRemove")}
      </button>
      <button
        type="button"
        class="link"
        data-testid="flagged-keep"
        onClick={() => {
          try {
            localStorage.setItem(mark, "1");
          } catch {}
          setGone(true);
        }}
      >
        {t("flaggedKeep")}
      </button>
    </div>
  );
}

/** A line of the conversation about the conversation itself; a refused key has its button. */
export function NoticeLine({ item }: { item: Extract<ChatItem, { kind: "notice" }> }) {
  return (
    <div class={`notice ${item.tone}`}>
      {item.tone === "error" || item.tone === "warn" ? (
        <IconAlert size={13} />
      ) : (
        <IconInfo size={13} />
      )}
      {item.text}
      {item.keyOf && (
        <button type="button" class="link" onClick={() => openProviderKey(item.keyOf ?? "")}>
          {t("keyRenew")}
        </button>
      )}
    </div>
  );
}

const MODES = ["manual", "auto", "plan", "readonly"] as const;

/** A live conversation with one agent. */
/** A file an agent sent (G25.2): pictures, videos and sounds in place; anything opens or saves. */
export function FileCard({ item }: { item: Extract<ChatItem, { kind: "file" }> }) {
  const kind = canvasKind({ kind: "file", scope: item.scope, path: item.path });
  // Pictures load by themselves (ChatImage); videos and sounds play from their link.
  const inline = kind === "video" || kind === "audio";
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!inline) return;
    void getApi()
      .canvasLink({ kind: "file", scope: item.scope, path: item.path })
      .then(
        (r) => setUrl(r.url),
        () => {},
      );
  }, [item.scope, item.path]);
  const save = async () => {
    const blob = await attempt(() => getApi().download(item.scope, item.path));
    if (!blob) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = item.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  return (
    <div class="file-card">
      {kind === "image" && (
        <ChatImage
          scope={item.scope}
          path={item.path}
          alt={item.caption ?? item.name}
          onOpen={() => openCanvas(item.name, { kind: "file", scope: item.scope, path: item.path })}
        />
      )}
      {url && kind === "video" && (
        // biome-ignore lint/a11y/useMediaCaption: agents' videos come without captions.
        <video src={url} controls />
      )}
      {url && kind === "audio" && (
        // biome-ignore lint/a11y/useMediaCaption: agents' sounds come without captions.
        <audio src={url} controls />
      )}
      {item.caption && <p>{item.caption}</p>}
      <div class="row file-card-row">
        <IconFile size={14} />
        <span class="file-card-name" title={item.path}>
          {item.name}
        </span>
        <span class="dim">{formatBytes(item.size)}</span>
        <div class="spacer" />
        <button
          type="button"
          class="tiny"
          onClick={() =>
            openCanvas(item.name, { kind: "file", scope: item.scope, path: item.path })
          }
        >
          {t("canvasOpen")}
        </button>
        <button type="button" class="tiny" onClick={() => void save()}>
          {t("fileSave")}
        </button>
      </div>
    </div>
  );
}

/** A size in words people read: 312 KB, 4.2 MB. */
const formatBytes = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1048576
      ? `${Math.round(n / 1024)} KB`
      : `${(n / 1048576).toFixed(1)} MB`;

/**
 * A conversation with its sub-agents (p3.3.1, as Officina shows them): when it started any, a
 * row of tabs on top, «Main agent» and one per sub-agent; a sub-agent with sub-agents of its own
 * opens another row under it, and so on. Without sub-agents, just the conversation.
 */
export function Chat({ sessionId, agentId }: { sessionId: string; agentId: string }) {
  const view = sessionView(sessionId);
  const tabs = useComputed(() => subagentTabs(view.value.events));
  const path = subPath.value[sessionId] ?? [];
  if (path.length === 0 && !tabs.value.some((x) => !x.closed))
    return <MainChat sessionId={sessionId} agentId={agentId} />;
  // Each level: the conversation whose tabs it shows, and the tab chosen in it. A chosen
  // sub-agent with sub-agents of its own adds the next level (row) under it.
  type Level = { session: string; agentId: string; tabs: SubTab[]; chosen?: SubTab };
  const levels: Level[] = [{ session: sessionId, agentId, tabs: tabs.value }];
  for (const id of path) {
    const level = levels.at(-1) as Level;
    const tab = level.tabs.find((x) => x.childSessionId === id && !x.closed);
    if (!tab) break;
    level.chosen = tab;
    const below = subagentTabs(sessionView(tab.childSessionId).value.events);
    if (!below.some((x) => !x.closed)) break;
    levels.push({ session: tab.childSessionId, agentId: tab.childAgentId, tabs: below });
  }
  const chosen = levels.filter((l) => l.chosen);
  const open = chosen.at(-1);
  return (
    <div class="chat sub-host">
      <SubRows root={sessionId} rootAgent={agentId} levels={levels} />
      {open?.chosen ? (
        <SubagentView
          key={open.chosen.childSessionId}
          tab={open.chosen}
          parentSession={open.session}
          parentAgent={open.agentId}
          depth={chosen.length}
        />
      ) : (
        <MainChat sessionId={sessionId} agentId={agentId} />
      )}
    </div>
  );
}

/** Follows the conversations behind the visible tabs: their state and their new messages. */
function useFollowAll(ids: string[]) {
  const key = ids.join(",");
  useEffect(() => {
    const live = getLive();
    for (const id of ids) live.send({ type: "session.follow", sessionId: id });
    return () => {
      for (const id of ids) live.send({ type: "session.unfollow", sessionId: id });
    };
  }, [key]);
}

const agentName = (id: string) => agents.value.find((a) => a.id === id)?.name ?? "";
/** A request belongs to the sub-agent's conversation (its agent's only when it names none). */
const asksIn = (tab: SubTab) =>
  approvals.value.filter((r) =>
    r.sessionId ? r.sessionId === tab.childSessionId : r.agentId === tab.childAgentId,
  );
const asks = (tab: SubTab) => asksIn(tab).length > 0;

/** The rows of tabs, one per level, with the path in words above the conversation shown. */
function SubRows({
  root,
  rootAgent,
  levels,
}: {
  root: string;
  rootAgent: string;
  levels: { session: string; agentId: string; tabs: SubTab[]; chosen?: SubTab }[];
}) {
  const path = subPath.value[root] ?? [];
  useFollowAll(levels.flatMap((l) => l.tabs.filter((x) => !x.closed).map((x) => x.childSessionId)));
  const askers = levels.flatMap((l, i) =>
    l.tabs
      .filter((x) => !x.closed && x.childSessionId !== path[i] && asks(x))
      .map((x) => ({ tab: x, level: i })),
  );
  return (
    <div class="sub-rows">
      {levels.map((l, i) => (
        <div class="sub-row" role="tablist" key={l.session} aria-label={t("subRow")}>
          <button
            type="button"
            role="tab"
            aria-selected={!l.chosen}
            class={`sub-tab sub-main ${!l.chosen ? "on" : ""}`}
            onClick={() => openSubPath(root, path.slice(0, i))}
          >
            <span class="sub-tab-title">
              {i === 0 ? t("subMain") : t("subOwn", { name: agentName(l.agentId) })}
            </span>
          </button>
          {l.tabs
            .filter((x) => !x.closed)
            .map((x) => (
              <SubTabButton
                key={x.childSessionId}
                tab={x}
                parent={l.session}
                on={l.chosen?.childSessionId === x.childSessionId}
                select={() => openSubPath(root, [...path.slice(0, i), x.childSessionId])}
                closed={() => {
                  if (l.chosen?.childSessionId === x.childSessionId)
                    openSubPath(root, path.slice(0, i));
                }}
              />
            ))}
        </div>
      ))}
      {path.length > 0 && (
        <nav class="sub-crumbs" aria-label={t("subPath")}>
          <button type="button" class="link" onClick={() => openSubPath(root, [])}>
            {agentName(rootAgent) || t("subMain")}
          </button>
          {levels
            .filter((l) => l.chosen)
            .map((l, i) => {
              const tab = l.chosen;
              return (
                <span key={tab?.childSessionId} class="sub-crumb">
                  <IconChevron open={false} size={12} />
                  <button
                    type="button"
                    class="link"
                    onClick={() => openSubPath(root, path.slice(0, i + 1))}
                  >
                    {tab?.title ?? ""}
                  </button>
                </span>
              );
            })}
        </nav>
      )}
      {askers.map(({ tab, level }) => (
        <div class="notice warn sub-asks-line" key={tab.childSessionId}>
          <IconShield size={13} />
          <span>{t("subAsks", { name: tab.title })}</span>
          <button
            type="button"
            class="link"
            onClick={() => openSubPath(root, [...path.slice(0, level), tab.childSessionId])}
          >
            {t("subOpenTab")}
          </button>
        </div>
      ))}
    </div>
  );
}

/** One sub-agent's tab: its task, a dot for its state, «new», «waits for your yes», and «x». */
function SubTabButton({
  tab,
  parent,
  on,
  select,
  closed,
}: {
  tab: SubTab;
  parent: string;
  on: boolean;
  select: () => void;
  closed: () => void;
}) {
  const child = sessionView(tab.childSessionId).value;
  const status = subStatus(
    tab,
    child.state === "running",
    sessionView(parent).value.state === "running",
  );
  const lastSeq = child.events.at(-1)?.seq ?? 0;
  const fresh = !on && lastSeq > (subSeen.value[tab.childSessionId] ?? tab.fromSeq);
  const waiting = asks(tab);
  const from = agentName(tab.childAgentId);
  const childAgent = agents.value.find((a) => a.id === tab.childAgentId);
  return (
    <div
      class={`sub-tab ${on ? "on" : ""} ${status}`}
      title={`${tab.title}${from ? ` (${from})` : ""} · ${t(`subStatus_${status}`)}`}
    >
      <button type="button" role="tab" aria-selected={on} class="sub-tab-main" onClick={select}>
        <span role="img" class={`sub-dot ${status}`} aria-label={t(`subStatus_${status}`)} />
        {/* The sub-agent's sign: the ring in its parent's colour (2026-11-19). */}
        {childAgent && <Mascot agent={childAgent} size={16} decorative />}
        <span class="sub-tab-title">{tab.title}</span>
        {fresh && (
          <span role="img" class="sub-new" aria-label={t("subFresh")} title={t("subFresh")} />
        )}
        {waiting && (
          <span role="img" class="sub-waits" title={t("subWaits")} aria-label={t("subWaits")}>
            <IconShield size={12} />
          </span>
        )}
      </button>
      {status !== "running" && (
        <button
          type="button"
          class="sub-tab-x"
          title={t("subClose")}
          aria-label={t("subClose")}
          onClick={() => {
            getLive().send({
              type: "subagent.close",
              sessionId: parent,
              childSessionId: tab.childSessionId,
            });
            closed();
          }}
        >
          <IconClose size={11} />
        </button>
      )}
    </div>
  );
}

/**
 * A sub-agent's tab: the task it was given, its conversation with the chat's own pieces, and
 * instead of the composer a bar with its time, tools, tokens and «Stop» (nobody writes to it:
 * it takes orders from the agent that started it).
 */
function SubagentView({
  tab,
  parentSession,
  parentAgent,
  depth,
}: {
  tab: SubTab;
  parentSession: string;
  parentAgent: string;
  depth: number;
}) {
  const view = sessionView(tab.childSessionId);
  const mine = useComputed(() => view.value.events.filter((e) => e.seq > tab.fromSeq));
  const items = useComputed(() => buildItems(mine.value));
  const v = view.value;
  const status = subStatus(
    tab,
    v.state === "running",
    sessionView(parentSession).value.state === "running",
  );
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (status !== "running") return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [status]);
  useEffect(() => {
    const live = getLive();
    live.send({ type: "session.follow", sessionId: tab.childSessionId });
    return () => live.send({ type: "session.unfollow", sessionId: tab.childSessionId });
  }, [tab.childSessionId]);
  const lastSeq = v.events.at(-1)?.seq ?? 0;
  useEffect(() => markSubSeen(tab.childSessionId, lastSeq), [lastSeq, tab.childSessionId]);
  const scroller = useRef<HTMLDivElement>(null);
  const follow = useFollow(scroller, tab.childSessionId);
  const tools = items.value.filter((i) => i.kind === "tool").length;
  const tokens = mine.value.reduce(
    (n, e) =>
      e.type === "message.assistant" && e.payload
        ? n + e.payload.metrics.inputTokens + e.payload.metrics.outputTokens
        : n,
    0,
  );
  const end = tab.endedAt ? Date.parse(tab.endedAt) : status === "running" ? now : undefined;
  const ms = end !== undefined ? end - Date.parse(tab.startedAt) : undefined;
  const waiting = asksIn(tab);
  const from = agentName(parentAgent);
  return (
    <div class="chat sub-view" data-depth={depth}>
      <CommandStrip sessionId={tab.childSessionId} />
      <div class="chat-body">
        <div class="chat-scroll" ref={scroller}>
          <details class="sub-task" open={tab.task.length < 600}>
            <summary>
              <strong>{from ? t("subTaskFrom", { name: from }) : t("subTask")}</strong>
              <span class="dim">{tab.title}</span>
            </summary>
            <div class="sub-task-text">{tab.task}</div>
          </details>
          {items.value.map((item) => (
            <Item
              key={item.key}
              item={item}
              agentId={tab.childAgentId}
              sessionId={tab.childSessionId}
            />
          ))}
          {status === "running" && v.call && !externalAgent(tab.childAgentId) && (
            <TurnProgress call={v.call} />
          )}
          {(() => {
            const q =
              status === "running" && !externalAgent(tab.childAgentId)
                ? quietWork(v, items.value)
                : undefined;
            return q && <QuietWork since={q.since} tool={q.tool} />;
          })()}
          {(v.thinking || v.text) && (
            <div class="bubble assistant streaming">
              {v.text ? (
                <div
                  class="md md-read"
                  dangerouslySetInnerHTML={{
                    __html: renderStreamingMarkdown(streamingWithoutWidgets(v.text)),
                  }}
                />
              ) : (
                <div class="dim">{v.thinking.slice(-2000)}</div>
              )}
            </div>
          )}
          {tab.summary && status !== "running" && (
            <div class={`notice ${status === "done" ? "ok" : "error"}`}>
              <IconInfo size={13} />
              <span>{t(`subEnded_${status}`)}</span>
            </div>
          )}
          {!tab.ended && status === "stopped" && (
            <div class="notice warn">
              <IconAlert size={13} />
              <span>{t("subInterrupted")}</span>
            </div>
          )}
          {waiting.map((r) => (
            <PermissionCard key={r.requestId} r={r} />
          ))}
        </div>
        {follow.away && (
          <button
            type="button"
            class={`to-bottom${follow.unseen ? " unseen" : ""}`}
            title={t("toBottom")}
            onClick={follow.toBottom}
          >
            <IconArrowDown />
            {follow.unseen && <span>{t("newText")}</span>}
          </button>
        )}
      </div>
      <div class="sub-bar" aria-live="polite">
        <span class={`sub-dot ${status}`} />
        <strong>{t(`subStatus_${status}`)}</strong>
        <span class="dim">{t("subTime", { time: duration(ms) })}</span>
        <span class="dim">{t("subTools", { n: String(tools) })}</span>
        <span class="dim">{t("subTokens", { n: kTokens(tokens) })}</span>
        <div class="spacer" />
        <span class="dim sub-no-write">{t("subNoWrite")}</span>
        {status === "running" && (
          <button
            type="button"
            class="wz-btn sub-stop"
            onClick={() =>
              getLive().send({ type: "session.interrupt", sessionId: tab.childSessionId })
            }
          >
            <IconStop size={13} />
            {t("subStop")}
          </button>
        )}
      </div>
    </div>
  );
}

/** «Salva» on a selected passage of this conversation (G40.14). */
const sessionSave = (sessionId: string, p: PickedPassage) => ({
  body: {
    source: {
      kind: "session" as const,
      sessionId,
      seq: p.quote.seq ?? 0,
      ...(p.quote.start !== undefined && { start: p.quote.start }),
      ...(p.quote.end !== undefined && { end: p.quote.end }),
    },
    text: p.text,
    ...(p.markdown && { markdown: p.markdown }),
  },
  preview: p.text,
});

/** The conversation itself (the main agent's, or the only one). */
function MainChat({ sessionId, agentId }: { sessionId: string; agentId: string }) {
  const view = sessionView(sessionId);
  const items = useComputed(() => buildItems(view.value.events));
  // Sent while the agent works (2026-11-05, as in Officina): shown at once, until the log has it.
  const [pending, setPending] = useState<{ key: string; text: string; match: string }[]>([]);
  useEffect(() => setPending([]), [sessionId]);
  useEffect(() => {
    if (pending.length === 0) return;
    const said = new Set(
      items.value.flatMap((i) => (i.kind === "user" ? [i.text.trim()] : [])).slice(-20),
    );
    const left = pending.filter((p) => !said.has(p.match.trim()));
    if (left.length !== pending.length) setPending(left);
  }, [items.value]);
  const scroller = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  // Follows the newest text only while the person lets it (3.10.4, follow.ts).
  const follow = useFollow(scroller, sessionId);
  // Older events come when the top is reached (p3.15.15, history in pages).
  useOlder(scroller, sessionId, view);
  const agent = agents.value.find((a) => a.id === agentId);
  const waiting = approvals.value.filter((r) => r.agentId === agentId);
  // Passages being answered (G36.22) and the «Intanto» panel (G36.24), per conversation.
  const [drafts, setDrafts] = useState<QuoteDraft[]>([]);
  const [asideOpen, setAsideOpen] = useState(false);
  useEffect(() => {
    setDrafts([]);
    setAsideOpen(false);
  }, [sessionId]);

  useEffect(() => {
    const live = getLive();
    live.send({ type: "session.follow", sessionId });
    return () => live.send({ type: "session.unfollow", sessionId });
  }, [sessionId]);

  // A saved passage opened from «Salvati» (G40.14): there, once its message shows.
  useEffect(() => {
    const j = pendingJump.value;
    if (!j || !("sessionId" in j) || j.sessionId !== sessionId) return;
    if (!items.value.some((i) => i.kind === "assistant" && i.seq === j.seq)) {
      // An older page than the one on screen (p3.15.15): load back until it is there.
      if (view.value.more) void ensureLoaded(sessionId, j.seq);
      return;
    }
    pendingJump.value = null;
    follow.stop();
    const { sessionId: _s, ...quote } = j;
    setTimeout(() => jumpToQuote(quote), 60);
  }, [items.value, pendingJump.value, sessionId]);

  const v = view.value;
  // A picture (video, sound) being made with no percent to tell (2026-11-19).
  const generating = useComputed(() => generatingNow(view.value.events)).value;
  const mode = agent?.mode ?? "auto";
  const own = sessionRows.value.find((r) => r.id === sessionId)?.model ?? undefined;
  const model = own ?? agent?.model ?? inheritedModel(agentId);
  // An archived project's conversation (2026-11-09): read only, the composer gives way to a line.
  const archivedIn = [
    sessionRows.value.find((r) => r.id === sessionId)?.projectId,
    agent?.projectId,
  ].find((p): p is string => !!p && isArchived(p));
  // A removed agent's conversation (p3.8.9): read only too, until the agent is restored.
  const removed = !agent && !!removalOf(agentId);
  // A stopped agent's conversation (p3.8.9: a pause): read only until «Resume».
  const stopped = agent?.status === "stopped";
  return (
    <div class={`chat${archivedIn || removed || stopped ? " read-only" : ""}`}>
      {agent && (
        // Who the conversation is with, and what it is doing in words (G40.2).
        <div class="chat-agent">
          <Mascot agent={agent} size={32} decorative />
          <strong>{agent.name}</strong>
          <span class="chat-agent-state">{t(`mascotState_${agentMascotState(agent.id)}`)}</span>
        </div>
      )}
      <CommandStrip sessionId={sessionId} />
      <WakeStrip sessionId={sessionId} />
      <div class="chat-body" ref={body}>
        <QuotePicker
          scroller={scroller}
          body={body}
          onPick={(q) => setDrafts((d) => addQuote(d, q))}
          onSave={(p) => (saveDraft.value = sessionSave(sessionId, p))}
        />
        <div class="chat-scroll" ref={scroller}>
          {v.loadingOlder && (
            <div class="older-loading" role="status">
              <span>{t("olderLoading")}</span>
            </div>
          )}
          {items.value.length === 0 && !v.text && (
            <div class="empty">{t("startConversation", { name: agent?.name ?? "" })}</div>
          )}
          {items.value.map((item) => (
            <Item key={item.key} item={item} agentId={agentId} sessionId={sessionId} actions />
          ))}
          {v.drawing && (
            <div class="drawing">
              {v.drawing.preview ? (
                <img src={`data:image/png;base64,${v.drawing.preview}`} alt="" />
              ) : (
                <div class="drawing-frame" />
              )}
              <div class="drawing-bar">
                <span style={{ width: `${v.drawing.percent}%` }} />
              </div>
              <div class="dim">{t("drawing", { percent: String(v.drawing.percent) })}</div>
            </div>
          )}
          {/* Being made, with no percent to tell (2026-11-19: the model's own picture). */}
          {!v.drawing && v.state === "running" && generating && (
            <div class="drawing" role="status">
              <div class="drawing-frame" />
              <div class="ui-bar busy">
                <span />
              </div>
              <div class="dim">{t(`generating_${generating}`)}</div>
            </div>
          )}
          {v.compacting && (
            <div class="bubble assistant streaming">
              <div class="dim">{t("compacting")}</div>
            </div>
          )}
          {/* No «reading the context» while the turn waits for the person's answer (3.9.5: an
              engine's question, the card above). */}
          {v.state === "running" &&
            v.call &&
            !v.compacting &&
            !generating &&
            !questions.value.some((q) => q.sessionId === sessionId) &&
            !externalAgent(agentId) && <TurnProgress call={v.call} />}
          {/* Nothing else shows the agent at work (3.12.8): the quiet line. */}
          {(() => {
            const q =
              !generating &&
              !questions.value.some((x) => x.sessionId === sessionId) &&
              !externalAgent(agentId)
                ? quietWork(v, items.value)
                : undefined;
            return q && <QuietWork since={q.since} tool={q.tool} />;
          })()}
          {(v.thinking || v.text) && (
            <div class="bubble assistant streaming">
              {/* The reasoning as it comes (2026-11-05), folded away once the answer starts. */}
              {v.thinking && !v.text && (
                <details class="thinking live" open>
                  <summary>
                    {t("thinking")}…
                    <ReasoningButton sessionId={sessionId} />
                  </summary>
                  <div class="dim">{v.thinking.slice(-4000)}</div>
                </details>
              )}
              {v.text && (
                <div
                  class="md md-read"
                  dangerouslySetInnerHTML={{
                    __html: renderStreamingMarkdown(streamingWithoutWidgets(v.text)),
                  }}
                />
              )}
            </div>
          )}
          {pending.map((p) => (
            <div key={p.key} class="bubble user pending" title={t("sentWhileWorking")}>
              {p.text}
              {/* Taken back while it still waits (2026-11-05, as in Zed and Cursor). */}
              <button
                type="button"
                class="pending-x"
                title={t("unqueue")}
                aria-label={t("unqueue")}
                onClick={() => {
                  getLive().send({ type: "session.unqueue", sessionId, clientId: p.key });
                  setPending((list) => list.filter((x) => x.key !== p.key));
                }}
              >
                <IconClose size={12} />
              </button>
            </div>
          ))}
          {waiting.map((r) =>
            r.sessionId && r.sessionId !== sessionId ? (
              <div key={r.requestId} class="elsewhere-card">
                <Elsewhere agentId={agentId} sessionId={r.sessionId} asks />
                <PermissionCard r={r} />
              </div>
            ) : (
              <PermissionCard key={r.requestId} r={r} />
            ),
          )}
          <OtherWork sessionId={sessionId} agentId={agentId} />
        </div>
        {follow.away && (
          <button
            type="button"
            class={`to-bottom${follow.unseen ? " unseen" : ""}`}
            title={t("toBottom")}
            onClick={follow.toBottom}
          >
            <IconArrowDown />
            {follow.unseen && <span>{t("newText")}</span>}
          </button>
        )}
        {asideOpen && (
          <AsidePanel
            sessionId={sessionId}
            running={v.state === "running"}
            onClose={() => setAsideOpen(false)}
          />
        )}
      </div>
      <Todos items={items.value} running={v.state === "running"} />
      {archivedIn && <ArchivedNotice projectId={archivedIn} />}
      {removed && !archivedIn && <RemovedNotice agentId={agentId} />}
      {stopped && !archivedIn && <StoppedNotice agentId={agentId} />}
      <QueuedNotice sessionId={sessionId} />
      <ElsewherePill sessionId={sessionId} agentId={agentId} />
      <Composer
        top={<QuoteDrafts drafts={drafts} onChange={setDrafts} />}
        ready={drafts.length > 0}
        lang={lang.value}
        placeholder={
          v.state === "running"
            ? t("writeWhileWorking", { name: agent?.name ?? "" })
            : t("writeTo", { name: agent?.name ?? "" })
        }
        running={v.state === "running"}
        queues
        onSend={async (text, files, opts) => {
          // Other files land in the workspace the agent works in: its project's, or God's.
          const scope = agent?.projectId
            ? `project:${agent.projectId}`
            : agent?.kind === "assistant"
              ? "assistants"
              : "platform";
          const msg = await packMessage(text, files, uploadTo(scope));
          const clientId = `p${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
          const clean = drafts.map(({ key: _key, reply, ...q }) =>
            reply?.trim() ? { ...q, reply: reply.trim() } : q,
          );
          getLive().send({
            type: "session.send",
            sessionId,
            text: msg.text,
            ...(msg.images.length ? { images: msg.images } : {}),
            ...(clean.length ? { quotes: clean } : {}),
            ...(opts?.secretOk && { secretOk: true }),
            clientId,
          });
          setDrafts([]);
          // A message sent: following the conversation again (3.10.4).
          follow.toBottom();
          if (v.state === "running")
            setPending((p) => [
              ...p,
              { key: clientId, text: ownWords(msg.text, clean), match: msg.text },
            ]);
        }}
        onStop={() => {
          // With the connection lost, «Stop» waits for it (p3.5.4): said, not silent.
          if (status.value !== "online") lastError.value = t("stopWhenBack");
          getLive().send({ type: "session.interrupt", sessionId });
        }}
        moreChanged={mode !== "auto" || own !== undefined || asideOpen}
        more={
          agent &&
          ((close) => (
            <>
              <fieldset class="more-row">
                <legend class="more-label">
                  {t("moreMode", { mode: t(`mode_${mode}` as never) })}
                </legend>
                <div class="more-modes">
                  {MODES.map((m) => (
                    <button
                      key={m}
                      type="button"
                      class={`more-seg${m === mode ? ` on mode-${m}` : ""}`}
                      aria-pressed={m === mode}
                      onClick={() => {
                        if (m === mode) return;
                        void attempt(() => getApi().configureAgent(agent.id, { mode: m })).then(
                          refresh,
                        );
                      }}
                    >
                      {m === mode && <IconShield size={12} />}
                      {t(`mode_${m}` as never)}
                    </button>
                  ))}
                </div>
              </fieldset>
              <div class="more-row">
                <span class="more-label">
                  {t("moreModel", {
                    model: model
                      ? `${modelName(model.model)}${model.effort ? ` · ${t(`effort_${model.effort}` as never)}` : ""}`
                      : t("modelPick"),
                  })}
                </span>
                <div class="more-model">
                  <ModelMenu
                    sessionId={sessionId}
                    current={model}
                    own={own !== undefined}
                    disabled={v.state === "running"}
                  />
                </div>
              </div>
              <button
                type="button"
                class="more-item"
                onClick={() => {
                  openSessionWindow(sessionId);
                  close();
                }}
              >
                <IconNewWindow size={15} />
                <span class="more-name">{t("newWindow")}</span>
              </button>
              {items.value.some((i) => i.kind === "assistant") && (
                <button
                  type="button"
                  class="more-item"
                  title={t("asideHint")}
                  aria-pressed={asideOpen}
                  onClick={() => {
                    setAsideOpen(!asideOpen);
                    close();
                  }}
                >
                  <IconAside size={15} />
                  <span class="more-name">{t("asideChip")}</span>
                  <span class="more-state">{asideOpen ? t("moreOpen") : t("moreClosed")}</span>
                </button>
              )}
              {items.value.length > 2 && (
                <button
                  type="button"
                  class="more-item"
                  title={t("compactNowHint")}
                  disabled={v.state === "running"}
                  onClick={async () => {
                    close();
                    const keep = await askText(t("compactNowAsk"));
                    if (keep === null) return;
                    getLive().send({
                      type: "session.send",
                      sessionId,
                      text: `/compact ${keep}`.trim(),
                    });
                  }}
                >
                  <IconLayers size={15} />
                  <span class="more-name">{t("compactNow")}</span>
                </button>
              )}
              {agent.kind !== "demigod" && agent.kind !== "subagent" && (
                <button
                  type="button"
                  class="more-item"
                  title={t("roomFromChatHint")}
                  disabled={v.state === "running"}
                  onClick={() => {
                    close();
                    // This conversation becomes a group chat: its agent leads, nothing is lost.
                    void attempt(() =>
                      getApi().createRoom({ members: [], from: { agentId: agent.id, sessionId } }),
                    ).then(async (r) => {
                      if (!r) return;
                      await refreshRooms();
                      openTab({ id: `room:${r.id}`, type: "room", title: r.title, roomId: r.id });
                    });
                  }}
                >
                  <IconUsers size={15} />
                  <span class="more-name">{t("roomFromChat")}</span>
                </button>
              )}
            </>
          ))
        }
      />
    </div>
  );
}
