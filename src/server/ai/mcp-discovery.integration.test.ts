import { toolSearch } from "ai";
import { afterAll, beforeEach, expect, it } from "vitest";
import { z } from "zod";

import { createLanguageModel } from "@/lib/ai/provider-factory";
import { FORCED_STEP_DIRECTIVE } from "@/lib/ai/search/tool";
import { turnStream } from "@/lib/ai/turn-stream";
import { PROVIDER_API_FORMATS, type ProviderApiFormat } from "@/lib/provider-format";
import type { ChatUIMessage } from "@/lib/schemas/chat";
import { drainStream, startFakeProvider } from "@/test-utils/generation-harness";
import { call, mcpTool, search, startMcpServer } from "@/test-utils/mcp-harness";
import { callMcpTool, connectMcp, discoverMcp, type McpTool } from "./mcp-client";
import { mcpExtensions, type McpCandidate } from "./mcp-tools";
import { planChatTools } from "./memory-tools";
import { toolPreview } from "./tool-preview";

const [provider, github, mirror] = await Promise.all([startFakeProvider(), startMcpServer(), startMcpServer()]);
const user: ChatUIMessage = { id: "u", role: "user", parts: [{ type: "text", text: "你好" }] };
const catalog = (tools: McpTool[], serviceName = "GitHub", serverId = serviceName): McpCandidate[] => tools.map((tool) => ({
  serverId, serviceName, grantId: tool.name, tool,
}));
const names = (index: number) => provider.calls[index]?.tools?.map((t) => t.function.name);
const system = (index: number) => provider.calls[index]?.messages?.[0]?.content;
const limited = "Some relevant MCP tools could not be loaded";

beforeEach(() => { provider.reset(); github.reset(); mirror.reset(); });
afterAll(() => { provider.close(); github.close(); mirror.close(); });

async function run(entries: McpCandidate[], format: ProviderApiFormat = "openai-compatible", sdkDefault = false) {
  const plan = await planChatTools({
    actor: { userId: "user", role: "user" }, generationId: "g", kind: "send", userMessage: user,
    input: { assistantId: "a", topicId: "t", defaultTopicTitle: "T", titleCandidate: false, actorRole: "user", historyMessageIds: [] },
    routed: [user], historySummary: null, searchTools: null, contextTokens: 32_000,
    extensions: (budget) => {
      const extension = mcpExtensions(entries, format, budget, async ({ serverId, tool }, args, signal) => {
        const client = await connectMcp({ url: serverId === "GitHub" ? github.url : mirror.url }, signal);
        try {
          const response = await callMcpTool(client, { name: tool.name, arguments: args, options: { signal, timeout: 5000 } });
          return { status: "success", durationMs: 1, arguments: toolPreview(args), result: toolPreview(response.content),
            model: { status: "success", data: response.content } };
        } finally {
          await client.close();
        }
      });
      if (extension.mcp) {
        // Exercise the SDK's tie breaking in the *original* page order too.
        const order = entries.map((entry) => entry.tool.name);
        extension.mcp.tools = new Map([...extension.mcp.tools].sort(([, a], [, b]) => order.indexOf(a.toolName) - order.indexOf(b.toolName)));
        if (sdkDefault) extension.mcp.search = toolSearch();
      }
      return extension;
    },
  });
  const stream = await turnStream({
    ...plan, messages: [user], assistantMessageId: "answer", startedAt: new Date(),
    model: createLanguageModel({ apiFormat: format, name: "local", baseUrl: provider.baseUrl, apiKey: "fixture" },
      format === "claude" ? "claude-sonnet-4-5" : format === "google" ? "gemini-2.5-flash" : "gpt-4o"),
    apiFormat: format, imageOutput: false, maxOutputTokens: 512, images: () => new TransformStream(),
    signal: new AbortController().signal, describeError: () => "provider failed",
  });
  return drainStream(stream.getReader());
}

