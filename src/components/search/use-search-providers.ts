"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useIsGuest } from "@/hooks/use-is-guest";
import * as site from "@/lib/api/search-provider";
import * as local from "@/lib/demo/providers";
import type {
  ReorderSearchProvidersInput,
  SearchProvider,
  UpsertSearchProviderInput,
} from "@/lib/schemas/search-provider";

export const searchProviderKeys = {
  all: ["search-providers"] as const,
  list: () => [...searchProviderKeys.all, "list"] as const,
};

export function useSearchProviders(enabled = true) {
  const api = useIsGuest() ? local : site;
  return useQuery({
    queryKey: searchProviderKeys.list(),
    queryFn: api.listSearchProviders,
    enabled,
  });
}

function useInvalidateSearchProviders() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: searchProviderKeys.all });
  };
}

export function useUpsertSearchProvider() {
  const api = useIsGuest() ? local : site;
  const invalidate = useInvalidateSearchProviders();
  return useMutation({
    mutationFn: ({
      provider,
      input,
    }: {
      provider: SearchProvider;
      input: UpsertSearchProviderInput;
    }) => api.upsertSearchProvider(provider, input),
    onSuccess: () => {
      invalidate();
    },
  });
}

export function useDeleteSearchProvider() {
  const api = useIsGuest() ? local : site;
  const invalidate = useInvalidateSearchProviders();
  return useMutation({
    mutationFn: (provider: SearchProvider) => api.deleteSearchProvider(provider),
    onSuccess: () => {
      invalidate();
    },
  });
}

export function useReorderSearchProviders() {
  const api = useIsGuest() ? local : site;
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ReorderSearchProvidersInput) =>
      api.reorderSearchProviders(input),
    onSuccess: (settings) => {
      queryClient.setQueryData(searchProviderKeys.list(), settings);
    },
  });
}
