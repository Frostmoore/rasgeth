// A collection's wiki (3.14.0): a curator writes Markdown pages from the collection's sources.
// Here the settings (a switch, the model, whether to ask first, the budget, the periodic check, the
// rules in WIKI.md), the way to browse it (pages, index, log), the proposals waiting for a yes, the
// notes of the periodic check, and a page's own window: its text with its links and citations, its
// history (only the latest change can be undone) and an editor. Plain words: «La wiki», «Pagine»,
// «Proposte da approvare», «Controlli».
import type {
  KnowledgeCitation,
  KnowledgeCollection,
  WikiHistoryEntry,
  WikiPageFull,
  WikiPageView,
  WikiProposalView,
  WikiReportView,
  WikiSettings,
  WikiStatus,
} from "@redgiant/protocol";
import { DEFAULT_WIKI_SCHEMA } from "@redgiant/protocol";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ApiError } from "../api.js";
import { kTokens, usd } from "../format.js";
import { lang, t, tOptional } from "../i18n.js";
import {
  IconBook,
  IconCheck,
  IconPencil,
  IconRefresh,
  IconSearch,
  IconUndo,
  IconX,
} from "../icons.js";
import { lineDiff, renderWikiPage } from "../markdown.js";
import { getApi, openCitation } from "../state.js";
import { askConfirm } from "./dialogs.js";
import { placeWords } from "./Knowledge.js";
import { OcrAsk } from "./KnowledgeOcrAsk.js";
import { ModelFamilySelect, useModels } from "./ModelSelect.js";
import { Acts, Box, Row, Seg, SwitchRow } from "./SettingsKit.js";
import { Modal } from "./ui.js";

const why = (err: unknown) =>
  (err instanceof ApiError && err.code && tOptional(`kbErr_${err.code}`)) || (err as Error).message;

const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(lang.value === "it" ? "it-IT" : "en-US") : "";

/** A cited piece by its document: the title, then its page or lines when it has them. */
export function sourceLabel(c: KnowledgeCitation): string {
  const place = placeWords(c);
  return place ? `${c.title}, ${place}` : c.title;
}

const LINTS = ["day", "week", "off"] as const;

