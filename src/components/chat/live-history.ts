import type { ChatUIMessage } from "@/lib/schemas/chat";

/**
 * Delete/select while a reply streams: every row comes from the server except
 * the version being generated, whose local copy is newer than any checkpoint.
 * When its group now shows another version, the live copy is still kept
 * (appended; `visibleLiveHistory` hides it): both stream writers locate it by
 * id, and a missing one would be appended by the SDK or written over the
 * regenerate target row by the regenerate loop.
 */
export function mergeLiveHistory(
  canonical: ChatUIMessage[],
  live: ChatUIMessage | undefined,
): ChatUIMessage[] {
  if (!live) {
    return canonical;
  }
  return canonical.some((message) => message.id === live.id)
    ? canonical.map((message) => (message.id === live.id ? live : message))
    : [...canonical, live];
}

/**
 * What the list renders while a version is generated. The live version is
 * hidden while its group shows another version. Otherwise it takes the
 * group's version list from the server history: its stream metadata was
 * captured when the turn started and goes stale once a sibling is deleted.
 */
export function visibleLiveHistory(
  messages: ChatUIMessage[],
  liveId: string | undefined,
  canonical: ChatUIMessage[] | undefined,
): ChatUIMessage[] {
  const live = messages.find((message) => message.id === liveId);
  if (!live) {
    return messages;
  }
  const groupId = live.metadata?.groupId ?? live.id;
  if (
    messages.some(
      (message) =>
        message !== live && (message.metadata?.groupId ?? message.id) === groupId,
    )
  ) {
    return messages.filter((message) => message !== live);
  }
  const versionIds = canonical?.find((message) =>
    message.metadata?.versionIds?.includes(live.id),
  )?.metadata?.versionIds;
  if (
    !versionIds ||
    versionIds.join() === live.metadata?.versionIds?.join()
  ) {
    return messages;
  }
  return messages.map((message) =>
    message === live
      ? {
          ...live,
          metadata: {
            ...live.metadata,
            versionIds,
            versionCount: versionIds.length,
            versionIndex: versionIds.indexOf(live.id) + 1,
          },
        }
      : message,
  );
}
