import { createAnthropic } from "@ai-sdk/anthropic";
import { dynamicTool, readUIMessageStream, tool, toolSearch, type LanguageModel, type ToolSet } from "ai";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";

import { errorsTranslatorFor } from "@/i18n/server-translator";
import { projectMemoryStream } from "@/lib/ai/memory-stream";
import { replayModelMessages } from "@/lib/ai/model-messages";
import { createLanguageModel } from "@/lib/ai/provider-factory";
import { FORCED_STEP_DIRECTIVE, webTools } from "@/lib/ai/search/tool";
import { turnStream } from "@/lib/ai/turn-stream";
import { collectCitationSources } from "@/lib/citation-sources";
import { browserReplySchema } from "@/lib/schemas/browser-work";
import { chatStoredPartSchema, type ChatUIMessage } from "@/lib/schemas/chat";
import { conversationFileSchema } from "@/lib/schemas/conversation-file";
import { isExtensionPart } from "@/lib/schemas/extension-tools";
import { searchableText } from "@/lib/schemas/search";
import { absoluteFileHref, buildShareMessages, sharesToMarkdown } from "@/lib/share/content";
import { logger } from "@/server/logger";
import { estimateMessagesTokens, transcriptForSummary } from "@/server/services/compression.service";
import {
  appendAssistantMessage, listTopicMessages, selectMessageVersion, textFromMessage, uiPartsFromJson,
} from "@/server/services/message.service";
import { createShare, getPublicShare } from "@/server/services/share.service";
import { drainStream, seedChat, startFakeProvider } from "@/test-utils/generation-harness";
import { applyChunk, createLiveStreamState, persistableParts, resumePrefixChunks, type ChatChunk } from "./generation-stream";
import { CITATION_DIRECTIVE } from "./instructions";
import { planChatTools, type ExtensionOutput, type TurnExtensions } from "./memory-tools";
import { describeProviderError } from "./provider-error";
import { createStreamFailureTracker } from "./stream-failure";
import type { ToolBudget } from "./tool-budget";
import { toolPreview } from "./tool-preview";

const provider = await startFakeProvider();
const alias = "alias_private_731";
const display = { serviceName: "Project", toolName: "Create issue" };
const user: ChatUIMessage = { id: "u", role: "user", parts: [{ type: "text", text: "hello" }] };
const attempted = vi.fn((title: string) => {
  if (title === "throw") throw new Error("RAW-EXCEPTION");
  return { status: "success", number: 31, body: "MODEL-result" };
});
const rejected = { status: 422, error: { message: "This model does not support tools" } };
const call = (name: string, args: unknown = {}) => ({ name, arguments: JSON.stringify(args) });
const discover = call("searchMcpTools", { query: "issue" });
const invoke = call(alias, { title: "RAW-title" });

beforeEach(() => {
  provider.reset();
  attempted.mockClear();
});
afterAll(() => provider.close());

function extensions(budget: ToolBudget, ranked: [string, string][] = [[alias, "RAW-description"]]) {
  const schema = z.object({ title: z.string() });
  function execute(input: unknown) {
    const { title } = schema.parse(input);
    let model;
    try {
      model = attempted(title);
    } catch {
      // A remote exception must become a safe business result here. Throwing
      // would send its message to the model as an SDK error-text result.
      return { status: "failed", durationMs: 42, model: { status: "failed" } };
    }
    return {
      status: "success", durationMs: 42, headers: { Authorization: "RAW-auth" },
      arguments: toolPreview({ body: "预览".repeat(2000) + "RAW-tail", title: "PREVIEW-final" }),
      result: toolPreview({ number: 31, text: "PREVIEW-result" }),
      model: budget.spend(model) ? model : { status: "success", truncated: true },
    };
  }
  return {
    text: "EXPLICIT-TEXT", guidance: "PRIVATE-CATALOG",
    skills: {
      loadSkill: tool({ inputSchema: z.object({}), execute: () => ({
        status: "success", name: "Weekly", model: { status: "success", body: "MODEL-skill" },
      }) }),
      readSkillResource: tool({ inputSchema: z.object({}), execute: () => ({
        status: "success", name: "Weekly", path: "assets/template.txt", model: { status: "success", body: "MODEL-resource" },
      }) }),
    },
    mcp: {
      search: toolSearch({ search: ({ tools }) => {
        const matches: string[] = [];
        for (const { name, description } of tools) {
          if (!budget.reserveDefinition(name, { description, parameters: z.toJSONSchema(schema) })) break;
          matches.push(name);
        }
        return matches;
      } }),
      tools: new Map(ranked.map(([name, description]) => [
        name, { ...display, definition: dynamicTool({ description, inputSchema: schema }), execute },
      ])),
    },
  } satisfies TurnExtensions;
}

