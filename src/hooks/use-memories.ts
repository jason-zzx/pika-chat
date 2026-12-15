"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useAccountUserId } from "@/hooks/use-account-user";
import { getMemoryActivity, listMemories, mutateMemory, type MemoryMutation } from "@/lib/api/memory";

export const memoryKeys = {
  all: (userId: string | null) => ["memories", userId] as const,
  assistant: (userId: string | null, id: string) => [...memoryKeys.all(userId), id] as const,
  list: (userId: string | null, id: string) => [...memoryKeys.assistant(userId, id), "list"] as const,
  activity: (userId: string | null, id: string, topic: string, message: string) =>
    [...memoryKeys.assistant(userId, id), "activity", topic, message] as const,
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

export function useMemoryActivity(assistantId: string, topicId: string, messageId: string) {
  const userId = useAccountUserId();
  return useQuery({
    queryKey: memoryKeys.activity(userId, assistantId, topicId, messageId),
    queryFn: () => getMemoryActivity(topicId, messageId),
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
    // A conflict means this view is stale, too. Never retain a stale Undo.
    onSettled: () => client.invalidateQueries({ queryKey: memoryKeys.assistant(userId, assistantId) }),
  });
}
