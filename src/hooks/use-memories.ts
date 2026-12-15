"use client";

import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useAccountUserId } from "@/hooks/use-account-user";
import { updateAssistant } from "@/lib/api/assistant";
import { assistantKeys } from "@/lib/api/assistant-keys";
import { getMemoryActivity, listMemories, mutateMemory, type MemoryMutation } from "@/lib/api/memory";
import type { AssistantTree } from "@/lib/schemas/assistant";

export const memoryKeys = {
  all: (userId: string | null) => ["memories", userId] as const,
  assistant: (userId: string | null, id: string) => [...memoryKeys.all(userId), id] as const,
  list: (userId: string | null, id: string) => [...memoryKeys.assistant(userId, id), "list"] as const,
  activity: (userId: string | null, id: string, topic: string, message: string) =>
    [...memoryKeys.assistant(userId, id), "activity", topic, message] as const,
  toggle: (userId: string | null, id: string | undefined) => [...memoryKeys.all(userId), id, "toggle"] as const,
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

export function useMemoryToggle(assistantId: string | undefined) {
  const client = useQueryClient();
  const userId = useAccountUserId();
  const mutationKey = memoryKeys.toggle(userId, assistantId);
  const treeKey = assistantKeys.tree(userId);
  // The pending guard survives a route change to a different topic of this assistant.
  const pending = useIsMutating({ mutationKey }) > 0;
  const mutation = useMutation({
    mutationKey,
    mutationFn: ({ id, memoryEnabled }: { id: string; memoryEnabled: boolean }) =>
      updateAssistant(id, { memoryEnabled }),
    onSuccess: async (saved) => {
      await client.cancelQueries({ queryKey: treeKey });
      client.setQueryData<AssistantTree>(treeKey, (tree) => tree && ({
        assistants: tree.assistants.map((row) => row.id === saved.id
          ? { ...row, memoryEnabled: saved.memoryEnabled } : row),
      }));
      void client.invalidateQueries({ queryKey: treeKey });
    },
  });
  return { pending, setMemory: mutation.mutate };
}
