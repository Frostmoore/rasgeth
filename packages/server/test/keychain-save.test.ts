import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentSession } from "@redgiant/agent";
import { EventStore, migrate } from "@redgiant/events";
import { requestSentence } from "@redgiant/protocol";
import { FakeProvider, ProviderRegistry } from "@redgiant/providers";
import { describe, expect, it } from "vitest";
import { keychainSaveTool } from "../src/keychain-save.js";
import { type MasterKeyStore, Vault } from "../src/vault.js";
import { memoryDb } from "./pglite.js";

const memKeys = (): MasterKeyStore => {
  let key: Buffer | null = null;
  return {
    kind: "file",
    load: async () => key,
    save: async (k: Buffer) => {
      key = k;
    },
  };
};

async function vault() {
  const dir = join(await mkdtemp(join(tmpdir(), "rg-kcs-")), "keychain");
  const v = new Vault({ dir, keyStores: [memKeys()] });
  await v.open();
  return v;
}

const PW1 = "Zx9-secret-ONE-4471";
const PW2 = "Qw3-secret-TWO-8820";
const batch = {
  service: "Cliente Rossi",
  entries: [
    { label: "NAS", group: "Server", username: "admin", value: PW1 },
    { label: "PC03", group: "PC/Ufficio", value: PW2, notes: "stanza 2" },
  ],
};

describe("Vault.saveBatch and keychain_save", () => {
  it("saves under service/group with unique derived names and no hosts", async () => {
    const v = await vault();
    const t = keychainSaveTool("me", v);
    const out = await t.run(t.schema?.parse(batch), {} as never);
    expect(String(typeof out === "string" ? out : out.content)).toContain(
      "2 new, 0 updated, 0 skipped",
    );
    const list = v.entriesOf("me");
    expect(list.map((e) => [e.service, e.group, e.label, e.name, e.hosts])).toEqual([
      ["Cliente Rossi", "Server", "NAS", "cliente-rossi-server-nas", []],
      ["Cliente Rossi", "PC/Ufficio", "PC03", "cliente-rossi-pc-ufficio-pc03", []],
    ]);
    // Defaults like other new entries
    expect(list[0]?.allow.allAgents).toBe(true);
    expect(list[0]?.ask).toBe("session");
  });

  it("updates the same service+group+label+username, skips identical, suffixes taken names", async () => {
    const v = await vault();
    await v.saveBatch("me", "Cliente Rossi", [
      { group: "Server", label: "NAS", username: "admin", value: PW1 },
    ]);
    const again = await v.saveBatch("me", "cliente rossi", [
      { group: "server", label: "nas", username: "ADMIN", value: PW1 },
      { group: "Server", label: "NAS", username: "root", value: PW2 },
      { group: "Server", label: "", value: "x" },
    ]);
    // identical: skipped; other username: new with -2; empty label: skipped
    expect(again).toMatchObject({ saved: 1, updated: 0, skipped: 2 });
    const changed = await v.saveBatch("me", "Cliente Rossi", [
      { group: "Server", label: "NAS", username: "admin", value: "new-pass-123" },
    ]);
    expect(changed).toMatchObject({ saved: 0, updated: 1, skipped: 0 });
    expect(v.entriesOf("me").map((e) => e.name)).toEqual([
      "cliente-rossi-server-nas",
      "cliente-rossi-server-nas-2",
    ]);
    expect(v.reveal("me", v.entriesOf("me")[0]?.id ?? "")).toBe("new-pass-123");
  });

  it("rejects bad groups in the tool's schema and caps the batch", async () => {
    const v = await vault();
    const t = keychainSaveTool("me", v);
    const bad = t.schema?.safeParse({
      service: "S",
      entries: [{ label: "a", value: "b", group: "a//b" }],
    });
    expect(bad?.success).toBe(false);
    const many = t.schema?.safeParse({
      service: "S",
      entries: Array.from({ length: 501 }, (_, n) => ({ label: `l${n}`, value: "v" })),
    });
    expect(many?.success).toBe(false);
  });

  it("moves, allows and deletes a whole group", async () => {
    const v = await vault();
    await v.saveBatch("me", "Rossi", [
      { group: "PC/Ufficio", label: "A", value: "aaaaaaaa" },
      { group: "PC", label: "B", value: "bbbbbbbb" },
      { group: "Server", label: "C", value: "cccccccc" },
    ]);
    const moved = await v.moveScope(
      "me",
      { service: "Rossi", group: "PC" },
      { service: "Bianchi", group: "Postazioni" },
    );
    expect(moved).toBe(2);
    const where = (label: string) => {
      const e = v.entriesOf("me").find((x) => x.label === label);
      return [e?.service, e?.group ?? ""];
    };
    expect(where("A")).toEqual(["Bianchi", "Postazioni/Ufficio"]);
    expect(where("B")).toEqual(["Bianchi", "Postazioni"]);
    expect(where("C")).toEqual(["Rossi", "Server"]);
    const allow = { allAgents: false, god: false, agents: [], tools: [], automations: [] };
    expect(await v.allowScope("me", { service: "Bianchi", group: "" }, allow)).toBe(2);
    expect(v.entriesOf("me").find((x) => x.label === "A")?.allow.allAgents).toBe(false);
    expect(v.entriesOf("me").find((x) => x.label === "C")?.allow.allAgents).toBe(true);
    expect(await v.removeScope("me", { service: "Bianchi", group: "Postazioni/Ufficio" })).toEqual({
      removed: 1,
      kept: 0,
    });
    expect(v.entriesOf("me").map((e) => e.label)).toEqual(["B", "C"]);
  });
});

