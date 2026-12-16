// Calendars (3.12.3): CalDAV accounts (iCloud, Nextcloud, Fastmail…) the agents may read and write
// to, read-only iCal addresses, and (p3.18.0) Google accounts signed in with the person's own Google
// app, read and write; writing is a request that follows the person's choices. Every secret goes to
// the keychain and never comes back. Squares like the mailboxes', one window to add or change.
import type { CalendarInfo, GoogleCalendarApp } from "@redgiant/protocol";
import { createPortal } from "preact/compat";
import { useEffect, useState } from "preact/hooks";
import { t } from "../i18n.js";
import { IconCalendar, IconPlus } from "../icons.js";
import { attempt, getApi } from "../state.js";
import { explain } from "./Brain.js";
import { Acts, Chips, SwitchRow, Tile } from "./SettingsKit.js";
import { Field, Modal } from "./ui.js";

export function useCalendars(): { calendars: CalendarInfo[]; reload: () => void } {
  const [calendars, setCalendars] = useState<CalendarInfo[]>([]);
  const reload = () =>
    void getApi()
      .calendars()
      .then(
        (r) => setCalendars(r?.calendars ?? []),
        () => setCalendars([]),
      );
  useEffect(reload, []);
  return { calendars, reload };
}

const v = (e: Event) => (e.target as HTMLInputElement).value;

/** What a calendar's square says of it. */
export const calState = (c: CalendarInfo) =>
  t(c.kind === "google" && !c.writable ? "calState_google_ro" : `calState_${c.kind}`);

const GOOGLE_STEPS = [
  "calGoogleStep1",
  "calGoogleStep2",
  "calGoogleStep3",
  "calGoogleStep4",
  "calGoogleStep5",
] as const;

/**
 * Google (p3.18.0): the person's own app first (a guide, the client ID and secret), then «Sign in
 * with Google». A page on the server's own machine comes straight back; otherwise the person pastes
 * the address Google landed on. While waiting, the list is looked at every 2 seconds, 3 minutes at most.
 */
