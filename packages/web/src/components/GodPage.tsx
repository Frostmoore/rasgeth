// God, who follows the person's day (p3.16.0): «Oggi» (the morning summary and the open advices,
// each with its buttons) and the round's settings with a small counter. The page shows both in
// Settings › God; the simple interface shows «Oggi» under God and the settings in its own list.
// Pressing a button opens the right topic (or request, or the invitation in the box): a topic is
// made only when the person writes, never by opening an advice.
import type { GodAdvice, GodFollow, GodSettings } from "@redgiant/protocol";
import { SATELLITE_NAME } from "@redgiant/protocol";
import { useEffect, useState } from "preact/hooks";
import { lang, t, tOptional } from "../i18n.js";
import { renderMarkdown } from "../markdown.js";
import {
  answerAdvice,
  godFocus,
  godSettings,
  godStats,
  godToday,
  godTryResult,
  loadGodSettings,
  loadGodToday,
  openMemory,
  replyToSatellite,
  satelliteReplying,
  saveGodSettings,
  tryGod,
  undoGodActed,
} from "../state.js";
import {
  GodHoursRow,
  GodMailCard,
  GodMailRow,
  GodReminders,
  MailDraftCard,
} from "./GodContacts.js";
import { FolderPicker, GodDoing, GodGoals } from "./GodGoals.js";
import { SatelliteMascot } from "./Mascot.js";
import { ModelSelect, type Spec, useModels } from "./ModelSelect.js";
import { Chips, Head, Row, SwitchRow, WzPage } from "./SettingsKit.js";

const FOLLOW: [
  keyof GodFollow,
  (
    | "godFollowTopics"
    | "godFollowAgents"
    | "godFollowRequests"
    | "godFollowAutomations"
    | "godFollowCalendar"
    | "godFollowMail"
    | "godFollowUpdates"
  ),
][] = [
  ["topics", "godFollowTopics"],
  ["agents", "godFollowAgents"],
  ["requests", "godFollowRequests"],
  ["automations", "godFollowAutomations"],
  ["calendar", "godFollowCalendar"],
  ["mail", "godFollowMail"],
  ["updates", "godFollowUpdates"],
];

/** A short list under a heading, hidden when empty. */
function Lines({ title, lines }: { title: string; lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <div class="god-lines">
      <b>{title}</b>
      <ul>
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </div>
  );
}

/** The box under a word of Satellite the person chose to answer (the full interface). */
function SatelliteReply({ a }: { a: GodAdvice }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    await replyToSatellite(a.id, text);
    setBusy(false);
  };
  return (
    <div class="god-satellite-reply">
      <textarea
        class="wz-field"
        rows={2}
        value={text}
        placeholder={t("godReplyHint")}
        aria-label={t("godReplyHint")}
        onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
      />
      <button
        type="button"
        class="primary"
        disabled={busy || !text.trim()}
        onClick={() => void send()}
      >
        {t("send")}
      </button>
    </div>
  );
}

