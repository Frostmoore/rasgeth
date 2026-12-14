// An agent's context menu on the page (right click on its row in the left bar) and the floating
// panel of «Ask the Inspector» (p3.17.2): the project's inspector chat floats over the page, moved
// by its title and resized from its corner, so the conversation behind it stays in view.
import { signal } from "@preact/signals";
import { createPortal } from "preact/compat";
import { useEffect } from "preact/hooks";
import type { Agent } from "../api.js";
import { t } from "../i18n.js";
import { IconClose, IconPlus, IconSearch } from "../icons.js";
import { attempt, newSession, projects } from "../state.js";
import { DailyChat } from "./DailyChat.js";

/** «Ask the Inspector» is for the agents of a project (it opens THAT project's inspector). */
export const canAskInspector = (a: Pick<Agent, "kind" | "projectId">) =>
  !!a.projectId && a.kind !== "inspector";

interface Menu {
  agent: Agent;
  x: number;
  y: number;
}
export const agentMenu = signal<Menu | null>(null);

export interface InspectorFloat {
  projectId: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
export const inspectorFloats = signal<InspectorFloat[]>([]);

/** Opens (or brings to the front) a project's inspector, floating. */
export function askInspector(projectId: string): void {
  const open = inspectorFloats.value.find((f) => f.projectId === projectId);
  if (open) {
    inspectorFloats.value = [...inspectorFloats.value.filter((f) => f !== open), open];
    return;
  }
  const n = inspectorFloats.value.length;
  const w = Math.min(460, Math.max(320, window.innerWidth * 0.34));
  const h = Math.min(640, Math.max(340, window.innerHeight * 0.72));
  inspectorFloats.value = [
    ...inspectorFloats.value,
    {
      projectId,
      x: Math.max(0, window.innerWidth - w - 60 - n * 28),
      y: 80 + n * 28,
      w,
      h,
    },
  ];
}

const closeFloat = (f: InspectorFloat) =>
  (inspectorFloats.value = inspectorFloats.value.filter((x) => x !== f));

/** The `onContextMenu` of an agent's row. */
export const agentContext = (agent: Agent) => (e: MouseEvent) => {
  e.preventDefault();
  agentMenu.value = {
    agent,
    x: Math.min(e.clientX, window.innerWidth - 230),
    y: Math.min(e.clientY, window.innerHeight - 120),
  };
};

function Floating({ f }: { f: InspectorFloat }) {
  const name = projects.value.find((p) => p.id === f.projectId)?.name ?? f.projectId;
  const patch = (p: Partial<InspectorFloat>) =>
    (inspectorFloats.value = inspectorFloats.value.map((x) => (x === f ? { ...x, ...p } : x)));
  const raise = () => {
    const last = inspectorFloats.value.at(-1);
    if (last !== f) inspectorFloats.value = [...inspectorFloats.value.filter((x) => x !== f), f];
  };
  /** Dragging by pointer: `move(dx, dy)` against where the drag began. */
  const drag = (e: PointerEvent, move: (dx: number, dy: number) => Partial<InspectorFloat>) => {
    e.preventDefault();
    const sx = e.clientX;
    const sy = e.clientY;
    let current = f;
    const onMove = (m: PointerEvent) => {
      const next = { ...current, ...move(m.clientX - sx, m.clientY - sy) };
      patch(next);
      // `patch` swaps the object: follow it so the next move patches the new one.
      current = inspectorFloats.value.find((x) => x.projectId === f.projectId) ?? next;
    };
    const up = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", up);
  };
  const start = { ...f };
  return (
    <section
      class="float-inspector"
      data-testid={`float-inspector-${f.projectId}`}
      role="dialog"
      aria-label={`${t("inspector")} · ${name}`}
      style={{ left: `${f.x}px`, top: `${f.y}px`, width: `${f.w}px`, height: `${f.h}px` }}
      onPointerDown={raise}
    >
      <header
        class="float-title"
        onPointerDown={(e) =>
          drag(e, (dx, dy) => ({
            x: Math.max(0, Math.min(window.innerWidth - 120, start.x + dx)),
            y: Math.max(0, Math.min(window.innerHeight - 48, start.y + dy)),
          }))
        }
      >
        <IconSearch size={14} />
        <span class="name">{`${t("inspector")} · ${name}`}</span>
        <button
          type="button"
          class="icon-button"
          title={t("close")}
          aria-label={t("close")}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => closeFloat(f)}
        >
          <IconClose size={14} />
        </button>
      </header>
      <div class="float-body">
        <DailyChat projectId={f.projectId} />
      </div>
      <button
        type="button"
        class="float-resize"
        aria-label={t("resizeWindow")}
        title={t("resizeWindow")}
        onPointerDown={(e) =>
          drag(e, (dx, dy) => ({
            w: Math.max(300, start.w + dx),
            h: Math.max(260, start.h + dy),
          }))
        }
      />
    </section>
  );
}

/** The open context menu and the floating inspectors, over the page. */
export function AgentMenuLayer() {
  const m = agentMenu.value;
  useEffect(() => {
    if (!m) return;
    const away = (e: Event) => {
      if (!(e.target as HTMLElement).closest?.(".agent-menu")) agentMenu.value = null;
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") agentMenu.value = null;
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [m]);
  return createPortal(
    <>
      {m && (
        <div
          class="folder-menu-list agent-menu"
          role="menu"
          data-testid="agent-menu"
          style={{ top: `${m.y}px`, left: `${m.x}px` }}
        >
          <div class="folder-menu-title">{m.agent.name}</div>
          <button
            type="button"
            role="menuitem"
            data-testid="agent-menu-new"
            onClick={() => {
              agentMenu.value = null;
              void attempt(() => newSession(m.agent));
            }}
          >
            <IconPlus size={13} />
            <span>{t("newConversation")}</span>
          </button>
          {canAskInspector(m.agent) && (
            <button
              type="button"
              role="menuitem"
              data-testid="agent-menu-inspector"
              onClick={() => {
                agentMenu.value = null;
                if (m.agent.projectId) askInspector(m.agent.projectId);
              }}
            >
              <IconSearch size={13} />
              <span>{t("askInspectorMenu")}</span>
            </button>
          )}
        </div>
      )}
      {inspectorFloats.value.map((f) => (
        <Floating key={f.projectId} f={f} />
      ))}
    </>,
    document.body,
  );
}
