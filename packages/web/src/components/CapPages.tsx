// «What your agents can do» (2026-12-02): the old Extensions page split into Skills, Connections
// and Generation (the Tools page is `ToolsPage.tsx`). They share one reading of the server and the
// same windows (`CapShell`); every route and every window is the one Extensions had.
import {
  type MagicExtKind,
  MCP_CATALOG,
  MEDIA_KINDS,
  MEDIA_PROVIDERS,
  type MediaKind,
  mediaProvider,
} from "@redgiant/protocol";
import { useEffect, useState } from "preact/hooks";
import type { ProgramInfo, SetupState } from "../api.js";
import { lang, t } from "../i18n.js";
import { IconBook, IconPencil, IconPlus, IconServer, IconSpark, IconUpload } from "../icons.js";
import { attempt, getApi } from "../state.js";
import { CapBig, CapCard, CapChips, CapGrid, CapSearch, CapStrip } from "./CapKit.js";
import {
  AddForm,
  type CapCtx,
  CapShell,
  GodotTile,
  MEDIA_ICON,
  PixeloramaTile,
  ProgramTile,
  proposalItems,
  scopeLabel,
  serviceIcon,
  serviceState,
  who,
} from "./Extensions.js";
import { Calendars } from "./CalendarSettings.js";
import { Mailboxes } from "./EmailSettings.js";
import { MagicCta } from "./MagicCta.js";
import { KindRow } from "./Media.js";
import { Acts, Head, Sub, Switch, Tile } from "./SettingsKit.js";
import { Modal } from "./ui.js";

/** The magic packages being built or installed, of one kind. */
export function MagicList({ ctx, kind }: { ctx: CapCtx; kind: MagicExtKind }) {
  const list = ctx.magic.filter((m) => m.kind === kind && m.status !== "dismissed");
  if (list.length === 0) return null;
  return (
    <>
      <Sub title={t("mxListTitle")} lead={t("mxListLead")} />
      <div class="wz-brain xw-grid mg-list">
        {list.map((m) => (
          <Tile
            key={m.id}
            on={m.status === "ready" || m.status === "done"}
            icon={<IconSpark />}
            title={m.title}
            badge={
              m.status === "ready"
                ? m.canApprove
                  ? t("mxBadgeApprove")
                  : t("mxBadgeMissing")
                : m.status === "done"
                  ? t("mxBadgeInstalled")
                  : undefined
            }
            text={m.request}
            state={t(`mxState_${m.status}` as never)}
            onClick={() => ctx.open({ magicExt: m.id })}
          />
        ))}
      </div>
    </>
  );
}

/** The strip of one kind of proposal, on top of the page that concerns it. */
export function ProposalStrip({ ctx, kind }: { ctx: CapCtx; kind: "skill" | "tool" }) {
  return (
    <CapStrip
      items={proposalItems(ctx, kind)}
      onOpen={(id) => {
        const p = ctx.pending.find((x) => x.id === id);
        if (p) ctx.open({ proposal: p });
      }}
    />
  );
}

// ---------------------------------------------------------------------------------- Skills

