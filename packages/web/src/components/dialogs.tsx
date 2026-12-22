// Our own questions in place of the browser's (decision of 2026-11-09 «Mai finestre native del
// browser»): `askConfirm` and `askText` open a Modal of ours and answer with a promise, as confirm()
// and prompt() did, so a call site only adds `await`. One host (`<Dialogs />`) in the page shows
// them one at a time; Escape, the X or a click outside is a no (or no text).
import { signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import { t } from "../i18n.js";
import { Acts } from "./SettingsKit.js";
import { Field, Modal, Toggle } from "./ui.js";

type Ask = { id: number } & (
  | {
      kind: "confirm";
      title: string;
      text?: string | undefined;
      yes: string;
      danger: boolean;
      /** A switch under the text (3.9.8: «also the replies quoting it»), off at first. */
      option?: string | undefined;
      done: (yes: boolean, option?: boolean) => void;
    }
  | {
      kind: "choice";
      title: string;
      text?: string | undefined;
      choices: Choice[];
      done: (id: string | null) => void;
    }
  | {
      kind: "text";
      title: string;
      label: string;
      value: string;
      yes: string;
      done: (text: string | null) => void;
    }
);

/** One answer of a question with several (p3.20.0: «Salva», «Non salvare», «Annulla»). */
export interface Choice {
  id: string;
  label: string;
  primary?: boolean;
  danger?: boolean;
}

let seq = 0;

/** The questions waiting, the first one shown. */
export const asking = signal<Ask[]>([]);

const finish = (a: Ask) => {
  asking.value = asking.value.filter((x) => x !== a);
};

/**
 * A yes or no in our window. `title` is the question; `text` a line under it; `yes` the button's
 * word (default «OK»); `danger` paints it as a deletion.
 */
export function askConfirm(
  title: string,
  o: { text?: string; yes?: string; danger?: boolean } = {},
): Promise<boolean> {
  return new Promise((done) => {
    asking.value = [
      ...asking.value,
      {
        id: ++seq,
        kind: "confirm",
        title,
        text: o.text,
        yes: o.yes ?? t("dlgOk"),
        danger: o.danger === true,
        done,
      },
    ];
  });
}

/**
 * A yes or no with one switch under the text (3.9.8, «Cancella per sempre»: also the agent's
 * replies quoting it): the answer and whether the switch was on.
 */
export function askConfirmWith(
  title: string,
  o: { text?: string; yes?: string; danger?: boolean; option: string },
): Promise<{ yes: boolean; option: boolean }> {
  return new Promise((done) => {
    asking.value = [
      ...asking.value,
      {
        id: ++seq,
        kind: "confirm",
        title,
        text: o.text,
        yes: o.yes ?? t("dlgOk"),
        danger: o.danger === true,
        option: o.option,
        done: (yes, option) => done({ yes, option: yes && option === true }),
      },
    ];
  });
}

/**
 * A question with several answers in our window: the chosen id, or null when the person closed it
 * (Escape, the X, a click outside: the same as «Annulla»).
 */
export function askChoice(
  title: string,
  o: { text?: string; choices: Choice[] },
): Promise<string | null> {
  return new Promise((done) => {
    asking.value = [
      ...asking.value,
      { id: ++seq, kind: "choice", title, text: o.text, choices: o.choices, done },
    ];
  });
}

/** A line of text in our window: what was written, or null when the person gave up. */
export function askText(
  title: string,
  value = "",
  o: { label?: string; yes?: string } = {},
): Promise<string | null> {
  return new Promise((done) => {
    asking.value = [
      ...asking.value,
      {
        id: ++seq,
        kind: "text",
        title,
        label: o.label ?? title,
        value,
        yes: o.yes ?? t("dlgOk"),
        done,
      },
    ];
  });
}

function TextAsk({ a }: { a: Extract<Ask, { kind: "text" }> }) {
  const [value, setValue] = useState(a.value);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.focus();
    // The name selected without its extension, as a file manager does.
    const dot = a.value.lastIndexOf(".");
    const slash = a.value.lastIndexOf("/");
    el.setSelectionRange(slash + 1, dot > slash + 1 ? dot : a.value.length);
  }, []);
  const close = (v: string | null) => {
    finish(a);
    a.done(v);
  };
  return (
    <Modal title={a.title} onClose={() => close(null)} class="dlg">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          close(value);
        }}
      >
        <Field label={a.label}>
          <input
            ref={input}
            class="wz-field"
            value={value}
            onInput={(e) => setValue((e.target as HTMLInputElement).value)}
          />
        </Field>
        <Acts>
          <button type="button" class="wz-btn" onClick={() => close(null)}>
            {t("cancel")}
          </button>
          <button type="submit" class="wz-btn primary">
            {a.yes}
          </button>
        </Acts>
      </form>
    </Modal>
  );
}

function ChoiceAsk({ a }: { a: Extract<Ask, { kind: "choice" }> }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  const close = (v: string | null) => {
    finish(a);
    a.done(v);
  };
  return (
    <Modal title={a.title} onClose={() => close(null)} class="dlg">
      {a.text && <p class="dlg-text">{a.text}</p>}
      <Acts>
        {a.choices.map((c) => (
          <button
            key={c.id}
            ref={c.primary ? first : undefined}
            type="button"
            class={`wz-btn${c.primary ? " primary" : ""}${c.danger ? " danger" : ""}`}
            onClick={() => close(c.id)}
          >
            {c.label}
          </button>
        ))}
      </Acts>
    </Modal>
  );
}

function ConfirmAsk({ a }: { a: Extract<Ask, { kind: "confirm" }> }) {
  const yes = useRef<HTMLButtonElement>(null);
  const [option, setOption] = useState(false);
  useEffect(() => yes.current?.focus(), []);
  const close = (v: boolean) => {
    finish(a);
    a.done(v, option);
  };
  return (
    <Modal title={a.title} onClose={() => close(false)} class="dlg">
      {a.text && <p class="dlg-text">{a.text}</p>}
      {a.option && <Toggle label={a.option} checked={option} onChange={setOption} />}
      <Acts>
        <button type="button" class="wz-btn" onClick={() => close(false)}>
          {t("cancel")}
        </button>
        <button
          ref={yes}
          type="button"
          class={`wz-btn primary${a.danger ? " danger" : ""}`}
          onClick={() => close(true)}
        >
          {a.yes}
        </button>
      </Acts>
    </Modal>
  );
}

/** The one place the questions show, mounted once in the page. */
export function Dialogs() {
  const a = asking.value[0];
  if (!a) return null;
  return (
    <div class="wz-look dlg-host">
      {a.kind === "text" ? (
        <TextAsk key={a.id} a={a} />
      ) : a.kind === "choice" ? (
        <ChoiceAsk key={a.id} a={a} />
      ) : (
        <ConfirmAsk key={a.id} a={a} />
      )}
    </div>
  );
}
