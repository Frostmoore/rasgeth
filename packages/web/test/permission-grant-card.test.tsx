// @vitest-environment jsdom
// 2026-12-03: an agent asks for what it may not do (request_permission): the card says who asks,
// what (a key, a machine, an action) and why, in both languages, and «Allow» / «Deny» answer it.
import type { PermissionRequestInfo } from "@redgiant/protocol";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lang } from "../src/i18n.js";

const sent: unknown[] = [];
vi.mock("../src/state.js", async (orig) => ({
  ...(await orig<typeof import("../src/state.js")>()),
  getLive: () => ({ send: (m: unknown) => sent.push(m) }),
}));

const { PermissionGrantCard, PermissionGrantedCard } = await import(
  "../src/components/PermissionGrantCard.js"
);
const { buildItems } = await import("../src/state.js");

afterEach(() => {
  cleanup();
  sent.length = 0;
});

const req = (input: Record<string, string>): PermissionRequestInfo => ({
  requestId: "perm_1",
  agentId: "a1",
  agentName: "Ada",
  projectId: null,
  tool: "request_permission",
  input,
  reasons: [],
  danger: [],
  createdAt: new Date().toISOString(),
  sessionId: "s1",
});

describe("the permission card", () => {
  it("says who, what and why in Italian, and allows from the button", async () => {
    lang.value = "it";
    const r = render(
      <PermissionGrantCard
        r={req({ kind: "credential", name: "gitea_token", why: "to push the fix" })}
      />,
    );
    expect(r.getByText("Ada ti chiede un permesso")).toBeTruthy();
    expect(r.getByText("Uso di una chiave")).toBeTruthy();
    expect(r.getByText(/gitea_token/)).toBeTruthy();
    expect(r.getByText("Perché: to push the fix")).toBeTruthy();
    const yes = r.getByRole("button", { name: "Consenti" }) as HTMLButtonElement;
    // Its buttons turn on after a moment (3.5.6), like every request's.
    expect(yes.disabled).toBe(true);
    await waitFor(() => expect(yes.disabled).toBe(false), { timeout: 2000 });
    fireEvent.click(yes);
    expect(sent).toEqual([
      { type: "permission.resolve", requestId: "perm_1", decision: "allow", remember: false },
    ]);
  });

  it("speaks English and a no is a deny", async () => {
    lang.value = "en";
    const r = render(
      <PermissionGrantCard r={req({ kind: "machine", name: "web", why: "deploy" })} />,
    );
    expect(r.getByText("Ada asks you a permission")).toBeTruthy();
    expect(r.getByText("Access to a machine")).toBeTruthy();
    const no = r.getByRole("button", { name: "Deny" }) as HTMLButtonElement;
    await waitFor(() => expect(no.disabled).toBe(false), { timeout: 2000 });
    fireEvent.click(no);
    expect(sent).toEqual([
      { type: "permission.resolve", requestId: "perm_1", decision: "deny", remember: false },
    ]);
  });

  it("an unknown kind reads as an action", () => {
    lang.value = "en";
    const r = render(<PermissionGrantCard r={req({ kind: "weird", name: "x", why: "y" })} />);
    expect(r.getByText("An action")).toBeTruthy();
  });
});

describe("what God decided (2026-12-03): read only, in the conversation", () => {
  const e = (action: "granted" | "revoked") =>
    ({
      seq: 7,
      type: "permission.granted",
      payload: {
        by: "g1",
        byName: "God",
        agentId: "a1",
        agentName: "Ada",
        kind: "credential",
        name: "gitea_token",
        why: "to push the fix",
        action,
        via: "request",
      },
    }) as unknown as import("@redgiant/protocol").Event;

  it("becomes a grant item, without buttons, in both languages", () => {
    const [item] = buildItems([e("granted")]);
    expect(item).toMatchObject({
      kind: "grant",
      god: "God",
      agent: "Ada",
      permission: "credential",
      name: "gitea_token",
      revoked: false,
    });
    if (item?.kind !== "grant") throw new Error("not a grant");
    lang.value = "it";
    const r = render(<PermissionGrantedCard {...item} />);
    expect(r.getByText("God ha consentito a Ada")).toBeTruthy();
    expect(r.getByText("Perché: to push the fix")).toBeTruthy();
    expect(r.queryAllByRole("button")).toHaveLength(0);
    cleanup();
    lang.value = "en";
    const en = render(<PermissionGrantedCard {...item} />);
    expect(en.getByText("God allowed Ada")).toBeTruthy();
  });

  it("a revoke says so", () => {
    lang.value = "en";
    const [item] = buildItems([e("revoked")]);
    if (item?.kind !== "grant") throw new Error("not a grant");
    const r = render(<PermissionGrantedCard {...item} />);
    expect(r.getByText("God took it back from Ada")).toBeTruthy();
  });
});
