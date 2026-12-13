// God's goals and «Fallo tu» in «Oggi» (p3.17.1, P.10 and P.11): the goals the person set (by
// talking to God or here) with a bar read from the real work, what God is doing at the person's
// tap, and the picker of «Sposta in…» for a mail. Our own drawn controls, no native inputs of the
// kinds the project forbids; every text through t().
import type { GodDoingView, GodGoalView, GodMailFolder } from "@redgiant/protocol";
import { useEffect, useState } from "preact/hooks";
import { t } from "../i18n.js";
import { IconClose, IconPencil, IconPlus, IconTrash } from "../icons.js";
import {
  getApi,
  godToday,
  loadGodToday,
  openSessionById,
  openTopic,
  projects,
  topics,
  topicTitle,
  uiMode,
} from "../state.js";
import { askConfirm } from "./dialogs.js";

const reload = () => loadGodToday().catch(() => {});

const day = (iso: string, lang: string) =>
  new Date(iso).toLocaleDateString(lang.startsWith("it") ? "it-IT" : "en-GB", {
    day: "numeric",
    month: "short",
  });

/** The bar: a drawn one, with its number for those who read it aloud. */
export function GoalBar({ percent, label }: { percent: number | null; label: string }) {
  return (
    <div
      class={`god-goal-bar${percent === null ? " unknown" : ""}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      {...(percent !== null && { "aria-valuenow": percent })}
    >
      <span style={{ width: `${percent ?? 0}%` }} />
    </div>
  );
}

function GoalLine({ g, lang }: { g: GodGoalView; lang: string }) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(g.title);
  const [due, setDue] = useState("");
  const [checkin, setCheckin] = useState("");
  const [linking, setLinking] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => {
    try {
      setErr(null);
      await f();
      await reload();
      return true;
    } catch (e) {
      setErr(t("godGoalUnclear", { why: (e as Error).message }));
      return false;
    }
  };
  const p = g.progress;
  const links = [
    ...g.links.topics.map((l) => ({ ...l, kind: "topics" as const })),
    ...g.links.projects.map((l) => ({ ...l, kind: "projects" as const })),
    ...g.links.tasks.map((l) => ({ ...l, kind: "tasks" as const })),
  ];
  const ids = (k: "topics" | "projects" | "tasks") => g.links[k].map((l) => l.id);
  const without = (kind: "topics" | "projects" | "tasks", id: string) => ({
    topics: ids("topics").filter((x) => !(kind === "topics" && x === id)),
    projects: ids("projects").filter((x) => !(kind === "projects" && x === id)),
    tasks: ids("tasks").filter((x) => !(kind === "tasks" && x === id)),
  });
  const withLink = (kind: "topics" | "projects", id: string) => ({
    topics: kind === "topics" ? [...ids("topics"), id] : ids("topics"),
    projects: kind === "projects" ? [...ids("projects"), id] : ids("projects"),
    tasks: ids("tasks"),
  });
  const choices = [
    ...topics.value
      .filter((x) => !ids("topics").includes(x.id))
      .slice(0, 12)
      .map((x) => ({ kind: "topics" as const, id: x.id, label: x.title ?? x.id })),
    ...projects.value
      .filter((x) => !x.archivedAt && !ids("projects").includes(x.id))
      .map((x) => ({ kind: "projects" as const, id: x.id, label: x.name })),
  ];
  return (
    <div class="god-goal" data-goal={g.id}>
      <div class="god-goal-head">
        <b class="god-goal-title">{g.title}</b>
        <div class="god-rem-actions">
          <button
            type="button"
            class="ghost"
            aria-label={t("godGoalEdit")}
            title={t("godGoalEdit")}
            onClick={() => setEditing(!editing)}
          >
            <IconPencil />
          </button>
          <button
            type="button"
            class="ghost"
            aria-label={t("godGoalClose")}
            title={t("godGoalClose")}
            onClick={() =>
              void (async () => {
                if (
                  await askConfirm(t("godGoalCloseAsk", { title: g.title }), {
                    yes: t("godGoalClose"),
                  })
                )
                  await run(() => getApi().closeGodGoal(g.id, "done"));
              })()
            }
          >
            <IconTrash />
          </button>
        </div>
      </div>
      <GoalBar percent={p.percent} label={t("godGoalBar", { title: g.title })} />
      <small class="dim god-goal-line">
        {[
          p.percent !== null ? `${p.percent}%` : null,
          t(`godGoalState_${p.state}`),
          g.dueAt
            ? p.overdue
              ? t("godGoalOverdue", { date: day(g.dueAt, lang) })
              : t("godGoalDue", { date: day(g.dueAt, lang) })
            : null,
          g.rhythmLabel,
        ]
          .filter(Boolean)
          .join(" · ")}
      </small>
      <div class="god-goal-links">
        {links.map((l) => (
          <span class="god-chip" key={`${l.kind}:${l.id}`}>
            {l.label}
            <button
              type="button"
              class="ghost god-chip-x"
              aria-label={t("godGoalUnlink", { name: l.label })}
              onClick={() =>
                void run(() => getApi().editGodGoal(g.id, { links: without(l.kind, l.id) }))
              }
            >
              <IconClose size={11} />
            </button>
          </span>
        ))}
        <button type="button" class="ghost god-chip-add" onClick={() => setLinking(!linking)}>
          <IconPlus size={12} /> {t("godGoalLink")}
        </button>
      </div>
      {linking && (
        <div class="god-goal-pick">
          {choices.length === 0 && <small class="dim">{t("godGoalNoChoices")}</small>}
          {choices.map((c) => (
            <button
              type="button"
              class="god-chip pick"
              key={`${c.kind}:${c.id}`}
              onClick={() =>
                void run(() =>
                  getApi().editGodGoal(g.id, {
                    links: withLink(c.kind as "topics" | "projects", c.id),
                  }),
                ).then((ok) => ok && setLinking(false))
              }
            >
              {c.label}
            </button>
          ))}
        </div>
      )}
      {editing && (
        <form
          class="god-goal-edit"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() =>
              getApi().editGodGoal(g.id, {
                ...(title.trim() && title.trim() !== g.title && { title: title.trim() }),
                ...(due.trim() && { due: due.trim() }),
                ...(checkin.trim() && { checkin: checkin.trim() }),
              }),
            ).then((ok) => ok && setEditing(false));
          }}
        >
          <input
            class="wz-field"
            aria-label={t("godGoalTitle")}
            value={title}
            onInput={(e) => setTitle((e.currentTarget as HTMLInputElement).value)}
          />
          <input
            class="wz-field"
            aria-label={t("godGoalDueHint")}
            placeholder={t("godGoalDueHint")}
            value={due}
            onInput={(e) => setDue((e.currentTarget as HTMLInputElement).value)}
          />
          <input
            class="wz-field"
            aria-label={t("godGoalCheckinHint")}
            placeholder={t("godGoalCheckinHint")}
            value={checkin}
            onInput={(e) => setCheckin((e.currentTarget as HTMLInputElement).value)}
          />
          <button type="submit" class="primary">
            {t("godGoalSave")}
          </button>
          {g.dueAt && (
            <button
              type="button"
              class="ghost"
              onClick={() => void run(() => getApi().editGodGoal(g.id, { due: null }))}
            >
              {t("godGoalNoDue")}
            </button>
          )}
          {g.rhythm && (
            <button
              type="button"
              class="ghost"
              onClick={() => void run(() => getApi().editGodGoal(g.id, { checkin: null }))}
            >
              {t("godGoalNoCheckin")}
            </button>
          )}
        </form>
      )}
      {err && (
        <p class="god-rem-err" role="alert">
          {err}
        </p>
      )}
    </div>
  );
}

/** The goals in «Oggi», with a line to add one in words. */
export function GodGoals({ lang }: { lang: string }) {
  const list: GodGoalView[] = godToday.value?.goals ?? [];
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [checkin, setCheckin] = useState("");
  const [err, setErr] = useState<string | null>(null);
  return (
    <div class="god-goals">
      <b class="god-rem-title">{t("godGoalsTitle")}</b>
      {list.length === 0 && <p class="dim">{t("godGoalsNone")}</p>}
      {list.map((g) => (
        <GoalLine g={g} lang={lang} key={g.id} />
      ))}
      <form
        class="god-rem-add"
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) return;
          void (async () => {
            try {
              setErr(null);
              await getApi().addGodGoal({
                title: title.trim(),
                ...(due.trim() && { due: due.trim() }),
                ...(checkin.trim() && { checkin: checkin.trim() }),
              });
              setTitle("");
              setDue("");
              setCheckin("");
              await reload();
            } catch (x) {
              setErr(t("godGoalUnclear", { why: (x as Error).message }));
            }
          })();
        }}
      >
        <input
          class="wz-field"
          aria-label={t("godGoalTitle")}
          placeholder={t("godGoalTitle")}
          value={title}
          onInput={(e) => setTitle((e.currentTarget as HTMLInputElement).value)}
        />
        <input
          class="wz-field"
          aria-label={t("godGoalDueHint")}
          placeholder={t("godGoalDueHint")}
          value={due}
          onInput={(e) => setDue((e.currentTarget as HTMLInputElement).value)}
        />
        <input
          class="wz-field"
          aria-label={t("godGoalCheckinHint")}
          placeholder={t("godGoalCheckinHint")}
          value={checkin}
          onInput={(e) => setCheckin((e.currentTarget as HTMLInputElement).value)}
        />
        <button type="submit" class="primary" disabled={!title.trim()}>
          {t("godGoalAdd")}
        </button>
      </form>
      {err && (
        <p class="god-rem-err" role="alert">
          {err}
        </p>
      )}
    </div>
  );
}

/** «God ci sta lavorando»: what God does at the person's «Fallo tu», and how it ended. */
export function GodDoing() {
  const list: GodDoingView[] = godToday.value?.doing ?? [];
  if (list.length === 0) return null;
  return (
    <div class="god-doing">
      {list.map((d) => (
        <div class={`god-advice god-doing-card ${d.state}`} key={d.adviceId} role="status">
          <b class="god-advice-title">{d.title}</b>
          <span class="god-doing-state">{t(`godDoing_${d.state}`)}</span>
          {d.outcome && <small class="dim">{d.outcome}</small>}
          <button
            type="button"
            class="ghost god-doing-open"
            onClick={() =>
              uiMode.value === "simple"
                ? openTopic(d.topicId, topicTitle(d.topicId) ?? "")
                : void openSessionById(d.topicId).catch(() => {})
            }
          >
            {t("godDoingOpen")}
          </button>
        </div>
      ))}
    </div>
  );
}

/** «Sposta in…»: the mailbox's folders as our own drawn buttons (never a native select). */
export function FolderPicker({
  mailId,
  onPick,
  onCancel,
}: {
  mailId: string;
  onPick: (folder: string) => void;
  onCancel: () => void;
}) {
  const [folders, setFolders] = useState<GodMailFolder[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    getApi()
      .godMailFolders(mailId)
      .then(setFolders)
      .catch((e: Error) => setErr(e.message));
  }, [mailId]);
  return (
    <div class="god-folders">
      <small class="dim">{t("godMoveTo")}</small>
      {folders === null && !err && <small class="dim">{t("loading")}</small>}
      {err && (
        <small class="god-rem-err" role="alert">
          {err}
        </small>
      )}
      {folders?.length === 0 && <small class="dim">{t("godMoveNone")}</small>}
      {folders?.map((f) => (
        <button type="button" class="god-chip pick" key={f.path} onClick={() => onPick(f.path)}>
          {f.name}
        </button>
      ))}
      <button type="button" class="ghost" onClick={onCancel}>
        {t("cancel")}
      </button>
    </div>
  );
}