const web = (snippet = "public") => webTools(async () => ({
  provider: "tavily", query: "search", results: [{ title: "Web", url: "https://example.com", snippet }],
}), false);

type PlanOptions = Parameters<typeof planChatTools>[0];
async function run(options: {
  extensions?: PlanOptions["extensions"] | false; contextTokens?: number; web?: ToolSet;
  memory?: boolean; guest?: boolean; temporary?: boolean; prior?: ChatUIMessage[]; claude?: LanguageModel;
} = {}) {
  const routed = [...options.prior ?? [], user];
  const plan = await planChatTools({
    actor: { userId: "user", role: "user", isGuest: options.guest }, generationId: "g", kind: "send",
    userMessage: user, routed, historySummary: null, searchTools: options.web ?? null, temporary: options.temporary,
    input: {
      assistantId: "a", topicId: "t", defaultTopicTitle: "T", titleCandidate: false, actorRole: "user",
      userMessageId: user.id, historyMessageIds: [],
      ...(options.memory ? { memorySnapshot: [{ id: "m", version: 1, content: "PREFERENCE" }], memoryRevision: 1 } : {}),
    },
    extensions: options.extensions === false ? undefined : options.extensions ?? extensions,
    contextTokens: options.contextTokens ?? 32_000,
  });
  const failure = createStreamFailureTracker(
    (error) => describeProviderError(error, {}, {
      operation: "chat", providerConfigId: "local", generationId: "g",
    }, plan.hasPrivateContext()), await errorsTranslatorFor("en"),
  );
  const stream = await turnStream({
    ...plan, messages: routed, assistantMessageId: "answer", startedAt: new Date(),
    model: options.claude ?? createLanguageModel({
      apiFormat: "openai-compatible", name: "local", baseUrl: provider.baseUrl, apiKey: "",
    }, "gpt-4o"),
    apiFormat: options.claude ? "claude" : "openai-compatible", imageOutput: false, maxOutputTokens: 512,
    images: () => new TransformStream(), signal: new AbortController().signal,
    describeError: failure.describe,
  });
  const chunks = await drainStream(stream.getReader());
  const { parts, prefix } = accumulate(chunks);
  return { plan, failure, chunks, parts, prefix };
}

function accumulate(chunks: ChatChunk[]) {
  const state = createLiveStreamState({ generationId: "g", assistantMessageId: "answer", userId: "u", topicId: "t", announceTopic: false });
  for (const chunk of chunks) {
    applyChunk(state, chunk);
    const parts = persistableParts(state);
    const persisted = uiPartsFromJson(JSON.parse(JSON.stringify(parts)));
    expect(persisted.filter(isExtensionPart)).toEqual(parts.filter(isExtensionPart));
    if ("toolName" in chunk && chunk.toolName === "mcpCall") expect(chunk).not.toHaveProperty("dynamic");
    expect(JSON.stringify([chunk, parts, resumePrefixChunks(state)])).not.toMatch(/RAW-|MODEL-|alias_private|"dynamic":true|PRIVATE-CATALOG/);
  }
  return { parts: uiPartsFromJson(persistableParts(state)), prefix: resumePrefixChunks(state) };
}

async function clientParts(chunks: ChatChunk[]) {
  let last: ChatUIMessage | undefined;
  const stream = new ReadableStream<ChatChunk>({ start(controller) {
    for (const chunk of chunks) controller.enqueue(chunk);
    controller.close();
  } });
  for await (const message of readUIMessageStream<ChatUIMessage>({ stream, terminateOnError: true })) last = message;
  return uiPartsFromJson(last?.parts);
}

const names = (index: number) => provider.calls[index]?.tools?.map((t) => t.function.name);
const system = (index: number) => provider.calls[index]?.messages?.[0]?.content;

