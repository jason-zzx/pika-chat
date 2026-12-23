"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";

import { assistantKeys } from "@/components/assistant/use-assistants";
import { configureChatPool } from "@/components/chat/chat-pool";
import {
  chatKeys,
  topicKeys,
} from "@/components/chat/use-chat-history";
import { memoryKeys } from "@/hooks/use-memories";
import { useAccountUserId } from "@/hooks/use-account-user";
import { isDefaultTopicTitle } from "@/i18n/defaults";
import { useActiveGenerations } from "@/hooks/use-active-generations";
import { useStableCallback } from "@/hooks/use-stable-callback";
import { assistantTopicHref } from "@/lib/assistant-path";
import { truncateForHost } from "@/lib/truncate-for-host";
import { getTopic, waitForTopicTitle } from "@/lib/api/topic";
import type { TopicDetail } from "@/lib/schemas/topic";
import {
  findGenerationByRequest,
  generationKeys,
} from "@/lib/api/generation";
import { apiErrorCode } from "@/lib/api/error-message";
import {
  forgetPendingGenerationRequest,
  listPendingGenerationRequests,
} from "@/lib/pending-generation-requests";
import {
  localStreamingTopics,
  syncServerStreamingTopics,
} from "@/lib/streaming-topics";

/**
 * Wires the chat pool's module-level side effects to app services. The pool
 * itself is hook-free so its handlers keep working after every ChatView has
 * unmounted (a stream finishing while the user sits on a settings page still
 * invalidates the tree/history caches). Only server-generated titles need
 * a wait here; the browser refreshes its own titles after saving them.
 *
 * Everything account-owned here is keyed by the signed-in user id: the
 * QueryClient and the pool live for the whole document, so an unscoped key
 * would leak one account's task ids into a document that changed accounts.
 */
