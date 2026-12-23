// The Team page's order (p3.20.2): the control that chooses «Last use» or «My order», and, with
// «My order», each card's handle (pointer drag with a drop indicator, arrow keys on the handle) and
// its small menu «Move up / Move down». The rules are in `team-order.ts`; the choice lives on the
// server (`teamOrderPref`), so the page and the app show the same order.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Agent, TeamOrderPref } from "../api.js";
import { t } from "../i18n.js";
import { IconGrip, IconMore } from "../icons.js";
import { agents, attempt, saveTeamOrder, sessionRows, teamOrderPref } from "../state.js";
import { dropNear, orderAgents, sessionUse, stepIn } from "../team-order.js";
import { Seg } from "./SettingsKit.js";

/** The whole team in the person's order: what a move works on. */
const wholeOrder = (pref: TeamOrderPref): string[] =>
  orderAgents(agents.value, pref, sessionUse(sessionRows.value)).map((a) => a.id);

/** Chooses the order. The first time «My order» starts from what «Last use» shows now. */
export function chooseOrder(mode: TeamOrderPref["teamOrder"]): void {
  const pref = teamOrderPref.value;
  if (mode === pref.teamOrder) return;
  const manual =
    mode === "mine" && pref.teamManual.length === 0 ? wholeOrder(pref) : pref.teamManual;
  void attempt(() => saveTeamOrder({ teamOrder: mode, teamManual: manual }));
}

export function OrderSeg() {
  const pref = teamOrderPref.value;
  return (
    <Seg
      label={t("teamOrderLabel")}
      value={pref.teamOrder}
      onChange={chooseOrder}
      options={(["recent", "mine"] as const).map((v) => [v, t(`teamOrder_${v}`)] as const)}
    />
  );
}

/** Keeps `order` as the person's own, from now on. */
const keep = (order: string[]) =>
  attempt(() => saveTeamOrder({ teamOrder: "mine", teamManual: order }));

export const moveDrop = (id: string, target: string, after: boolean) =>
  keep(dropNear(wholeOrder(teamOrderPref.value), id, target, after));

export const moveStep = (id: string, group: string[], delta: -1 | 1) =>
  keep(stepIn(wholeOrder(teamOrderPref.value), group, id, delta));

export interface DragState {
  id: string;
  target: { id: string; after: boolean } | null;
}

/** The drag of one card by its handle: where it would land is `drag.target`, drawn by the tiles. */
export function useTileDrag() {
  const [drag, setDrag] = useState<DragState | null>(null);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const start = (e: PointerEvent, agent: Agent, group: string[]) => {
    if (e.button > 0) return;
    e.preventDefault();
    let target: DragState["target"] = null;
    setDrag({ id: agent.id, target });
    const at = (ev: PointerEvent) => {
      const tile = document
        .elementFromPoint?.(ev.clientX, ev.clientY)
        ?.closest<HTMLElement>("[data-agent-id]");
      const id = tile?.dataset.agentId;
      if (!tile || !id || id === agent.id || !group.includes(id)) return null;
      const r = tile.getBoundingClientRect();
      // A tile as wide as its row (a narrow window): above or below; else left or right of it.
      const wide = r.width > (tile.parentElement?.getBoundingClientRect().width ?? 1e9) * 0.8;
      const after = wide ? ev.clientY > r.top + r.height / 2 : ev.clientX > r.left + r.width / 2;
      return { id, after };
    };
    const move = (ev: PointerEvent) => {
      const next = at(ev);
      if (next?.id === target?.id && next?.after === target?.after) return;
      target = next;
      setDrag({ id: agent.id, target });
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("keydown", key);
      stop.current = null;
      setDrag(null);
    };
    const up = () => {
      const drop = target;
      end();
      if (drop) void moveDrop(agent.id, drop.id, drop.after);
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") end();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
    window.addEventListener("keydown", key);
    stop.current = end;
  };
  return { drag, start };
}

/** A card's handle and menu, over its top right corner. */
export function TileMover({
  agent,
  group,
  startDrag,
}: {
  agent: Agent;
  group: string[];
  startDrag: (e: PointerEvent, agent: Agent, group: string[]) => void;
}) {
  const [menu, setMenu] = useState(false);
  const [said, setSaid] = useState("");
  const box = useRef<HTMLSpanElement>(null);
  const i = group.indexOf(agent.id);
  useEffect(() => {
    if (!menu) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setMenu(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", esc);
    };
  }, [menu]);
  const step = (delta: -1 | 1) => {
    const j = i + delta;
    if (j < 0 || j >= group.length) return;
    setSaid(t("teamMovedTo", { name: agent.name, n: String(j + 1), total: String(group.length) }));
    void moveStep(agent.id, group, delta);
  };
  return (
    <span class="tile-mover" ref={box}>
      <button
        type="button"
        class="icon-button tile-grip"
        title={t("teamDragHandle", { name: agent.name })}
        aria-label={t("teamDragHandle", { name: agent.name })}
        onPointerDown={(e) => startDrag(e, agent, group)}
        onKeyDown={(e) => {
          const d =
            e.key === "ArrowUp" || e.key === "ArrowLeft"
              ? -1
              : e.key === "ArrowDown" || e.key === "ArrowRight"
                ? 1
                : 0;
          if (!d) return;
          e.preventDefault();
          step(d);
        }}
      >
        <IconGrip size={16} />
      </button>
      <button
        type="button"
        class="icon-button"
        title={t("teamMoveMenu", { name: agent.name })}
        aria-label={t("teamMoveMenu", { name: agent.name })}
        aria-expanded={menu}
        onClick={() => setMenu(!menu)}
      >
        <IconMore size={16} />
      </button>
      {menu && (
        <span class="tile-menu" role="menu">
          <button
            type="button"
            role="menuitem"
            disabled={i <= 0}
            onClick={() => {
              step(-1);
              setMenu(false);
            }}
          >
            {t("teamMoveUp")}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={i < 0 || i >= group.length - 1}
            onClick={() => {
              step(1);
              setMenu(false);
            }}
          >
            {t("teamMoveDown")}
          </button>
        </span>
      )}
      <span class="sr-only" aria-live="polite">
        {said}
      </span>
    </span>
  );
}