function SkillsBody({ ctx }: { ctx: CapCtx }) {
  const inPack = new Map<string, string>();
  for (const p of ctx.packs) for (const n of p.skills) inPack.set(n, t("packDesignTitle"));
  const skills = ctx.installed.filter((x) => x.kind === "skill");
  return (
    <>
      <Head eyebrow={t("capSkills")} q={t("capSkillsQ")} lead={t("capSkillsLead")} />
      <ProposalStrip ctx={ctx} kind="skill" />
      <MagicCta
        title={t("capSkillNewTitle")}
        tile={t("capSkillNewText")}
        onClick={() => ctx.open({ magicNew: "extension" })}
      />
      <MagicList ctx={ctx} kind="extension" />

      {ctx.packs.length > 0 && (
        <>
          <h2 class="cap-h">{t("packsTitle")}</h2>
          <p class="cap-hl">{t("packsLead")}</p>
          <CapGrid>
            {ctx.packs.map((p) => (
              <CapCard
                key={p.id}
                icon={<IconBook size={22} />}
                title={t("packDesignTitle")}
                text={t("packDesignText")}
                lit={p.installed.length === p.skills.length}
                tag={t("packSkillsCount", { n: String(p.skills.length) })}
                status={
                  p.installed.length === 0
                    ? t("capPackNone")
                    : t("capPackState", {
                        n: String(p.installed.length),
                        total: String(p.skills.length),
                      })
                }
                tone={p.installed.length === p.skills.length ? "ok" : "off"}
                onClick={() => ctx.open({ pack: p })}
              />
            ))}
          </CapGrid>
        </>
      )}

      <h2 class="cap-h">{t("capSkillMine")}</h2>
      <p class="cap-hl">{t("capSkillMineLead")}</p>
      {skills.length === 0 && <p class="cap-hl">{t("capSkillNone")}</p>}
      <CapGrid>
        {skills.map((x) => (
          <CapCard
            key={`${x.scope}:${x.name}`}
            icon={<IconBook size={22} />}
            title={x.name}
            text={x.description}
            lit={!ctx.skillsOff.includes(x.name)}
            tag={
              inPack.get(x.name) ??
              (x.scope === "platform" ? undefined : scopeLabel(x.scope.slice(8)))
            }
            status={ctx.skillsOff.includes(x.name) ? t("capSkillOff") : t("capSkillOn")}
            tone={ctx.skillsOff.includes(x.name) ? "off" : "ok"}
            side={
              <Switch
                on={!ctx.skillsOff.includes(x.name)}
                label={`${t("capSkillSwitch")}: ${x.name}`}
                onChange={(on) => ctx.setSkillOff(x.name, on)}
              />
            }
            onClick={() => ctx.open({ installed: x })}
          />
        ))}
      </CapGrid>
      <div class="cap-grid">
        <CapCard
          icon={<IconPencil size={22} />}
          title={t("newSkill")}
          text={t("xwNewSkillText")}
          onClick={() => ctx.open("skill")}
        />
        <CapCard
          icon={<IconUpload size={22} />}
          title={t("skillImport")}
          text={t("xwImportText")}
          onClick={() => ctx.open("import")}
        />
      </div>
    </>
  );
}

export const SkillsPage = () => <CapShell>{(ctx) => <SkillsBody ctx={ctx} />}</CapShell>;

// ----------------------------------------------------------------------------- Connections

type Filter = "all" | "linked" | "online" | "computer" | "mcp";

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Which programs on the computer are linked, to put their cards under the right heading. */
function usePrograms() {
  const [godot, setGodot] = useState<boolean>();
  const [pixel, setPixel] = useState<boolean>();
  const [others, setOthers] = useState<ProgramInfo[]>([]);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const api = getApi();
    void api.godotStatus().then(
      (r) => setGodot(typeof r?.found === "boolean" ? r.found : undefined),
      () => setGodot(undefined),
    );
    void api.pixelStatus().then(
      (r) => setPixel(typeof r?.pixelorama?.found === "boolean" ? r.pixelorama.found : undefined),
      () => setPixel(undefined),
    );
    void api.programs().then(
      (l) => setOthers(Array.isArray(l) ? l : []),
      () => setOthers([]),
    );
  }, [version]);
  return { godot, pixel, others, reload: () => setVersion((v) => v + 1) };
}

