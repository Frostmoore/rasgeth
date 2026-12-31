// Extensions in plain words (G24.9), drawn as the wizard (2026-11-06): the magic integration and
// extension right under the question (God writes them; 3.7.2 dropped the old free «Ask God» field
// they replaced); what waits for the person (the agents' proposals, tested in a
// throwaway sandbox), the services connected, the generation of pictures, video and sound, the
// catalog, the skills and tools installed and the hand-made ones, all as the wizard's squares
// that open a window (a sheet from below on phones).

import { signal } from "@preact/signals";
import {
  catalogConfig,
  type Guide,
  type Job,
  type MagicExtension,
  MCP_CATALOG,
  type McpCatalogEntry,
  type McpCategory,
  type MediaKind,
} from "@redgiant/protocol";
import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import {
  ApiError,
  type GodotStatus,
  type Installed,
  type McpEntry,
  type McpStatus,
  type PixelStatus,
  type ProgramInfo,
  type Proposal,
  type SkillPackState,
  type SkillVersion,
} from "../api.js";
import { brandOr } from "../brands.js";
import { lang, t } from "../i18n.js";
import {
  IconBell,
  IconBoard,
  IconBook,
  IconCanvas,
  IconClose,
  IconCompass,
  IconCopy,
  IconCpu,
  IconCube,
  IconDownload,
  IconFile,
  IconFilm,
  IconImage,
  IconLayers,
  IconMic,
  IconMonitor,
  IconPencil,
  IconPlay,
  IconShield,
  IconSpark,
  IconTerminal,
  IconTool,
  IconUpload,
} from "../icons.js";
import { LicensedLogo } from "../logo-art.js";
import { renderMarkdown } from "../markdown.js";
import { agents, attempt, automationsVersion, getApi, openCanvas, projects } from "../state.js";
import { explain } from "./Brain.js";
import { CapCard } from "./CapKit.js";
import { askConfirm } from "./dialogs.js";
import { MagicExtChat, MagicExtStart } from "./MagicExtension.js";
import { DiffView } from "./PromptRefiner.js";
import { Acts, Facts, Seg, Sub, SwitchRow, Tile, WzPage } from "./SettingsKit.js";
import { DropChoice, type DropOption, Field, JobView, Modal, useJob } from "./ui.js";

export const scopeLabel = (projectId: string | null) =>
  projectId
    ? (projects.value.find((p) => p.id === projectId)?.name ?? projectId)
    : t("scopePlatform");
export const who = (id: string) =>
  id === "human" ? t("you") : (agents.value.find((a) => a.id === id)?.name ?? id);
const value = (e: Event) => (e.target as HTMLInputElement).value;

/** Where something works: a first choice (everywhere), then the projects. */
function ScopeChoice({
  label,
  value: v,
  onChange,
  first,
  val,
  name,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  first: DropOption<string>;
  val: (id: string) => string;
  name: (name: string) => string;
}) {
  return (
    <DropChoice
      class="field"
      label={label}
      value={v}
      options={[first, ...projects.value.map((p) => ({ id: val(p.id), label: name(p.name) }))]}
      onChange={onChange}
    />
  );
}

/** An agent's proposal, read in full: what it does, its files, how its tests went. */
export function ProposalView({
  p,
  onDone,
  onClose,
}: {
  p: Proposal;
  onDone: () => void;
  onClose: () => void;
}) {
  const decide = (d: "approve" | "reject") =>
    void attempt(() => getApi().decideExtension(p.id, d)).then(() => {
      onDone();
      onClose();
    });
  const description = p.input.spec?.description ?? p.input.description ?? "";
  // 3.9.7: a new version is decided on its line; the whole comparison on request.
  const [comparing, setComparing] = useState(false);
  // G36.8: an agent's skill that changes an installed one, its scripts, why it came.
  const update = p.kind === "skill" && Boolean(p.previous);
  const scripts =
    p.kind === "skill"
      ? Object.entries(p.input.files ?? {})
          .filter(
            ([f, c]) =>
              /\.(sh|bash|zsh|ps1|bat|cmd|py|js|mjs|cjs|ts|rb|pl|php)$/i.test(f) ||
              c.startsWith("#!"),
          )
          .map(([f]) => f)
      : [];
  const kept = (p.previous?.files ?? []).filter((f) => !(f in (p.input.files ?? {})));
  return (
    <Modal wide title={p.name} onClose={onClose}>
      <div class="wz-panel-in xw-prop">
        <Facts
          rows={[
            [
              t("xwKind"),
              update ? t("xwUpdates") : t(p.kind === "tool" ? "extKindTool" : "extKindSkill"),
            ],
            [t("scope"), scopeLabel(p.projectId)],
            [t("xwAuthor"), who(p.author)],
          ]}
        />
        {description && <p class="wz-lead2">{description}</p>}
        {/* A new version says why in its line (3.9.7): the summary card is for new skills. */}
        {p.input.summary && !(update && p.updateLine) && (
          <div class="wz-card wz-left xw-summary">
            <b>{t("xwSummary")}</b>
            <p>{p.input.summary}</p>
          </div>
        )}
        {scripts.length > 0 && p.status === "pending" && p.author !== "human" && (
          <p class="notice warn">{t("xwScripts", { files: scripts.join(", ") })}</p>
        )}
        {update && p.updateLine && (
          <div class="wz-card wz-left sv-line" data-testid="update-line">
            <b>{t("svLineTitle")}</b>
            <p>{p.updateLine}</p>
          </div>
        )}
        {update && p.previous && p.proposedSkillMd !== undefined && (
          <div class="sv-changes" data-testid="proposal-diff">
            <button
              type="button"
              class="wz-btn quiet"
              data-testid="proposal-compare"
              aria-expanded={comparing}
              onClick={() => setComparing(!comparing)}
            >
              {comparing ? t("svHideCompare") : t("svCompareFull")}
            </button>
            {comparing && <DiffView before={p.previous.skillMd} after={p.proposedSkillMd} />}
            {p.status === "pending" && <p class="ui-help">{t("svNextSession")}</p>}
          </div>
        )}
        {update && p.previous && (
          <div class="xw-compare">
            <details class="xw-file">
              <summary>{t("xwPrevious")}</summary>
              <pre>{p.previous.skillMd}</pre>
            </details>
            {kept.length > 0 && (
              <p class="ui-help">{t("xwKeptFiles", { files: kept.join(", ") })}</p>
            )}
          </div>
        )}
        {p.input.spec && <code class="xw-cmd">{p.input.spec.command}</code>}
        {p.input.body && (
          <div
            class="md xw-body"
            dangerouslySetInnerHTML={{ __html: renderMarkdown(p.input.body) }}
          />
        )}
        {Object.entries(p.input.files ?? {}).map(([path, content]) => (
          <details key={path} class="xw-file">
            <summary>
              <code>{path}</code>
            </summary>
            <pre>{content}</pre>
          </details>
        ))}
        {p.report.length > 0 && <h4>{t("xwTests")}</h4>}
        <div class="xw-report">
          {p.report.map((r) => (
            <p key={r.name} class={`notice ${r.passed ? "ok" : "error"}`}>
              {!r.passed && <IconClose size={14} />} {r.name}: {r.detail.split("\n")[0]}
            </p>
          ))}
        </div>
      </div>
      <Acts>
        {p.status === "pending" ? (
          <>
            <button type="button" class="wz-btn quiet xw-danger" onClick={() => decide("reject")}>
              {t("reject")}
            </button>
            <button type="button" class="wz-btn primary" onClick={() => decide("approve")}>
              {t("approve")}
            </button>
          </>
        ) : (
          <button type="button" class="wz-btn primary" onClick={onClose}>
            {t("wzDoneBtn")}
          </button>
        )}
      </Acts>
    </Modal>
  );
}