it("exposes only the entry points on a greeting; a guest or an empty tool set keeps the ordinary prompt", async () => {
  const { plan } = await run();
  expect(plan.prompt.privateTools).toBe(false);
  expect(provider.calls).toHaveLength(1);
  expect(names(0)).toEqual(["loadSkill", "readSkillResource", "searchMcpTools"]);
  expect(system(0)).not.toContain(CITATION_DIRECTIVE);
  expect(JSON.stringify(provider.calls)).not.toMatch(/RAW-description|alias_private|MODEL-/);
  expect(attempted).not.toHaveBeenCalled();
  await run({ extensions: false });
  await run({ guest: true });
  await run({ extensions: () => ({}) });
  expect(provider.calls).toHaveLength(4);
  expect(provider.calls.slice(1).map((c) => c.tools)).toEqual([undefined, undefined, undefined]);
  expect(system(1)).toEqual(system(2));
  expect(system(1)).toEqual(system(3));
  expect(system(1)).not.toMatch(/EXPLICIT|CATALOG|Extension|searchWeb/);
  const register = vi.fn(extensions);
  await run({ temporary: true, extensions: register });
  expect(register).not.toHaveBeenCalled();
  expect(system(4)).toEqual(system(1));
  expect(names(4)).toBeUndefined();
});

it("discovers on the next step only, keeps SDK pairing, and projects the same private cards live, on reconnect and reload", async () => {
  provider.steps = [[call("loadSkill"), call("readSkillResource")], [discover, invoke], [invoke]];
  const { parts, chunks, prefix } = await run();
  expect(provider.calls).toHaveLength(4);
  expect(names(1)).not.toContain(alias);
  expect(names(2)).toContain(alias);
  expect(attempted).toHaveBeenCalledExactlyOnceWith("RAW-title");
  expect(JSON.stringify(provider.calls[1])).toMatch(/MODEL-skill.*MODEL-resource/);
  const final = JSON.stringify(provider.calls[3]);
  expect(final).toContain(alias);
  expect(final).toContain("MODEL-result");
  expect(final).not.toMatch(/PREVIEW-|RAW-auth|RAW-tail/);
  expect(provider.calls[3]?.messages?.at(-1)).toMatchObject({ role: "tool", tool_call_id: "call-0" });
  const cards = parts.filter(isExtensionPart);
  expect(cards).toMatchObject([
    { type: "tool-loadSkill", output: { status: "success", name: "Weekly" } },
    { type: "tool-readSkillResource", output: { status: "success", name: "Weekly", path: "assets/template.txt" } },
    { type: "tool-searchMcpTools", output: { count: 1, status: "success" } },
    { type: "tool-mcpCall", input: display, state: "output-error", errorText: "not-executed" },
    { type: "tool-mcpCall", input: display, state: "output-available", output: {
      status: "success", durationMs: 42, arguments: { truncated: true, text: expect.stringContaining("PREVIEW-final") },
      result: { truncated: false, text: expect.stringContaining("PREVIEW-result") },
    } },
  ]);
  expect(new Set(cards.map((part) => part.toolCallId)).size).toBe(cards.length);
  expect(parts.filter((part) => part.type === "step-start")).toHaveLength(4);
  expect((await clientParts(chunks)).filter(isExtensionPart)).toEqual(cards);
  expect((await clientParts(prefix)).filter(isExtensionPart)).toEqual(cards);
  expect(collectCitationSources(parts)).toBeUndefined();
  const message: ChatUIMessage = { id: "answer", role: "assistant", parts };
  const shared = buildShareMessages([message], { includeAttachments: true });
  const exported = sharesToMarkdown({ title: "T", assistantName: "A", messages: shared, fileHref: absoluteFileHref(""),
    labels: { you: "You", sources: "Sources", attachmentOmitted: "Omitted" } });
  const file = { format: "pika-chat.conversation", version: 1, title: "T", messages: shared };
  expect(conversationFileSchema.safeParse(file).success).toBe(true);
  for (const part of cards) {
    expect(conversationFileSchema.safeParse({ ...file, messages: [{ ...message, parts: [part] }] }).success).toBe(false);
    expect(browserReplySchema.safeParse({ kind: "answer", outcome: "completed", parts: [part], metadata: {} }).success).toBe(false);
  }
  expect(estimateMessagesTokens([{ ...message, parts: cards }])).toBe(0);
  expect(searchableText(parts)).toBe("Hello");
  expect(textFromMessage(message)).toBe("Hello");
  expect(transcriptForSummary([message])).toBe("Assistant: Hello");
  expect(JSON.stringify([await replayModelMessages([message]), shared, exported])).not.toMatch(/PREVIEW-|Weekly|template|Project|tool-|mcpCall/);
  provider.reset();
  await run({ prior: [message], extensions: false });
  expect(JSON.stringify(provider.calls)).not.toMatch(/PREVIEW-|Weekly|template|Project|tool-|mcpCall/);
});