function AdviceCard({ a, onActed }: { a: GodAdvice; onActed: (id: string | null) => void }) {
  const satellite = a.from === "satellite";
  // «Sposta in…»: the button opens our own picker of the mailbox's folders.
  const [moving, setMoving] = useState<number | null>(null);
  const moveAction = moving === null ? undefined : a.actions[moving];
  return (
    <div
      class={`god-advice${satellite ? " from-satellite" : ""}${godFocus.value === a.id ? " focused" : ""}`}
      id={`god-advice-${a.id}`}
      ref={(el) => {
        // A notification opened «Oggi» on this contact: bring it into view once.
        if (el && godFocus.value === a.id && !el.dataset.seen) {
          el.dataset.seen = "1";
          el.scrollIntoView?.({ block: "center" });
          setTimeout(() => {
            if (godFocus.value === a.id) godFocus.value = null;
          }, 4000);
        }
      }}
    >
      {satellite && (
        <span class="god-from">
          <SatelliteMascot size={24} />
          <span>{SATELLITE_NAME}</span>
        </span>
      )}
      <b class="god-advice-title">{a.title}</b>
      {/* biome-ignore lint/security/noDangerouslySetInnerHtml: renderMarkdown sanitises (DOMPurify) */}
      <div class="god-advice-text" dangerouslySetInnerHTML={{ __html: renderMarkdown(a.text) }} />
      {a.draft && <MailDraftCard a={a} />}
      {satellite && satelliteReplying.value === a.id && <SatelliteReply a={a} />}
      <div class="god-advice-actions">
        {a.actions.map((x, i) => (
          <button
            type="button"
            key={`${x.kind}:${x.target}:${x.label}`}
            class={
              x.kind === "dismiss" ||
              x.kind === "snooze" ||
              x.kind === "remind_in" ||
              x.kind === "mail_archive" ||
              x.kind === "mail_move" ||
              x.kind === "mail_open" ||
              x.kind === "goal_later" ||
              x.kind === "goal_close" ||
              x.kind === "do_it"
                ? "ghost"
                : "primary"
            }
            onClick={() =>
              x.kind === "mail_move"
                ? setMoving(moving === i ? null : i)
                : void answerAdvice(a, i).then(onActed)
            }
          >
            {x.label}
          </button>
        ))}
      </div>
      {moveAction && moving !== null && (
        <FolderPicker
          mailId={moveAction.target}
          onCancel={() => setMoving(null)}
          onPick={(folder) => {
            setMoving(null);
            void answerAdvice(a, moving, folder).then(onActed);
          }}
        />
      )}
    </div>
  );
}

/** «Oggi»: today's summary and the open advices. */
export function GodTodayView() {
  const [acted, setActed] = useState<string | null>(null);
  useEffect(() => {
    void loadGodToday().catch(() => {});
  }, []);
  const today = godToday.value;
  if (!today) return <p class="dim">{t("loading")}</p>;
  const sum = today.summary?.summary;
  const empty =
    !sum &&
    today.advices.length === 0 &&
    (today.goals ?? []).length === 0 &&
    (today.doing ?? []).length === 0;
  return (
    <div class="god-today">
      {sum && (
        <div class="god-summary">
          <Lines title={t("godSumDone")} lines={sum.done} />
          <Lines title={t("godSumBroken")} lines={sum.broken} />
          <Lines title={t("godSumToday")} lines={sum.today} />
          <Lines title={t("godSumAlone")} lines={sum.alone} />
        </div>
      )}
      <GodDoing />
      {today.advices.map((a) => (
        <AdviceCard key={a.id} a={a} onActed={setActed} />
      ))}
      <GodMailCard />
      <GodGoals lang={lang.value} />
      <GodReminders lang={lang.value} />
      {empty && <p class="dim god-empty">{t("godNothing")}</p>}
      {acted && (
        <button
          type="button"
          class="ghost god-undo"
          onClick={() => void undoGodActed(acted).then(() => setActed(null))}
        >
          {t("godUndo")}
        </button>
      )}
    </div>
  );
}

/** «Prova adesso»: see an advice of God or a word of Satellite right away, with a short result line. */
function GodTry() {
  const r = godTryResult.value;
  const busy = r?.busy === true;
  let line: string | null = null;
  if (r && !r.busy)
    line = r.sent
      ? t(r.from === "satellite" ? "godTrySentSatellite" : "godTrySentGod")
      : t("godTrySilent", { why: tOptional(`godTryWhy_${r.reason}`) ?? r.reason });
  return (
    <Row title={t("godTryTitle")} help={t("godTryHelp")}>
      <div class="god-try">
        <button
          type="button"
          class="wz-btn small"
          disabled={busy}
          onClick={() => void tryGod("work")}
        >
          {t("godTryWork")}
        </button>
        <button
          type="button"
          class="wz-btn small"
          disabled={busy}
          onClick={() => void tryGod("personal")}
        >
          {t("godTryPersonal")}
        </button>
        {(busy || line) && (
          <span class="dim god-try-line" role="status">
            {busy ? t("godTrySending") : line}
          </span>
        )}
      </div>
    </Row>
  );
}

