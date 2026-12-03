import type { ChatUIMessage } from "@/lib/schemas/chat";

import { isShareable, shareKeyOf } from "./content";

/**
 * Preselection when sharing from one message's menu: the row itself plus its
 * adjacent complementary partner (question → next answer, answer → previous
 * question) when that partner is shareable. Questions and answers can be
 * deleted independently, so adjacency is never assumed.
 */
export function initialShareSelection(
  messages: ChatUIMessage[],
  key: string,
): Set<string> {
  const index = messages.findIndex((message) => shareKeyOf(message) === key);
  const message = messages[index];
  if (!message) {
    return new Set();
  }
  const partner = messages[message.role === "user" ? index + 1 : index - 1];
  const keys = new Set([key]);
  if (partner && partner.role !== message.role && isShareable(partner)) {
    keys.add(shareKeyOf(partner));
  }
  return keys;
}
