// The shared memory (G33.2, the person: «Quella memoria deve essere condivisa tra tutti gli agenti,
// mentre questa deve essere "personale" dell'agente. La differenza si deve capire.»): what every
// agent knows about the person, learned by itself from the conversations (a switch turns it off),
// each memory with where it came from, changed or deleted here, every change undoable. The two
// kinds of memory are drawn side by side at the top so the difference reads at a glance.
import type {
  MemoryGroup,
  SharedMemoryChange,
  SharedMemoryEntry,
  SharedMemoryView,
} from "@redgiant/protocol";
import { useEffect, useState } from "preact/hooks";
import { ApiError } from "../api.js";
import { lang, t, tOptional } from "../i18n.js";
import { IconPencil, IconPlus, IconTrash, IconUser, IconUsers } from "../icons.js";
import { getApi, openSession } from "../state.js";
import { Acts, Head, SCard, Sub, Switch, SwitchRow, WzPage } from "./SettingsKit.js";
import { Modal } from "./ui.js";

/** The server's reason in plain words, or its message when it has no code. */
export const memoryError = (err: unknown) =>
  (err instanceof ApiError && err.code && tOptional(`err_${err.code}`)) || (err as Error).message;

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(lang.value === "it" ? "it-IT" : "en-US", {
    day: "numeric",
    month: "short",
    year: new Date(iso).getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });

/** «3 March», or «3 March 2027» when it is not this year; a yearly one has no year. */
export function dateWords(on: string, yearly: boolean | undefined, now = new Date()): string {
  const d = new Date(`${on}T12:00:00`);
  const loc = lang.value === "it" ? "it-IT" : "en-US";
  const text = d.toLocaleDateString(loc, {
    day: "numeric",
    month: "long",
    ...(!yearly && d.getFullYear() !== now.getFullYear() && { year: "numeric" }),
  });
  return yearly ? `${text} · ${t("memEveryYear")}` : text;
}

/** The groups of «What I know about you», in the order they are shown. */
export const MEMORY_GROUPS: MemoryGroup[] = ["people", "work", "tastes", "dates", "other"];

/** The facts of each group (pure): dates by their day, the others newest first. */
export function groupEntries(entries: readonly SharedMemoryEntry[]) {
  const by = new Map<MemoryGroup, SharedMemoryEntry[]>(MEMORY_GROUPS.map((g) => [g, []]));
  for (const e of entries) by.get(e.group ?? (e.on ? "dates" : "other"))?.push(e);
  by.get("dates")?.sort((a, b) => (a.on ?? "").localeCompare(b.on ?? ""));
  for (const g of MEMORY_GROUPS)
    if (g !== "dates") by.get(g)?.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return MEMORY_GROUPS.map((g) => ({ group: g, entries: by.get(g) ?? [] })).filter(
    (x) => x.entries.length > 0,
  );
}

/** Who wrote a memory first, in words. */
function byWords(by: string, agentName: string | null | undefined): string {
  if (by === "auto") return t("memByAuto");
  if (by === "human") return t("memByHuman");
  if (by === "import") return t("memByImport");
  return agentName ? t("memByAgent", { name: agentName }) : t("memByAgentUnknown");
}

function Entry({
  e,
  onEdit,
  onRemove,
  onForget,
}: {
  e: SharedMemoryEntry;
  onEdit: () => void;
  onRemove: () => void;
  onForget: () => void;
}) {
  return (
    <li class="mem-item">
      <p class="mem-text">{e.text}</p>
      {e.on && <p class="mem-date">{dateWords(e.on, e.yearly)}</p>}
      <div class="mem-meta">
        <span>
          {byWords(e.by, e.agentName)} · {day(e.createdAt)}
          {e.sessionId && e.agentId && (
            <>
              {" · "}
              <button
                type="button"
                class="wz-link mem-from"
                onClick={() =>
                  openSession({
                    id: e.sessionId as string,
                    agentId: e.agentId as string,
                    title: e.sessionTitle ?? null,
                  })
                }
              >
                {e.sessionTitle ? t("memFrom", { title: e.sessionTitle }) : t("memFromUntitled")}
              </button>
              {e.by === "auto" && e.agentName ? ` ${t("memWith", { name: e.agentName })}` : ""}
            </>
          )}
        </span>
        <span class="mem-acts">
          <button type="button" class="wz-btn small quiet" onClick={onEdit}>
            <IconPencil size={16} />
            {t("memEdit")}
          </button>
          <button type="button" class="wz-btn small quiet" onClick={onRemove}>
            <IconTrash size={16} />
            {t("memRemove")}
          </button>
          <button type="button" class="wz-btn small quiet mem-forget" onClick={onForget}>
            {t("memForget")}
          </button>
        </span>
      </div>
    </li>
  );
}