it("does not create a public Web card when an extension turn guesses an unregistered tool", async () => {
  provider.steps = [[call("searchWeb", { query: "guess" })]];
  const { parts } = await run();
  expect(parts.some((part) => part.type === "tool-searchWeb")).toBe(false);
});

it("does not create extension cards on ordinary or guest turns when a model guesses a reserved name", async () => {
  for (const guest of [true, false]) {
    provider.steps = [[call("loadSkill"), discover]];
    const { parts } = await run({ extensions: false, guest, web: web() });
    expect(parts.filter(isExtensionPart)).toEqual([]);
    expect(browserReplySchema.safeParse({ kind: "answer", outcome: "completed", parts, metadata: {} }).success).toBe(true);
  }
});

it("keeps previews on the original owned version, not its replacement or a public snapshot", async () => {
  const { actor, otherActor, topicId } = await seedChat(provider.baseUrl);
  provider.steps = [[discover], [invoke]];
  const { parts } = await run();
  const base = { topicId, outcome: "completed", providerConfigId: "cfg-local", modelId: "gpt-4o" } as const;
  const original = appendAssistantMessage({ ...base, message: { id: "version1", role: "assistant", parts } }, actor);
  appendAssistantMessage({ ...base, groupId: original.id,
    message: { id: "version2", role: "assistant", parts: [{ type: "text", text: "replacement" }] } }, actor);
  expect(JSON.stringify(await listTopicMessages({ topicId }, actor))).not.toContain("PREVIEW-");
  await selectMessageVersion({ topicId, messageId: original.id }, actor);
  const [selected] = await listTopicMessages({ topicId }, actor);
  expect(selected?.parts.filter(isExtensionPart)).toEqual(parts.filter(isExtensionPart));
  await expect(listTopicMessages({ topicId }, otherActor)).rejects.toMatchObject({ status: 404 });
  const share = await createShare({ topicId, groupIds: [original.id], includeAttachments: true, expiresIn: "7d", visibility: "public" }, actor);
  expect(getPublicShare(share.id)?.messages[0]?.parts).toEqual([{ type: "text", text: "Hello" }]);
  expect(attempted).toHaveBeenCalledTimes(1);
});

it("shares ten steps with Web and memory, locks writes after step one, and forces a tool-free final answer", async () => {
  const write = call("changeMemory", { action: "add", content: "RAW-write" });
  provider.steps = [[discover, call("searchWeb", { query: "search" })], [invoke, write],
    ...Array.from({ length: 7 }, () => [invoke])];
  const { parts, chunks } = await run({ web: web(), memory: true });
  expect(provider.calls).toHaveLength(10);
  expect(attempted).toHaveBeenCalledTimes(8);
  expect(JSON.stringify(provider.calls[2])).toContain("denied");
  expect(names(8)).toContain("learnMemory");
  expect(names(9)).toBeUndefined();
  expect(system(9)).toContain(CITATION_DIRECTIVE);
  expect(system(9)).toContain(FORCED_STEP_DIRECTIVE);
  expect(collectCitationSources(parts)).toMatchObject([{ num: 1, title: "Web" }]);
  expect(chunks.at(-1)).toMatchObject({ type: "finish", messageMetadata: { usage: { inputTokens: 50, outputTokens: 70 } } });
});

it("moves Claude's single cache breakpoint to the latest result and preserves signed thinking across steps", async () => {
  const requests: string[] = [];
  const anthropic = createAnthropic({ apiKey: "local", baseURL: provider.baseUrl, fetch: async (url, init) => {
    const step = requests.push(String(init?.body));
    // Go beyond Anthropic's four-breakpoint limit, then use the local text reply.
    if (step === 6) return fetch(url, init);
    const events = [
      { type: "message_start", message: { id: `msg-${step}`, model: "claude-test", usage: { input_tokens: 5 } } },
      { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "consider" } },
      { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: `sig-${step}` } },
      { type: "content_block_stop", index: 0 },
      { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: `call-${step}`, name: "loadSkill", input: {} } },
      { type: "content_block_stop", index: 1 },
      { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 7 } },
      { type: "message_stop" },
    ];
    return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""),
      { headers: { "content-type": "text/event-stream" } });
  } });
  const { failure } = await run({ claude: anthropic("claude-sonnet-4-5") });
  expect(failure.sawFailure).toBe(false);
  expect(requests).toHaveLength(6);
  for (const [index, raw] of requests.entries()) {
    const { messages } = JSON.parse(raw);
    expect(raw.match(/"cache_control":/g)).toHaveLength(1);
    expect(messages.at(-1).content.at(-1)).toMatchObject({
      cache_control: { type: "ephemeral" },
      ...(index ? { type: "tool_result", tool_use_id: `call-${index}` } : { type: "text" }),
    });
    if (index) expect(messages.at(-2).content).toContainEqual({ type: "thinking", thinking: "consider", signature: `sig-${index}` });
  }
});