const money = (n: number) => `$${n.toFixed(n < 1 ? 2 : 1)}`;

/** The round's settings and counter (page and simple interface). */
export function GodControls() {
  const models = useModels();
  useEffect(() => {
    void loadGodSettings().catch(() => {});
  }, []);
  const s = godSettings.value;
  const st = godStats.value;
  if (!s?.follow || !models) return <p class="dim">{t("loading")}</p>;
  const save = (patch: Partial<GodSettings>) => void saveGodSettings({ ...s, ...patch });
  return (
    <div class="god-controls">
      <SwitchRow
        title={t("godOn")}
        help={t("godOnHelp")}
        on={s.on}
        onChange={(on) => save({ on })}
      />
      {s.on && (
        <>
          <Row title={t("godMax")} help={t("godMaxHelp")}>
            <Chips
              options={[0, 1, 2, 3, 4, 5].map((n) => ({ id: n, label: String(n) }))}
              value={[s.maxPerDay]}
              onChange={([n]) => n !== undefined && save({ maxPerDay: n })}
            />
          </Row>
          <Row title={t("godMorning")} help={t("godMorningHelp")}>
            <input
              class="wz-field"
              type="time"
              aria-label={t("godMorning")}
              value={s.morningAt}
              onInput={(e) => {
                const v = (e.currentTarget as HTMLInputElement).value;
                if (/^\d\d:\d\d$/.test(v)) save({ morningAt: v });
              }}
            />
          </Row>
          <GodHoursRow />
          <GodMailRow />
          <Row title={t("godModel")} help={t("godModelHelp")}>
            <ModelSelect
              models={models}
              value={s.model as Spec | null}
              onChange={(m) => save({ model: m ? { provider: m.provider, model: m.model } : null })}
              empty={t("godModelAuto")}
              label={t("godModel")}
            />
          </Row>
          <Row title={t("godCap")} help={t("godCapHelp")}>
            <Chips
              options={[0.05, 0.1, 0.2, 0.5, 1].map((n) => ({ id: n, label: money(n) }))}
              value={[s.dailyCapUsd]}
              onChange={([n]) => n !== undefined && save({ dailyCapUsd: n })}
            />
          </Row>
          <SwitchRow
            title={t("godPersonal")}
            help={t("godPersonalHelp")}
            on={s.personal}
            onChange={(personal) => save({ personal })}
          />
          <p class="wz-lead2">{t("godFollowTitle")}</p>
          {FOLLOW.map(([k, word]) => (
            <SwitchRow
              key={k}
              title={t(word)}
              on={s.follow[k]}
              onChange={(on) => save({ follow: { ...s.follow, [k]: on } })}
            />
          ))}
        </>
      )}
      <GodTry />
      {/* The one place where the person sees, changes and forgets what God knows about them. */}
      <Row title={t("godKnows")} help={t("godKnowsHelp")}>
        <button type="button" class="wz-btn small" onClick={openMemory}>
          {t("godKnowsOpen")}
        </button>
      </Row>
      {st && (
        <div class="god-stats" role="status">
          <b>{t("godStatsTitle")}</b>
          <span>
            {t("godStatsContacts", { n: String(st.contactsToday), max: String(st.maxPerDay) })}
          </span>
          <span>
            {t("godStatsAnswers", {
              a: String(st.accepted),
              d: String(st.dismissed),
              i: String(st.ignored),
            })}
          </span>
          <span>
            {t("godStatsSpend", { today: money(st.spendTodayUsd), month: money(st.spendMonthUsd) })}
          </span>
          <span>{st.model ? t("godStatsModel", { model: st.model }) : t("godStatsNoModel")}</span>
        </div>
      )}
    </div>
  );
}

/** Settings › God. */
export function GodPage() {
  return (
    <WzPage class="god-page">
      <Head q={t("godSection")} lead={t("godLead")} />
      <h3 class="god-h">{t("godTodayTitle")}</h3>
      <GodTodayView />
      <h3 class="god-h">{t("godSettingsTitle")}</h3>
      <GodControls />
    </WzPage>
  );
}
