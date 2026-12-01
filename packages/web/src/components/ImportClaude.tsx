// Claude Code from where the person wants, and conversation by conversation (p3.14.2, I.6): first the
// place (this computer, a folder, an uploaded archive, another machine paired as a node), then an explorer of the projects found with their
// conversations to tick one by one, a look at what each one says, and on to the usual import window.
import {
  type ClaudeCodeSource,
  type ClaudeConversationInfo,
  type ClaudeConversationPreview,
  type ClaudeNodeChoice,
  type ClaudeOpened,
  type ClaudeProjectInfo,
  claudeNodes,
  type ImportPreview,
} from "@redgiant/protocol";
import { useEffect, useRef, useState } from "preact/hooks";
import { lang, t } from "../i18n.js";
import { IconChevron, IconFolder, IconSearch, IconUpload } from "../icons.js";
import { attempt, getApi } from "../state.js";
import { Acts, Seg, Switch } from "./SettingsKit.js";
import { Field, Modal, Progress } from "./ui.js";

/** What the explorer hands to the import window: the ticked conversations and the projects brought empty. */
export interface ClaudePicked {
  /** Claude Code's project id → the conversations ticked. */
  ids: Record<string, string[]>;
  /** Projects whose folder is not here, brought as new empty ones. */
  empty: Record<string, boolean>;
}

type Place = "home" | "folder" | "archive" | "node";
const FOLDER_HINTS = ["/home/nome/.claude", "/mnt/disco/home/nome", "C:\\Users\\nome\\.claude"];
const FIRST = 40;