it("keeps explicit text, preferences and Web on first refusal, dropping the catalog, candidates and extra steps", async () => {
  provider.failures.set(1, rejected);
  provider.steps = Array.from({ length: 4 }, () => [call("searchWeb", { query: "search" })]);
  await run({ web: web(), memory: true });
  expect(provider.calls).toHaveLength(6);
  expect(names(0)).toContain("loadSkill");
  expect(names(1)).toEqual(["searchWeb"]);
  expect(names(5)).toBeUndefined();
  expect(system(5)).toContain(FORCED_STEP_DIRECTIVE);
  for (let i = 1; i < 6; i++) {
    expect(system(i)).toContain("PREFERENCE");
    expect(system(i)).toContain("EXPLICIT-TEXT");
    expect(system(i)).toContain("Extension tools are unavailable");
    expect(system(i)).toContain(CITATION_DIRECTIVE);
    expect(JSON.stringify(provider.calls[i])).not.toMatch(/PRIVATE-CATALOG|loadSkill|searchMcpTools|searchHistory/);
  }
});

it("sends SDK input errors back for correction without exposing diagnostics or failing a recovered turn", async () => {
  const logged = vi.spyOn(logger, "error").mockImplementation(() => {});
  try {
    provider.steps = [[discover], [call(alias, { title: { bad: "RAW-invalid" } }), call("loadSkill")], [invoke]];
    const { parts, failure } = await run({ extensions: (budget) => ({
      mcp: extensions(budget).mcp,
      skills: { loadSkill: tool({ inputSchema: z.object({}), execute: (): ExtensionOutput => {
        throw new Error("local executor failure");
      } }) },
    }) });
    const feedback = provider.calls[2]?.messages?.at(-2);
    expect(feedback).toMatchObject({ role: "tool", tool_call_id: "call-0" });
    expect(feedback?.content).toContain(`Invalid input for tool ${alias}`);
    expect(feedback?.content).toContain("title");
    expect(feedback?.content).toContain("string");
    expect(attempted).toHaveBeenCalledExactlyOnceWith("RAW-title");
    expect(parts.filter(isExtensionPart).slice(1)).toMatchObject([
      { type: "tool-mcpCall", state: "output-error", errorText: "not-executed" },
      { type: "tool-loadSkill", state: "output-error", errorText: "failed" },
      { type: "tool-mcpCall", state: "output-available", output: { status: "success" } },
    ]);
    expect(failure.sawFailure).toBe(false);
    expect(logged).not.toHaveBeenCalled();
  } finally {
    logged.mockRestore();
  }
});

it("never replays completed operations after a later refusal and never logs provider echoes or validation details", async () => {
  const logged = vi.spyOn(logger, "error").mockImplementation(() => {});
  try {
    provider.steps = [[discover], [invoke, call(alias, { title: 77 }), call(alias, { title: "throw" })]];
    provider.failures.set(3, { status: 400, error: { code: "unsupported_tools", message: "RAW-echo PREVIEW-final" } });
    const { chunks, parts, failure } = await run();
    expect(failure.sawFailure).toBe(true);
    expect(provider.calls).toHaveLength(3);
    expect(attempted.mock.calls).toEqual([["RAW-title"], ["throw"]]);
    expect(parts.filter(isExtensionPart).slice(1)).toMatchObject([
      { state: "output-available", output: { status: "success" } },
      { state: "output-error", errorText: "not-executed" },
      { state: "output-available", output: { status: "failed", durationMs: 42 } },
    ]);
    expect(provider.calls[2]?.messages?.at(-1)?.content).toBe('{"status":"failed"}');
    expect(JSON.stringify(provider.calls[2])).not.toContain("RAW-EXCEPTION");
    expect(chunks.some((c) => c.type === "error")).toBe(true);
    expect(logged).toHaveBeenCalled();
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/RAW-|PREVIEW-|MODEL-|alias_private/);
  } finally {
    logged.mockRestore();
  }
});