it("does not contact any service or send a catalog on greetings (including an offline server)", async () => {
  const offline = await startMcpServer();
  offline.pages = [[mcpTool("offline_query")]];
  const cached = await discoverMcp({ url: offline.url });
  offline.close();
  for (const count of [0, 10, 130]) {
    provider.reset();
    const tools = Array.from({ length: count - 2 }, (_, index) => ({ ...mcpTool(`get_issue_${index}`), description: "PRIVATE-description" }));
    github.pages = [tools, [mcpTool("disabled_secret")]];
    mirror.pages = [[mcpTool("get_issue_0")]];
    const entries = count ? [...catalog((await discoverMcp(github)).slice(0, -1)),
      ...catalog(await discoverMcp(mirror), "Mirror"), ...catalog(cached, "Offline")] : [];
    github.reset(); mirror.reset();
    const chunks = await run(entries);
    expect(provider.calls).toHaveLength(1);
    expect(names(0)).toEqual(count ? ["searchMcpTools"] : undefined);
    expect(JSON.stringify(provider.calls)).not.toMatch(/PRIVATE-|get_issue|disabled_secret|offline_query/);
    expect([...github.requests, ...mirror.requests]).toEqual([]);
    expect(chunks.at(-1)).toMatchObject({ type: "finish", messageMetadata: { usage: { inputTokens: 5, outputTokens: 7 } } });
  }
});

it("rejects repeated pagination cursors even across otherwise valid empty pages", async () => {
  github.repeatCursor = true;
  await expect(discoverMcp(github)).rejects.toThrow("Invalid MCP pagination");
  expect(github.requests.filter(({ method }) => method === "tools/list")).toHaveLength(2);
});

it("binds no definitions for blank, non-string or oversized searches and accepts a corrected query", async () => {
  provider.steps = [[search("  "), call("searchMcpTools", { query: 42 }), search(`issue ${"x".repeat(251)}`)], [search(" issue ")]];
  await run(catalog([mcpTool("get_issue")]));
  expect(names(1)).toEqual(["searchMcpTools"]);
  expect(names(2)).toEqual(["searchMcpTools", "mcp_github_get_issue"]);
  const errors = provider.calls[1]?.messages?.filter((message) => message.role === "tool");
  expect(errors).toHaveLength(3);
  for (const error of errors ?? []) expect(error.content).toContain("Invalid input for tool searchMcpTools");
  expect(github.requests).toEqual([]);
});

it("ranks actions ahead of a shared service prefix, stably across catalog order and compared with SDK default", async () => {
  const tools = [...Array.from({ length: 8 }, (_, i) => mcpTool(`alpha_${i}`)),
    mcpTool("create_issue_comment"), mcpTool("list_issues"), mcpTool("get_issue"), mcpTool("create_issue")];
  const queries = ["github", "github issue", "issues", "请查询本周的 GitHub Issues 并汇总", "no_match"];
  const results = [];
  for (const sdk of [true, false]) {
    for (const list of [tools, tools.toReversed()]) {
      provider.reset();
      provider.steps = [queries.map(search)];
      await run(catalog(list), "openai-compatible", sdk);
      const matches = provider.calls[1]?.messages?.filter((message) => message.role === "tool").map(({ content }) =>
        z.object({ tools: z.array(z.object({ name: z.string() })) }).parse(JSON.parse(String(content))).tools.map(({ name }) => name));
      results.push(matches);
      if (sdk) continue;
      expect(matches?.[0]).toHaveLength(5);
      for (const found of matches?.slice(1, 4) ?? []) expect(found).toContain("mcp_github_list_issues");
      expect(matches?.[4]).toEqual([]);
      expect(system(1)).not.toContain(limited);
    }
  }
  expect(results[0]).not.toEqual(results[1]);
  expect(results[2]).toEqual(results[3]);
});

