"use client";

import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";

import { useAccountUserId } from "@/hooks/use-account-user";
import { updateAssistant } from "@/lib/api/assistant";
import { assistantKeys } from "@/lib/api/assistant-keys";
import type { Assistant, AssistantTree } from "@/lib/schemas/assistant";

/** A pending save follows the assistant across topics. Only merge the field
 * acknowledged by this request, not the server's snapshot of the other switch. */
export function useAssistantToggle<K extends "memoryEnabled" | "knowledgeEnabled">(
  assistantId: string | undefined, field: K,
) {
  const client = useQueryClient();
  const userId = useAccountUserId();
  const treeKey = assistantKeys.tree(userId);
  const mutationKey = assistantKeys.toggle(userId, assistantId, field);
  const pending = useIsMutating({ mutationKey }) > 0;
  const mutation = useMutation({
    mutationKey,
    mutationFn: (input: Pick<Assistant, "id" | K>) => updateAssistant(input.id, { [field]: input[field] }),
    onSuccess: async (saved) => {
      await client.cancelQueries({ queryKey: treeKey });
      client.setQueryData<AssistantTree>(treeKey, (tree) => tree && ({
        assistants: tree.assistants.map((row) => row.id === saved.id
          ? { ...row, [field]: saved[field] } : row),
      }));
      void client.invalidateQueries({ queryKey: treeKey });
    },
  });
  return { pending, set: mutation.mutate };
}