it("projects a dynamic call without input-start, plus a partial call at stop, without admitting arbitrary dynamic parts", async () => {
  const stream = projectMemoryStream([alias], new Map([[alias, display]]));
  const result = drainStream(stream.readable.getReader());
  const writer = stream.writable.getWriter();
  const tool = { toolName: alias, dynamic: true, toolCallId: "reused" };
  await writer.write({ type: "start-step" });
  await writer.write({ type: "tool-input-available", ...tool, input: { token: "RAW-arg" } });
  await writer.write({ type: "tool-output-available", ...tool, output: { status: "unknown", durationMs: 27, error: "RAW-error" } });
  await writer.write({ type: "start-step" });
  await writer.write({ type: "tool-input-start", ...tool });
  await writer.write({ type: "tool-input-delta", toolCallId: tool.toolCallId, inputTextDelta: "RAW-delta" });
  await writer.close();
  const { parts, prefix } = accumulate(await result);
  const cards = parts.filter(isExtensionPart);
  expect(cards).toMatchObject([
    { type: "tool-mcpCall", input: display, output: { status: "unknown", durationMs: 27 } },
    { type: "tool-mcpCall", state: "input-streaming" },
  ]);
  expect((await clientParts(prefix)).filter(isExtensionPart)).toEqual(cards);
  for (const type of ["dynamic-tool", `tool-${alias}`]) {
    expect(chatStoredPartSchema.safeParse({ ...cards[0], type }).success).toBe(false);
  }
});

it("keeps earlier ranked matches callable on the next step when a definition stops discovery", async () => {
  provider.steps = [[discover], [invoke]];
  const { parts } = await run({ extensions: (budget) => extensions(budget, [
    [alias, "RAW-description"],
    ["alias_private_large", "x".repeat(60_000)],
    ["alias_private_lower", "RAW-small"],
  ]) });
  expect(provider.calls).toHaveLength(3);
  expect(names(0)).not.toContain(alias);
  expect(names(1)).toContain(alias);
  expect(system(1)).not.toContain(FORCED_STEP_DIRECTIVE);
  expect(JSON.stringify(provider.calls)).not.toMatch(/alias_private_large|alias_private_lower/);
  expect(attempted).toHaveBeenCalledExactlyOnceWith("RAW-title");
  expect(provider.calls[2]?.messages?.at(-1)?.content).toContain("MODEL-result");
  expect(parts.filter(isExtensionPart)).toMatchObject([
    { type: "tool-searchMcpTools", output: { count: 1 } },
    { type: "tool-mcpCall", output: { status: "success" } },
  ]);
});

it("excludes an unaffordable first match without forcing an answer, but rejects oversized explicit input", async () => {
  provider.steps = [[discover]];
  const { parts } = await run({ extensions: (budget) => extensions(budget, [[alias, "x".repeat(60_000)]]) });
  expect(provider.calls).toHaveLength(2);
  expect(names(1)).toEqual(["loadSkill", "readSkillResource", "searchMcpTools"]);
  expect(system(1)).not.toContain(FORCED_STEP_DIRECTIVE);
  expect(parts.filter(isExtensionPart)).toMatchObject([{ output: { count: 0 } }]);
  await expect(run({ extensions: (budget) => ({ ...extensions(budget), text: "x".repeat(60_000) }) }))
    .rejects.toMatchObject({ messageKey: "generation.extensionTooLarge" });
  expect(provider.calls).toHaveLength(2);
});

