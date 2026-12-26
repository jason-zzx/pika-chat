"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { useAccountUserId } from "@/hooks/use-account-user";
import { AppError } from "@/lib/api/app-error";
import { apiErrorCode } from "@/lib/api/error-message";
import {
  finishMcpOAuth, listMcpGrants, listMcpServers, mutateMcpServer, setMcpGrants, startMcpOAuth, testMcpServer,
} from "@/lib/api/mcp";
import type { McpOAuthStart } from "@/lib/schemas/mcp";

const root = (userId: string | null) => ["mcp", userId] as const;
const grants = (userId: string | null, id: string) => [...root(userId), "grants", id] as const;

export const mcpKeys = {
  all: root,
  servers: (userId: string | null) => [...root(userId), "servers"] as const,
  grants,
};

export function useMcpServers(enabled = true) {
  const userId = useAccountUserId();
  return useQuery({
    queryKey: mcpKeys.servers(userId),
    queryFn: ({ signal }) => listMcpServers(signal),
    enabled: enabled && !!userId,
  });
}

export function useMcpGrants(id: string, enabled = true) {
  const userId = useAccountUserId();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: grants(userId, id),
    queryFn: ({ signal }) => listMcpGrants(id, signal),
    enabled: enabled && !!userId && !!id,
  });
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

function useInvalidateMcp() {
  const userId = useAccountUserId();
  const client = useQueryClient();
  return async () => {
    const queryKey = root(userId);
    await client.cancelQueries({ queryKey });
    await client.invalidateQueries({ queryKey });
  };
}

export function useMcpTest() {
  const invalidate = useInvalidateMcp();
  return useMutation({
    mutationFn: testMcpServer, gcTime: 0,
    onError: (error) => apiErrorCode(error) === "MCP_REAUTHORIZE" ? invalidate() : undefined,
  });
}

export function useMcpChange() {
  return useMutation({ mutationFn: mutateMcpServer, gcTime: 0, onSettled: useInvalidateMcp() });
}

export function useMcpOAuthStart(bridge?: PikaNativeMcpOAuth) {
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => {
    if (!pending.current) return;
    pending.current.abort();
    bridge?.cancel();
  }, [bridge]);

  return useMutation({
    gcTime: 0, networkMode: "always",
    mutationFn: async (input: McpOAuthStart) => {
      const controller = new AbortController();
      pending.current = controller;
      try {
        const returnMode = await bridge?.prepare();
        controller.signal.throwIfAborted();
        const start = await startMcpOAuth({ ...input, returnMode }, controller.signal);
        controller.signal.throwIfAborted();
        if ("redirectUri" in start) return start;
        const { authorizationUrl, requestId } = start;
        if (!bridge) {
          window.location.assign(authorizationUrl);
          return;
        }
        if (!requestId) throw new AppError("VALIDATION_FAILED", 400, "mcp.oauthExpired");
        const result = await bridge.open({ authorizationUrl, requestId });
        controller.signal.throwIfAborted();
        if (result && result.requestId !== requestId) throw new AppError("VALIDATION_FAILED", 400, "mcp.oauthExpired");
        return result;
      } finally {
        // A failed start or a redirect-URI confirmation never reaches open().
        if (!controller.signal.aborted) bridge?.cancel();
        pending.current = null;
      }
    },
  });
}

export function useMcpOAuthFinish() {
  return useMutation({ mutationFn: finishMcpOAuth, gcTime: 0, networkMode: "always", onSuccess: useInvalidateMcp() });
}
