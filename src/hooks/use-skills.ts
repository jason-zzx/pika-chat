"use client";

import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useAccountUserId } from "@/hooks/use-account-user";
import { getSkill, listAssistantSkills, listSkills, mutateSkill, previewSkill, setSkillBinding } from "@/lib/api/skills";
import type { SkillBinding } from "@/lib/schemas/skill";

const lists = (userId: string | null) => ["skills", userId, "lists"] as const;
const detail = (userId: string | null, id: string) => ["skills", userId, "detail", id] as const;
const bindings = (userId: string | null, assistantId?: string) => [...lists(userId), assistantId] as const;

export const skillKeys = {
  all: (userId: string | null) => ["skills", userId] as const,
  lists,
  detail,
  bindings,
};

export function useSkills(enabled = true) {
  const userId = useAccountUserId();
  return useQuery({
    queryKey: lists(userId), queryFn: ({ signal }) => listSkills(signal), enabled: enabled && userId !== null,
  });
}

export function useSkill(id: string) {
  const userId = useAccountUserId();
  return useQuery({
    queryKey: detail(userId, id), queryFn: ({ signal }) => getSkill(id, signal),
    enabled: userId !== null, gcTime: 0, refetchOnWindowFocus: false,
  });
}

export function useAssistantSkills(assistantId: string, enabled = true) {
  const userId = useAccountUserId();
  return useQuery({
    queryKey: bindings(userId, assistantId), queryFn: ({ signal }) => listAssistantSkills(assistantId, signal),
    enabled: enabled && userId !== null,
  });
}

export function useSkillPreview() {
  return useMutation({ mutationFn: previewSkill, gcTime: 0 });
}

export function useSkillChange() {
  const userId = useAccountUserId();
  const client = useQueryClient();
  return useMutation({
    mutationFn: mutateSkill,
    gcTime: 0,
    onSettled: async () => {
      const queryKey = lists(userId);
      await client.cancelQueries({ queryKey });
      await client.invalidateQueries({ queryKey });
    },
  });
}

export function useSkillBinding(assistantId?: string) {
  const userId = useAccountUserId();
  const client = useQueryClient();
  const mutationKey = bindings(userId, assistantId);
  const pending = useIsMutating({ mutationKey }) > 0;
  const mutation = useMutation({
    mutationKey,
    mutationFn: ({ id, ...input }: SkillBinding & { id: string }) => setSkillBinding(id, input),
    onSettled: (_data, _error, { id }) => client.invalidateQueries({ queryKey: bindings(userId, id) }),
  });
  return { pending, set: mutation.mutate };
}