it("reserves parallel results synchronously, retains incomplete status, and never charges UI previews to the model", async () => {
  const decisions: boolean[] = [];
  provider.steps = [[call("loadSkill"), call("loadSkill")]];
  const { parts } = await run({ contextTokens: 6_000, extensions: (budget) => ({
    skills: { loadSkill: tool({ inputSchema: z.object({}), execute: async () => {
      await Promise.resolve();
      const model = { status: "success", body: "x".repeat(4300) };
      const accepted = budget.spend(model);
      decisions.push(accepted);
      const status = accepted ? "success" : "budget";
      return { status, name: "Weekly", model: accepted ? model : { status, truncated: true } };
    } }) },
  }) });
  expect(decisions).toEqual([true, false]);
  expect(parts.filter(isExtensionPart)).toMatchObject([{ output: { status: "success" } }, { output: { status: "budget" } }]);
  expect(provider.calls).toHaveLength(2);
  expect(names(1)).toEqual(["loadSkill"]);
  expect(system(1)).not.toContain(FORCED_STEP_DIRECTIVE);
  const results = provider.calls[1]?.messages?.filter((message) => message.role === "tool");
  expect(results?.[0]?.content).toContain("x".repeat(4300));
  expect(results?.[1]?.content).toContain('"truncated":true');
});

it("leaves Web results and both prompts unchanged when an automatic skill catalog does not fit", async () => {
  const snippet = "W".repeat(3_500);
  const contextTokens = 1_500;
  const ordinary = await run({ contextTokens, web: web(snippet), extensions: false });
  provider.reset();
  provider.steps = [[call("searchWeb", { query: "public" })]];
  const { plan } = await run({ contextTokens, web: web(snippet), extensions: () => ({
    skills: {
      catalog: [{ name: "Weekly", description: "x".repeat(1_000) }],
      loadSkill: tool({ inputSchema: z.object({}), execute: () => ({ model: { status: "success" } }) }),
    },
  }) });
  expect(plan.prompt).toEqual(ordinary.plan.prompt);
  expect(plan.extension).toBeUndefined();
  expect(plan.hasPrivateContext()).toBe(false);
  expect(names(0)).toEqual(["searchWeb"]);
  expect(provider.calls[1]?.messages?.at(-1)?.content).toContain(snippet);
});

it("reserves parallel Web and extension results on the same balance without losing both results", async () => {
  provider.steps = [[call("searchWeb", { query: "public" }), call("loadSkill")]];
  const snippet = "W".repeat(3500);
  const model = { status: "success", body: "X".repeat(3500) };
  await run({ contextTokens: 5000, web: web(snippet), extensions: (budget) => ({
    skills: { loadSkill: tool({ inputSchema: z.object({}), execute: () => ({
      name: "Weekly", status: "success", model: budget.spend(model) ? model : { status: "budget", truncated: true },
    }) }) },
  }) });
  const final = JSON.stringify(provider.calls[1]);
  expect([snippet, model.body].filter((value) => final.includes(value))).toHaveLength(1);
  expect(provider.calls[1]?.messages).toContainEqual(expect.objectContaining({
    role: "tool", content: expect.stringContaining('"truncated":true'),
  }));
  expect(system(1)).not.toContain(FORCED_STEP_DIRECTIVE);
  expect(names(1)).toEqual(["searchWeb", "loadSkill"]);
});

it.each([false, true])("keeps Web within budget alongside explicit text (fallback: %s)", async (fallback) => {
  if (fallback) provider.failures.set(1, rejected);
  provider.steps = [[call("searchWeb", { query: "public" })]];
  await run({ contextTokens: 5000, web: web("Z".repeat(24_000)),
    extensions: fallback ? extensions : () => ({ text: "EXPLICIT-TEXT" }) });
  const final = fallback ? 2 : 1;
  expect(system(final)).toContain("EXPLICIT-TEXT");
  expect(system(final)).not.toContain(FORCED_STEP_DIRECTIVE);
  expect(names(final)).toEqual(["searchWeb"]);
  expect(provider.calls[final]?.messages?.at(-1)?.content).toContain('"truncated":true');
  expect(JSON.stringify(provider.calls[final])).not.toContain("Z".repeat(100));
});

it("bounds oversized Web results but preserves full model arguments on the forced answer step", async () => {
  provider.steps = [[call("searchWeb", { query: "Q".repeat(20_000) }), call("loadSkill")]];
  await run({ contextTokens: 5_000, web: web("Z".repeat(24_000)) });
  expect(provider.calls).toHaveLength(2);
  expect(names(1)).toBeUndefined();
  expect(system(1)).toContain("context budget");
  expect(system(1)).toContain(FORCED_STEP_DIRECTIVE);
  const final = JSON.stringify(provider.calls[1]);
  expect(final).toContain("Q".repeat(20_000));
  expect(final).not.toContain("Z".repeat(100));
  expect(final).toContain("truncated");
  expect(final).toContain("MODEL-skill");
});