function GoogleCalendar({ agents, onDone }: { agents: boolean; onDone: () => void }) {
  const [app, setApp] = useState<GoogleCalendarApp>();
  const [changing, setChanging] = useState(false);
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [paste, setPaste] = useState<boolean>();
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  useEffect(() => {
    void getApi()
      .googleCalendarApp()
      .then(setApp, () => setApp({ configured: false }));
  }, []);
  // Coming straight back: the new calendars appear in the list.
  useEffect(() => {
    if (paste !== false) return;
    let tries = 0;
    let before: number | undefined;
    const timer = setInterval(() => {
      if (++tries > 90) return clearInterval(timer);
      void getApi()
        .calendars()
        .then(
          (r) => {
            const n = (r?.calendars ?? []).filter((c) => c.kind === "google").length;
            if (before === undefined) before = n;
            else if (n > before) {
              clearInterval(timer);
              onDone();
            }
          },
          () => {},
        );
    }, 2000);
    return () => clearInterval(timer);
  }, [paste]);
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await f();
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  };
  if (!app) return null;
  if (!app.configured || changing)
    return (
      <>
        <p class="wz-lead2">{t("calGoogleLead")}</p>
        <span class="wz-lb">{t("calGoogleSetup")}</span>
        <ol class="ext-guide">
          {GOOGLE_STEPS.map((k) => (
            <li key={k}>{t(k)}</li>
          ))}
        </ol>
        <p>
          <a
            class="wz-link"
            href="https://console.cloud.google.com/apis/credentials"
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("calGoogleOpenConsole")}
          </a>
        </p>
        <Field label={t("calGoogleClientId")}>
          <input
            value={clientId}
            autocomplete="off"
            placeholder="1234-abc.apps.googleusercontent.com"
            onInput={(e) => setClientId(v(e))}
          />
        </Field>
        <Field label={t("calGoogleClientSecret")} help={t("calGoogleSecretHelp")}>
          <input
            type="password"
            autocomplete="off"
            value={clientSecret}
            onInput={(e) => setClientSecret(v(e))}
          />
        </Field>
        {error && <p class="notice error">{error}</p>}
        <Acts>
          <button
            type="button"
            class="wz-btn primary"
            disabled={busy || clientId.trim().length < 10 || clientSecret.trim().length < 8}
            onClick={() =>
              void run(async () => {
                setApp(
                  await getApi().setGoogleCalendarApp({
                    clientId: clientId.trim(),
                    clientSecret: clientSecret.trim(),
                  }),
                );
                setChanging(false);
                setClientSecret("");
              })
            }
          >
            {t("calGoogleSaveApp")}
          </button>
        </Acts>
      </>
    );
  return (
    <>
      <p class="wz-lead2">{t("calGoogleLead")}</p>
      <p class="ui-help">
        {t("calGoogleApp", { id: app.clientId ?? "" })}{" "}
        <button type="button" class="wz-link inl" onClick={() => setChanging(true)}>
          {t("calGoogleChangeApp")}
        </button>
      </p>
      {done ? (
        <p class="notice">{done}</p>
      ) : (
        <>
          <Acts>
            <button
              type="button"
              class={`wz-btn${paste === undefined ? " primary" : ""}`}
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const r = await getApi().startGoogleCalendar({ origin: location.origin, agents });
                  window.open(r.url, "_blank", "noopener");
                  setPaste(r.paste);
                })
              }
            >
              {paste === undefined ? t("calGoogleSignIn") : t("calGoogleAgain")}
            </button>
          </Acts>
          <p class="ui-help">{t("calGoogleUnverified")}</p>
          {paste === false && <p class="ui-help">{t("calGoogleWaiting")}</p>}
          {paste && (
            <>
              <p class="ui-help">{t("calGooglePasteLead")}</p>
              <Field label={t("calGooglePaste")}>
                <input
                  value={address}
                  autocomplete="off"
                  placeholder="http://127.0.0.1:53682/?state=…&code=…"
                  onInput={(e) => setAddress(v(e))}
                />
              </Field>
              <Acts>
                <button
                  type="button"
                  class="wz-btn primary"
                  disabled={busy || !address.includes("code=")}
                  onClick={() =>
                    void run(async () => {
                      const r = await getApi().finishGoogleCalendar(address.trim());
                      setDone(
                        t("calGoogleDone", {
                          account: r.account,
                          n: String(r.added.length + r.renewed),
                        }),
                      );
                      setTimeout(onDone, 1500);
                    })
                  }
                >
                  {t("calGoogleFinish")}
                </button>
              </Acts>
            </>
          )}
        </>
      )}
      {error && <p class="notice error">{error}</p>}
    </>
  );
}