/** A fact's date, optional: a day, and whether it comes back every year (a birthday). */
function DateFields({
  on,
  yearly,
  onOn,
  onYearly,
}: {
  on: string;
  yearly: boolean;
  onOn: (v: string) => void;
  onYearly: (v: boolean) => void;
}) {
  return (
    <div class="mem-datefields">
      <label class="mem-datelabel">
        <span>{t("memDateLabel")}</span>
        <input
          class="wz-field"
          type="date"
          value={on}
          aria-label={t("memDateLabel")}
          onInput={(e) => onOn((e.target as HTMLInputElement).value)}
        />
      </label>
      {on && (
        <span class="mem-yearly">
          <Switch on={yearly} label={t("memEveryYear")} onChange={onYearly} small />
          <span>{t("memEveryYear")}</span>
        </span>
      )}
    </div>
  );
}

/** «Forget everything about…»: the person says whom or what, sees how many facts, confirms. */
function AboutWindow({ onClose }: { onClose: (forgot: boolean) => void }) {
  const [subject, setSubject] = useState("");
  const [found, setFound] = useState<SharedMemoryEntry[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const look = async () => {
    setBusy(true);
    setError(undefined);
    try {
      setFound((await getApi().memoryAbout(subject.trim())).entries);
    } catch (err) {
      setError(memoryError(err));
    } finally {
      setBusy(false);
    }
  };
  const forget = async () => {
    setBusy(true);
    try {
      await getApi().forgetAbout(subject.trim());
      onClose(true);
    } catch (err) {
      setError(memoryError(err));
      setBusy(false);
    }
  };
  return (
    <Modal title={t("memAboutTitle")} onClose={() => onClose(false)}>
      <div class="wz-panel-in mem-edit">
        <p class="wz-lead2">{t("memAboutLead")}</p>
        <input
          class="wz-field"
          maxLength={80}
          aria-label={t("memAboutPlaceholder")}
          placeholder={t("memAboutPlaceholder")}
          value={subject}
          onInput={(e) => {
            setSubject((e.target as HTMLInputElement).value);
            setFound(undefined);
          }}
        />
        {found && (
          <>
            <p class="mem-note">
              {found.length === 0
                ? t("memAboutNone")
                : found.length === 1
                  ? t("memAboutOne")
                  : t("memAboutMany", { n: String(found.length) })}
            </p>
            <ul class="mem-about-list">
              {found.map((e) => (
                <li key={e.id}>{e.text}</li>
              ))}
            </ul>
            {found.length > 0 && <p class="wz-lead2">{t("memForgetText")}</p>}
          </>
        )}
        {error && <p class="mem-error">{error}</p>}
      </div>
      <Acts>
        <button type="button" class="wz-btn" onClick={() => onClose(false)}>
          {t("cancel")}
        </button>
        {found && found.length > 0 ? (
          <button
            type="button"
            class="wz-btn primary"
            disabled={busy}
            onClick={() => void forget()}
          >
            {t("memAboutForget", { n: String(found.length) })}
          </button>
        ) : (
          <button
            type="button"
            class="wz-btn primary"
            disabled={busy || subject.trim().length < 2}
            onClick={() => void look()}
          >
            {t("memAboutLook")}
          </button>
        )}
      </Acts>
    </Modal>
  );
}

function EditWindow({
  entry,
  onClose,
}: {
  entry: SharedMemoryEntry;
  onClose: (saved: boolean) => void;
}) {
  const [text, setText] = useState(entry.text);
  const [on, setOn] = useState(entry.on ?? "");
  const [yearly, setYearly] = useState(entry.yearly === true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      // The date goes only when it changed (an untouched fact keeps whatever it had).
      const moved = on !== (entry.on ?? "") || (on !== "" && yearly !== (entry.yearly === true));
      await getApi().editMemory(
        entry.id,
        text,
        moved ? { on: on || null, yearly: on !== "" && yearly } : undefined,
      );
      onClose(true);
    } catch (err) {
      setError(memoryError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={t("memEditTitle")} onClose={() => onClose(false)}>
      <div class="wz-panel-in mem-edit">
        <textarea
          class="wz-field"
          rows={4}
          maxLength={400}
          aria-label={t("memEditTitle")}
          value={text}
          onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
        />
        <DateFields on={on} yearly={yearly} onOn={setOn} onYearly={setYearly} />
        {error && <p class="mem-error">{error}</p>}
      </div>
      <Acts>
        <button type="button" class="wz-btn" onClick={() => onClose(false)}>
          {t("cancel")}
        </button>
        <button
          type="button"
          class="wz-btn primary"
          disabled={busy || !text.trim()}
          onClick={() => void save()}
        >
          {t("save")}
        </button>
      </Acts>
    </Modal>
  );
}

/** «Forget for good»: said plainly, since it cannot come back. */
function ForgetWindow({ text, onClose }: { text: string; onClose: (forget: boolean) => void }) {
  return (
    <Modal title={t("memForgetTitle")} onClose={() => onClose(false)}>
      <div class="wz-panel-in mem-edit">
        <p class="mem-forget-quote">{text}</p>
        <p class="wz-lead2">{t("memForgetText")}</p>
      </div>
      <Acts>
        <button type="button" class="wz-btn" onClick={() => onClose(false)}>
          {t("cancel")}
        </button>
        <button type="button" class="wz-btn primary" onClick={() => onClose(true)}>
          {t("memForget")}
        </button>
      </Acts>
    </Modal>
  );
}

function Change({
  c,
  onUndo,
  onForget,
}: {
  c: SharedMemoryChange;
  onUndo: () => void;
  /** A deleted memory still in the log: it can be forgotten for good from here. */
  onForget?: (() => void) | undefined;
}) {
  if (c.action === "forgotten")
    return (
      <li class="mem-change">
        <div class="mem-change-text">
          <b>{t("memDid_forgotten")}</b>
          <span class="mem-gone">{t("memForgottenText")}</span>
          <small>{day(c.ts)}</small>
        </div>
      </li>
    );
  return (
    <li class={`mem-change${c.undoneBy !== undefined ? " undone" : ""}`}>
      <div class="mem-change-text">
        <b>{t(c.undoOf !== undefined ? `memUndid_${c.action}` : `memDid_${c.action}`)}</b>
        <span>
          {c.action === "edited" && c.before && (
            <>
              <s>{c.before}</s>{" "}
            </>
          )}
          {c.text}
          {c.on && <em class="mem-change-date"> · {dateWords(c.on, c.yearly)}</em>}
        </span>
        <small>
          {c.tidy ? t("memTidy") : byWords(c.by, null)} · {day(c.ts)}{" "}
          {new Date(c.ts).toLocaleTimeString(lang.value === "it" ? "it-IT" : "en-US", {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </small>
      </div>
      <span class="mem-change-acts">
        {c.undoneBy !== undefined ? (
          <span class="mem-pill">{t("memUndone")}</span>
        ) : (
          <button type="button" class="wz-btn small" onClick={onUndo}>
            {t("memUndo")}
          </button>
        )}
        {onForget && (
          <button type="button" class="wz-btn small quiet mem-forget" onClick={onForget}>
            {t("memForget")}
          </button>
        )}
      </span>
    </li>
  );
}

/** Settings › Shared memory. */
export function SharedMemoryPage() {
  const [v, setV] = useState<SharedMemoryView>();
  const [text, setText] = useState("");
  const [newOn, setNewOn] = useState("");
  const [newYearly, setNewYearly] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [note, setNote] = useState<string>();
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<SharedMemoryEntry | null>(null);
  /** The last deletion, to take it back from the bar under the list. */
  const [removed, setRemoved] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  /** The memory to forget for good, once the person confirms. */
  const [forgetting, setForgetting] = useState<{ id: string; text: string } | null>(null);
  const load = () =>
    getApi()
      .sharedMemory()
      .then(setV, (err) => setError(memoryError(err)));
  useEffect(() => {
    void load();
  }, []);
  const run = async (f: () => Promise<unknown>) => {
    setError(undefined);
    setNote(undefined);
    try {
      await f();
      await load();
      return true;
    } catch (err) {
      setError(memoryError(err));
      return false;
    }
  };
  if (!v) return <WzPage>{error && <p class="mem-error">{error}</p>}</WzPage>;
  const add = async () => {
    if (!text.trim()) return;
    let duplicate = false;
    const ok = await run(async () => {
      duplicate = (
        await getApi().addMemory(text, newOn ? { on: newOn, yearly: newYearly } : undefined)
      ).duplicate;
    });
    if (ok) {
      setText("");
      setNewOn("");
      setNewYearly(false);
      if (duplicate) setNote(t("memAlready"));
    }
  };
  const remove = async (e: SharedMemoryEntry) => {
    setRemoved(null);
    const ok = await run(() => getApi().removeMemory(e.id));
    if (!ok) return;
    const fresh = await getApi()
      .sharedMemory()
      .catch(() => undefined);
    const c = fresh?.changes.find((x) => x.memoryId === e.id && x.action === "removed");
    if (fresh) setV(fresh);
    if (c) setRemoved(c.seq);
  };
  const changes = all ? v.changes : v.changes.slice(0, 5);
  // A deleted memory can be forgotten for good from its last change in the history.
  const present = new Set(v.entries.map((e) => e.id));
  const latest = new Map<string, number>();
  for (const c of v.changes) if (!latest.has(c.memoryId)) latest.set(c.memoryId, c.seq);
  const pct = Math.min(100, (v.used / v.limit) * 100);
  return (
    <WzPage
      class="mem-page"
      after={
        <>
          {editing && (
            <EditWindow
              key={editing.id}
              entry={editing}
              onClose={(saved) => {
                setEditing(null);
                if (saved) void load();
              }}
            />
          )}
          {aboutOpen && (
            <AboutWindow
              onClose={(forgot) => {
                setAboutOpen(false);
                if (forgot) {
                  setRemoved(null);
                  void load();
                }
              }}
            />
          )}
          {forgetting && (
            <ForgetWindow
              key={forgetting.id}
              text={forgetting.text}
              onClose={(yes) => {
                const id = forgetting.id;
                setForgetting(null);
                if (!yes) return;
                setRemoved(null);
                void run(() => getApi().forgetMemory(id));
              }}
            />
          )}
        </>
      }
    >
      <Head eyebrow={t("memEyebrow")} q={t("memTitle")} lead={t("memLead")} />

      <div class="mem-two">
        <SCard
          class="mem-card on"
          icon={<IconUsers size={22} />}
          title={t("memSharedCard")}
          q={t("memSharedCardQ")}
        >
          <p>{t("memSharedCardText")}</p>
        </SCard>
        <SCard icon={<IconUser size={22} />} title={t("memOwnCard")} q={t("memOwnCardQ")}>
          <p>{t("memOwnCardText")}</p>
        </SCard>
      </div>

      <div class="mem-block">
        <SwitchRow
          title={t("memAutoTitle")}
          help={v.auto ? t("memAutoOn") : t("memAutoOff")}
          on={v.auto}
          onChange={(on) => void run(() => getApi().setMemoryAuto(on))}
        />
      </div>

      <Sub
        title={`${t("memListTitle")} · ${v.entries.length === 1 ? t("memCountOne") : t("memCount", { n: String(v.entries.length) })}`}
        lead={t("memListLead")}
      />
      <div class="wz-card wz-left mem-box">
        <form
          class="mem-add"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <input
            class="wz-field"
            maxLength={400}
            enterkeyhint="done"
            aria-label={t("memAddPlaceholder")}
            placeholder={t("memAddPlaceholder")}
            value={text}
            onInput={(e) => setText((e.target as HTMLInputElement).value)}
          />
          <button type="submit" class="wz-btn primary" disabled={!text.trim()}>
            <IconPlus size={18} />
            {t("memAdd")}
          </button>
        </form>
        <DateFields on={newOn} yearly={newYearly} onOn={setNewOn} onYearly={setNewYearly} />
        {error && <p class="mem-error">{error}</p>}
        {note && <p class="mem-note">{note}</p>}
        {removed !== null && (
          <div class="mem-undo-bar" role="status">
            <span>{t("memRemoved")}</span>
            <button
              type="button"
              class="wz-btn small"
              onClick={() => {
                const seq = removed;
                setRemoved(null);
                void run(() => getApi().undoMemory(seq));
              }}
            >
              {t("memUndo")}
            </button>
          </div>
        )}
        {v.entries.length === 0 ? (
          <p class="mem-empty">{t("memEmpty")}</p>
        ) : (
          groupEntries(v.entries).map((g) => (
            <section key={g.group} class="mem-group" aria-label={t(`memGroup_${g.group}`)}>
              <h3 class="mem-group-h">
                {t(`memGroup_${g.group}`)} · {g.entries.length}
              </h3>
              <ul class="mem-list">
                {g.entries.map((e) => (
                  <Entry
                    key={e.id}
                    e={e}
                    onEdit={() => setEditing(e)}
                    onRemove={() => void remove(e)}
                    onForget={() => setForgetting({ id: e.id, text: e.text })}
                  />
                ))}
              </ul>
            </section>
          ))
        )}
        {v.entries.length > 0 && (
          <p class="mem-about">
            <button
              type="button"
              class="wz-btn small quiet mem-forget"
              onClick={() => setAboutOpen(true)}
            >
              {t("memAboutOpen")}
            </button>
          </p>
        )}
        <div class="mem-used">
          <span class="sb-meter" aria-hidden="true">
            <span style={{ width: `${pct}%` }} />
          </span>
          <small>
            {t("memUsed", {
              used: v.used.toLocaleString(lang.value === "it" ? "it-IT" : "en-US"),
              limit: v.limit.toLocaleString(lang.value === "it" ? "it-IT" : "en-US"),
            })}
          </small>
        </div>
        {v.count !== undefined && v.promptBudget !== undefined && (
          <p class="wz-note mem-count">
            <small>
              {t("memStored", {
                count: v.count.toLocaleString(lang.value === "it" ? "it-IT" : "en-US"),
                budget: v.promptBudget.toLocaleString(lang.value === "it" ? "it-IT" : "en-US"),
              })}
              {v.tidiedAt && ` ${t("memTidiedAt", { when: day(v.tidiedAt) })}`}
            </small>
          </p>
        )}
        {v.similar && v.similar.length > 0 && (
          <div class="mem-similar">
            <p>
              <small>{t("memSimilarLead")}</small>
            </p>
            <ul>
              {v.similar.map((g) => (
                <li key={g.join("|")}>{g.join(" / ")}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {v.changes.length > 0 && (
        <>
          <Sub title={t("memHistory")} lead={t("memHistoryLead")} />
          <div class="wz-card wz-left mem-box">
            <ul class="mem-changes">
              {changes.map((c) => (
                <Change
                  key={c.seq}
                  c={c}
                  onUndo={() => void run(() => getApi().undoMemory(c.seq))}
                  onForget={
                    c.action === "removed" &&
                    latest.get(c.memoryId) === c.seq &&
                    !present.has(c.memoryId)
                      ? () => setForgetting({ id: c.memoryId, text: c.text })
                      : undefined
                  }
                />
              ))}
            </ul>
            {v.changes.length > 5 && (
              <p class="wz-more">
                <button type="button" class="wz-link" onClick={() => setAll(!all)}>
                  {all ? t("memHistoryLess") : t("memHistoryMore")}
                </button>
              </p>
            )}
          </div>
        </>
      )}
    </WzPage>
  );
}
