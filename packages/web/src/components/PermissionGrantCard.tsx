// An agent asks for something it may not do yet (2026-12-03, `request_permission`): a key, a machine
// or one action, said in words with what and why, and a button to allow it from here. The same
// request reaches the app, the phone's notification and every linked chat; the first answer closes
// the other copies. Without a yes nothing is granted. (A tool goes through `ToolRequestCard`.)
import type { PermissionKind, PermissionRequestInfo } from "@redgiant/protocol";
import { t } from "../i18n.js";
import { IconKey, IconMonitor, IconShield, IconTool } from "../icons.js";
import { getLive } from "../state.js";
import { noEnter, useArmed } from "./armed.js";

const ICONS = {
  credential: IconKey,
  machine: IconMonitor,
  tool: IconTool,
  action: IconShield,
} as const;

export function PermissionGrantCard({ r }: { r: PermissionRequestInfo }) {
  const input = (r.input ?? {}) as { kind?: PermissionKind; name?: string; why?: string };
  const kind: PermissionKind = input.kind && input.kind in ICONS ? input.kind : "action";
  const Icon = ICONS[kind];
  // Off for a moment once in view (3.5.6), like every request's buttons.
  const { ref, armed } = useArmed<HTMLDivElement>(r.requestId);
  const resolve = (decision: "allow" | "deny") =>
    armed &&
    getLive().send({
      type: "permission.resolve",
      requestId: r.requestId,
      decision,
      remember: false,
    });
  return (
    <div class="permission grant-req">
      <div class="row">
        <Icon />
        <strong>{t("grantAsk", { agent: r.agentName })}</strong>
      </div>
      <p>
        <b>{t(`grantKind_${kind}`)}</b>: {input.name ?? ""}
      </p>
      {input.why && <p>{t("grantWhy", { why: input.why })}</p>}
      <div ref={ref} class={armed ? "permission-actions" : "permission-actions arming"}>
        <button
          type="button"
          class="yes"
          disabled={!armed}
          onKeyDown={noEnter}
          onClick={() => resolve("allow")}
        >
          {t("grantAllow")}
        </button>
        <button type="button" class="no" disabled={!armed} onClick={() => resolve("deny")}>
          {t("grantDeny")}
        </button>
      </div>
    </div>
  );
}

/** What God decided, in the conversation (2026-12-03): who got what from whom and why. Read only. */
export function PermissionGrantedCard(p: {
  god: string;
  agent: string;
  permission: PermissionKind;
  name: string;
  why: string;
  revoked: boolean;
}) {
  const kind: PermissionKind = p.permission in ICONS ? p.permission : "action";
  const Icon = ICONS[kind];
  return (
    <div class="permission grant-req done">
      <div class="row">
        <Icon />
        <strong>
          {t(p.revoked ? "grantRevoked" : "grantGranted", { god: p.god, agent: p.agent })}
        </strong>
      </div>
      <p>
        <b>{t(`grantKind_${kind}`)}</b>: {p.name}
      </p>
      {p.why && <p>{t("grantWhy", { why: p.why })}</p>}
    </div>
  );
}
