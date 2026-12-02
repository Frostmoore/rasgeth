// The look shared by the four «What your agents can do» pages (2026-12-02): a card with a logo
// (the brand's own where its licence allows, otherwise a drawn icon), its words and a status line;
// filter chips; the strip of what waits for the person; a big tile for the generation page.
import type { ComponentChildren, JSX } from "preact";
import { t } from "../i18n.js";
import { IconSearch } from "../icons.js";

/** The square that holds a card's logo or drawn icon. */
export const Logo = ({ children, big }: { children: ComponentChildren; big?: boolean }) => (
  <span class={`cap-logo${big ? " big" : ""}`} aria-hidden="true">
    {children}
  </span>
);

/** A status line's tone: green works, gold waits for something, grey is off. */
export type Tone = "ok" | "wait" | "off" | "err";

/** One card: its main part opens a window; `side` (a switch, a button) stays outside the click. */
export function CapCard({
  icon,
  title,
  text,
  status,
  tone = "off",
  tag,
  lit,
  onClick,
  side,
  children,
  testid,
}: {
  icon: ComponentChildren;
  title: string;
  text: string;
  status?: string | undefined;
  tone?: Tone;
  tag?: string | undefined;
  lit?: boolean;
  onClick: () => void;
  side?: ComponentChildren;
  children?: ComponentChildren;
  testid?: string;
}) {
  return (
    <div class={`cap-card${lit ? " on" : ""}`} data-testid={testid}>
      <button type="button" class="cap-main" onClick={onClick}>
        <Logo>{icon}</Logo>
        <span class="cap-ct">
          <b>
            {title}
            {tag && <span class="cap-src">{tag}</span>}
          </b>
          <span class="cap-p">{text}</span>
          {status && <span class={`cap-st ${tone}`}>{status}</span>}
        </span>
      </button>
      {side && <div class="cap-side">{side}</div>}
      {children}
    </div>
  );
}

/** The cards, two columns on a computer and one under the other on a phone. */
export const CapGrid = ({ children }: { children: ComponentChildren }) => (
  <div class="cap-grid">{children}</div>
);

/** A big tile (generation): logo, name, what it makes, and the engine at the bottom. */
export function CapBig({
  icon,
  title,
  text,
  engine,
  cost,
  tone,
  lit,
  onClick,
}: {
  icon: JSX.Element;
  title: string;
  text: string;
  engine: string;
  cost?: string | undefined;
  tone: Tone;
  lit: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" class={`cap-big${lit ? " on" : ""}`} onClick={onClick}>
      <Logo big>{icon}</Logo>
      <b>{title}</b>
      <span class="cap-p">{text}</span>
      <span class={`cap-eng ${tone}`}>
        {engine}
        {cost && <span> · {cost}</span>}
      </span>
    </button>
  );
}

/** Choice chips (a filter), the chosen one lit. */
export function CapChips<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <fieldset class="cap-chips" aria-label={label}>
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          class={`wz-chip${value === v ? " on" : ""}`}
          aria-pressed={value === v}
          onClick={() => onChange(v)}
        >
          {text}
        </button>
      ))}
    </fieldset>
  );
}

/** A search field with its drawn icon. */
export function CapSearch({
  q,
  onChange,
  placeholder,
}: {
  q: string;
  onChange: (q: string) => void;
  placeholder: string;
}) {
  return (
    <label class="cap-search">
      <IconSearch size={18} />
      <input
        class="wz-field"
        type="search"
        value={q}
        placeholder={placeholder}
        aria-label={placeholder}
        onInput={(e) => onChange((e.target as HTMLInputElement).value)}
      />
    </label>
  );
}

/** What waits for the person on this page: a gold strip with one line per proposal. */
export function CapStrip({
  items,
  onOpen,
}: {
  items: { id: string; line: string }[];
  onOpen: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <section class="cap-strip" aria-label={t("capWaitTitle")}>
      <b class="cap-strip-title">{t("capWaitTitle")}</b>
      {items.map((i) => (
        <div class="cap-strip-row" key={i.id}>
          <span>{i.line}</span>
          <button type="button" class="wz-btn" onClick={() => onOpen(i.id)}>
            {t("capRead")}
          </button>
        </div>
      ))}
    </section>
  );
}