describe("keychain_save in a session: no value in the log nor in the history", () => {
  it("redacts the recorded call, the request the person sees, and what goes back to the model", async () => {
    const { db } = await memoryDb();
    await migrate(db);
    const store = new EventStore(db);
    const v = await vault();
    const permission: unknown[] = [];
    const fake = new FakeProvider([
      { toolCalls: [{ name: "keychain_save", input: batch }] },
      { text: "Done." },
    ]);
    const s = await AgentSession.start({
      store,
      providers: new ProviderRegistry().register(fake),
      model: { provider: "fake", model: "m1", effort: "medium" },
      system: "test",
      tools: [keychainSaveTool("me", v)],
      sessionId: "s-kc",
      projectId: "p1",
      permission: async (call) => {
        permission.push(call.input);
        return { allow: true };
      },
    } as never);
    await s.send("save them");
    const events = JSON.stringify(await store.list({ sessionId: "s-kc" }));
    for (const pw of [PW1, PW2]) {
      expect(events).not.toContain(pw);
      expect(JSON.stringify(fake.requests)).not.toContain(pw);
      expect(JSON.stringify(permission)).not.toContain(pw);
      expect(JSON.stringify(s.messages)).not.toContain(pw);
    }
    expect(events).toContain("•••");
    expect(events).toContain("NAS");
    // The real values reached the tool: saved
    expect(v.entriesOf("me")).toHaveLength(2);
    expect(v.reveal("me", v.entriesOf("me")[0]?.id ?? "")).toBe(PW1);
  });

  it("the request text lists service, groups and labels with counts, no values", () => {
    const it = requestSentence("it", "keychain_save", batch);
    const en = requestSentence("en", "keychain_save", batch);
    expect(it).toContain("2 credenziali");
    expect(it).toContain("«Cliente Rossi»");
    expect(it).toContain("Server (1: NAS)");
    expect(it).toContain("PC/Ufficio (1: PC03)");
    expect(en).toContain("Saves 2 credentials");
    for (const t of [it, en]) {
      expect(t).not.toContain(PW1);
      expect(t).not.toContain(PW2);
    }
  });
});