function CalendarEditor({ cal, onClose }: { cal: CalendarInfo | undefined; onClose: () => void }) {
  const [name, setName] = useState(cal?.name ?? "");
  const [kind, setKind] = useState<"google" | "caldav" | "ics">(cal?.kind ?? "google");
  const [url, setUrl] = useState("");
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [agents, setAgents] = useState(cal?.agents === true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      if (cal) await getApi().updateCalendar(cal.id, { name: name.trim(), agents });
      else if (kind !== "google")
        await getApi().addCalendar({
          name: name.trim(),
          kind,
          url: url.trim(),
          ...(kind === "caldav" && { user: user.trim(), password }),
          agents,
        });
      onClose();
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  };
  const ready = cal
    ? true
    : url.trim().length > 8 && (kind === "ics" || (user.trim().length > 0 && password.length > 0));
  return createPortal(
    <div class="wz-look">
      <Modal title={cal ? cal.name : t("calNew")} onClose={onClose}>
        <div class="wz-panel-in cal-editor">
          <p class="wz-lead2">{t("calPurpose")}</p>
          {!cal && (
            <>
              <span class="wz-lb">{t("calKind")}</span>
              <Chips<"google" | "caldav" | "ics">
                options={[
                  { id: "google", label: t("calKind_google") },
                  { id: "caldav", label: t("calKind_caldav") },
                  { id: "ics", label: t("calKind_ics") },
                ]}
                value={[kind]}
                onChange={([k]) => k && setKind(k)}
              />
            </>
          )}
          {!cal && kind === "google" && (
            <>
              <SwitchRow
                title={t("calAgents")}
                help={t("calAgentsHelp")}
                on={agents}
                onChange={setAgents}
              />
              <GoogleCalendar agents={agents} onDone={onClose} />
            </>
          )}
          {(cal || kind !== "google") && (
            <Field label={t("calName")} help={t("calNameHelp")}>
              <input value={name} onInput={(e) => setName(v(e))} />
            </Field>
          )}
          {!cal && kind === "caldav" && (
            <>
              <Field label={t("calUrlCaldav")} help={t("calUrlCaldavHelp")}>
                <input
                  value={url}
                  placeholder="https://caldav.example.com/calendars/me/home/"
                  onInput={(e) => setUrl(v(e))}
                />
              </Field>
              <Field label={t("calUser")}>
                <input value={user} autocomplete="off" onInput={(e) => setUser(v(e))} />
              </Field>
              <Field label={t("calPassword")} help={t("calPasswordHelp")}>
                <input
                  type="password"
                  autocomplete="off"
                  value={password}
                  onInput={(e) => setPassword(v(e))}
                />
              </Field>
            </>
          )}
          {!cal && kind === "ics" && (
            <>
              <Field label={t("calUrlIcs")} help={t("calUrlIcsHelp")}>
                <input
                  value={url}
                  placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
                  onInput={(e) => setUrl(v(e))}
                />
              </Field>
              <p class="ui-help">{t("calGoogleNote")}</p>
            </>
          )}
          {cal && (
            <p class="ui-help">
              {calState(cal)}
              {cal.kind === "google" && cal.user ? ` · ${cal.user}` : ""}
            </p>
          )}
          {(cal || kind !== "google") && (
            <SwitchRow
              title={t("calAgents")}
              help={t("calAgentsHelp")}
              on={agents}
              onChange={setAgents}
            />
          )}
          {error && <p class="notice error">{error}</p>}
          {(cal || kind !== "google") && (
            <Acts>
              {cal && (
                <button
                  type="button"
                  class="wz-btn quiet"
                  onClick={() =>
                    void attempt(() => getApi().removeCalendar(cal.id)).then(() => onClose())
                  }
                >
                  {t("calRemove")}
                </button>
              )}
              <button
                type="button"
                class="wz-btn primary"
                disabled={busy || !ready}
                onClick={() => void save()}
              >
                {busy ? t("calTesting") : cal ? t("save") : t("calSave")}
              </button>
            </Acts>
          )}
        </div>
      </Modal>
    </div>,
    document.body,
  );
}

/** The calendars in Settings > Connections: one square each, and «Add a calendar». */
export function Calendars() {
  const { calendars, reload } = useCalendars();
  const [open, setOpen] = useState<"new" | CalendarInfo | null>(null);
  const closed = () => {
    setOpen(null);
    reload();
  };
  return (
    <>
      <div class="wz-brain aw-make aw-sources">
        {calendars.map((c) => (
          <Tile
            key={c.id}
            on
            icon={<IconCalendar />}
            title={c.name}
            text={c.kind === "google" ? (c.user ?? c.url) : c.url}
            state={calState(c)}
            onClick={() => setOpen(c)}
          />
        ))}
        <Tile
          on={false}
          icon={<IconPlus />}
          title={t("calAdd")}
          text={t("calAddText")}
          onClick={() => setOpen("new")}
        />
      </div>
      {open === "new" && <CalendarEditor cal={undefined} onClose={closed} />}
      {open && typeof open === "object" && <CalendarEditor cal={open} onClose={closed} />}
    </>
  );
}
