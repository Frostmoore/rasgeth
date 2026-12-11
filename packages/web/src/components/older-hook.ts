import type { Signal } from "@preact/signals";
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { loadOlder, type SessionView } from "../state.js";

/** How near the top (px) the view asks for the page of older events. */
export const TOP = 64;

/**
 * Loads the older page of a conversation when the person reaches the top of its scroller, or when
 * what is there does not fill it (p3.15.15, history in pages), and keeps the view where it was:
 * the lines that came above push nothing down.
 */
export function useOlder(
  ref: RefObject<HTMLElement | null>,
  sessionId: string,
  view: Signal<SessionView>,
) {
  /** Where the view was when the page was asked for, and the first event it had. */
  const anchor = useRef<{ height: number; top: number; first: number | undefined } | undefined>(
    undefined,
  );
  const ask = () => {
    const el = ref.current;
    const v = view.value;
    if (!el || !v.more || v.loadingOlder || anchor.current) return;
    anchor.current = { height: el.scrollHeight, top: el.scrollTop, first: v.events[0]?.seq };
    void loadOlder(sessionId).finally(() => {
      // Nothing came (the link dropped): let the next scroll ask again.
      if (anchor.current && view.value.events[0]?.seq === anchor.current.first)
        anchor.current = undefined;
    });
  };
  useEffect(() => {
    anchor.current = undefined;
  }, [sessionId]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onScroll = () => {
      if (el.scrollTop <= TOP) ask();
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [ref.current, sessionId]);
  // After every render: the older lines came above, keep the view on what the person was reading;
  // otherwise, a conversation that does not fill the scroller asks for more.
  useLayoutEffect(() => {
    const el = ref.current;
    const a = anchor.current;
    if (!el) return;
    if (a && view.value.events[0]?.seq !== a.first) {
      el.scrollTop = a.top + (el.scrollHeight - a.height);
      anchor.current = undefined;
    }
  });
  useEffect(() => {
    const el = ref.current;
    if (el && view.value.more && !view.value.loadingOlder && el.scrollHeight <= el.clientHeight + 8)
      ask();
  });
}
