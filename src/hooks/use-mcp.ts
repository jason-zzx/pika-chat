"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useAccountUserId } from "@/hooks/use-account-user";
import { listMcpGrants, listMcpServers, mutateMcpServer, setMcpGrants, testMcpServer } from "@/lib/api/mcp";

const root = (userId: string | null) => ["mcp", userId] as const;
const grants = (userId: string | null, id: string) => [...root(userId), "grants", id] as const;

export function useMcpServers() {
  const userId = useAccountUserId();
  return useQuery({ queryKey: [...root(userId), "servers"], queryFn: ({ signal }) => listMcpServers(signal), enabled: !!userId });
}

export function useMcpGrants(id: string) {
  const userId = useAccountUserId();
  const client = useQueryClient();
  const query = useQuery({ queryKey: grants(userId, id), queryFn: ({ signal }) => listMcpGrants(id, signal), enabled: !!userId });
  const save = useMutation({
    mutationFn: setMcpGrants,
    onSettled: async (_data, error, { assistantId }) => {
      const queryKey = error ? root(userId) : grants(userId, assistantId);
      await client.cancelQueries({ queryKey });
      await client.invalidateQueries({ queryKey });
    },
  });
  return { query, save };
}

export function useMcpTest() {
  return useMutation({ mutationFn: testMcpServer, gcTime: 0 });
}

export function useMcpChange() {
  const userId = useAccountUserId();
  const client = useQueryClient();
  return useMutation({
    mutationFn: mutateMcpServer, gcTime: 0,
    onSettled: async () => {
      const queryKey = root(userId);
      await client.cancelQueries({ queryKey });
      await client.invalidateQueries({ queryKey });
    },
  });
}
