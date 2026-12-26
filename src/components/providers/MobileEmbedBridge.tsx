"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { topicKeys } from "@/components/chat/use-chat-history";
import { availableModelKeys } from "@/components/provider/use-available-models";
import { providerConfigKeys } from "@/components/provider/use-provider-configs";
import { searchProviderKeys } from "@/components/search/use-search-providers";
import { useAccountUserId } from "@/hooks/use-account-user";
import { fileKeys } from "@/hooks/use-file-limits";
import { knowledgeKeys } from "@/hooks/use-knowledge";
import { mcpKeys } from "@/hooks/use-mcp";
import { memoryKeys } from "@/hooks/use-memories";
import { modelPreferencesKeys } from "@/hooks/use-model-preferences";
import { usePikaNative } from "@/hooks/use-pika-native";
import { skillKeys } from "@/hooks/use-skills";
import { useStableCallback } from "@/hooks/use-stable-callback";
import { assistantKeys } from "@/lib/api/assistant-keys";
import { parseAssistantPath } from "@/lib/assistant-path";
import { writeHitQueue } from "@/lib/search-hit-queue";
import { TEMP_DRAFT_PREFIX, useComposerStore } from "@/stores/composer-store";
import { useTemporaryTopicStore } from "@/stores/temporary-topic-store";

function activeDraftKeys(drafts: Record<string, string>): string[] {
  return Object.entries(drafts)
    .filter(
      ([key, value]) =>
        !key.startsWith(TEMP_DRAFT_PREFIX) && value.trim().length > 0,
    )
    .map(([key]) => key)
    .sort();
}

/**
 * Bridges Expo mobile host events (navigate / invalidate / refresh) and
 * captures same-origin `/settings/*` link clicks inside the persistent chat
 * WebView so they open in the native settings / embed flow instead of
 * navigating the chat WebView away.
 */
export default function MobileEmbedBridge() {
  const native = usePikaNative();
  const router = useRouter();
  const queryClient = useQueryClient();
  const userId = useAccountUserId();

  const handleHostEvent = useStableCallback((event: MobileHostEvent) => {
    if (event.type === "navigate") {
      if (event.searchHitQueue) {
        writeHitQueue(event.searchHitQueue);
      }
      if (parseAssistantPath(event.path).topicId === undefined) {
        useTemporaryTopicStore.getState().requestLeaveTemporaryTopic();
      }
      router.replace(event.path);
      return;
    }
    if (event.type === "refresh") {
      router.refresh();
      return;
    }
    const domainKeys: Record<
      MobileInvalidateDomain,
      readonly (readonly unknown[])[]
    > = {
      assistants: [assistantKeys.all],
      topics: [assistantKeys.all, topicKeys.all],
      models: [availableModelKeys.all, providerConfigKeys.all],
      preferences: [modelPreferencesKeys.all],
      memories: [memoryKeys.all(userId)],
      knowledge: [knowledgeKeys.all(userId)],
      mcp: [mcpKeys.all(userId)],
      skills: [skillKeys.all(userId)],
      search: [searchProviderKeys.all],
      files: [fileKeys.all],
    };
    for (const domain of event.domains) {
      for (const queryKey of domainKeys[domain]) {
        void queryClient.invalidateQueries({ queryKey });
      }
    }
  });

  useEffect(() => {
    const mobile = native?.mobile;
    if (!mobile) {
      return;
    }

    const unsubscribe = mobile.onHostEvent(handleHostEvent);

    const handleClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      const anchor =
        event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (
        !(anchor instanceof HTMLAnchorElement) ||
        anchor.hasAttribute("download") ||
        anchor.target === "_blank" ||
        anchor.origin !== window.location.origin
      ) {
        return;
      }
      if (
        anchor.pathname !== "/settings" &&
        !anchor.pathname.startsWith("/settings/")
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      mobile.openNativeRoute(`${anchor.pathname}${anchor.search}${anchor.hash}`);
    };

    document.addEventListener("click", handleClick, true);

    let lastDraftKeys = activeDraftKeys(useComposerStore.getState().drafts);
    mobile.reportDraftKeys(lastDraftKeys);
    const unsubscribeDrafts = useComposerStore.subscribe((state) => {
      const nextKeys = activeDraftKeys(state.drafts);
      if (
        lastDraftKeys.length === nextKeys.length &&
        lastDraftKeys.every((key, index) => key === nextKeys[index])
      ) {
        return;
      }
      lastDraftKeys = nextKeys;
      mobile.reportDraftKeys(nextKeys);
    });

    return () => {
      document.removeEventListener("click", handleClick, true);
      unsubscribeDrafts();
      unsubscribe();
    };
  }, [native, handleHostEvent]);

  return null;
}
