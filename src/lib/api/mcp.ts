import { parseEmpty, parseJson } from "@/lib/api/parse";
import { mcpGrantsSchema, mcpServerSchema, mcpToolSummarySchema, type McpFields, type McpGrants } from "@/lib/schemas/mcp";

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
