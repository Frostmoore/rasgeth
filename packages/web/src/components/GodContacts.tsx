// God's reminders and reply hours (p3.17.0, P.6): the person's reminders listed in «Oggi» (with
// edit and delete) and the hour God writes at in the morning.
import type { GodAdvice, GodHoursView, GodMailSettings, GodReminderView } from "@redgiant/protocol";
import { useEffect, useState } from "preact/hooks";
import { t } from "../i18n.js";
import { IconCheck, IconPencil, IconTrash } from "../icons.js";
import { getApi, godMailOpen, godToday, loadGodToday } from "../state.js";
import { askConfirm, askText } from "./dialogs.js";
import { SwitchRow } from "./SettingsKit.js";

/** A time on the person's clock, in their language. */
export function dueLabel(iso: string, lang: string): string {
  return new Date(iso).toLocaleString(lang.startsWith("it") ? "it-IT" : "en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const reload = () => loadGodToday().catch(() => {});

/** The person's reminders in «Oggi», with a line to add one in words. */
export function GodReminders({ lang }: { lang: string }) {
  const list: GodReminderView[] = godToday.value?.reminders ?? [];
  const [text, setText] = useState("");
  const [when, setWhen] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => {
    try {
      setErr(null);
      await f();
      await reload();
    } catch (e) {
      setErr(t("godRemUnclear", { why: (e as Error).message }));
    }
  };
  return (
    <div class="god-reminders">
      <b class="god-rem-title">{t("godRemTitle")}</b>
      {list.length === 0 && <p class="dim">{t("godRemNone")}</p>}
      {list.map((r) => (
        <div class="god-rem" key={r.id}>
          <div class="god-rem-text">
            <span>{r.text}</span>
            <small class="dim">
              {r.state === "fired" ? t("godRemCame") : dueLabel(r.dueAt, lang)}
            </small>
          </div>
          <div class="god-rem-actions">
            {r.state === "fired" && (
              <button
                type="button"
                class="ghost"
                aria-label={t("godRemDone")}
                title={t("godRemDone")}
                onClick={() => void run(() => getApi().doneGodReminder(r.id))}
              >
                <IconCheck />
              </button>
            )}
            <button
              type="button"
              class="ghost"
              aria-label={t("godRemEdit")}
              title={t("godRemEdit")}
              onClick={() =>
                void (async () => {
                  const words = await askText(t("godRemEdit"), r.text, { label: t("godRemText") });
                  if (words === null) return;
                  // Empty keeps the time: only words the person wrote are read as a new one.
                  const at = await askText(t("godRemEditWhen"), "", { label: t("godRemWhen") });
                  await run(() =>
                    getApi().editGodReminder(r.id, {
                      text: words,
                      ...(at?.trim() && { when: at.trim() }),
                    }),
                  );
                })()
              }
            >
              <IconPencil />
            </button>
            <button
              type="button"
              class="ghost"
              aria-label={t("godRemDelete")}
              title={t("godRemDelete")}
              onClick={() =>
                void (async () => {
                  if (
                    await askConfirm(t("godRemDeleteAsk"), { danger: true, yes: t("godRemDelete") })
                  )
                    await run(() => getApi().deleteGodReminder(r.id));
                })()
              }
            >
              <IconTrash />
            </button>
          </div>
        </div>
      ))}
      <form
        class="god-rem-add"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim() || !when.trim()) return;
          void run(async () => {
            await getApi().addGodReminder(text.trim(), when.trim());
            setText("");
            setWhen("");
          });
        }}
      >
        <input
          class="wz-field"
          aria-label={t("godRemText")}
          placeholder={t("godRemText")}
          value={text}
          onInput={(e) => setText((e.currentTarget as HTMLInputElement).value)}
        />
        <input
          class="wz-field"
          aria-label={t("godRemWhen")}
          placeholder={t("godRemWhen")}
          value={when}
          onInput={(e) => setWhen((e.currentTarget as HTMLInputElement).value)}
        />
        <button type="submit" class="primary" disabled={!text.trim() || !when.trim()}>
          {t("godRemAdd")}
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

/** «Ti scrivo verso le 9:40, quando di solito rispondi», and the switch to keep the exact time. */
export function GodHoursRow() {
  const [h, setH] = useState<GodHoursView | null>(null);
  useEffect(() => {
    void getApi()
      .godHours()
      .then(setH)
      .catch(() => {});
  }, []);
  if (!h || typeof h.effective !== "string") return null;
  const moved = h.follow && h.median !== null && h.effective !== h.chosen;
  return (
    <>
      {moved && <p class="god-hours-note">{t("godHoursText", { time: h.effective })}</p>}
      <SwitchRow
        title={t("godHoursKeep")}
        help={
          h.median === null ? t("godHoursFew", { n: String(h.answers) }) : t("godHoursKeepHelp")
        }
        on={!h.follow}
        onChange={(keep) => {
          const next = { ...h, follow: !keep };
          setH(next);
          void getApi()
            .setGodHours({ follow: !keep })
            .then(() => getApi().godHours())
            .then(setH)
            .catch(() => {});
        }}
      />
    </>
  );
}

/** The reply God drafted: the person reads it, edits it, and sends it themselves. */
export function MailDraftCard({ a }: { a: GodAdvice }) {
  const d = a.draft;
  const [body, setBody] = useState(d?.body ?? "");
  const [err, setErr] = useState<string | null>(null);
  if (!d) return null;
  const dirty = body !== d.body;
  const run = async (f: () => Promise<unknown>) => {
    try {
      setErr(null);
      await f();
      await loadGodToday();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div class="god-draft">
      <small class="dim">{t("godDraftTitle")}</small>
      <div>
        <b>{t("godDraftTo")}</b> {d.to}
      </div>
      <div>
        <b>{t("godDraftSubject")}</b> {d.subject}
      </div>
      <textarea
        class="wz-field god-draft-body"
        aria-label={t("godDraftBody")}
        value={body}
        rows={6}
        onInput={(e) => setBody((e.currentTarget as HTMLTextAreaElement).value)}
      />
      <div class="god-advice-actions">
        <button
          type="button"
          class="ghost"
          disabled={!dirty || !body.trim()}
          onClick={() => void run(() => getApi().updateGodDraft(a.id, body))}
        >
          {t("godDraftSave")}
        </button>
        <button
          type="button"
          class="primary"
          disabled={!body.trim()}
          onClick={() =>
            void (async () => {
              if (dirty) await run(() => getApi().updateGodDraft(a.id, body));
              if (
                await askConfirm(t("godDraftSendAsk", { to: d.to }), {
                  text: d.subject,
                  yes: t("godDraftSend"),
                })
              )
                await run(() => getApi().sendGodDraft(a.id));
            })()
          }
        >
          {t("godDraftSend")}
        </button>
      </div>
      {err && (
        <p class="god-rem-err" role="alert">
          {err}
        </p>
      )}
    </div>
  );
}

/** «Apri la mail»: the mail as it is, plain text (what it says is data written by someone else). */
export function GodMailCard() {
  const m = godMailOpen.value;
  if (!m) return null;
  return (
    <div class="god-advice god-mail">
      <b>{m.subject || t("godMailNoSubject")}</b>
      <small class="dim">
        {m.from} · {m.date}
      </small>
      <div class="god-mail-text">{m.text}</div>
      <button type="button" class="ghost" onClick={() => (godMailOpen.value = null)}>
        {t("godMailClose")}
      </button>
    </div>
  );
}

/** Settings › God › Mail: the one switch (off by default). */
export function GodMailRow() {
  const [m, setM] = useState<GodMailSettings | null>(null);
  useEffect(() => {
    void getApi()
      .godMailSettings()
      .then(setM)
      .catch(() => {});
  }, []);
  if (!m || typeof m.archivePromo !== "boolean") return null;
  return (
    <SwitchRow
      title={t("godMailArchive")}
      help={t("godMailArchiveHelp")}
      on={m.archivePromo}
      onChange={(on) => {
        setM({ archivePromo: on });
        void getApi()
          .setGodMailSettings({ archivePromo: on })
          .catch(() => {});
      }}
    />
  );
}