function ConnectionsBody({ ctx }: { ctx: CapCtx }) {
  const programs = usePrograms();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [adding, setAdding] = useState<string>();
  const added = new Set(ctx.mcp.map((m) => m.name));
  const words = fold(q).split(/\s+/).filter(Boolean);
  const match = (text: string) => words.every((w) => fold(text).includes(w));
  const stateOf = (name: string) => ctx.status?.find((s) => s.name === name);
  const services = MCP_CATALOG.map((e) => {
    const st = stateOf(e.id);
    const linked = added.has(e.id);
    return { e, st, linked };
  })
    .filter(
      ({ e, linked }) =>
        match(`${e.name} ${e.description[lang.value]} ${e.id}`) &&
        (filter === "all" || filter === "online" || (filter === "linked" && linked)),
    )
    .sort(
      (x, y) => Number(y.linked) - Number(x.linked) || Number(y.e.official) - Number(x.e.official),
    );
  const own = ctx.mcp.filter((m) => !MCP_CATALOG.some((e) => e.id === m.name));
  const showOwn = (name: string, linked = true) =>
    match(name) && (filter === "all" || filter === "mcp" || (filter === "linked" && linked));
  const progShow = (name: string) => (linked: boolean) =>
    match(name) && (filter === "all" || filter === "computer" || (filter === "linked" && linked));
  const adder = MCP_CATALOG.find((e) => e.id === adding);
  return (
    <>
      <Head eyebrow={t("capConnections")} q={t("capConnQ")} lead={t("capConnLead")} />
      <CapStrip
        items={ctx.magic
          .filter((m) => m.kind === "integration" && m.status === "ready")
          .map((m) => ({
            id: m.id,
            line: t("capWaitLine", { who: who(m.agentId), name: m.title }),
          }))}
        onOpen={(id) => ctx.open({ magicExt: id })}
      />
      <MagicCta
        title={t("capConnMagicTitle")}
        tile={t("capConnMagicText")}
        onClick={() => ctx.open({ magicNew: "integration" })}
      />
      <MagicList ctx={ctx} kind="integration" />
      {/* The person's mailboxes and calendars (p3.18.0, before on the Automations page). */}
      <Sub title={t("capMailTitle")} lead={t("capMailLead")} />
      <Mailboxes />
      <Sub title={t("calTitle")} lead={t("calPurpose")} />
      <Calendars />
      <CapSearch q={q} onChange={setQ} placeholder={t("capConnSearch")} />
      <CapChips
        label={t("capConnections")}
        value={filter}
        onChange={setFilter}
        options={[
          ["all", t("capFilterAll")],
          ["linked", t("capFilterLinked")],
          ["online", t("capFilterOnline")],
          ["computer", t("capFilterComputer")],
          ["mcp", t("capFilterMcp")],
        ]}
      />
      {(() => {
        const progs = (linked: boolean) => (
          <>
            {programs.godot === linked && (
              <GodotTile show={progShow("Godot")} onInstalled={programs.reload} />
            )}
            {programs.pixel === linked && (
              <PixeloramaTile show={progShow("Pixelorama")} onInstalled={programs.reload} />
            )}
            {programs.others
              .filter((p) => p.found === linked)
              .map((p) => (
                <ProgramTile
                  key={p.id}
                  info={p}
                  show={progShow(p.name)}
                  onInstalled={programs.reload}
                />
              ))}
          </>
        );
        const card = ({ e, st, linked }: (typeof services)[number]) => (
          <CapCard
            key={e.id}
            icon={serviceIcon(e)}
            title={e.name}
            text={e.description[lang.value]}
            lit={linked}
            tag={e.official ? t("extOfficial") : undefined}
            status={
              linked
                ? st
                  ? st.state === "connected"
                    ? t("capLinkedTools", { n: String(st.tools) })
                    : serviceState(st)
                  : t("capLinkedNoCount")
                : e.auth.type === "none"
                  ? t("capToLink")
                  : e.auth.type === "oauth"
                    ? t("capNeedsSignIn")
                    : t("capNeedsKey")
            }
            tone={linked ? (st?.state === "connected" || !st ? "ok" : "err") : "off"}
            onClick={() => (linked ? ctx.open({ server: e.id }) : setAdding(e.id))}
          />
        );
        return (
          <>
            <h2 class="cap-h">{t("capFilterLinked")}</h2>
            <CapGrid>
              {progs(true)}
              {services.filter((x) => x.linked).map(card)}
              {own
                .filter((m) => showOwn(m.name))
                .map((m) => (
                  <CapCard
                    key={m.name}
                    icon={<IconServer size={22} />}
                    title={m.name}
                    text={scopeLabel(m.project_id)}
                    lit
                    tag={t("capFilterMcp")}
                    status={serviceState(stateOf(m.name))}
                    tone={stateOf(m.name)?.state === "connected" ? "ok" : "err"}
                    onClick={() => ctx.open({ server: m.name })}
                  />
                ))}
            </CapGrid>
            {filter !== "linked" && filter !== "mcp" && (
              <>
                <h2 class="cap-h">{t("capToLink")}</h2>
                <CapGrid>
                  {progs(false)}
                  {services.filter((x) => !x.linked).map(card)}
                </CapGrid>
              </>
            )}
          </>
        );
      })()}

      <h2 class="cap-h">{t("capMcpTitle")}</h2>
      <p class="cap-hl">{t("capMcpLead")}</p>
      {ctx.mcp.length === 0 && <p class="cap-hl">{t("capNothing")}</p>}
      <CapGrid>
        {ctx.mcp.map((m) => {
          const st = stateOf(m.name);
          return (
            <CapCard
              key={m.name}
              icon={<IconServer size={22} />}
              title={m.name}
              text={
                m.transport.type === "http"
                  ? m.transport.url
                  : [m.transport.command, ...(m.transport.args ?? [])].join(" ")
              }
              lit={st?.state === "connected"}
              status={st?.state === "connected" ? t("capMcpOn") : st ? serviceState(st) : undefined}
              tone={st?.state === "connected" ? "ok" : "err"}
              onClick={() => ctx.open({ server: m.name })}
            />
          );
        })}
        <CapCard
          icon={<IconPlus size={22} />}
          title={t("capMcpAdd")}
          text={t("xwServerText")}
          onClick={() => ctx.open("server-add")}
        />
      </CapGrid>
      <p class="cap-credit">{t("capGodotCredit")}</p>
      {adder && (
        <Modal title={adder.name} onClose={() => setAdding(undefined)}>
          <div class="wz-panel-in">
            <p class="wz-lead2">{adder.description[lang.value]}</p>
            <AddForm
              entry={adder}
              onCancel={() => setAdding(undefined)}
              onDone={(signingIn) => {
                setAdding(undefined);
                ctx.reload(signingIn);
              }}
            />
          </div>
        </Modal>
      )}
    </>
  );
}

