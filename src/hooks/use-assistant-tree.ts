"use client";

import { useQuery } from "@tanstack/react-query";

import { useAccountUserId } from "@/hooks/use-account-user";
import { useIsGuest } from "@/hooks/use-is-guest";
import { listAssistantTree } from "@/lib/api/assistant";
import { assistantKeys } from "@/lib/api/assistant-keys";
import { localAssistantTree } from "@/lib/demo/store";

export function useAssistantTree() {
  const userId = useAccountUserId();
  const guest = useIsGuest();
  return useQuery({
    queryKey: assistantKeys.tree(userId),
    queryFn: guest ? async () => localAssistantTree(await listAssistantTree()) : listAssistantTree,
  });
}
