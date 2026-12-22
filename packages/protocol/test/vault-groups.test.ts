import { describe, expect, it } from "vitest";
import {
  groupProblem,
  groupWithin,
  keychainSavePlan,
  normalizeGroup,
  redactKeychainSave,
  regroup,
  VAULT_NAME_RE,
  VaultInput,
  vaultNameFor,
} from "../src/vault.js";

const base = { name: "abc", service: "Rossi", value: "v" };

describe("credential groups", () => {
  it("normalizes and validates group paths", () => {
    expect(normalizeGroup(" PC / Ufficio ")).toBe("PC/Ufficio");
    expect(VaultInput.parse({ ...base, group: " Server " }).group).toBe("Server");
    expect(VaultInput.parse(base).group).toBe("");
    expect(VaultInput.safeParse({ ...base, group: "a//b" }).success).toBe(false);
    expect(VaultInput.safeParse({ ...base, group: "a/b/c/d/e/f/g" }).success).toBe(false);
    expect(VaultInput.safeParse({ ...base, group: `${"x".repeat(61)}` }).success).toBe(false);
    expect(VaultInput.safeParse({ ...base, group: "a/b/c/d/e/f" }).success).toBe(true);
    expect(groupProblem("")).toBeUndefined();
  });
  it("moves a path and what is below it", () => {
    expect(groupWithin("PC/Ufficio", "PC")).toBe(true);
    expect(groupWithin("PCX", "PC")).toBe(false);
    expect(regroup("PC/Ufficio", "PC", "Postazioni")).toBe("Postazioni/Ufficio");
    expect(regroup("Server", "PC", "Postazioni")).toBe("Server");
    expect(regroup("PC", "PC", "")).toBe("");
  });
  it("derives unique names that fit the name rule", () => {
    const taken = new Set<string>();
    const mk = () => {
      const n = vaultNameFor("Cliente Rossi", "PC/Ufficio", "PC03", (x) => taken.has(x));
      taken.add(n);
      return n;
    };
    expect(mk()).toBe("cliente-rossi-pc-ufficio-pc03");
    expect(mk()).toBe("cliente-rossi-pc-ufficio-pc03-2");
    expect(mk()).toBe("cliente-rossi-pc-ufficio-pc03-3");
    for (const n of [
      vaultNameFor("Società è ù", "", "x", () => false),
      vaultNameFor("!!!", "", "", () => false),
      vaultNameFor("a".repeat(80), "b".repeat(50), "c".repeat(100), () => false),
    ])
      expect(n).toMatch(VAULT_NAME_RE);
  });
  it("plans and redacts a keychain_save input", () => {
    const input = {
      service: "Rossi",
      group: "Sedi",
      entries: [
        { label: "a", group: "x", value: "SECRET1" },
        { label: "b", value: "SECRET2" },
      ],
    };
    expect(keychainSavePlan(input)).toEqual({
      service: "Rossi",
      total: 2,
      groups: [
        { group: "Sedi/x", labels: ["a"] },
        { group: "Sedi", labels: ["b"] },
      ],
    });
    const red = JSON.stringify(redactKeychainSave(input));
    expect(red).not.toContain("SECRET");
    expect(red).toContain("•••");
    expect(redactKeychainSave("x")).toBe("x");
  });
});