it("matches a service ending in s by its original name and ranks it first for a shared action", async () => {
  provider.steps = [[search("Tickets"), search("Tickets get_issue")]];
  await run([...catalog([mcpTool("get_issue")], "Admin"), ...catalog([mcpTool("get_issue")], "Tickets")]);
  const results = provider.calls[1]?.messages?.filter((message) => message.role === "tool")
    .map(({ content }) => JSON.parse(String(content)));
  const tickets = { name: "mcp_tickets_get_issue" };
  expect(results).toMatchObject([{ tools: [tickets] }, { tools: [tickets, { name: "mcp_admin_get_issue" }] }]);
});

it("binds only on the next step, handles parallel/repeated discovery, pages, details and identical remote names", async () => {
  github.pages = [[mcpTool("list_issues", true)], [mcpTool("get_issue", true)]];
  mirror.pages = [[mcpTool("get_issue", true)]];
  const entries = [...catalog(await discoverMcp(github)), ...catalog(await discoverMcp(mirror), "Mirror")];
  github.reset(); mirror.reset();
  const first = call("mcp_github_list_issues", { page: 1 });
  provider.steps = [[search("github issue"), first, search("issues")], [first],
    [call("mcp_github_list_issues", { page: 2 }), search("issues")],
    [call("mcp_github_get_issue", { id: 21 }), call("mcp_mirror_get_issue", { id: 34 })]];
  const chunks = await run(entries);
  expect(provider.calls).toHaveLength(5);
  expect(names(0)).toEqual(["searchMcpTools"]);
  expect(names(1)?.sort()).toEqual(["searchMcpTools", "mcp_github_get_issue", "mcp_github_list_issues", "mcp_mirror_get_issue"].sort());
  expect(github.calls).toEqual([{ name: "list_issues", arguments: { page: 1 } }, { name: "list_issues", arguments: { page: 2 } },
    { name: "get_issue", arguments: { id: 21 } }]);
  expect(mirror.calls).toEqual([{ name: "get_issue", arguments: { id: 34 } }]);
  expect(chunks.at(-1)).toMatchObject({ type: "finish", messageMetadata: { usage: { inputTokens: 25, outputTokens: 35 } } });
});

it.each([
  ["研发一组", "研发二组", "mcp__get_issue"],
  ["abcdefghijklmnop east", "abcdefghijklmnop west", "mcp_abcdefghijklmnop_get_issue"],
])("identifies %s and %s in search and next-step definitions and routes colliding aliases by service", async (first, second, alias) => {
  const matches = [
    { name: alias, description: `${first} / get_issue` },
    { name: `${alias}_2`, description: `${second} / get_issue: Read a ticket` },
  ];
  provider.steps = [[search("issue"), search("issu")], [call(`${alias}_2`, { id: 2 }), call(alias, { id: 1 })]];
  await run([
    ...catalog([mcpTool("get_issue", true)], first, "GitHub"),
    ...catalog([{ ...mcpTool("get_issue", true), description: "Read a ticket" }], second, "Mirror"),
  ]);
  expect(names(0)).toEqual(["searchMcpTools"]);
  // The added identity must not count as a remote description substring hit.
  expect(provider.calls[1]?.messages?.filter((m) => m.role === "tool").map((m) => JSON.parse(String(m.content))))
    .toEqual([{ tools: matches }, { tools: [] }]);
  expect(provider.calls[1]?.tools?.slice(1).map((tool) => tool.function)).toMatchObject(matches);
  expect(JSON.stringify(provider.calls)).not.toMatch(/127\.0\.0\.1|PRIVATE-/);
  expect(github.calls).toEqual([{ name: "get_issue", arguments: { id: 1 } }]);
  expect(mirror.calls).toEqual([{ name: "get_issue", arguments: { id: 2 } }]);
});

