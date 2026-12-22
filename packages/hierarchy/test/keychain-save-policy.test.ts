// keychain_save in the permission policy: one ordinary request for the whole batch, in every mode
// that lets work through; never human-only, never critical; the person's own rules decide first.
import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY, evaluate, KEYCHAIN_SAVE, type PolicySettings } from "../src/index.js";

const settings = (over: Partial<PolicySettings> = {}): PolicySettings => ({
  ...DEFAULT_POLICY,
  roots: ["/work/app"],
  home: "/home/ann",
  ...over,
});
const call = {
  callId: "c",
  name: "keychain_save",
  input: { service: "Rossi", entries: [{ label: "NAS", value: "•••" }] },
};

describe("keychain_save policy", () => {
  it("asks once in auto and manual mode, as an ordinary request", () => {
    for (const mode of ["auto", "manual"] as const) {
      const e = evaluate(mode, call, settings());
      expect(e.decision).toBe("ask");
      expect(e.danger).toContain(KEYCHAIN_SAVE);
      expect(e.critical).toEqual([]);
      expect(DEFAULT_POLICY.humanOnly).not.toContain(KEYCHAIN_SAVE);
    }
  });
  it("is refused in plan mode and follows an allow rule of the person", () => {
    expect(evaluate("plan", call, settings()).decision).toBe("deny");
    const allowed = settings({ rules: [{ tool: "keychain_save", decision: "allow" }] });
    expect(evaluate("auto", call, allowed).decision).toBe("allow");
  });
});
