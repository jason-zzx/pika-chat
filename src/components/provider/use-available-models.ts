"use client";

import { useQuery } from "@tanstack/react-query";

import { useIsGuest } from "@/hooks/use-is-guest";
import { localModels } from "@/lib/demo/store";
import { listAvailableModels } from "@/lib/api/provider";

export const availableModelKeys = {
  all: ["available-models"] as const,
};

export function useAvailableModels() {
  const guest = useIsGuest();
  return useQuery({
    queryKey: availableModelKeys.all,
    queryFn: guest ? async () => {
      const [site, local] = await Promise.all([listAvailableModels(), localModels()]);
      return [...local, ...site];
    } : listAvailableModels,
  });
}
