// The agent's wakes waiting in a conversation (2026-12-07): its timers and the commands it watches,
// with one «Stop the wakes» (an explicit event in the log). Nothing shows when none is waiting.
import { useComputed } from "@preact/signals";
import { t } from "../i18n.js";
import { IconStop } from "../icons.js";
import { getLive, sessionView, wakeRows } from "../state.js";

const hm = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function WakeStrip({ sessionId }: { sessionId: string }) {
  const view = sessionView(sessionId);
  const rows = useComputed(() => wakeRows(view.value.events));
  if (rows.value.length === 0) return null;
  return (
    <div class="cmd-strip wake-strip" role="status">
      <div class="cmd-row">
        <span class="cmd-dot running" />
        <span class="dim">{t("wakesWaiting", { n: String(rows.value.length) })}</span>
        <span class="cmd-text">
          {rows.value
            .map((r) =>
              r.kind === "timer"
                ? t("wakeTimerAt", { time: hm(r.dueAt ?? ""), why: r.why ?? "" })
                : t("wakeWatchOn", { id: r.commandId ?? "" }),
            )
            .join(" · ")}
        </span>
        <button
          type="button"
          class="cmd-stop"
          onClick={() => getLive().send({ type: "wakes.cancel", sessionId })}
        >
          <IconStop size={12} /> {t("wakesStop")}
        </button>
      </div>
    </div>
  );
}
