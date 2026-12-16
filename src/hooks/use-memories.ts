"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useAccountUserId } from "@/hooks/use-account-user";
import { getMemoryActivity, listMemories, mutateMemory, type MemoryMutation } from "@/lib/api/memory";
import type { MemoryActivity } from "@/lib/schemas/memory";

export const memoryKeys = {
  all: (userId: string | null) => ["memories", userId] as const,
  assistant: (userId: string | null, id: string) => [...memoryKeys.all(userId), id] as const,
  list: (userId: string | null, id: string) => [...memoryKeys.assistant(userId, id), "list"] as const,
  activities: (userId: string | null, id: string) => [...memoryKeys.assistant(userId, id), "activity"] as const,
  activity: (userId: string | null, id: string, topic: string, message: string, call: string) =>
    [...memoryKeys.activities(userId, id), topic, message, call] as const,
};

export function useMemories(assistantId: string) {
  const userId = useAccountUserId();
  return useQuery({
    queryKey: memoryKeys.list(userId, assistantId),
    queryFn: () => listMemories(assistantId),
    enabled: userId !== null,
    staleTime: 0,
    gcTime: 0,
  });
}

export function useMemoryActivity(assistantId: string, topicId: string, messageId: string, toolCallId: string) {
  const userId = useAccountUserId();
  return useQuery({
    // An earlier call's in-flight snapshot can predate this call's commit.
    queryKey: memoryKeys.activity(userId, assistantId, topicId, messageId, toolCallId),
    queryFn: ({ signal }) => getMemoryActivity(topicId, messageId, signal),
    enabled: userId !== null,
    staleTime: 0,
    gcTime: 0,
  });
}

export function useMemoryMutation(assistantId: string) {
  const client = useQueryClient();
  const userId = useAccountUserId();
  return useMutation({
    mutationFn: (input: MemoryMutation) => mutateMemory(assistantId, input),
    onSettled: async (_data, error, input) => {
      const queryKey = memoryKeys.assistant(userId, assistantId);
      // Invalidation alone would reuse a pending first read from before the write.
      await client.cancelQueries({ queryKey, predicate: (query) => query.state.data === undefined });
      if (!error && "changeId" in input) {
        client.setQueriesData<MemoryActivity>({ queryKey: memoryKeys.activities(userId, assistantId) }, (activity) => {
          if (!activity?.changes.some((change) => change.id === input.changeId)) return;
          return {
            ...activity,
            changes: activity.changes.map((change) => change.id === input.changeId
              ? { ...change, status: "undone", content: null } : change),
          };
        });
      }
      // A conflict means this view is stale, too. Never retain a stale Undo.
      await client.invalidateQueries({ queryKey });
    },
  });
}
