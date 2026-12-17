"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useIsGuest } from "@/hooks/use-is-guest";
import * as site from "@/lib/api/provider";
import * as local from "@/lib/demo/providers";
import type {
  AddProviderModelInput,
  CreateProviderConfigInput,
  SyncProviderModelsInput,
  UpdateProviderConfigInput,
  UpdateProviderModelInput,
} from "@/lib/schemas/provider";

import { availableModelKeys } from "./use-available-models";

export const providerConfigKeys = {
  all: ["provider-configs"] as const,
  list: () => [...providerConfigKeys.all, "list"] as const,
};

// Kept outside `providerConfigKeys.all` so model mutations never trigger a
// redundant upstream `/models` call while the dialog closes.
export const providerDiscoveryKeys = {
  all: ["provider-discovery"] as const,
  detail: (configId: string) =>
    [...providerDiscoveryKeys.all, configId] as const,
};

export function useProviderConfigs() {
  const api = useIsGuest() ? local : site;
  return useQuery({
    queryKey: providerConfigKeys.list(),
    queryFn: api.listProviderConfigs,
  });
}

function useInvalidateProviderQueries() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: providerConfigKeys.all });
    void queryClient.invalidateQueries({ queryKey: availableModelKeys.all });
  };
}

export function useCreateProviderConfig() {
  const api = useIsGuest() ? local : site;
  const invalidate = useInvalidateProviderQueries();
  return useMutation({
    mutationFn: (input: CreateProviderConfigInput) =>
      api.createProviderConfig(input),
    onSuccess: () => {
      void invalidate();
    },
  });
}

export function useUpdateProviderConfig() {
  const api = useIsGuest() ? local : site;
  const invalidate = useInvalidateProviderQueries();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: UpdateProviderConfigInput;
    }) => api.updateProviderConfig(id, input),
    onSuccess: () => {
      void invalidate();
    },
  });
}

export function useDeleteProviderConfig() {
  const api = useIsGuest() ? local : site;
  const invalidate = useInvalidateProviderQueries();
  return useMutation({
    mutationFn: (id: string) => api.deleteProviderConfig(id),
    onSuccess: () => {
      void invalidate();
    },
  });
}

export function useDiscoverProviderModels(
  configId: string,
  enabled: boolean,
) {
  const api = useIsGuest() ? local : site;
  return useQuery({
    queryKey: providerDiscoveryKeys.detail(configId),
    queryFn: () => api.discoverProviderModels(configId),
    enabled,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

export function useSyncProviderModels() {
  const api = useIsGuest() ? local : site;
  const invalidate = useInvalidateProviderQueries();
  return useMutation({
    mutationFn: ({
      configId,
      input,
    }: {
      configId: string;
      input: SyncProviderModelsInput;
    }) => api.syncProviderModels(configId, input),
    onSuccess: () => {
      void invalidate();
    },
  });
}

export function useAddProviderModel() {
  const api = useIsGuest() ? local : site;
  const invalidate = useInvalidateProviderQueries();
  return useMutation({
    mutationFn: ({
      configId,
      input,
    }: {
      configId: string;
      input: AddProviderModelInput;
    }) => api.addProviderModel(configId, input),
    onSuccess: () => {
      void invalidate();
    },
  });
}

export function useRemoveProviderModel() {
  const api = useIsGuest() ? local : site;
  const invalidate = useInvalidateProviderQueries();
  return useMutation({
    mutationFn: ({
      configId,
      modelId,
    }: {
      configId: string;
      modelId: string;
    }) => api.removeProviderModel(configId, modelId),
    onSuccess: () => {
      void invalidate();
    },
  });
}

export function useUpdateProviderModel() {
  const api = useIsGuest() ? local : site;
  const invalidate = useInvalidateProviderQueries();
  return useMutation({
    mutationFn: ({
      configId,
      modelId,
      input,
    }: {
      configId: string;
      modelId: string;
      input: UpdateProviderModelInput;
    }) => api.updateProviderModel(configId, modelId, input),
    onSuccess: () => {
      void invalidate();
    },
  });
}