const sizeText = (b: number) =>
  b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} KB` : `${(b / 1e6).toFixed(1)} MB`;
const day = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleDateString(lang.value, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "";

/** One conversation's first messages as a small chat; texts come already redacted. */
function PreviewChat({ p }: { p: ClaudeConversationPreview }) {
  return (
    <div class="imp-chat" role="log">
      {p.messages.length === 0 && <p class="ui-help">{t("impClPreviewEmpty")}</p>}
      {p.messages.map((m, i) => (
        <div key={`${m.at ?? ""}${i}`} class={`imp-bub ${m.role}`}>
          <small>{m.role === "user" ? t("impClYou") : t("impClClaude")}</small>
          <p>{m.text}</p>
        </div>
      ))}
      {p.truncated && <p class="ui-help">{t("impClPreviewMore")}</p>}
    </div>
  );
}

function ConversationRow({
  c,
  on,
  onToggle,
  opened,
  onOpen,
  preview,
}: {
  c: ClaudeConversationInfo;
  on: boolean;
  onToggle: (on: boolean) => void;
  opened: boolean;
  onOpen: () => void;
  preview: ClaudeConversationPreview | "loading" | undefined;
}) {
  const msgs = c.userMessages + c.assistantMessages;
  const from = day(c.firstAt);
  const to = day(c.lastAt);
  return (
    <div class={`imp-conv${on ? " on" : ""}${c.tooBig ? " big" : ""}`}>
      <div class="imp-conv-hd">
        <div class="imp-item-text">
          <b>{c.title}</b>
          <small>
            {from && to && from !== to ? t("impClDates", { from, to }) : from || to}
            {" · "}
            {t(c.approximate ? "impClMsgsApprox" : "impClMsgs", { n: String(msgs) })}
            {" · "}
            {sizeText(c.size)}
          </small>
          <span class="imp-pills">
            {c.imported && <span class="imp-pill">{t("impClImported")}</span>}
            {c.tooBig && <span class="imp-pill warn">{t("impClTooBig")}</span>}
          </span>
        </div>
        <button type="button" class="wz-btn small quiet" aria-expanded={opened} onClick={onOpen}>
          {opened ? t("impClHide") : t("impClRead")}
        </button>
        <Switch on={on} label={c.title} disabled={c.tooBig} onChange={onToggle} />
      </div>
      {opened && (
        <div class="imp-conv-body">
          {preview === "loading" || !preview ? (
            <p class="ui-help">{t("impLooking")}</p>
          ) : (
            <PreviewChat p={preview} />
          )}
        </div>
      )}
    </div>
  );
}

function ProjectBox({
  o,
  p,
  ids,
  empty,
  words,
  newest,
  setIds,
  setEmpty,
}: {
  o: ClaudeOpened;
  p: ClaudeProjectInfo;
  ids: string[];
  empty: boolean;
  words: string;
  newest: boolean;
  setIds: (ids: string[]) => void;
  setEmpty: (on: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<ClaudeConversationInfo[]>();
  const [shown, setShown] = useState(FIRST);
  const [looking, setLooking] = useState<string>();
  const [previews, setPreviews] = useState<Record<string, ClaudeConversationPreview | "loading">>(
    {},
  );
  const load = async () => {
    if (list) return list;
    const l = (await attempt(() => getApi().claudeConversations(o.id, p.id))) ?? [];
    setList(l);
    return l;
  };
  useEffect(() => {
    if (words.trim() && !open && p.conversations > 0) {
      setOpen(true);
      void load();
    }
  }, [words]);
  const toggleOpen = () => {
    setOpen(!open);
    if (!open) void load();
  };
  const pick = (next: string[]) => {
    setIds(next);
    if (next.length > 0 && !p.onThisComputer && !empty) setEmpty(true);
  };
  const look = async (c: ClaudeConversationInfo) => {
    if (looking === c.id) return setLooking(undefined);
    setLooking(c.id);
    if (previews[c.id]) return;
    setPreviews((x) => ({ ...x, [c.id]: "loading" }));
    const r = await attempt(() => getApi().claudePreview(o.id, p.id, c.id));
    setPreviews((x) => {
      const next = { ...x };
      if (r) next[c.id] = r;
      else delete next[c.id];
      return next;
    });
  };
  const q = words.trim().toLowerCase();
  const rows = (list ?? [])
    .filter((c) => !q || c.title.toLowerCase().includes(q))
    .sort((a, b) => {
      const d = (b.lastAt ?? "").localeCompare(a.lastAt ?? "");
      return newest ? d : -d;
    });
  const selectable = rows.filter((c) => !c.tooBig && !c.imported);
  return (
    <div class={`imp-item imp-proj${ids.length > 0 || empty ? " on" : ""}`}>
      <button
        type="button"
        class="imp-proj-hd"
        aria-expanded={open}
        onClick={toggleOpen}
        disabled={p.conversations === 0}
      >
        <IconChevron open={open} size={14} />
        <span class="imp-item-ico" aria-hidden="true">
          <IconFolder size={18} />
        </span>
        <span class="imp-item-text">
          <b>{p.name}</b>
          <small>{p.path ?? p.id}</small>
          <small>
            {t("impClProjFacts", {
              n: String(p.conversations),
              size: sizeText(p.conversationBytes),
            })}
            {p.memory > 0 && ` · ${t("impClProjMemory", { n: String(p.memory) })}`}
            {ids.length > 0 && ` · ${t("impClPicked", { n: String(ids.length) })}`}
          </small>
        </span>
      </button>
      {!p.onThisComputer && (
        <div class="imp-away">
          <p class="imp-hint">{t("impClAway")}</p>
          <Seg
            label={t("impClAway")}
            value={empty ? "empty" : "skip"}
            options={[
              ["empty", t("impClBringEmpty")],
              ["skip", t("impClSkip")],
            ]}
            onChange={(v) => {
              setEmpty(v === "empty");
              if (v === "skip") setIds([]);
            }}
          />
        </div>
      )}
      {open && (
        <div class="imp-convs">
          {!list && <p class="ui-help">{t("impLooking")}</p>}
          {list && list.length > 0 && (
            <div class="imp-tools">
              <button
                type="button"
                class="wz-btn small"
                onClick={() => pick(selectable.map((c) => c.id))}
              >
                {t("impClAll")}
              </button>
              <button type="button" class="wz-btn small quiet" onClick={() => setIds([])}>
                {t("impClNone")}
              </button>
            </div>
          )}
          {rows.slice(0, shown).map((c) => (
            <ConversationRow
              key={c.id}
              c={c}
              on={ids.includes(c.id)}
              onToggle={(on) => pick(on ? [...ids, c.id] : ids.filter((x) => x !== c.id))}
              opened={looking === c.id}
              onOpen={() => void look(c)}
              preview={previews[c.id]}
            />
          ))}
          {list && rows.length === 0 && <p class="ui-help">{t("impClNoMatch")}</p>}
          {rows.length > shown && (
            <button type="button" class="wz-btn small" onClick={() => setShown((n) => n + FIRST)}>
              {t("impMore", { n: String(rows.length - shown) })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** What was recognised, the projects with their conversations, and what is chosen. */
function Explorer({
  o,
  picked,
  setPicked,
}: {
  o: ClaudeOpened;
  picked: ClaudePicked;
  setPicked: (p: ClaudePicked) => void;
}) {
  const [words, setWords] = useState("");
  const [newest, setNewest] = useState(true);
  return (
    <>
      <p class="wz-lead2">
        {t("impClFound", { what: t(`impClShape_${o.shape}` as "impClShape_home"), label: o.label })}
      </p>
      {o.refused.length > 0 && (
        <div class="wz-card wz-left imp-refused">
          <b>{t("impClRefused", { n: String(o.refused.length) })}</b>
          <ul class="imp-left">
            {o.refused.map((r) => (
              <li key={r}>
                <code>{r}</code>
              </li>
            ))}
          </ul>
          <p class="kb-dim">{t("impClRefusedHelp")}</p>
        </div>
      )}
      {o.projects.length === 0 ? (
        <p class="wz-lead2">{t("impClNoProjects")}</p>
      ) : (
        <>
          <p class="ui-help">{t("impClExploreLead")}</p>
          <div class="imp-tools">
            <input
              class="wz-field"
              type="search"
              aria-label={t("impClSearch")}
              placeholder={t("impClSearch")}
              value={words}
              onInput={(e) => setWords((e.target as HTMLInputElement).value)}
            />
            <Seg
              label={t("impClSort")}
              value={newest ? "new" : "old"}
              options={[
                ["new", t("impClSortNew")],
                ["old", t("impClSortOld")],
              ]}
              onChange={(v) => setNewest(v === "new")}
            />
            <button
              type="button"
              class="wz-btn small quiet"
              onClick={() => setPicked({ ids: {}, empty: {} })}
            >
              {t("impClNone")}
            </button>
          </div>
          <div class="imp-list">
            {o.projects.map((p) => (
              <ProjectBox
                key={p.id}
                o={o}
                p={p}
                ids={picked.ids[p.id] ?? []}
                empty={picked.empty[p.id] ?? false}
                words={words}
                newest={newest}
                setIds={(ids) => setPicked({ ...picked, ids: { ...picked.ids, [p.id]: ids } })}
                setEmpty={(on) => setPicked({ ...picked, empty: { ...picked.empty, [p.id]: on } })}
              />
            ))}
          </div>
        </>
      )}
    </>
  );
}

/** The window: the place, then the explorer; «Continue» builds the usual preview from the choice. */
export function ClaudeWindow({
  onClose,
  onPreview,
}: {
  onClose: () => void;
  onPreview: (p: ImportPreview, from: { opened: string; picked: ClaudePicked }) => void;
}) {
  const [place, setPlace] = useState<Place>("home");
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState<ClaudeOpened>();
  const [picked, setPicked] = useState<ClaudePicked>({ ids: {}, empty: {} });
  const [up, setUp] = useState<{ name: string; done: number; total: number; rate: number }>();
  const [over, setOver] = useState(false);
  const [machines, setMachines] = useState<ClaudeNodeChoice[]>();
  const [node, setNode] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const kept = useRef<string | undefined>(undefined);
  kept.current = opened?.id;

  useEffect(() => {
    if (place !== "node" || machines) return;
    void getApi()
      .nodes()
      .then(
        (st) => setMachines(claudeNodes(st)),
        () => setMachines([]),
      );
  }, [place, machines]);

  const open = async (source: ClaudeCodeSource) => {
    setBusy(true);
    const o = await attempt(() => getApi().claudeOpen(source));
    setBusy(false);
    if (o) setOpened(o);
    return o;
  };
  const close = () => {
    if (kept.current)
      void getApi()
        .claudeClose(kept.current)
        .catch(() => {});
    onClose();
  };
  const send = async (f: File | undefined) => {
    if (!f) return;
    const began = Date.now();
    setUp({ name: f.name, done: 0, total: f.size, rate: 0 });
    const r = await attempt(() =>
      getApi().claudeArchive(f, (done, total) =>
        setUp({
          name: f.name,
          done,
          total,
          rate: done / Math.max(0.5, (Date.now() - began) / 1000),
        }),
      ),
    );
    setUp(undefined);
    if (r) await open({ kind: "archive", uploadId: r.uploadId });
  };
  const go = async () => {
    if (!opened) return;
    setBusy(true);
    const p = await attempt(() => getApi().claudeScan(opened.id));
    setBusy(false);
    if (p) {
      kept.current = undefined;
      onPreview(p, { opened: opened.id, picked });
    }
  };
  const total = Object.values(picked.ids).reduce((n, l) => n + l.length, 0);
  const canOpen =
    place === "home" ||
    (place === "folder" && path.trim() !== "") ||
    (place === "node" && machines?.some((m) => m.fingerprint === node && m.ok) === true);
  return (
    <Modal
      wide
      class="imp-window"
      title={t("impClTitle")}
      sub={opened ? "" : t("impClSub")}
      onClose={close}
      foot={
        <Acts>
          <button type="button" class="wz-btn quiet" onClick={close}>
            {t("cancel")}
          </button>
          {opened ? (
            <button type="button" class="wz-btn primary" disabled={busy} onClick={() => void go()}>
              {total > 0 ? t("impClNext", { n: String(total) }) : t("impClNextNone")}
            </button>
          ) : (
            place !== "archive" && (
              <button
                type="button"
                class="wz-btn primary"
                disabled={busy || !canOpen}
                onClick={() =>
                  void open(
                    place === "home"
                      ? { kind: "home" }
                      : place === "node"
                        ? { kind: "node", node }
                        : { kind: "folder", path: path.trim() },
                  )
                }
              >
                <IconSearch size={18} /> {busy ? t("impLooking") : t("impClOpen")}
              </button>
            )
          )}
        </Acts>
      }
    >
      {opened ? (
        <Explorer o={opened} picked={picked} setPicked={setPicked} />
      ) : (
        <>
          <Seg
            label={t("impClTitle")}
            value={place}
            options={[
              ["home", t("impClSrcHome")],
              ["folder", t("impClSrcFolder")],
              ["archive", t("impClSrcArchive")],
              ["node", t("impClSrcNode")],
            ]}
            onChange={setPlace}
          />
          {place === "home" && <p class="ui-help">{t("impClHomeHelp")}</p>}
          {place === "folder" && (
            <>
              <Field label={t("impClFolderLabel")} help={t("impClFolderHelp")}>
                <input
                  class="wz-field"
                  value={path}
                  placeholder="/home/nome/.claude"
                  onInput={(e) => setPath((e.target as HTMLInputElement).value)}
                  onKeyDown={(e) =>
                    e.key === "Enter" && canOpen && void open({ kind: "folder", path: path.trim() })
                  }
                />
              </Field>
              <div class="wz-chips imp-hints">
                <small>{t("impClHints")}</small>
                {FOLDER_HINTS.map((h) => (
                  <button key={h} type="button" class="wz-chip" onClick={() => setPath(h)}>
                    {h}
                  </button>
                ))}
              </div>
            </>
          )}
          {place === "node" && (
            <>
              <p class="ui-help">{t("impClNodeHelp")}</p>
              {machines === undefined && <p class="ui-help">{t("impClNodeLoading")}</p>}
              {machines?.length === 0 && <p class="ui-help">{t("impClNodeNone")}</p>}
              <div class="imp-nodes">
                {machines?.map((m) => (
                  <button
                    key={m.fingerprint}
                    type="button"
                    class={`imp-node${node === m.fingerprint ? " on" : ""}`}
                    aria-pressed={node === m.fingerprint}
                    disabled={!m.ok}
                    onClick={() => setNode(m.fingerprint)}
                  >
                    <b>{m.name}</b>
                    {m.reason && (
                      <small>
                        {t(m.reason === "offline" ? "impClNodeOffline" : "impClNodeNoAdmin")}
                      </small>
                    )}
                  </button>
                ))}
              </div>
            </>
          )}
          {place === "archive" && (
            <>
              <p class="ui-help">{t("impClArchiveHelp")}</p>
              {up ? (
                <div class="imp-sending">
                  <b>{t("impClSending", { name: up.name })}</b>
                  <Progress
                    progress={{
                      done: up.done,
                      total: up.total,
                      rate: up.rate,
                      secondsLeft: up.rate > 0 ? (up.total - up.done) / up.rate : null,
                    }}
                  />
                </div>
              ) : (
                <button
                  type="button"
                  class={`imp-drop${over ? " over" : ""}`}
                  onClick={() => file.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setOver(true);
                  }}
                  onDragLeave={() => setOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setOver(false);
                    void send(e.dataTransfer?.files?.[0]);
                  }}
                >
                  <IconUpload size={26} />
                  <b>{t("impClDrop")}</b>
                  <small>{t("impClDropTypes")}</small>
                </button>
              )}
              <input
                ref={file}
                type="file"
                class="imp-hidden"
                accept=".zip,.tgz,.gz,.tar,.tar.gz"
                onChange={(e) => {
                  const el = e.target as HTMLInputElement;
                  void send(el.files?.[0]);
                  el.value = "";
                }}
              />
            </>
          )}
        </>
      )}
    </Modal>
  );
}
