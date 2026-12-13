// Settings › Notifications (P.1, 3.16): which kinds of notice reach the person (requests and
// questions, finished tasks, agents' answers, God's advice), the quiet hours (kept on the server,
// which applies them when it queues a notice, and by each device when it shows it), the
// browser's own notifications for this page (the person's permission), and «Send a test
// notification» to every device. The rules are the protocol's `notices.ts`.
import type { NoticeGroup, NoticeSettings } from "@redgiant/protocol";
import { useEffect, useState } from "preact/hooks";
import { t } from "../i18n.js";
import {
  loadNoticeSettings,
  noticeSettings,
  saveNoticeSettings,
  sendTestNotice,
} from "../state.js";
import { Box, Head, Row, Switch, SwitchRow, WzPage } from "./SettingsKit.js";

/** The browser's notifications: when this page is not in view and something needs the person. */
export function BrowserPermission() {
  const supported = typeof Notification !== "undefined";
  const [state, setState] = useState(supported ? Notification.permission : "denied");
  if (!supported) return null;
  return (
    <Row title={t("notifyTitle")} help={t("notifyHint")}>
      {state === "granted" ? (
        <span class="st-on">{t("notifyOn")}</span>
      ) : state === "denied" ? (
        <span class="dim st-small">{t("notifyBlocked")}</span>
      ) : (
        <button
          type="button"
          class="wz-btn small"
          onClick={() => void Notification.requestPermission().then(setState)}
        >
          {t("notifyEnable")}
        </button>
      )}
    </Row>
  );
}

const KINDS: { id: NoticeGroup; title: () => string; help: () => string }[] = [
  { id: "requests", title: () => t("ntRequests"), help: () => t("ntRequestsHint") },
  { id: "tasks", title: () => t("ntTasks"), help: () => t("ntTasksHint") },
  { id: "messages", title: () => t("ntMessages"), help: () => t("ntMessagesHint") },
  { id: "advice", title: () => t("ntAdvice"), help: () => t("ntAdviceHint") },
  { id: "personal", title: () => t("ntPersonal"), help: () => t("ntPersonalHint") },
];

export function NoticesPage() {
  const [test, setTest] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  useEffect(() => {
    void loadNoticeSettings().catch(() => {});
  }, []);
  const s = noticeSettings.value;
  const save = (next: NoticeSettings) => void saveNoticeSettings(next);
  const sendTest = async () => {
    setTest("sending");
    setTest((await sendTestNotice()) ? "sent" : "failed");
  };
  return (
    <WzPage class="nt-page">
      <Head q={t("ntQ")} lead={t("ntLead")} />
      <Box>
        <BrowserPermission />
      </Box>
      {s && (
        <>
          <Box>
            {KINDS.map((k) => (
              <SwitchRow
                key={k.id}
                title={k.title()}
                help={k.help()}
                on={s[k.id]}
                onChange={(on) => save({ ...s, [k.id]: on })}
              />
            ))}
          </Box>
          <Box>
            <Row title={t("ntQuiet")} help={t("ntQuietHint")}>
              <Switch
                on={s.quiet.on}
                label={t("ntQuiet")}
                onChange={(on) => save({ ...s, quiet: { ...s.quiet, on } })}
              />
            </Row>
            {s.quiet.on && (
              <Row title={t("ntQuietHours")}>
                <label class="nt-time">
                  <span>{t("ntFrom")}</span>
                  <input
                    type="time"
                    class="wz-field"
                    value={s.quiet.from}
                    aria-label={t("ntFrom")}
                    onChange={(e) => {
                      const from = (e.target as HTMLInputElement).value;
                      if (from) save({ ...s, quiet: { ...s.quiet, from } });
                    }}
                  />
                </label>
                <label class="nt-time">
                  <span>{t("ntTo")}</span>
                  <input
                    type="time"
                    class="wz-field"
                    value={s.quiet.to}
                    aria-label={t("ntTo")}
                    onChange={(e) => {
                      const to = (e.target as HTMLInputElement).value;
                      if (to) save({ ...s, quiet: { ...s.quiet, to } });
                    }}
                  />
                </label>
              </Row>
            )}
          </Box>
        </>
      )}
      <Box>
        <Row title={t("ntTest")} help={t("ntTestHint")}>
          <button
            type="button"
            class="wz-btn small"
            disabled={test === "sending"}
            onClick={() => void sendTest()}
          >
            {t("ntTestSend")}
          </button>
          {test === "sent" && <span class="st-on">{t("ntTestSent")}</span>}
          {test === "failed" && <span class="dim st-small">{t("ntTestFailed")}</span>}
        </Row>
      </Box>
    </WzPage>
  );
}