export const ConnectionsPage = () => <CapShell>{(ctx) => <ConnectionsBody ctx={ctx} />}</CapShell>;

// ----------------------------------------------------------------------------- Generation

function GenerationBody() {
  const [s, setS] = useState<SetupState | null>(null);
  const [open, setOpen] = useState<MediaKind>();
  const load = () =>
    void getApi()
      .setup()
      .then(setS, () => {});
  useEffect(load, []);
  return (
    <>
      <Head eyebrow={t("capGeneration")} q={t("capGenQ")} lead={t("capGenLead")} />
      {s && (
        <>
          <div class="cap-big-grid">
            {MEDIA_KINDS.filter((k) => MEDIA_PROVIDERS.some((p) => p.models[k]?.length)).map(
              (k) => {
                const saved = s.config.media?.[k];
                const ready = !!saved && (s.secretsSet.media?.includes(saved.provider) ?? false);
                const p = saved ? mediaProvider(saved.provider) : undefined;
                const model = saved
                  ? (p?.models[k]?.find((m) => m.id === saved.model)?.label ?? saved.model)
                  : undefined;
                return (
                  <CapBig
                    key={k}
                    icon={MEDIA_ICON[k]()}
                    title={t(`media_${k}`)}
                    text={t(`media_${k}_help`)}
                    engine={
                      !saved
                        ? t("capGenNone")
                        : ready
                          ? `${p?.name ?? saved.provider} · ${model}`
                          : t("mediaNeedsKey")
                    }
                    tone={ready ? "ok" : saved ? "wait" : "off"}
                    lit={ready}
                    onClick={() => setOpen(k)}
                  />
                );
              },
            )}
          </div>
          <div class="cap-card">
            <span class="cap-ct">
              <b>{t("mediaNativeTitle")}</b>
              <span class="cap-p">{t("mediaNativeHelp")}</span>
            </span>
            <div class="cap-side">
              <Switch
                on={s.config.mediaNative !== false}
                label={t("mediaNativeTitle")}
                onChange={(on) => void attempt(() => getApi().setupMediaNative(on)).then(load)}
              />
            </div>
          </div>
          <p class="cap-hl">{t("capGenHint")}</p>
          {open && (
            <Modal title={t(`media_${open}`)} onClose={() => setOpen(undefined)}>
              <div class="wz-panel-in xw-media">
                <KindRow kind={open} s={s} onChange={load} />
              </div>
              <Acts>
                <button type="button" class="wz-btn primary" onClick={() => setOpen(undefined)}>
                  {t("wzDoneBtn")}
                </button>
              </Acts>
            </Modal>
          )}
        </>
      )}
    </>
  );
}

export const GenerationPage = () => <CapShell>{() => <GenerationBody />}</CapShell>;
