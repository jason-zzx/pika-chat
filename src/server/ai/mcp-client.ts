import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

import { createMCPClient, MCPClientError, type ListToolsResult, type MCPClient } from "@ai-sdk/mcp";

import { PROVIDER_API_FORMATS, type ProviderApiFormat } from "@/lib/provider-format";
import { httpErrorStatus } from "./diagnostics";

export type McpTool = Pick<ListToolsResult["tools"][number], "name" | "description" | "annotations"> & {
  inputSchema: Record<string, unknown>;
};
export type McpConnection = {
  url: string;
  headers?: Record<string, string>;
  onUnauthorized?: (challenge: string | null) => void;
} | ((signal: AbortSignal) => Promise<MCPClient>);
const MAX_BYTES = 4 * 1024 * 1024;

export function mcpFailure(error: unknown) {
  if (!MCPClientError.isInstance(error)) return { rejected: false, codes: {} };
  const { code: rpcCode, statusCode } = error;
  // @ai-sdk/mcp 2.0.104 synthesizes a JSON-RPC error on premature SSE EOF.
  // This is neither a server code nor confirmation that a write was rejected.
  const lost = rpcCode === -32000 && error.message.startsWith("MCP HTTP Transport Error: SSE stream ended before the response");
  const httpStatus = httpErrorStatus(statusCode);
  return {
    rejected: !lost && (rpcCode !== undefined ||
      (httpStatus !== undefined && httpStatus < 500 && httpStatus !== 408)),
    codes: {
      ...(httpStatus !== undefined && { httpStatus }),
      ...(!lost && rpcCode !== undefined && { rpcCode }),
    },
  };
}

// All three adapters transport JSON Schema. Do not guess vendor-specific
// restrictions from one relay. MCP function arguments must be objects.
export function excludedMcpFormats({ inputSchema }: McpTool): readonly ProviderApiFormat[] {
  return inputSchema.type === "object" ? [] : PROVIDER_API_FORMATS;
}

// Even with maxRetries: 0, the modern SDK can repeat tools/call on
// input_required. Scope the transport guard to one explicit call, not the
// shared client or the arguments (parallel identical requests are legal).
const currentCall = new AsyncLocalStorage<{ sent: boolean }>();
export function callMcpTool(client: MCPClient, params: Parameters<MCPClient["callTool"]>[0], dispatch = { sent: false }) {
  return currentCall.run(dispatch, () => client.callTool(params));
}

export function boundedMcpResponse(response: Response) {
  if (!response.body) return response;
  let bytes = 0;
  const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > MAX_BYTES) throw new Error("MCP response too large");
      controller.enqueue(chunk);
    },
  }));
  return new Response(body, { status: response.status, headers: response.headers });
}

export function connectMcp(connection: McpConnection, signal?: AbortSignal): Promise<MCPClient> {
  if (typeof connection === "function") {
    const deadline = AbortSignal.timeout(10_000);
    return connection(signal ? AbortSignal.any([signal, deadline]) : deadline);
  }
  let denied: MCPClientError | undefined;
  return createMCPClient({
    maxRetries: 0,
    initializationOptions: { signal, timeout: 10_000 },
    transport: {
      type: "http", url: connection.url, headers: connection.headers, redirect: "error",
      async fetch(url, init) {
        const method = init?.method === "POST" && typeof init.body === "string" ? JSON.parse(init.body).method : undefined;
        // The SDK otherwise falls back to legacy initialize after a modern 401.
        if (denied && method === "initialize") throw denied;
        if (method === "tools/call") {
          const dispatch = currentCall.getStore();
          if (!dispatch || dispatch.sent) throw new Error("Untracked or repeated MCP tool request");
          init?.signal?.throwIfAborted();
          dispatch.sent = true;
        }
        const response = await fetch(url, {
          ...init, cache: "no-store",
          signal: init?.method === "DELETE" ? AbortSignal.timeout(2_000) : init?.signal,
        });
        if (response.status === 401 && connection.onUnauthorized &&
          (method === "server/discover" || method === "initialize" || method === "tools/list")) {
          connection.onUnauthorized(response.headers.get("www-authenticate"));
          if (method !== "tools/list") {
            void response.body?.cancel();
            denied = new MCPClientError({ message: "MCP handshake rejected", statusCode: 401 });
            throw denied;
          }
        }
        return boundedMcpResponse(response);
      },
    },
  });
}

/** Never publish a partial page or persist server instructions and metadata. */
export async function discoverMcp(connection: McpConnection): Promise<McpTool[]> {
  const signal = AbortSignal.timeout(20_000);
  const client = await connectMcp(connection, signal);
  try {
    const tools = new Map<string, McpTool>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    let bytes = 0;
    for (;;) {
      const page = await client.listTools({ params: { cursor }, options: { signal } });
      for (const { name, description, annotations, inputSchema } of page.tools) {
        const tool = { name, description, annotations, inputSchema };
        const size = Buffer.byteLength(JSON.stringify(tool));
        bytes += size;
        if (!name.trim() || name.length > 256 || /[\p{Cc}\p{Cs}]/u.test(name) || tools.has(name) ||
          tools.size >= 1000 || size > 128 * 1024 || bytes > MAX_BYTES) throw new Error("Invalid MCP catalog");
        tools.set(name, tool);
      }
      cursor = page.nextCursor;
      if (cursor === undefined) return [...tools.values()];
      if (cursors.has(cursor) || cursors.size >= 100) throw new Error("Invalid MCP pagination");
      cursors.add(cursor);
    }
  } finally {
    await client.close();
  }
}
