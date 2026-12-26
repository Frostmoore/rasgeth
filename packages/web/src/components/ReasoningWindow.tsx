// The reasoning of a conversation in a window of its own (p3.20.6): the address carries
// `#reasoning=<id>[&seq=<n>]`. It shows the whole reasoning, never cut, and follows it live: the
// newest answer's as it streams, the next turn's when one starts; opened from a past answer it
// shows that one until «Follow live».
import { PRODUCT_NAME } from "@redgiant/protocol";
import { useEffect, useRef, useState } from "preact/hooks";
import { embedded } from "../embed.js";
import { t } from "../i18n.js";
import { IconNewWindow } from "../icons.js";
import { renderMarkdown } from "../markdown.js";
import {
  agents,
  getLive,
  openReasoningWindow,
  reasoningOf,
  reasoningRoute,
  refreshConversations,
  sessionRows,
  sessionView,
} from "../state.js";
import { useFollow } from "./follow-hook.js";

/** «Open the reasoning in a window»: on each reasoning block (the page, not inside the app's own view). */
export function ReasoningButton({ sessionId, seq }: { sessionId: string; seq?: number }) {
  if (embedded()) return null;
  return (
    <button
      type="button"
      class="thinking-open"
      title={t("reasoningOpenWindow")}
      aria-label={t("reasoningOpenWindow")}
      onClick={(e) => {
        // Inside a summary: it must not fold or unfold the block.
        e.preventDefault();
        e.stopPropagation();
        openReasoningWindow(sessionId, seq ?? null);
      }}
    >
      <IconNewWindow size={14} />
    </button>
  );
}

/** The window's content: the reasoning of `reasoningRoute`, signed in already. */
export function ReasoningWindow() {
  const route = reasoningRoute;
  const sessionId = route?.sessionId ?? "";
  const [seq, setSeq] = useState<number | null>(route?.seq ?? null);
  const view = sessionView(sessionId);
  const box = useRef<HTMLDivElement>(null);
  useFollow(box, sessionId);
  useEffect(() => {
    if (!sessionId) return;
    const live = getLive();
    live.send({ type: "session.follow", sessionId });
    void refreshConversations().catch(() => {});
    return () => live.send({ type: "session.unfollow", sessionId });
  }, [sessionId]);
  const row = sessionRows.value.find((r) => r.id === sessionId);
  const name = row?.title || agents.value.find((a) => a.id === row?.agentId)?.name || "";
  const title = name ? t("reasoningWindowTitle", { name }) : PRODUCT_NAME;
  useEffect(() => {
    document.title = title;
  }, [title]);
  const v = view.value;
  const text = reasoningOf(v.events, v.thinking, seq);
  return (
    <div class="app app-reasoning">
      <header class="top">
        <span class="brand">
          <span class="name">{title}</span>
        </span>
        <span class="spacer" />
        {seq !== null && (
          <button
            type="button"
            class="thinking-follow"
            data-testid="reasoning-follow-live"
            onClick={() => setSeq(null)}
          >
            {t("reasoningFollowLive")}
          </button>
        )}
      </header>
      <div class="reasoning-body" ref={box} data-testid="reasoning-body">
        {text ? (
          <div
            class="md reasoning-text"
            dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }}
          />
        ) : (
          <div class="dim reasoning-empty">{t("reasoningWindowEmpty")}</div>
        )}
      </div>
    </div>
  );
}