export default function ChatPoolBridge() {
  const queryClient = useQueryClient();
  const userId = useAccountUserId();
  const tRoot = useTranslations("RootLayout");
  const tNotify = useTranslations("Chat.Notification");
  // Server-owned turns are the source of truth for the sidebar spinner: this
  // runs app-wide (not per topic), so a turn started in another tab or before
  // a refresh still shows while it runs.
  const activeGenerations = useActiveGenerations(userId);

  useEffect(() => {
    const topicIds = (activeGenerations.data?.generations ?? [])
      .map((generation) => generation.topicId)
      .filter((topicId): topicId is string => Boolean(topicId));
    syncServerStreamingTopics(topicIds, localStreamingTopics());
  }, [activeGenerations.data]);

  // Only the active summary owns the waiting state. Remember which IDs have
  // already appeared, not tool names, parameters or message content.
  const seenApprovals = useRef(new Set<string>());
  useEffect(() => {
    const current = new Set<string>();
    for (const { assistantId, topicId, pendingApprovalIds } of activeGenerations.data?.generations ?? []) {
      if (!assistantId || !topicId || !pendingApprovalIds) continue;
      for (const id of pendingApprovalIds) {
        current.add(id);
        if (!seenApprovals.current.has(id) && window.pikaNative && !window.pikaNative.trackGeneration &&
            (document.visibilityState === "hidden" || !document.hasFocus())) {
          window.pikaNative.notify({
            title: truncateForHost(tRoot("title"), 200),
            body: tNotify("approval"),
            path: assistantTopicHref(assistantId, topicId),
          });
        }
      }
    }
    seenApprovals.current = current;
  }, [activeGenerations.data, tNotify, tRoot]);

  /**
   * The turn is over server-side: refresh what the finished reply changed.
   * The history query is fetched eagerly when inactive — invalidation alone
   * only marks it stale, and the next visit's seed would then show the
   * pre-turn cache while the seed guard blocked the mount refetch.
   */
  const refreshAfterGeneration = useStableCallback((topicId: string | null) => {
    void queryClient.invalidateQueries({ queryKey: memoryKeys.all(userId) });
    void queryClient.invalidateQueries({ queryKey: assistantKeys.all });
    void queryClient.invalidateQueries({
      queryKey: generationKeys.active(userId),
    });
    if (!topicId) {
      return;
    }
    void queryClient.invalidateQueries({
      queryKey: chatKeys.history(userId, topicId),
      refetchType: "all",
    });
    // The send may have auto-compressed the history server-side; refresh
    // the detail so the marker reflects the new boundary.
    void queryClient.invalidateQueries({
      queryKey: topicKeys.detail(userId, topicId),
    });
  });

  const notifyReplyFinished = useStableCallback(
    async (topicId: string, isError: boolean) => {
      if (
        !window.pikaNative ||
        window.pikaNative.trackGeneration ||
        (document.visibilityState !== "hidden" && document.hasFocus())
      ) {
        return;
      }
      // Cache-first avoids an extra network round-trip on backgrounded mobile
      // devices; a failed cache-miss lookup (deleted topic, offline) stays silent.
      const topic =
        queryClient.getQueryData<TopicDetail>(
          topicKeys.detail(userId, topicId),
        ) ??
        (await queryClient
          .query({
            queryKey: topicKeys.detail(userId, topicId),
            queryFn: () => getTopic(topicId),
          })
          .catch(() => null));
      if (!topic) {
        return;
      }
      window.pikaNative?.notify({
        // The hosts reject titles over 200 and would drop the notification.
        title: truncateForHost(
          isDefaultTopicTitle(topic.title) ? tRoot("title") : topic.title,
          200,
        ),
        body: isError ? tNotify("failed") : tNotify("finished"),
        path: assistantTopicHref(topic.assistantId, topicId),
      });
    },
  );

  useEffect(() => {
    const dispose = configureChatPool({
      onTopicAnnounced: ({ topicId, browserTitle }) => {
        void queryClient.invalidateQueries({ queryKey: assistantKeys.all });
        if (browserTitle) return;
        // The server names the topic beside the answer; the tree refetch above
        // usually runs before that title lands, so wait for it. A topic the
        // cache already shows with a real title has no title task to wait on
        // (a new draft topic is not in the cache yet).
        const cached = queryClient.getQueryData<TopicDetail>(
          topicKeys.detail(userId, topicId),
        );
        if (cached && !isDefaultTopicTitle(cached.title)) {
          return;
        }
        // A failure (topic deleted mid-turn, signed out, offline) leaves
        // nothing to refresh; focus/visibility refetches cover the rest.
        waitForTopicTitle(topicId).then(
          (detail) => {
            queryClient.setQueryData(topicKeys.detail(userId, topicId), detail);
            return queryClient.invalidateQueries({ queryKey: assistantKeys.all });
          },
          () => undefined,
        );
      },
      onApprovalsChanged: () => {
        void queryClient.invalidateQueries({ queryKey: generationKeys.active(userId) });
      },
      invalidateAfterFinish: (topicId) => refreshAfterGeneration(topicId),
      notifyReplyFinished,
      onGeneratingChange: (active) => window.pikaNative?.setGenerating?.(active),
      onGenerationFollowed: (generationId) => window.pikaNative?.trackGeneration?.(generationId),
    });
    return () => {
      dispose();
      window.pikaNative?.setGenerating?.(false);
    };
  }, [queryClient, userId, refreshAfterGeneration, notifyReplyFinished]);

  // Reload recovery for a request whose confirmation was lost (chat task
  // §4/G2): look each stored receipt up by request id — never re-POST, which
  // would be a second model call. A found task is adopted by the normal
  // discovery/stream path; a 404 (expired, rejected, or never admitted) simply
  // retires the id. A network failure keeps it for the next visit.
  useEffect(() => {
    if (userId === null) {
      return;
    }
    const pending = listPendingGenerationRequests(userId);
    if (pending.length === 0) {
      return;
    }
    let cancelled = false;
    void (async () => {
      for (const entry of pending) {
        try {
          const { generation } = await findGenerationByRequest(
            entry.requestId,
          );
          if (cancelled) {
            return;
          }
          forgetPendingGenerationRequest(userId, entry.requestId);
          void queryClient.invalidateQueries({
            queryKey: generationKeys.active(userId),
          });
          refreshAfterGeneration(generation.topicId);
        } catch (error) {
          if (cancelled) {
            return;
          }
          // The server answered (not found / conflict / deleted target): the
          // receipt will never resolve into a task, so stop asking.
          const code = apiErrorCode(error);
          if (code === "NOT_FOUND" || code === "CONFLICT") {
            forgetPendingGenerationRequest(userId, entry.requestId);
          }
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, queryClient, refreshAfterGeneration]);

  return null;
}