/** The server whose loopback sign-in waits for the pasted address (3.20.10). */
export const pasteFor = signal<string | undefined>(undefined);

/**
 * The step after a loopback sign-in: the browser lands on a page that does not load, the person
 * copies its address and pastes it here; the server checks it against the sign-in it started.
 */
export function PasteBack({
  name,
  onDone,
  onClose,
}: {
  name: string;
  onDone: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [tools, setTools] = useState<number>();
  const finish = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const r = await getApi().mcpFinish(name, text.trim());
      setTools(r.tools);
      onDone();
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={t("extPasteTitle")} onClose={onClose}>
      <form class="xw-form" onSubmit={(e) => void finish(e)}>
        <p class="wz-lead2">{t("extPasteLead")}</p>
        <Field label={t("extPasteField")}>
          <input
            class="wz-field mono"
            required
            autocomplete="off"
            spellcheck={false}
            value={text}
            onInput={(e) => setText(value(e))}
          />
        </Field>
        {error && <p class="notice warn">{error}</p>}
        {tools !== undefined && <p class="ui-help">{t("extPasteDone", { n: String(tools) })}</p>}
        <div class="wz-acts">
          <button type="button" class="wz-btn quiet" onClick={onClose}>
            {t("cancel")}
          </button>
          <button type="submit" class="wz-btn primary" disabled={busy || !text.trim()}>
            {t("extPasteBtn")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Opens the service's sign-in page in a new tab. The tab is opened before asking the server,
 * while the click still counts, or the browser would block it.
 */
export async function signIn(name: string): Promise<boolean> {
  const tab = window.open("", "_blank");
  try {
    const r = await getApi().mcpLogin(name, location.origin);
    if ("authorizeUrl" in r) {
      // A service that accepts only localhost: the person will paste the address back.
      if (r.manual) pasteFor.value = name;
      if (tab) tab.location.href = r.authorizeUrl;
      else location.href = r.authorizeUrl;
      return false;
    }
    tab?.close();
    return true;
  } catch (err) {
    tab?.close();
    throw err;
  }
}

/** What the window says about signing in. */
export const authLabel = (type: McpCatalogEntry["auth"]["type"]) =>
  type === "app"
    ? "extAuth_app"
    : type === "oauth"
      ? "extAuth_oauth"
      : type === "none"
        ? "extAuth_none"
        : "extAuth_header";

/** A guide in steps, with RedGiant's return address ready to copy where it is needed. */
function GuideSteps({ guide }: { guide: Guide }) {
  const redirect = `${location.origin}/api/extensions/oauth/callback`;
  const [copied, setCopied] = useState(false);
  return (
    <ol class="ext-guide">
      {guide[lang.value].map((step) => {
        const [before, after] = step.split("{redirect}");
        return (
          <li key={step}>
            {before}
            {after !== undefined && (
              <>
                <code class="ext-redirect">{redirect}</code>{" "}
                <button
                  type="button"
                  class="wz-link inl"
                  onClick={() =>
                    void navigator.clipboard?.writeText(redirect).then(() => setCopied(true))
                  }
                >
                  <IconCopy size={11} /> {copied ? t("copied") : t("copy")}
                </button>
                {after}
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** Adding one entry: where it works and what it needs from the person (a key, their app…). */
export function AddForm({
  entry,
  onDone,
  onCancel,
}: {
  entry: McpCatalogEntry;
  onDone: (signingIn: boolean) => void;
  onCancel: () => void;
}) {
  const [scope, setScope] = useState("");
  const [key, setKey] = useState("");
  const [url, setUrl] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const a = entry.auth;
  const needsKey = a.type === "header" || a.type === "env";
  const signsIn = a.type === "oauth" || a.type === "app";
  const ready =
    (!needsKey || key.trim() !== "") &&
    (!entry.userUrl || url.trim() !== "") &&
    (a.type !== "app" || (clientId.trim() !== "" && (!a.secret || clientSecret.trim() !== ""))) &&
    (a.type !== "fields" || a.fields.every((f) => f.optional || (fields[f.env] ?? "").trim()));
  const add = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await getApi().setMcp({
        name: entry.id,
        projectId: scope || null,
        ...catalogConfig(entry, {
          key,
          url,
          fields,
          app: { clientId, ...(clientSecret.trim() && { clientSecret }) },
        }),
      });
      onDone(signsIn && !(await signIn(entry.id)));
    } catch (err) {
      setError(explain(err));
    } finally {
      setBusy(false);
    }
  };
  const guide = "guide" in a ? a.guide : undefined;
  return (
    <form class="xw-form" onSubmit={(e) => void add(e)}>
      {entry.note && <p class="notice warn">{entry.note[lang.value]}</p>}
      {entry.unverified && <p class="ui-help">{t("extUnverified")}</p>}
      {guide && (
        <details class="ext-guide-box" open={a.type === "app" || a.type === "fields"}>
          <summary>
            {t(a.type === "app" ? "extAppGuide" : "extGuide", { name: entry.name })}
          </summary>
          <GuideSteps guide={guide} />
          {a.type === "app" && (
            <a class="wz-link inl" href={a.consoleUrl} target="_blank" rel="noreferrer">
              {t("extAppConsole", { name: entry.name })}
            </a>
          )}
        </details>
      )}
      <Field label={t("extWhere")} help={t("extWhereHelp")}>
        <ScopeChoice
          label={t("extWhere")}
          value={scope}
          onChange={setScope}
          first={{ id: "", label: t("extEverywhere") }}
          val={(id) => id}
          name={(name) => t("extOnlyProject", { name })}
        />
      </Field>
      {entry.userUrl && (
        <Field label={t("extServerUrl", { name: entry.name })} help={t("extServerUrlHelp")}>
          <input
            class="wz-field"
            type="url"
            placeholder={entry.userUrl.example}
            value={url}
            onInput={(e) => setUrl(value(e))}
          />
        </Field>
      )}
      {a.type === "app" && (
        <>
          <Field label={t("extClientId")}>
            <input
              class="wz-field"
              autocomplete="off"
              value={clientId}
              onInput={(e) => setClientId(value(e))}
            />
          </Field>
          <Field
            label={a.secret ? t("extClientSecret") : t("extClientSecretOptional")}
            help={t("extKeyHelp")}
          >
            <input
              class="wz-field mono"
              type="password"
              autocomplete="off"
              value={clientSecret}
              onInput={(e) => setClientSecret(value(e))}
            />
          </Field>
        </>
      )}
      {a.type === "fields" &&
        a.fields.map((f) => (
          <Field key={f.env} label={f.label[lang.value]}>
            <input
              class="wz-field"
              type={(f.secret ? "password" : "text") as "text"}
              autocomplete="off"
              placeholder={f.example ?? ""}
              value={fields[f.env] ?? ""}
              onInput={(e) => setFields({ ...fields, [f.env]: value(e) })}
            />
          </Field>
        ))}
      {needsKey && (
        <>
          <Field label={t("extKey", { name: entry.name })} help={t("extKeyHelp")}>
            <input
              class="wz-field mono"
              type="password"
              autocomplete="off"
              placeholder={a.keyExample ?? ""}
              value={key}
              onInput={(e) => setKey(value(e))}
            />
          </Field>
          <a class="wz-link inl" href={a.keyUrl} target="_blank" rel="noreferrer">
            {t("extKeyWhere", { name: entry.name })}
          </a>
        </>
      )}
      {signsIn && <p class="ui-help">{t("extOauthHelp", { name: entry.name })}</p>}
      {error && <p class="notice error">{error}</p>}
      <Acts>
        <button type="button" class="wz-btn quiet" onClick={onCancel}>
          {t("cancel")}
        </button>
        <button type="submit" class="wz-btn primary" disabled={busy || !ready}>
          {signsIn ? t("extAddAndConnect") : t("extAdd")}
        </button>
      </Acts>
    </form>
  );
}

/** Drawn icons by kind of service, for services without a logo of their own (brands.tsx). */
const CATEGORY_ICON = {
  code: IconTerminal,
  docs: IconFile,
  web: IconCompass,
  data: IconLayers,
  work: IconBoard,
  design: IconPencil,
  cloud: IconCpu,
  home: IconMonitor,
} as const;
const catIcon = (c: McpCategory) => {
  const Icon = CATEGORY_ICON[c];
  return <Icon />;
};
/** A catalog service's own logo (2026-11-07), or its kind's drawn icon. */
export const serviceIcon = (e: { id: string; category: McpCategory }) =>
  brandOr(e.id, catIcon(e.category), 26);

/** A service's state in words, for its square and its window. */
export function serviceState(s: McpStatus | undefined): string {
  if (!s) return t("extChecking");
  if (s.state === "connected") return t("extWorks", { n: String(s.tools) });
  if (s.state === "login") return t("extNeedsLogin");
  return t("extBroken");
}

/** A server added: its address and state, with «Sign in» and «Remove». */
export function ServerWindow({
  name,
  mcp,
  status,
  onClose,
  onChange,
}: {
  name: string;
  mcp: McpEntry[];
  status: McpStatus[] | undefined;
  onClose: () => void;
  onChange: (signingIn?: boolean) => void;
}) {
  const [error, setError] = useState<string>();
  const m = mcp.find((x) => x.name === name);
  if (!m) return null;
  const s = status?.find((x) => x.name === name);
  const entry = MCP_CATALOG.find((e) => e.id === name);
  const connect = async () => {
    setError(undefined);
    try {
      onChange(!(await signIn(m.name)));
    } catch (err) {
      setError(explain(err));
    }
  };
  return (
    <Modal title={entry?.name ?? m.name} onClose={onClose}>
      <div class="wz-panel-in">
        <Facts
          rows={[
            [t("scope"), scopeLabel(m.project_id)],
            [t("xwState"), serviceState(s)],
            [
              t("xwAddress"),
              <code key="a">
                {m.transport.type === "http"
                  ? m.transport.url
                  : [m.transport.command, ...(m.transport.args ?? [])].join(" ")}
              </code>,
            ],
          ]}
        />
        {s?.state === "error" && s.error && <p class="notice error">{s.error}</p>}
        {s?.state === "error" && <p class="ui-help">{t("extBrokenHelp")}</p>}
        {error && <p class="notice error">{error}</p>}
      </div>
      <Acts>
        <button
          type="button"
          class="wz-btn quiet xw-danger"
          onClick={() =>
            void attempt(() => getApi().removeMcp(m.name)).then(() => {
              onClose();
              onChange();
            })
          }
        >
          {t("remove")}
        </button>
        {s?.state === "login" ? (
          <button type="button" class="wz-btn primary" onClick={() => void connect()}>
            {t("extConnect")}
          </button>
        ) : (
          <button type="button" class="wz-btn primary" onClick={onClose}>
            {t("wzDoneBtn")}
          </button>
        )}
      </Acts>
    </Modal>
  );
}

export const MEDIA_ICON: Record<MediaKind, () => JSX.Element> = {
  image: () => <IconCanvas />,
  video: () => <IconPlay />,
  speech: () => <IconMic />,
  music: () => <IconSpark />,
  sound: () => <IconBell />,
  model: () => <IconCube />,
};

/**
 * Godot, the game engine (3.15.0, G41.10): what it is, whether it is on this computer and its
 * download with a bar. Its export templates (1.3 GB) come only at the first export, after a yes.
 */
/** «1.3 GB» as Italians write it («1,3 GB»). */
const num = (size: string) => (lang.value === "it" ? size.replace(".", ",") : size);

/** The engine's own name (a name, not a word). */
const ENGINE = "Godot";

/** What a program on the computer's card shows and does (Godot, Pixelorama). */
function ProgramCard({
  testid,
  icon,
  title,
  text,
  found,
  version,
  size,
  canDownload,
  job,
  running,
  onInstall,
  onOpen,
}: {
  testid: string;
  icon: JSX.Element;
  title: string;
  text: string;
  found: boolean;
  version: string;
  size: string;
  canDownload: boolean;
  job: Job | undefined;
  running: boolean;
  onInstall: () => void;
  onOpen: () => void;
}) {
  return (
    <CapCard
      testid={testid}
      icon={icon}
      title={title}
      text={text}
      lit={found}
      tag={t("capFilterComputer")}
      status={
        found
          ? version
            ? t("capLinkedProgram", { version })
            : t("capLinkedPlain")
          : running
            ? t("capDownloading")
            : canDownload
              ? undefined
              : t("capNotAvailable")
      }
      tone={found ? "ok" : "off"}
      onClick={onOpen}
    >
      {!found && canDownload && !running && (
        <button type="button" class="wz-btn primary cap-act" onClick={onInstall}>
          <IconDownload size={14} /> {t("capDownloadLink", { size: num(size) })}
        </button>
      )}
      {job && job.state !== "done" && <JobView job={job} cancellable />}
    </CapCard>
  );
}

export function GodotTile({
  show,
  onInstalled,
}: {
  show?: (linked: boolean) => boolean;
  onInstalled?: () => void;
}) {
  const [s, setS] = useState<GodotStatus>();
  const [open, setOpen] = useState(false);
  const [jobId, setJobId] = useState<string>();
  const [error, setError] = useState<string>();
  const load = () =>
    void getApi()
      .godotStatus()
      .then(setS, () => {});
  useEffect(load, []);
  const job = useJob(jobId);
  useEffect(() => {
    if (job?.state !== "done") return;
    load();
    onInstalled?.();
  }, [job?.state]);
  if (!s) return null;
  const running = job?.state === "running";
  const install = async () => {
    setError(undefined);
    try {
      setJobId((await getApi().godotInstall()).id);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (show && !show(s.found)) return null;
  return (
    <>
      <ProgramCard
        testid="godot-tile"
        icon={<LicensedLogo id="godot" size={26} />}
        title={ENGINE}
        text={t("capProgramGodot")}
        found={s.found}
        version={s.version ?? s.wanted}
        size={s.size}
        canDownload={s.canDownload}
        job={job}
        running={running}
        onInstall={() => void install()}
        onOpen={() => setOpen(true)}
      />
      {open && (
        <Modal title={t("godotTitle")} onClose={() => setOpen(false)}>
          <div class="wz-panel-in">
            <p class="dim">{t("godotHelp", { templates: num(s.templatesSize) })}</p>
            <p>{t("godotVersionUsed", { version: s.version ?? s.wanted })}</p>
            <p class="dim">
              {s.templates
                ? t("godotTemplatesOk")
                : t("godotTemplatesNo", { size: num(s.templatesSize) })}
            </p>
            {!s.canDownload && !s.found && <p class="notice error">{t("godotCannot")}</p>}
            {job && job.state !== "done" && <JobView job={job} cancellable />}
            {error && <p class="notice error">{error}</p>}
          </div>
          <Acts>
            {!s.found && s.canDownload && (
              <button
                type="button"
                class="wz-btn primary"
                disabled={running}
                onClick={() => void install()}
              >
                <IconDownload size={14} />{" "}
                {running ? t("godotInstalling") : t("godotInstall", { size: s.size })}
              </button>
            )}
            <button type="button" class="wz-btn" onClick={() => setOpen(false)}>
              {t("wzDoneBtn")}
            </button>
          </Acts>
        </Modal>
      )}
    </>
  );
}

/**
 * Pixelorama, the pixel art editor (3.15.0, G41.11): whether it is on this computer and its download
 * with a bar. Aseprite is only found (never downloaded: it is paid software).
 */
/** The editor's own name (a name, not a word). */
const PIXEL_APP = "Pixelorama";

export function PixeloramaTile({
  show,
  onInstalled,
}: {
  show?: (linked: boolean) => boolean;
  onInstalled?: () => void;
}) {
  const [s, setS] = useState<PixelStatus>();
  const [open, setOpen] = useState(false);
  const [jobId, setJobId] = useState<string>();
  const [error, setError] = useState<string>();
  const load = () =>
    void getApi()
      .pixelStatus()
      .then(setS, () => {});
  useEffect(load, []);
  const job = useJob(jobId);
  useEffect(() => {
    if (job?.state !== "done") return;
    load();
    onInstalled?.();
  }, [job?.state]);
  if (!s?.pixelorama) return null;
  const p = s.pixelorama;
  const running = job?.state === "running";
  const install = async () => {
    setError(undefined);
    try {
      setJobId((await getApi().pixelInstall()).id);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (show && !show(p.found)) return null;
  return (
    <>
      <ProgramCard
        testid="pixelorama-tile"
        icon={<IconImage />}
        title={PIXEL_APP}
        text={t("capProgramPixel")}
        found={p.found}
        version={p.version ?? p.wanted}
        size={p.size}
        canDownload={p.canDownload}
        job={job}
        running={running}
        onInstall={() => void install()}
        onOpen={() => setOpen(true)}
      />
      {open && (
        <Modal title={t("pixelTitle")} onClose={() => setOpen(false)}>
          <div class="wz-panel-in">
            <p class="dim">{t("pixelHelpExt")}</p>
            <p>{t("godotVersionUsed", { version: p.version ?? p.wanted })}</p>
            <p class="dim">{s.aseprite ? t("pixelAsepriteOn") : t("pixelAsepriteOff")}</p>
            {!p.canDownload && !p.found && <p class="notice error">{t("pixelCannot")}</p>}
            {job && job.state !== "done" && <JobView job={job} cancellable />}
            {error && <p class="notice error">{error}</p>}
          </div>
          <Acts>
            {!p.found && p.canDownload && (
              <button
                type="button"
                class="wz-btn primary"
                disabled={running}
                onClick={() => void install()}
              >
                <IconDownload size={14} />{" "}
                {running ? t("pixelInstalling") : t("pixelInstall", { size: p.size })}
              </button>
            )}
            <button type="button" class="wz-btn" onClick={() => setOpen(false)}>
              {t("wzDoneBtn")}
            </button>
          </Acts>
        </Modal>
      )}
    </>
  );
}

/** The words that say what each program is for. */
const PROGRAM_TEXT = {
  blender: "capProgramBlender",
  libreoffice: "capProgramLibreoffice",
  ffmpeg: "capProgramFfmpeg",
  scribus: "capProgramScribus",
} as const;

const PROGRAM_ICON: Record<ProgramInfo["id"], () => JSX.Element> = {
  blender: () => <IconCube />,
  libreoffice: () => <IconFile />,
  ffmpeg: () => <IconFilm />,
  scribus: () => <IconBook />,
};

/**
 * A program on the computer that has no editor of ours (Blender, LibreOffice, ffmpeg, Scribus): its
 * card with its state, «Download and connect» and the job's bar, and a small window with where it is.
 */
export function ProgramTile({
  info,
  show,
  onInstalled,
}: {
  info: ProgramInfo;
  show?: (linked: boolean) => boolean;
  onInstalled?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [jobId, setJobId] = useState<string>();
  const [error, setError] = useState<string>();
  const job = useJob(jobId);
  useEffect(() => {
    if (job?.state === "done") onInstalled?.();
  }, [job?.state]);
  const running = job?.state === "running";
  const install = async () => {
    setError(undefined);
    try {
      setJobId((await getApi().installProgram(info.id)).id);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (show && !show(info.found)) return null;
  const text = t(PROGRAM_TEXT[info.id]);
  return (
    <>
      <ProgramCard
        testid={`program-${info.id}`}
        icon={PROGRAM_ICON[info.id]()}
        title={info.name}
        text={text}
        found={info.found}
        version={info.version ?? ""}
        size={info.size}
        canDownload={info.canDownload}
        job={job}
        running={running}
        onInstall={() => void install()}
        onOpen={() => setOpen(true)}
      />
      {open && (
        <Modal title={info.name} onClose={() => setOpen(false)}>
          <div class="wz-panel-in">
            <p class="dim">{text}</p>
            {info.found && info.where && <p>{t("capProgramWhere", { where: info.where })}</p>}
            {!info.canDownload && !info.found && <p class="notice error">{t("capNotAvailable")}</p>}
            {job && job.state !== "done" && <JobView job={job} cancellable />}
            {error && <p class="notice error">{error}</p>}
          </div>
          <Acts>
            {!info.found && info.canDownload && (
              <button
                type="button"
                class="wz-btn primary"
                disabled={running}
                onClick={() => void install()}
              >
                <IconDownload size={14} />{" "}
                {running ? t("capDownloading") : t("capDownloadLink", { size: num(info.size) })}
              </button>
            )}
            <button type="button" class="wz-btn" onClick={() => setOpen(false)}>
              {t("wzDoneBtn")}
            </button>
          </Acts>
        </Modal>
      )}
    </>
  );
}

/** A skill written by hand: its name, what it is for, where it works, its instructions. */
export function NewSkill({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [body, setBody] = useState("");
  const [scope, setScope] = useState("");
  const submit = async (e: Event) => {
    e.preventDefault();
    const p = await attempt(() =>
      getApi().createExtension(scope || null, {
        kind: "skill",
        name,
        description,
        body,
        untestableReason: "Written by the user, who is also its reviewer.",
      }),
    );
    if (p) {
      setName("");
      setDescription("");
      setBody("");
      onDone();
    }
  };
  return (
    <form class="xw-form" onSubmit={(e) => void submit(e)}>
      <Field label={t("name")} help={t("xwSkillNameHelp")}>
        <input
          class="wz-field mono"
          required
          pattern="[a-z0-9][a-z0-9-]{1,48}"
          value={name}
          onInput={(e) => setName(value(e))}
        />
      </Field>
      <Field label={t("description")}>
        <input
          class="wz-field"
          required
          minLength={10}
          value={description}
          onInput={(e) => setDescription(value(e))}
        />
      </Field>
      <Field label={t("scope")}>
        <ScopeChoice
          label={t("scope")}
          value={scope}
          onChange={setScope}
          first={{ id: "", label: t("scopePlatform") }}
          val={(id) => id}
          name={(n) => n}
        />
      </Field>
      <Field label={t("instructions")}>
        <textarea
          class="wz-field"
          required
          minLength={20}
          rows={7}
          value={body}
          onInput={(e) => setBody(value(e))}
        />
      </Field>
      <Acts>
        <button type="button" class="wz-btn quiet" onClick={onCancel}>
          {t("cancel")}
        </button>
        <button type="submit" class="wz-btn primary">
          {t("create")}
        </button>
      </Acts>
    </form>
  );
}

/** A server not in the catalog: its address (or command), and how it signs in. */
export function McpForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [type, setType] = useState<"stdio" | "http">("http");
  const [command, setCommand] = useState("");
  const [args, setArgs] = useState("");
  const [url, setUrl] = useState("");
  const [oauth, setOauth] = useState(false);
  const [loopback, setLoopback] = useState(false);
  const [token, setToken] = useState("");
  const [scope, setScope] = useState("");
  const submit = async (e: Event) => {
    e.preventDefault();
    const transport =
      type === "http"
        ? { type, url, ...(oauth && { oauth }), ...(oauth && loopback && { loopback }) }
        : { type, command, args: args.split(" ").filter(Boolean) };
    const secrets =
      type === "http" && !oauth && token.trim()
        ? { headers: { Authorization: `Bearer ${token.trim()}` } }
        : undefined;
    if (
      await attempt(() =>
        getApi().setMcp({ name, projectId: scope || null, transport, ...(secrets && { secrets }) }),
      )
    )
      onDone();
  };
  return (
    <form class="xw-form" onSubmit={(e) => void submit(e)}>
      <Field label={t("name")}>
        <input
          class="wz-field mono"
          required
          pattern="[a-z0-9][a-z0-9-]{0,30}"
          value={name}
          onInput={(e) => setName(value(e))}
        />
      </Field>
      <Field label={t("scope")}>
        <ScopeChoice
          label={t("scope")}
          value={scope}
          onChange={setScope}
          first={{ id: "", label: t("scopePlatform") }}
          val={(id) => id}
          name={(n) => n}
        />
      </Field>
      <span class="wz-lb">{t("extTransport")}</span>
      <Seg
        label={t("extTransport")}
        value={type}
        onChange={setType}
        options={[
          ["http", t("extTransportHttp")],
          ["stdio", t("extTransportStdio")],
        ]}
      />
      {type === "http" ? (
        <>
          <Field label={t("url")}>
            <input
              class="wz-field"
              required
              type="url"
              value={url}
              onInput={(e) => setUrl(value(e))}
            />
          </Field>
          <SwitchRow title={t("extManualOauth")} on={oauth} onChange={setOauth} />
          {oauth && (
            <SwitchRow title={t("extManualLoopback")} on={loopback} onChange={setLoopback} />
          )}
          {!oauth && (
            <Field label={t("extManualToken")}>
              <input
                class="wz-field mono"
                type="password"
                autocomplete="off"
                value={token}
                onInput={(e) => setToken(value(e))}
              />
            </Field>
          )}
        </>
      ) : (
        <>
          <Field label={t("command")}>
            <input
              class="wz-field mono"
              required
              value={command}
              onInput={(e) => setCommand(value(e))}
            />
          </Field>
          <Field label={t("args")}>
            <input class="wz-field mono" value={args} onInput={(e) => setArgs(value(e))} />
          </Field>
        </>
      )}
      <Acts>
        <button type="button" class="wz-btn quiet" onClick={onCancel}>
          {t("cancel")}
        </button>
        <button type="submit" class="wz-btn primary">
          {t("addServer")}
        </button>
      </Acts>
    </form>
  );
}

async function downloadSkill(x: Installed) {
  const r = await attempt(() => getApi().exportSkill(x.name, x.scope));
  if (!r) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(r.blob);
  a.download = r.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/** A shared skill (.zip) into the platform or a project; asks before replacing one. */
export function ImportSkill({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const [scope, setScope] = useState("platform");
  const [done, setDone] = useState<string>();
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setDone(undefined);
    const api = getApi();
    const r = await attempt(async () => {
      try {
        return await api.importSkill(file, scope);
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 409)) throw err;
        if (!(await askConfirm(t("skillReplaceConfirm")))) return undefined;
        return api.importSkill(file, scope, true);
      }
    });
    if (!r) return;
    setDone(r.name);
    onDone();
  };
  return (
    <div class="xw-form">
      <p class="wz-lead2">{t("skillImportHelp")}</p>
      <Field label={t("skillImportWhere")}>
        <ScopeChoice
          label={t("skillImportWhere")}
          value={scope}
          onChange={setScope}
          first={{ id: "platform", label: t("scopePlatform") }}
          val={(id) => `project:${id}`}
          name={(n) => n}
        />
      </Field>
      <input
        ref={picker}
        type="file"
        accept=".zip,application/zip"
        hidden
        onChange={(e) => {
          const input = e.target as HTMLInputElement;
          void pick(input.files?.[0]);
          input.value = "";
        }}
      />
      {done && <p class="notice ok">{t("skillImported", { name: done })}</p>}
      <Acts>
        <button type="button" class="wz-btn quiet" onClick={onClose}>
          {done ? t("wzDoneBtn") : t("cancel")}
        </button>
        <button type="button" class="wz-btn primary" onClick={() => picker.current?.click()}>
          <IconUpload size={18} /> {t("skillImportFile")}
        </button>
      </Acts>
    </div>
  );
}

const svDate = (iso: string) =>
  new Date(iso).toLocaleString(lang.value === "it" ? "it-IT" : "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

/** How a version came, in words (3.9.7). */
export function versionHow(v: Pick<SkillVersion, "how" | "fromVersion">): string {
  return v.how === "rollback"
    ? t("svHow_rollback", { n: String(v.fromVersion ?? "") })
    : t(`svHow_${v.how}` as "svHow_install");
}

/** Who wrote a version and who let it in (3.9.7). */
export function versionWho(v: Pick<SkillVersion, "author" | "approvedBy">): string {
  const parts = [
    v.author
      ? t("svBy", { who: v.author === "human" ? t("svYou") : who(v.author) })
      : t("svUnknown"),
  ];
  if (v.approvedBy === "human" && v.author !== "human") parts.push(t("svApprovedYou"));
  if (v.approvedBy === "auto") parts.push(t("svApprovedAuto"));
  return parts.join(" · ");
}

/**
 * A skill's versions (3.9.7): newest first, who wrote each, why and when; any earlier one can be
 * compared with the one in use and brought back, as a new version.
 */
export function SkillHistory({ name, scope }: { name: string; scope: string }) {
  const [list, setList] = useState<SkillVersion[] | null>(null);
  const [open, setOpen] = useState<{ version: number; before: string; after: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const load = () =>
    void getApi()
      .skillVersions(name, scope)
      .then(setList, () => setList([]));
  useEffect(load, [name, scope]);
  const compare = async (v: SkillVersion) => {
    if (open?.version === v.version) return setOpen(null);
    const cur = list?.find((x) => x.current);
    if (!cur) return;
    const [a, b] = await Promise.all([
      getApi().skillVersion(name, scope, v.version),
      getApi().skillVersion(name, scope, cur.version),
    ]);
    setOpen({ version: v.version, before: a.skillMd, after: b.skillMd });
  };
  const rollback = async (v: SkillVersion) => {
    const n = String(v.version);
    const yes = await askConfirm(t("svRollbackTitle", { n }), {
      text: t("svRollbackConfirm", { name }),
      yes: t("svRollback", { n }),
    });
    if (!yes) return;
    const r = await attempt(() => getApi().rollbackSkill(name, scope, v.version));
    if (!r) return;
    setOpen(null);
    setDone(t("svRolledBack", { n: String(v.version), v: String(r.version) }));
    load();
  };
  return (
    <div class="sv-history" data-testid="skill-history">
      <h4>{t("svTitle")}</h4>
      <p class="ui-help">{t("svLead")}</p>
      {done && <p class="notice ok">{done}</p>}
      {list?.length === 0 && <p class="ui-help">{t("svNone")}</p>}
      <ol class="sv-list">
        {(list ?? []).map((v) => (
          <li key={v.version} class={`sv-item${v.current ? " current" : ""}`}>
            <div class="sv-head">
              <b>{t("svVersion", { n: String(v.version) })}</b>
              {v.current && <span class="sv-badge">{t("svCurrent")}</span>}
              <span class="sv-how">{versionHow(v)}</span>
            </div>
            <p class="sv-meta">
              {versionWho(v)} · <time dateTime={v.createdAt}>{svDate(v.createdAt)}</time>
            </p>
            {v.reason && (
              <p class="sv-why">
                <span>{t("svWhy")}:</span> {v.reason}
              </p>
            )}
            {!v.current && (
              <div class="sv-acts">
                <button type="button" class="wz-btn quiet" onClick={() => void compare(v)}>
                  {open?.version === v.version ? t("svHideCompare") : t("svCompare")}
                </button>
                {v.restorable ? (
                  <button
                    type="button"
                    class="wz-btn"
                    data-testid={`skill-rollback-${v.version}`}
                    onClick={() => void rollback(v)}
                  >
                    {t("svRollback", { n: String(v.version) })}
                  </button>
                ) : (
                  <span class="ui-help">{t("svNotRestorable")}</span>
                )}
              </div>
            )}
            {open?.version === v.version && <DiffView before={open.before} after={open.after} />}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** A skill or tool installed: what it is, where it works; open its file or download it. */
export function InstalledView({ x, onClose }: { x: Installed; onClose: () => void }) {
  return (
    <Modal wide={x.kind === "skill"} title={x.name} onClose={onClose}>
      <div class="wz-panel-in">
        <p class="wz-lead2">{x.description}</p>
        <Facts
          rows={[
            [t("xwKind"), t(x.kind === "tool" ? "extKindTool" : "extKindSkill")],
            [t("scope"), x.scope === "platform" ? t("scopePlatform") : x.scope.slice(8)],
            [t("xwFile"), <code key="p">{x.path}</code>],
          ]}
        />
        {x.kind === "skill" && <p class="ui-help">{t("skillDownloadHelp")}</p>}
        {x.kind === "skill" && <SkillHistory name={x.name} scope={x.scope} />}
      </div>
      <Acts>
        {x.kind === "skill" && (
          <button type="button" class="wz-btn" onClick={() => void downloadSkill(x)}>
            <IconDownload size={18} /> {t("skillDownload")}
          </button>
        )}
        <button
          type="button"
          class="wz-btn primary"
          onClick={() => {
            // In the Canvas, like every file (p3.5.1).
            openCanvas(x.name, { kind: "file", scope: x.scope, path: x.path });
            onClose();
          }}
        >
          <IconPencil size={18} /> {t("xwOpenFile")}
        </button>
      </Acts>
    </Modal>
  );
}

/** A pack of skills written by us (3.15.0, G41.12): what is inside, install with one click, remove. */
export function PackView({
  pack,
  onDone,
  onClose,
}: {
  pack: SkillPackState;
  onDone: () => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string>();
  const all = pack.installed.length === pack.skills.length;
  const title = t("packDesignTitle");
  const install = async () => {
    setBusy(true);
    const r = await attempt(() => getApi().installSkillPack(pack.id));
    setBusy(false);
    if (!r) return;
    setSaid(t("packInstalledNow", { n: String(r.installed.length + r.kept.length) }));
    onDone();
  };
  const remove = async () => {
    if (!(await askConfirm(t("packRemoveConfirm", { name: title })))) return;
    setBusy(true);
    const r = await attempt(() => getApi().removeSkillPack(pack.id));
    setBusy(false);
    if (!r) return;
    setSaid(t("packRemovedNow"));
    onDone();
  };
  return (
    <Modal wide title={title} onClose={onClose}>
      <div class="wz-panel-in">
        <p class="wz-lead2">{t("packDesignText")}</p>
        <Sub title={t("packWhat")} lead={t("packFromNew")} />
        <ul class="xw-pack-list">
          {pack.skills.map((n) => (
            <li key={n} class={pack.installed.includes(n) ? "on" : ""}>
              <b>{n}</b>
              <span>{pack.descriptions[n] ?? ""}</span>
            </li>
          ))}
        </ul>
        {said && <p class="notice ok">{said}</p>}
      </div>
      <Acts>
        <button type="button" class="wz-btn quiet" onClick={onClose}>
          {t("wzDoneBtn")}
        </button>
        {pack.installed.length > 0 && (
          <button type="button" class="wz-btn" disabled={busy} onClick={() => void remove()}>
            {t("packRemove")}
          </button>
        )}
        {!all && (
          <button
            type="button"
            class="wz-btn primary"
            disabled={busy}
            onClick={() => void install()}
          >
            <IconDownload size={18} /> {t("packInstall")}
          </button>
        )}
      </Acts>
    </Modal>
  );
}

/** What the four pages share: what was read from the server, and the windows that open. */
export interface CapCtx {
  /** Proposals waiting for the person (the parts of a magic package wait in its own window). */
  pending: Proposal[];
  failed: Proposal[];
  magic: MagicExtension[];
  installed: Installed[];
  /** Names of the skills switched off for every agent (from the next conversations). */
  skillsOff: string[];
  setSkillOff: (name: string, on: boolean) => void;
  packs: SkillPackState[];
  mcp: McpEntry[];
  status: McpStatus[] | undefined;
  open: (o: Open) => void;
  reload: (signingIn?: boolean) => void;
}

/** What can be opened on a page: windows for a proposal, a skill, a pack, a server, a form. */
export type Open =
  | { pack: SkillPackState }
  | { proposal: Proposal }
  | { installed: Installed }
  | { server: string }
  | "import"
  | "skill"
  | "server-add"
  | "failed"
  | { magicNew: "integration" | "extension" }
  | { magicExt: string };

/** The strip of proposals of one kind on top of a page (they stay in the bell too). */
export function proposalItems(ctx: CapCtx, kind: Proposal["kind"]) {
  return ctx.pending
    .filter((p) => p.kind === kind)
    .map((p) => ({
      id: p.id,
      line: t("capWaitLine", { who: who(p.author), name: p.name }),
    }));
}

/** Reads what the pages need and holds their windows; the page itself is `children`. */
export function CapShell({
  className,
  children,
}: {
  className?: string;
  children: (ctx: CapCtx) => ComponentChildren;
}) {
  const [proposals, setProposals] = useState<Proposal[]>([]);
  /** Magic integrations and extensions (G38.3), being built or installed. */
  const [magic, setMagic] = useState<MagicExtension[]>([]);
  const [installed, setInstalled] = useState<Installed[]>([]);
  const [packs, setPacks] = useState<SkillPackState[]>([]);
  const [skillsOff, setSkillsOff] = useState<string[]>([]);
  const [mcp, setMcp] = useState<McpEntry[]>([]);
  const [status, setStatus] = useState<McpStatus[]>();
  const [version, setVersion] = useState(0);
  const [open, setOpen] = useState<Open | null>(null);
  /** Until when to look again for a sign-in finished in the other tab. */
  const [watchUntil, setWatchUntil] = useState(0);
  const reload = (signingIn?: boolean) => {
    if (signingIn) setWatchUntil(Date.now() + 5 * 60_000);
    setVersion((v) => v + 1);
  };
  useEffect(() => {
    const api = getApi();
    void attempt(() => Promise.all([api.proposals(), api.installed(), api.mcpServers()])).then(
      (r) => {
        if (!r) return;
        // An answer that is not a list (a server in trouble) leaves the page empty, not broken.
        const list = <T,>(x: T[]): T[] => (Array.isArray(x) ? x : []);
        setProposals(list(r[0]));
        setInstalled(list(r[1]));
        setMcp(list(r[2]));
      },
    );
    void api.skillPacks().then(
      (l) => setPacks(Array.isArray(l) ? l : []),
      () => setPacks([]),
    );
    void api.skillsOff().then(
      (r) => setSkillsOff(Array.isArray(r?.off) ? r.off : []),
      () => setSkillsOff([]),
    );
    void api.mcpStatus().then(setStatus, () => setStatus([]));
    void api.magicExts().then(
      (l) => setMagic(Array.isArray(l) ? l : []),
      () => setMagic([]),
    );
  }, [version, automationsVersion.value]);
  useEffect(() => {
    if (Date.now() > watchUntil) return;
    if (status && !status.some((s) => s.state === "login")) return;
    const timer = setTimeout(
      () =>
        void getApi()
          .mcpStatus()
          .then(setStatus, () => {}),
      3000,
    );
    return () => clearTimeout(timer);
  }, [status, watchUntil]);
  // A magic package's parts wait inside its own window, approved together there.
  const inMagic = new Set(magic.flatMap((m) => m.proposal?.parts.map((x) => x.proposalId) ?? []));
  const pending = proposals.filter((p) => p.status === "pending" && !inMagic.has(p.id));
  const openMagic =
    open && typeof open === "object" && "magicExt" in open
      ? magic.find((m) => m.id === open.magicExt)
      : undefined;
  const failed = proposals.filter((p) => p.status === "failed").slice(0, 5);
  const close = () => setOpen(null);
  const doneAndClose = () => {
    close();
    reload();
  };
  const proposalTile = (p: Proposal) => (
    <Tile
      key={p.id}
      on={false}
      icon={p.kind === "tool" ? <IconTool /> : <IconBook />}
      title={p.name}
      badge={t(p.kind === "tool" ? "extKindTool" : "extKindSkill")}
      text={p.updateLine ?? p.input.spec?.description ?? p.input.description ?? ""}
      state={`${t("xwTestsFailed")} · ${t("by")} ${who(p.author)}`}
      onClick={() => setOpen({ proposal: p })}
    />
  );
  const ctx: CapCtx = {
    pending,
    failed,
    magic,
    installed,
    skillsOff,
    setSkillOff: (name, on) => {
      const next = on ? skillsOff.filter((n) => n !== name) : [...new Set([...skillsOff, name])];
      setSkillsOff(next);
      void getApi()
        .setSkillsOff(next)
        .then(
          (r) => setSkillsOff(Array.isArray(r?.off) ? r.off : next),
          () => setSkillsOff(skillsOff),
        );
    },
    packs,
    mcp,
    status,
    open: setOpen,
    reload,
  };
  return (
    <WzPage
      class={`xw-page cap-page${className ? ` ${className}` : ""}`}
      after={
        <>
          {open && typeof open === "object" && "pack" in open && (
            <PackView
              pack={packs.find((p) => p.id === open.pack.id) ?? open.pack}
              onDone={reload}
              onClose={close}
            />
          )}
          {open && typeof open === "object" && "proposal" in open && (
            <ProposalView p={open.proposal} onDone={reload} onClose={close} />
          )}
          {open && typeof open === "object" && "magicNew" in open && (
            <MagicExtStart
              kind={open.magicNew}
              onClose={close}
              onStarted={(m) => {
                setMagic((l) => [m, ...l.filter((x) => x.id !== m.id)]);
                setOpen({ magicExt: m.id });
              }}
            />
          )}
          {openMagic && <MagicExtChat m={openMagic} onClose={close} onChange={() => reload()} />}
          {open && typeof open === "object" && "installed" in open && (
            <InstalledView x={open.installed} onClose={close} />
          )}
          {open === "import" && (
            <Modal title={t("skillImport")} onClose={close}>
              <ImportSkill onDone={reload} onClose={close} />
            </Modal>
          )}
          {open === "skill" && (
            <Modal wide title={t("newSkill")} onClose={close}>
              <NewSkill onDone={doneAndClose} onCancel={close} />
            </Modal>
          )}
          {open && typeof open === "object" && "server" in open && (
            <ServerWindow
              name={open.server}
              mcp={mcp}
              status={status}
              onClose={close}
              onChange={(signingIn) => {
                close();
                reload(signingIn);
              }}
            />
          )}
          {pasteFor.value && (
            <PasteBack
              name={pasteFor.value}
              onDone={() => {
                pasteFor.value = undefined;
                reload();
              }}
              onClose={() => {
                pasteFor.value = undefined;
              }}
            />
          )}
          {open === "server-add" && (
            <Modal title={t("addServer")} onClose={close}>
              <McpForm onDone={doneAndClose} onCancel={close} />
            </Modal>
          )}
          {open === "failed" && (
            <Modal wide title={t("failedTests")} onClose={close}>
              <div class="wz-panel-in">
                <p class="wz-lead2">{t("xwFailedLead")}</p>
                <div class="wz-brain xw-grid xw-failed">{failed.map(proposalTile)}</div>
              </div>
              <Acts>
                <button type="button" class="wz-btn primary" onClick={close}>
                  {t("wzDoneBtn")}
                </button>
              </Acts>
            </Modal>
          )}
        </>
      }
    >
      {children(ctx)}
      {failed.length > 0 && (
        <p class="wz-more">
          <button type="button" class="wz-link" onClick={() => setOpen("failed")}>
            <IconShield size={16} /> {t("failedTests")} ({failed.length})
          </button>
        </p>
      )}
    </WzPage>
  );
}
