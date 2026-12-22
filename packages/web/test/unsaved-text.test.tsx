// @vitest-environment jsdom
// p3.20.0: text is saved only on «Salva» or Ctrl+S. The page's view of the host's messages (the tab's
// dot, the bar), the question when a tab with typing not saved closes, leaving the page, and a
// conversation in a window of its own.
import type { DocChange, ServerMessage } from "@redgiant/protocol";
import { PERSON } from "@redgiant/protocol";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const { sent, answers } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  answers: [] as (string | null)[],
}));
vi.mock("../src/api.js", async (orig) => {
  const real = await orig<typeof import("../src/api.js")>();
  class Api {
    constructor() {
      // biome-ignore lint/correctness/noConstructorReturn: a stand-in for the whole API
      return new Proxy(
        {},
        {
          get: (_t, name) =>
            name === "setup" ? async () => ({ config: { completed: true } }) : async () => [],
        },
      );
    }
  }
  class Live {
    send(m: Record<string, unknown>) {
      sent.push(m);
    }
    close() {}
  }
  return { ...real, Api, Live };
});
vi.mock("../src/components/dialogs.js", () => ({
  askChoice: vi.fn(async () => answers.shift() ?? null),
}));

import { saveState } from "../src/components/viewers/DocEditor.js";
import { setLang } from "../src/i18n.js";
import {
  applyMessage,
  docView,
  emptyDocView,
  openCanvas,
  openDoc,
  openSessionWindow,
  reduceDoc,
  sessionWindowUrl,
  sideViews,
  signIn,
  unsavedDocs,
} from "../src/state.js";
import { closeSideSafely, installUnsavedGuard, settleUnsaved } from "../src/viewers/unsaved.js";

beforeAll(async () => {
  setLang("it");
  await signIn("tok", { keep: false });
});
afterEach(() => {
  sent.length = 0;
  answers.length = 0;
});

const change = (revision: number, author: string): DocChange => ({
  revision,
  ts: new Date().toISOString(),
  author,
  groupId: "g",
  summary: { text: "typed", kind: "replace" },
});
const opened = (file: { scope: string; path: string }, over: object = {}): ServerMessage =>
  ({
    type: "doc.opened",
    file,
    family: "text",
    revision: 0,
    snapshot: { family: "text", text: "a" },
    changes: [],
    proposals: [],
    presence: [],
    mode: "now",
    modeOwn: false,
    ...over,
  }) as ServerMessage;
const f = (path: string) => ({ scope: "platform", path });

describe("what the page knows of typing not saved", () => {
  it("the person's typing marks a text; a save clears it; a conflict or failure keeps it", () => {
    const file = f("a.md");
    let v = reduceDoc(emptyDocView(), opened(file) as never);
    expect(v.unsaved).toBeUndefined();
    v = reduceDoc(v, {
      type: "doc.ack",
      file,
      clientId: "c",
      revision: 1,
      change: change(1, PERSON),
    });
    expect(v.unsaved).toBe(true);
    expect(saveState(v)).toBe("unsaved");
    v = reduceDoc(v, { type: "doc.saved", file, revision: 0, conflict: true });
    expect(v).toMatchObject({ unsaved: true, conflict: true });
    v = reduceDoc(v, { type: "doc.saved", file, revision: 0, error: "disk full" });
    expect(v.unsaved).toBe(true);
    v = reduceDoc(v, { type: "doc.saved", file, revision: 1 });
    expect(v).toMatchObject({ unsaved: false, conflict: false });
  });

  it("an agent's edit, or any edit of another family, does not mark it; reopening can", () => {
    const file = f("b.md");
    let v = reduceDoc(emptyDocView(), opened(file) as never);
    v = reduceDoc(v, {
      type: "doc.changed",
      file,
      revision: 1,
      ops: [],
      change: change(1, "god"),
    } as never);
    expect(v.unsaved).toBeUndefined();
    const sheet = reduceDoc(emptyDocView(), opened(file, { family: "sheet" }) as never);
    expect(
      reduceDoc(sheet, {
        type: "doc.ack",
        file,
        clientId: "c",
        revision: 1,
        change: change(1, PERSON),
      }).unsaved,
    ).toBeUndefined();
    expect(reduceDoc(emptyDocView(), opened(file, { unsaved: true }) as never).unsaved).toBe(true);
  });
});

