import { KEY_PROVIDERS, OWN_SERVER_ID } from "@redgiant/protocol";
import { t } from "./i18n.js";

/** A provider id in words. */
export function providerName(id: string): string {
  if (id === "claude-subscription") return t("brainClaude");
  if (id === "chatgpt-subscription") return t("brainChatgpt");
  if (id === "local") return t("brainLocal");
  if (id === OWN_SERVER_ID) return t("brainServer");
  return KEY_PROVIDERS.find((p) => p.id === id)?.name ?? id;
}