it.each([0, 1])("stops at the first unaffordable definition after %i match(es), without backfill", async (position) => {
  const tools = [mcpTool("create_issue"), mcpTool("create_issue_comment"), mcpTool("create_issue_label"), mcpTool("query")];
  const oversized = tools[position];
  if (oversized) oversized.inputSchema.description = "x".repeat(60_000);
  provider.steps = [[search("create issue"), search("query")], ...Array.from({ length: 8 }, () => [call("mcp_github_query")])];
  const chunks = await run(catalog(tools));
  expect(chunks).toContainEqual(expect.objectContaining({ type: "tool-output-available", output: { status: "success", count: position } }));
  expect(names(1)).toEqual(["searchMcpTools", ...(position ? ["mcp_github_create_issue"] : []), "mcp_github_query"]);
  expect(system(1)).toContain(limited);
  expect(names(8)).not.toContain("searchMcpTools");
  expect(names(9)).toBeUndefined();
  expect(system(9)).toContain(FORCED_STEP_DIRECTIVE);
  expect(system(9)).toContain(limited);
  expect(github.calls.map((c) => c.name)).toEqual(Array(8).fill("query"));
});

it.each(PROVIDER_API_FORMATS)("preserves complex and empty schemas after SDK discovery on %s", async (format) => {
  const complex = { type: "object", $defs: { key: { type: "string", format: "ticket-key" } },
    properties: { filter: { oneOf: [{ $ref: "#/$defs/key" }, { type: "number" }] },
      items: { type: "array", items: { type: "object", properties: { id: { anyOf: [{ type: "integer" }, { type: "null" }] } } } } },
    additionalProperties: true };
  github.pages = [[{ ...mcpTool("inspect"), inputSchema: complex }, mcpTool("empty"),
    { ...mcpTool("unsupported"), inputSchema: { type: "array" } }]];
  const entries = catalog(await discoverMcp(github));
  provider.steps = [[search("github")]];
  const chunks = await run(entries, format);
  expect(chunks.at(-1)?.type).toBe("finish");
  const requests = format === "claude" ? provider.claudeCalls : format === "google" ? provider.googleCalls : provider.calls;
  expect(requests).toHaveLength(2);
  expect(JSON.stringify(requests[0])).not.toContain("ticket-key");
  expect(JSON.stringify(requests)).not.toContain("unsupported");
  const schemas = format === "claude"
    ? z.object({ tools: z.array(z.object({ input_schema: z.unknown() })) }).parse(requests[1]).tools.map((t) => t.input_schema)
    : format === "google"
      ? z.object({ tools: z.array(z.object({ functionDeclarations: z.array(z.object({ parametersJsonSchema: z.unknown() })) })) })
        .parse(requests[1]).tools.flatMap((group) => group.functionDeclarations.map((t) => t.parametersJsonSchema))
      : z.object({ tools: z.array(z.object({ function: z.object({ parameters: z.unknown() }) })) })
        .parse(requests[1]).tools.map((t) => t.function.parameters);
  expect(schemas).toContainEqual(complex);
  expect(schemas).toContainEqual({ type: "object", properties: {} });
  expect(entries[0]?.tool.inputSchema).toEqual(complex);
});

it("does not reopen the turn on an unsupported-tools 400 after a confirmed write", async () => {
  provider.steps = [[search("create issue")], [call("mcp_github_create_issue", { title: "demo" })]];
  provider.failures.set(3, { status: 400, error: { code: "unsupported_tools", message: "PRIVATE-echo" } });
  const chunks = await run(catalog([mcpTool("create_issue")]));
  expect(provider.calls).toHaveLength(3);
  expect(github.calls).toHaveLength(1);
  expect(chunks).toContainEqual(expect.objectContaining({ type: "tool-output-available", output: expect.objectContaining({ status: "success", result: expect.anything() }) }));
  expect(chunks.some((chunk) => chunk.type === "error")).toBe(true);
  expect(JSON.stringify(chunks)).not.toContain("PRIVATE-");
});