describe("closing a tab with typing not saved", () => {
  const open = (path: string) => {
    const file = f(path);
    applyMessage(opened(file));
    // The editor is what keeps a file «open»: a peer stands in for it.
    return file;
  };
  const type = (file: { scope: string; path: string }) =>
    applyMessage({
      type: "doc.ack",
      file,
      clientId: "c",
      revision: 1,
      change: change(1, PERSON),
    } as never);

  it("nothing to ask when everything is saved", async () => {
    const file = open("clean.md");
    expect(await settleUnsaved(file)).toBe(true);
    expect(answers).toEqual([]);
  });

  it("«Annulla» keeps the tab; «Non salvare» lets the typing go", async () => {
    const file = open("c.md");
    type(file);
    answers.push("cancel");
    expect(await settleUnsaved(file)).toBe(false);
    answers.push("discard");
    expect(await settleUnsaved(file)).toBe(true);
    expect(sent).toContainEqual({ type: "doc.discard", file });
  });

  it("«Salva» waits for the host and closes the tab once written", async () => {
    const file = open("d.md");
    type(file);
    openCanvas("d.md", { kind: "file", ...file });
    answers.push("save");
    const closing = closeSideSafely(`canvas:platform:d.md`);
    await vi.waitFor(() => expect(sent).toContainEqual({ type: "doc.save", file }));
    expect(sideViews.value.some((v) => v.id === "canvas:platform:d.md")).toBe(true);
    applyMessage({ type: "doc.saved", file, revision: 1 });
    await closing;
    expect(sideViews.value.some((v) => v.id === "canvas:platform:d.md")).toBe(false);
  });

  it("a file changed on disk meanwhile: the person chooses to overwrite", async () => {
    const file = open("e.md");
    type(file);
    answers.push("save", "overwrite");
    const done = settleUnsaved(file);
    await vi.waitFor(() => expect(sent).toContainEqual({ type: "doc.save", file }));
    applyMessage({ type: "doc.saved", file, revision: 0, conflict: true });
    await vi.waitFor(() =>
      expect(sent).toContainEqual({ type: "doc.save", file, overwrite: true }),
    );
    applyMessage({ type: "doc.saved", file, revision: 1 });
    expect(await done).toBe(true);
    expect(docView(file).value.unsaved).toBe(false);
  });

  it("a file changed on disk meanwhile: «Ricarica dal disco» lets the typing go", async () => {
    const file = open("g.md");
    type(file);
    answers.push("save", "reload");
    const done = settleUnsaved(file);
    await vi.waitFor(() => expect(sent).toContainEqual({ type: "doc.save", file }));
    applyMessage({ type: "doc.saved", file, revision: 0, conflict: true });
    expect(await done).toBe(true);
    expect(sent).toContainEqual({ type: "doc.discard", file });
  });
});

describe("leaving the page", () => {
  it("asks only while an open text has typing not saved", () => {
    const off = installUnsavedGuard(window);
    const file = f("leave.md");
    const close = openDoc(file, {
      opened() {},
      changed() {},
      ack() {},
      rejected() {},
      replaced() {},
    });
    applyMessage(opened(file));
    const clean = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    applyMessage({
      type: "doc.ack",
      file,
      clientId: "c",
      revision: 1,
      change: change(1, PERSON),
    } as never);
    expect(unsavedDocs()).toEqual([file]);
    const dirty = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
    close();
    off();
  });
});

describe("a conversation in a window of its own", () => {
  it("the address carries the session; the window opens without a link back", () => {
    window.history.replaceState(null, "", "/app/index.html");
    expect(sessionWindowUrl("sess_1")).toBe(`${location.origin}/app/index.html#session=sess_1`);
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    openSessionWindow("sess_1");
    expect(open).toHaveBeenCalledWith(
      `${location.origin}/app/index.html#session=sess_1`,
      "_blank",
      "noopener",
    );
    open.mockRestore();
  });
});
