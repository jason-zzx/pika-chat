import "server-only";

import { createMCPTools } from "@ai-sdk/mcp";
import { jsonSchema, toolSearch, zodSchema } from "ai";
import { z } from "zod";

import type { ProviderApiFormat } from "@/lib/provider-format";
import { excludedMcpFormats, type McpTool } from "./mcp-client";
import type { ExtensionOutput, McpTurnTool, TurnExtensions } from "./memory-tools";
import type { ToolBudget } from "./tool-budget";

export type McpCandidate = { serverId: string; serviceName: string; grantId: string; tool: McpTool };
type Execute = (entry: McpCandidate, input: Record<string, unknown>, signal?: AbortSignal) => Promise<ExtensionOutput>;
const validateArguments = zodSchema(z.record(z.string(), z.unknown())).validate;
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const words = (value: string) => value.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase()
  .match(/[a-z\d]+|[^\p{ASCII}\p{P}\s]+/gu) ?? [];
const singular = (word: string) => word.replace(/([^s])s$/, "$1");
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/** The SDK restricts the supplied set to eligible deferred tools and owns
 * step-local binding. Reserve only the prefix it will actually discover. */
export function mcpExtensions(
  candidates: McpCandidate[], format: ProviderApiFormat, budget: ToolBudget, execute: Execute,
): TurnExtensions {
  const entries = candidates.filter(({ tool }) => !excludedMcpFormats(tool).includes(format));
  if (!entries.length) return {};
  const services = new Map<string, { name: string; actions: Set<string> }>();
  const tools = new Map<string, McpTurnTool & {
    service: string[]; action: string[]; description?: string; parameters: Record<string, unknown>;
  }>();
  // Stable suffixes even for non-ASCII names and colliding short forms.
  entries.sort((a, b) => compare(a.serverId, b.serverId) || compare(a.tool.name, b.tool.name));
  for (const candidate of entries) {
    const { serverId, serviceName, tool } = candidate;
    const service = services.get(serverId) ?? { name: serviceName, actions: new Set<string>() };
    const action = words(tool.name);
    for (const word of action) if (service.actions.size < 10 && !/^\d+$/.test(word)) service.actions.add(word.slice(0, 20));
    services.set(serverId, service);
    const base = `mcp_${slug(serviceName).slice(0, 16)}_${slug(tool.name).slice(0, 32)}`;
    let alias = base;
    for (let n = 2; tools.has(alias); n++) alias = `${base}_${n}`;
    const offline = createMCPTools([tool])[tool.name];
    // The SDK returns a Record; noUncheckedIndexedAccess cannot infer its keys from the input.
    if (!offline) continue;
    offline.description = `${serviceName} / ${tool.name}${tool.description ? `: ${tool.description}` : ""}`;
    // createMCPTools@2.0.104 forces additionalProperties:false, including
    // when the server explicitly allows arbitrary keys. Preserve the source.
    const parameters = { ...tool.inputSchema, type: "object" as const };
    offline.inputSchema = jsonSchema(parameters, { validate: validateArguments });
    tools.set(alias, {
      serviceName, toolName: tool.name, definition: offline,
      execute: (input, { abortSignal }) => execute(candidate, input, abortSignal),
      service: [serviceName.toLowerCase(), ...words(serviceName)], action: action.map(singular),
      description: tool.description?.toLowerCase(), parameters,
    });
  }
  let budgetLimited = false;
  const search = toolSearch({ maxResults: 5, search({ query, tools: available }) {
    // A service name like "Tickets" is an identity, not an action to singularize.
    const serviceTerms = [...new Set(words(query))];
    const terms = [...new Set(serviceTerms.map(singular))];
    const ranked = available.flatMap((match) => {
      const entry = tools.get(match.name);
      if (!entry) return [];
      const { action, service } = entry;
      const hits = terms.filter((word) => action.includes(word)).length;
      const score = (hits && hits === action.length ? 100 : 0) + hits * 10 +
        serviceTerms.filter((word) => service.includes(word)).length * 3 +
        terms.filter((word) => entry.description?.includes(word)).length;
      return score ? [{ match, score, parameters: entry.parameters }] : [];
    }).sort((a, b) => b.score - a.score || compare(a.match.name, b.match.name));
    const names: string[] = [];
    for (const { match, parameters } of ranked) {
      if (!budget.reserveDefinition(match.name, { description: match.description, parameters }, match)) {
        budgetLimited = true;
        break;
      }
      names.push(match.name);
      if (names.length === 5) break;
    }
    return names;
  } });
  search.inputSchema = z.object({ query: z.string().trim().min(1).max(256) });
  return {
    mcp: {
      tools, search, get budgetLimited() { return budgetLimited; },
      services: [...services.values()].map(({ name, actions }) => ({ name, actions: [...actions] })),
    },
  };
}
