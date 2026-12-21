import { AppError } from "@/lib/api/app-error";
import { parseEmpty, parseJson } from "@/lib/api/parse";
import {
  mcpGrantsSchema, mcpOAuthFinishSchema, mcpOAuthStartResultSchema, mcpServerSchema, mcpToolSummarySchema,
  type McpFields, type McpGrants, type McpOAuthStart,
} from "@/lib/schemas/mcp";

const path = "/api/mcp-servers";
const server = (id: string) => `${path}/${encodeURIComponent(id)}`;
const grants = (assistantId: string) => `/api/assistants/${encodeURIComponent(assistantId)}/mcp-servers`;
const headers = { "content-type": "application/json" };

export async function listMcpServers(signal: AbortSignal) {
  return parseJson(await fetch(path, { signal }), (value) => mcpServerSchema.array().parse(value));
}

export async function listMcpGrants(assistantId: string, signal: AbortSignal) {
  return parseJson(await fetch(grants(assistantId), { signal }), (value) => mcpGrantsSchema.array().parse(value));
}

export async function testMcpServer(input: McpFields & { id?: string }) {
  const response = await fetch(`${path}/test`, { method: "POST", headers, body: JSON.stringify(input) });
  return parseJson(response, (value) => mcpToolSummarySchema.array().parse(value));
}

export async function startMcpOAuth(input: McpOAuthStart, signal: AbortSignal) {
  const response = await fetch(`${path}/oauth/start`, { method: "POST", headers, body: JSON.stringify(input), signal });
  return parseJson(response, (value) => mcpOAuthStartResultSchema.parse(value));
}

export async function finishMcpOAuth(ticket: string) {
  const input = mcpOAuthFinishSchema.safeParse({ ticket });
  if (!input.success) throw new AppError("VALIDATION_FAILED", 400, "mcp.oauthExpired");
  const response = await fetch(`${path}/oauth/finish`, { method: "POST", headers, body: JSON.stringify(input.data) });
  return parseJson(response, (value) => mcpServerSchema.parse(value));
}

type Change = { id?: string; fields: McpFields } | { refresh: string } | { remove: string };
export async function mutateMcpServer(change: Change) {
  if ("remove" in change) return parseEmpty(await fetch(server(change.remove), { method: "DELETE" }));
  const response = "refresh" in change ? await fetch(`${server(change.refresh)}/refresh`, { method: "POST" })
    : await fetch(change.id ? server(change.id) : path, {
      method: change.id ? "PATCH" : "POST", headers, body: JSON.stringify(change.fields),
    });
  return parseJson(response, (value) => mcpServerSchema.parse(value));
}

export async function setMcpGrants({ assistantId, ...input }: McpGrants & { assistantId: string }) {
  return parseEmpty(await fetch(grants(assistantId), { method: "PATCH", headers, body: JSON.stringify(input) }));
}