/** The wiki's settings in a collection's window. */
export function WikiSection({
  c,
  onChanged,
  onOpen,
}: {
  c: KnowledgeCollection;
  onChanged: () => Promise<void>;
  onOpen: () => void;
}) {
  const wiki: WikiSettings = c.wiki ?? { on: false };
  const models = useModels();
  const [st, setSt] = useState<WikiStatus>();
  const [error, setError] = useState<string>();
  const [budget, setBudget] = useState(wiki.budgetUsd ? String(wiki.budgetUsd) : "");
  const [rules, setRules] = useState<string>();
  const [busy, setBusy] = useState<"run" | "lint">();
  const [note, setNote] = useState<string>();
  const load = async () => {
    try {
      const s = await getApi().wikiStatus(c.id);
      setSt(s);
      setRules((now) => now ?? s.schema);
    } catch (err) {
      setError(why(err));
    }
  };
  useEffect(() => {
    if (!wiki.on) return;
    void load();
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [c.id, wiki.on]);
  const save = async (next: WikiSettings) => {
    setError(undefined);
    try {
      await getApi().updateKnowledgeCollection(c.id, { wiki: next });
      await onChanged();
    } catch (err) {
      setError(why(err));
    }
  };
  const act = async (what: "run" | "lint") => {
    setBusy(what);
    setError(undefined);
    setNote(undefined);
    try {
      if (what === "run") await getApi().wikiRun(c.id);
      else await getApi().wikiLint(c.id);
      setNote(t(what === "run" ? "wkRunQueued" : "wkLintQueued"));
      await load();
    } catch (err) {
      setError(why(err));
    } finally {
      setBusy(undefined);
    }
  };
  const budgetNum = Number(budget.replace(",", "."));
  const budgetOk = budget.trim() === "" || (Number.isFinite(budgetNum) && budgetNum > 0);
  const budgetSame = (wiki.budgetUsd ?? "") === (budget.trim() === "" ? "" : budgetNum);
  const rulesSame = !st || rules === st.schema;
  return (
    <>
      <OcrAsk onChanged={onChanged} />
      <h3 class="kb-h3">{t("wkTitle")}</h3>
      <SwitchRow
        title={t("wkWrite")}
        help={t("wkWriteHelp")}
        on={wiki.on}
        onChange={(on) => void save({ ...wiki, on })}
      />
      {error && (
        <p class="kb-error" role="alert">
          {error}
        </p>
      )}
      {wiki.on && (
        <Box class="wk-settings">
          {st && <WikiStateLine st={st} />}
          <Row title={t("wkModel")} help={t("wkModelHelp")}>
            {models && (
              <ModelFamilySelect
                models={models}
                empty={t("wkModelDefault")}
                label={t("wkModel")}
                value={wiki.model ? `${wiki.model.provider}/${wiki.model.model}` : ""}
                onChange={(_v, m) => {
                  const { model: _gone, ...rest } = wiki;
                  void save(
                    m ? { ...rest, model: { provider: m.provider, model: m.model } } : rest,
                  );
                }}
              />
            )}
          </Row>
          <SwitchRow
            title={t("wkAskFirst")}
            help={t("wkAskFirstHelp")}
            on={wiki.askFirst === true}
            onChange={(askFirst) => void save({ ...wiki, askFirst })}
          />
          <Row title={t("wkBudget")} help={t("wkBudgetHelp")}>
            <span class="wk-budget">
              <input
                class="wz-field"
                inputMode="decimal"
                value={budget}
                placeholder={t("wkBudgetNone")}
                aria-label={t("wkBudget")}
                onInput={(e) => setBudget((e.target as HTMLInputElement).value)}
              />
              <button
                type="button"
                class="wz-btn"
                disabled={!budgetOk || budgetSame}
                onClick={() => {
                  const { budgetUsd: _gone, ...rest } = wiki;
                  void save(budget.trim() === "" ? rest : { ...rest, budgetUsd: budgetNum });
                }}
              >
                {t("wkBudgetSave")}
              </button>
            </span>
          </Row>
          <Row title={t("wkLint")} help={t("wkLintHelp")}>
            <Seg
              value={wiki.lintEvery ?? "off"}
              label={t("wkLint")}
              options={LINTS.map((l) => [l, t(`wkLint_${l}`)] as const)}
              onChange={(lintEvery) => void save({ ...wiki, lintEvery })}
            />
          </Row>
          <div class="wk-rules">
            <b>{t("wkRules")}</b>
            <small class="kb-dim">{t("wkRulesHelp")}</small>
            <textarea
              class="wz-field wk-rules-text"
              rows={9}
              value={rules ?? ""}
              aria-label={t("wkRules")}
              onInput={(e) => setRules((e.target as HTMLTextAreaElement).value)}
            />
            <div class="kb-pick-acts">
              <button
                type="button"
                class="wz-btn primary"
                disabled={rulesSame}
                onClick={() =>
                  void getApi()
                    .setWikiSchema(c.id, rules ?? "")
                    .then(
                      () => load(),
                      (err) => setError(why(err)),
                    )
                }
              >
                {t("wkRulesSave")}
              </button>
              <button
                type="button"
                class="wz-btn"
                disabled={!!st?.schemaIsDefault && rules === DEFAULT_WIKI_SCHEMA}
                onClick={() => {
                  setRules(DEFAULT_WIKI_SCHEMA);
                  void getApi()
                    .setWikiSchema(c.id, "")
                    .then(
                      () => load(),
                      (err) => setError(why(err)),
                    );
                }}
              >
                {t("wkRulesDefault")}
              </button>
            </div>
          </div>
          <div class="kb-pick-acts">
            <button type="button" class="wz-btn primary" onClick={onOpen}>
              <IconBook size={16} /> {t("wkOpen")}
            </button>
            <button
              type="button"
              class="wz-btn"
              disabled={busy === "run"}
              onClick={() => void act("run")}
            >
              <IconRefresh size={16} /> {t("wkRunNow")}
            </button>
            <button
              type="button"
              class="wz-btn"
              disabled={busy === "lint"}
              onClick={() => void act("lint")}
            >
              <IconCheck size={16} /> {t("wkLintNow")}
            </button>
          </div>
          {note && <p class="kb-dim">{note}</p>}
        </Box>
      )}
    </>
  );
}

/** Where the wiki is: working, waiting, or when it last worked; pages and what it cost. */
export function WikiStateLine({ st }: { st: WikiStatus }) {
  const now = st.running
    ? t("wkRunning")
    : st.queued > 0
      ? t("wkQueued", { n: String(st.queued) })
      : st.lastRunAt
        ? t("wkLastRun", { when: when(st.lastRunAt) })
        : t("wkNeverRun");
  return (
    <div class="wk-state" role="status">
      <p class="kb-p">
        {now} · {t("wkPagesCount", { n: String(st.pages) })}
        {st.pending > 0 ? ` · ${t("wkPendingCount", { n: String(st.pending) })}` : ""} ·{" "}
        {t("wkSpent", { usd: usd(st.spentUsd) })}
        {st.tokensIn + st.tokensOut > 0 && st.lastModel
          ? ` · ${t("wkTokens", { n: kTokens(st.tokensIn + st.tokensOut), model: st.lastModel })}`
          : ""}
      </p>
      {st.lastError && (
        <p class="kb-error" role="alert">
          {st.lastError}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

type Tab = "pages" | "index" | "proposals" | "checks" | "log";

/** The wiki to browse: pages, index, proposals, checks and log, with a page's window on top. */
export function WikiBrowser({
  c,
  slug,
  onClose,
}: {
  c: KnowledgeCollection;
  slug?: string | undefined;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>("pages");
  const [pages, setPages] = useState<WikiPageView[]>();
  const [props, setProps] = useState<WikiProposalView[]>([]);
  const [reports, setReports] = useState<WikiReportView[]>([]);
  const [gen, setGen] = useState<{ index: string; log: string }>();
  const [st, setSt] = useState<WikiStatus>();
  const [error, setError] = useState<string>();
  const [at, setAt] = useState<string | undefined>(slug);
  const load = async () => {
    try {
      const [p, pr, r, g, s] = await Promise.all([
        getApi().wikiPages(c.id),
        getApi().wikiProposals(c.id),
        getApi().wikiReports(c.id),
        getApi().wikiGenerated(c.id),
        getApi().wikiStatus(c.id),
      ]);
      setPages(p.pages);
      setProps(pr.proposals);
      setReports(r.reports);
      setGen(g);
      setSt(s);
      setError(undefined);
    } catch (err) {
      setError(why(err));
    }
  };
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 4000);
    return () => clearInterval(timer);
  }, [c.id]);
  const titleOf = (s: string) => pages?.find((p) => p.slug === s)?.title ?? s;
  const latest = reports.length ? reports[reports.length - 1] : undefined;
  const tabs: [Tab, string][] = [
    ["pages", t("wkTabPages")],
    ["index", t("wkTabIndex")],
    ["proposals", props.length ? `${t("wkTabProposals")} (${props.length})` : t("wkTabProposals")],
    ["checks", t("wkTabChecks")],
    ["log", t("wkTabLog")],
  ];
  return (
    <Modal wide title={t("wkBrowseTitle", { name: c.name })} onClose={onClose} class="wk-modal">
      {error && (
        <p class="kb-error" role="alert">
          {error}
        </p>
      )}
      {st && <WikiStateLine st={st} />}
      <div class="wk-tabs">
        <Seg value={tab} label={t("wkTitle")} options={tabs} onChange={setTab} />
      </div>
      {tab === "pages" && <PageList pages={pages} onOpen={setAt} />}
      {tab === "index" && <WikiBody text={gen?.index ?? ""} onPage={(s) => setAt(s)} />}
      {tab === "proposals" && (
        <Proposals c={c} list={props} onChanged={load} onPage={setAt} titleOf={titleOf} />
      )}
      {tab === "checks" && <Checks list={reports} last={latest} titleOf={titleOf} onPage={setAt} />}
      {tab === "log" && <WikiBody text={gen?.log ?? ""} onPage={(s) => setAt(s)} />}
      {at && (
        <PageWindow
          c={c}
          slug={at}
          onGo={setAt}
          onClose={() => {
            setAt(undefined);
            void load();
          }}
        />
      )}
    </Modal>
  );
}

function PageList({
  pages,
  onOpen,
}: {
  pages: WikiPageView[] | undefined;
  onOpen: (slug: string) => void;
}) {
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase();
  const shown = (pages ?? []).filter(
    (p) => !words || `${p.title} ${p.summary}`.toLowerCase().includes(words),
  );
  return (
    <>
      <div class="wk-filter">
        <IconSearch size={16} />
        <input
          class="wz-field"
          value={q}
          placeholder={t("wkFilter")}
          aria-label={t("wkFilter")}
          onInput={(e) => setQ((e.target as HTMLInputElement).value)}
        />
      </div>
      {!pages && <p class="kb-dim">{t("kbLoading")}</p>}
      {pages?.length === 0 && <p class="kb-p">{t("wkNoPages")}</p>}
      {pages && pages.length > 0 && shown.length === 0 && <p class="kb-p">{t("wkNoMatch")}</p>}
      <ul class="wk-pages">
        {shown.map((p) => (
          <li key={p.slug}>
            <button type="button" class="kb-hit-btn" onClick={() => onOpen(p.slug)}>
              <span class="kb-hit-title">
                <b>{p.title}</b>
                <span class="kb-pill">{p.by === "curator" ? t("wkByCurator") : t("wkByYou")}</span>
              </span>
              {p.summary && <span class="kb-hit-text">{p.summary}</span>}
              <small class="kb-dim">{t("wkUpdated", { when: when(p.updated) })}</small>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** A page's text (or the generated index and log) with its `#wiki:` links alive. */
function WikiBody({ text, onPage }: { text: string; onPage: (slug: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const go = useRef(onPage);
  go.current = onPage;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    // A click on a `#wiki:<slug>` link goes to that page (`#kb:` citations open their source
    // through the page-wide listener in state.ts).
    const on = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href^='#wiki:']");
      if (!a) return;
      e.preventDefault();
      go.current((a.getAttribute("href") ?? "").slice(6));
    };
    el.addEventListener("click", on);
    return () => el.removeEventListener("click", on);
  }, []);
  return (
    <div ref={box} class="md wk-text" dangerouslySetInnerHTML={{ __html: renderWikiPage(text) }} />
  );
}

// ---------------------------------------------------------------------------------------------

function Proposals({
  c,
  list,
  onChanged,
  onPage,
  titleOf,
}: {
  c: KnowledgeCollection;
  list: WikiProposalView[];
  onChanged: () => Promise<void>;
  onPage: (slug: string) => void;
  titleOf: (slug: string) => string;
}) {
  const [error, setError] = useState<string>();
  const decide = async (id: string, decision: "approved" | "rejected") => {
    setError(undefined);
    try {
      await getApi().wikiDecide(c.id, id, decision);
      await onChanged();
    } catch (err) {
      setError(why(err));
    }
  };
  if (list.length === 0) return <p class="kb-p">{t("wkNoProposals")}</p>;
  return (
    <>
      <h3 class="kb-h3">{t("wkProposalsTitle")}</h3>
      <p class="kb-dim">{t("wkProposalsLead")}</p>
      {error && (
        <p class="kb-error" role="alert">
          {error}
        </p>
      )}
      <ul class="wk-props">
        {list.map((p) => (
          <li key={p.proposalId} class="wk-prop">
            <div class="wk-prop-head">
              <b>{p.current ? titleOf(p.slug) : p.title}</b>
              <span class="kb-pill">{t(`wkWhy_${p.reason}`)}</span>
              <small class="kb-dim">{when(p.at)}</small>
            </div>
            {p.current ? (
              <Diff before={p.current.body} after={p.body} />
            ) : (
              <NewPage body={p.body} />
            )}
            <Acts>
              {p.current && (
                <button type="button" class="wz-btn quiet" onClick={() => onPage(p.slug)}>
                  {t("wkSeePage")}
                </button>
              )}
              <button
                type="button"
                class="wz-btn"
                onClick={() => void decide(p.proposalId, "rejected")}
              >
                <IconX size={16} /> {t("wkReject")}
              </button>
              <button
                type="button"
                class="wz-btn primary"
                onClick={() => void decide(p.proposalId, "approved")}
              >
                <IconCheck size={16} /> {t("wkApprove")}
              </button>
            </Acts>
          </li>
        ))}
      </ul>
    </>
  );
}

function NewPage({ body }: { body: string }) {
  return (
    <>
      <p class="kb-dim">{t("wkNewPage")}</p>
      <pre class="wk-diff">
        {body.split("\n").map((l, i) => (
          <span key={`${i}:${l}`} class="wk-line add">
            {l || " "}
          </span>
        ))}
      </pre>
    </>
  );
}

/** What changes in a page: the lines that go in red, the new ones in green. */
export function Diff({ before, after }: { before: string; after: string }) {
  const lines = lineDiff(before, after);
  return (
    <pre class="wk-diff">
      {lines.map((l, i) => (
        <span key={`${i}:${l.text}`} class={`wk-line ${l.kind}`}>
          {l.text || " "}
        </span>
      ))}
    </pre>
  );
}

// ---------------------------------------------------------------------------------------------

function Checks({
  list,
  last,
  titleOf,
  onPage,
}: {
  list: WikiReportView[];
  last: WikiReportView | undefined;
  titleOf: (slug: string) => string;
  onPage: (slug: string) => void;
}) {
  if (!last) return <p class="kb-p">{t("wkNoChecks")}</p>;
  return (
    <>
      <p class="kb-dim">{t("wkChecksLead", { when: when(last.at) })}</p>
      {last.fixed.length > 0 && (
        <p class="kb-p">{t("wkFixed", { pages: last.fixed.map(titleOf).join(", ") })}</p>
      )}
      {last.notes.length === 0 && <p class="kb-p">{t("wkAllGood")}</p>}
      <ul class="wk-notes">
        {last.notes.map((n) => (
          <li key={`${n.kind}:${n.slugs.join(",")}:${n.text}`} class={`wk-note ${n.kind}`}>
            <span class="kb-pill">{t(`wkNote_${n.kind}`)}</span>
            <span class="wk-note-text">{n.text}</span>
            <span class="wk-note-pages">
              {n.slugs.map((s) => (
                <button type="button" key={s} class="link" onClick={() => onPage(s)}>
                  {titleOf(s)}
                </button>
              ))}
            </span>
          </li>
        ))}
      </ul>
      {list.length > 1 && (
        <small class="kb-dim">{t("wkOlderChecks", { n: String(list.length - 1) })}</small>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------

/** One page: its text, where it comes from, its history and its editor. */
export function PageWindow({
  c,
  slug,
  onGo,
  onClose,
}: {
  c: KnowledgeCollection;
  slug: string;
  onGo: (slug: string) => void;
  onClose: () => void;
}) {
  const [page, setPage] = useState<WikiPageFull>();
  const [history, setHistory] = useState<WikiHistoryEntry[]>([]);
  const [error, setError] = useState<string>();
  const [editing, setEditing] = useState<{ title: string; summary: string; body: string }>();
  const [showHistory, setShowHistory] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const load = async () => {
    try {
      const [p, h] = await Promise.all([
        getApi().wikiPage(c.id, slug),
        getApi().wikiHistory(c.id, slug),
      ]);
      setPage(p);
      setHistory(h.history);
      setError(undefined);
    } catch (err) {
      setError(why(err));
    }
  };
  useEffect(() => {
    setPage(undefined);
    setEditing(undefined);
    setShowHistory(false);
    void load();
  }, [c.id, slug]);
  const undo = async (h: WikiHistoryEntry) => {
    const yes = await askConfirm(t("wkUndoQ", { title: h.title }), {
      text: t("wkUndoText"),
      yes: t("wkUndo"),
    });
    if (!yes) return;
    try {
      await getApi().wikiUndo(c.id, h.seq);
      await load();
    } catch (err) {
      setError(why(err));
    }
  };
  const save = async () => {
    if (!editing) return;
    try {
      await getApi().wikiEditPage(c.id, slug, editing);
      setEditing(undefined);
      await load();
    } catch (err) {
      setError(why(err));
    }
  };
  return (
    <Modal
      wide
      title={page?.title ?? slug}
      sub={
        page
          ? `${page.by === "curator" ? t("wkByCurator") : t("wkByYou")} · ${t("wkUpdated", { when: when(page.updated) })}`
          : undefined
      }
      onClose={onClose}
      class="wk-page-modal"
    >
      <div ref={box}>
        {error && (
          <p class="kb-error" role="alert">
            {error}
          </p>
        )}
        {!page && !error && <p class="kb-dim">{t("kbLoading")}</p>}
        {page && !editing && (
          <>
            <div class="kb-pick-acts">
              <button
                type="button"
                class="wz-btn"
                onClick={() =>
                  setEditing({ title: page.title, summary: page.summary, body: page.body })
                }
              >
                <IconPencil size={16} /> {t("wkEdit")}
              </button>
              <button type="button" class="wz-btn" onClick={() => setShowHistory(!showHistory)}>
                <IconUndo size={16} /> {t("wkHistory")} ({history.length})
              </button>
            </div>
            {showHistory && (
              <ul class="wk-history">
                {history.map((h, i) => (
                  <li key={h.seq}>
                    <span>
                      <b>{t(`wkKind_${h.kind}`)}</b> · {when(h.ts)} ·{" "}
                      {h.by === "curator" ? t("wkByCurator") : t("wkByYou")}
                    </span>
                    {i === 0 && h.kind !== "remove" && (
                      <button type="button" class="wz-btn small" onClick={() => void undo(h)}>
                        <IconUndo size={14} /> {t("wkUndo")}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <WikiBody text={page.body} onPage={onGo} />
            {page.sources.length > 0 && (
              <>
                <h3 class="kb-h3">{t("wkSources")}</h3>
                <p class="kb-dim">{t("wkSourcesHelp")}</p>
                <div class="wk-chips">
                  {page.sources.map((s, i) => {
                    const cit = page.citations?.find((x) => x.chunkId === s);
                    return (
                      <button
                        type="button"
                        key={s}
                        class="wz-btn small"
                        onClick={() => void openCitation(s).catch((err) => setError(why(err)))}
                      >
                        {cit ? sourceLabel(cit) : t("wkSource", { n: String(i + 1) })}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
            {page.backlinks.length > 0 && (
              <>
                <h3 class="kb-h3">{t("wkBacklinks")}</h3>
                <div class="wk-chips">
                  {page.backlinks.map((s) => (
                    <button type="button" key={s} class="link" onClick={() => onGo(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              </>
            )}
          </>
        )}
        {page && editing && (
          <div class="wk-edit">
            <p class="kb-dim">{t("wkEditHelp")}</p>
            <input
              class="wz-field"
              value={editing.title}
              aria-label={t("wkFieldTitle")}
              placeholder={t("wkFieldTitle")}
              onInput={(e) =>
                setEditing({ ...editing, title: (e.target as HTMLInputElement).value })
              }
            />
            <input
              class="wz-field"
              value={editing.summary}
              aria-label={t("wkFieldSummary")}
              placeholder={t("wkFieldSummary")}
              onInput={(e) =>
                setEditing({ ...editing, summary: (e.target as HTMLInputElement).value })
              }
            />
            <textarea
              class="wz-field wk-edit-body"
              rows={16}
              value={editing.body}
              aria-label={t("wkFieldBody")}
              onInput={(e) =>
                setEditing({ ...editing, body: (e.target as HTMLTextAreaElement).value })
              }
            />
            <Acts>
              <button type="button" class="wz-btn" onClick={() => setEditing(undefined)}>
                {t("cancel")}
              </button>
              <button
                type="button"
                class="wz-btn primary"
                disabled={!editing.body.trim()}
                onClick={() => void save()}
              >
                {t("save")}
              </button>
            </Acts>
          </div>
        )}
      </div>
    </Modal>
  );
}
