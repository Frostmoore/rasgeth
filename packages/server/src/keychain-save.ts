// keychain_save (2026-12-22, the person: «Mi pare ridicolo doverle salvare una per una»): an agent
// that gathered credentials from files and messages saves them in the person's keychain in ONE
// call, grouped by service and sub-service. The policy asks the person once for the whole batch
// (`KEYCHAIN_SAVE`, an ordinary request that follows their rules and classifier). The tool's input
// is redacted everywhere but here (`Tool.redact`): the log, the history and the request show
// services, groups and labels, never a value.
import type { Tool } from "@redgiant/agent";
import { redactKeychainSave, VaultGroup } from "@redgiant/protocol";
import { z } from "zod";
import type { Vault } from "./vault.js";

export const KEYCHAIN_SAVE_MAX = 500;

const Entry = z.object({
  label: z.string().trim().min(1).max(120),
  group: VaultGroup.optional(),
  username: z.string().max(200).optional(),
  value: z.string().min(1).max(20_000),
  url: z.string().max(500).optional(),
  address: z.string().trim().max(64).optional(),
  hosts: z.array(z.string().min(1).max(200)).max(20).optional(),
  notes: z.string().max(4000).optional(),
});

const Input = z.object({
  service: z.string().trim().min(1).max(80),
  group: VaultGroup.optional(),
  entries: z.array(Entry).min(1).max(KEYCHAIN_SAVE_MAX),
});

export function keychainSaveTool(ownerId: string, vault: Vault): Tool {
  return {
    def: {
      name: "keychain_save",
      description: `Save credentials you gathered (from any file or message: txt, pdf, chats, notes) in the person's keychain, in ONE call for the whole batch (up to ${KEYCHAIN_SAVE_MAX}). Group them by service and sub-service: service is the client or product (e.g. "Cliente Rossi"), group a path under it (e.g. "Server" or "PC/Ufficio"), and each entry has a label (e.g. "PC03"), the value (the password or key) and optionally username, url, address, hosts and notes. The person is asked once and sees only services, groups and labels; values never appear in the conversation log. An entry with the same service, group, label and username is updated, not duplicated. hosts stay empty unless you know them: nothing is used anywhere until the person decides. Never repeat the values in your answers.`,
      inputSchema: {
        type: "object",
        properties: {
          service: {
            type: "string",
            description: "the client or product the credentials belong to",
          },
          group: {
            type: "string",
            description: 'optional path under the service, "/" separated, up to 6 levels',
          },
          entries: {
            type: "array",
            maxItems: KEYCHAIN_SAVE_MAX,
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                group: { type: "string", description: "added to the path above" },
                username: { type: "string" },
                value: { type: "string" },
                url: { type: "string" },
                address: { type: "string" },
                hosts: { type: "array", items: { type: "string" } },
                notes: { type: "string" },
              },
              required: ["label", "value"],
            },
          },
        },
        required: ["service", "entries"],
      },
    },
    schema: Input,
    redact: redactKeychainSave,
    async run(i: z.output<typeof Input>) {
      if (!vault.ready)
        return { content: "The keychain is closed on this computer.", isError: true };
      const top = i.group ?? "";
      const r = await vault.saveBatch(
        ownerId,
        i.service,
        i.entries.map((e) => ({
          group: [top, e.group ?? ""].filter(Boolean).join("/"),
          label: e.label,
          username: e.username,
          value: e.value,
          url: e.url,
          address: e.address,
          hosts: e.hosts,
          notes: e.notes,
        })),
      );
      return `Saved in the keychain under "${i.service}": ${r.saved} new, ${r.updated} updated, ${r.skipped} skipped (already the same or incomplete). Nothing is used anywhere yet: the person decides in Settings > Keychain which hosts and agents may use each one. Do not repeat the values.`;
    },
  } as Tool;
}
