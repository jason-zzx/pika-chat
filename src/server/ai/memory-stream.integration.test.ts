import { streamText, tool, toUIMessageStream, type ToolSet } from "ai";
import { afterAll, beforeEach, expect, it } from "vitest";
import { z } from "zod";

import { chatStoredPartSchema, type ChatUIMessage } from "@/lib/schemas/chat";
import { privateDefinitions } from "@/lib/ai/private-tools";
import { applyChunk, createLiveStreamState, persistableParts, resumePrefixChunks } from "./generation-stream";
import { withMemoryFallback, projectMemoryStream } from "@/lib/ai/memory-stream";
import { createLanguageModel } from "@/lib/ai/provider-factory";
import { FORCED_STEP_DIRECTIVE, toolTurnStepSettings } from "@/lib/ai/search/tool";
import { startFakeProvider, drainStream, waitFor } from "@/test-utils/generation-harness";

const provider = await startFakeProvider();
const unsupported = { status: 400, error: { message: "This model does not support tools" } };
afterAll(() => provider.close());
beforeEach(() => { provider.reset(); });

async function run(options: { builtin?: boolean; web?: boolean; signal?: AbortSignal; knowledge?: boolean } = {}) {
  const model = createLanguageModel({
    apiFormat: "openai-compatible", name: "local", baseUrl: provider.baseUrl, apiKey: "",
  }, "gpt-4o", { builtinSearch: options.builtin });
  let fallback = false;
  const searchHistory = tool({
    inputSchema: z.object({ query: z.string() }),
    execute: async ({ query }) => ({ status: "found", messageIds: ["source-id"], text: `PRIVATE-BODY-${query}` }),
  });
  const searchKnowledge = tool({
    inputSchema: z.object({ query: z.string() }),
    execute: ({ query }) => ({ status: "found", anchors: [{ documentId: "doc", start: 5, length: 1 }],
      model: { filename: "PRIVATE-FILE", text: `PRIVATE-BODY-${query}` } }),
  });
  const learnMemory = tool({
    ...privateDefinitions.learnMemory,
    execute: ({ action }: z.infer<typeof privateDefinitions.learnMemory.inputSchema>) =>
      ({ status: "changed", action, changeId: "receipt", proactive: false, previous: "PRIVATE-OLD" }),
  });
  const tools: ToolSet = {
    searchHistory, learnMemory, ...(options.web ? { searchWeb: searchHistory } : {}), ...(options.knowledge ? { searchKnowledge } : {}),
  };
  const result = streamText({
    model: withMemoryFallback(model, "STATIC", () => { fallback = true; }),
    prompt: "hello", instructions: "STATIC + TOOL GUIDANCE", tools, ...toolTurnStepSettings(),
    maxRetries: 1, onError: () => {}, abortSignal: options.signal,
  });
  const chunks = await drainStream(toUIMessageStream<ToolSet, ChatUIMessage>({ stream: result.stream })
    .pipeThrough(projectMemoryStream(Object.keys(tools))).getReader());
  return { chunks, fallback };
}

it.each([400, 422])("continues a first HTTP %s tools refusal once without dropping static memory or network mode", async (status) => {
  provider.failures.set(1, { ...unsupported, status });
  const { chunks, fallback } = await run({ builtin: true, web: true });
  expect(fallback).toBe(true);
  expect(provider.calls).toHaveLength(2);
  expect(provider.calls.map((call) => call.tools?.map((t) => t.function.name))).toEqual([["searchHistory", "learnMemory", "searchWeb"], ["searchWeb"]]);
  expect(provider.calls[1]).toMatchObject({ web_search_options: {} });
  expect(provider.calls[1]?.messages?.[0]?.content).toBe("STATIC");
  expect(JSON.stringify(chunks)).toContain("Hello");
});

it.each([400, 502])("never resends the original tools when the fallback fails with HTTP %s", async (status) => {
  provider.failures.set(1, unsupported);
  provider.failures.set(2, { ...unsupported, status });
  expect((await run()).fallback).toBe(true);
  expect(provider.calls).toHaveLength(2);
  expect(provider.calls[1]?.tools).toBeUndefined();
});

it.each([
  { status: 401, error: unsupported.error },
  { status: 400, error: { message: "unsupported tools argument", param: "temperature" } },
  { status: 422, error: { message: "invalid tools schema", param: "tools" } },
])("does not reinterpret auth/validation failures", async (failure) => {
  provider.failures.set(1, failure);
  expect((await run()).fallback).toBe(false);
  expect(provider.calls).toHaveLength(1);
});

it("does not retry a cancelled open stream after text", async () => {
  const controller = new AbortController();
  provider.holdOpen = true;
  const done = run({ signal: controller.signal });
  await waitFor(() => provider.holds.length);
  controller.abort();
  expect((await done).fallback).toBe(false);
  expect(provider.calls).toHaveLength(1);
});

it("projects only complete queries from parallel private calls, never results or errors, including every resume prefix", async () => {
  provider.steps = [[
    { name: "searchHistory", arguments: '{"query":"CARD-HISTORY"}' },
    { name: "searchHistory", arguments: '{"query":{"bad":"PRIVATE-ERROR"}}' },
    { name: "searchKnowledge", arguments: '{"query":"CARD-KEYWORD"}' },
    { name: "searchKnowledge", arguments: '{"query":{"bad":"PRIVATE-DOCUMENT-ERROR"}}' },
    { name: "learnMemory", arguments: '{"action":"add","content":"PRIVATE-NEW"}' },
    { name: "learnMemory", arguments: '{"action":"delete","memoryId":"PRIVATE-DENIED"}' },
  ]];
  provider.failures.set(2, unsupported);
  const { chunks, fallback } = await run({ knowledge: true });
  expect(fallback).toBe(false);
  expect(provider.calls).toHaveLength(2);
  expect(JSON.stringify(provider.calls[1])).toContain("PRIVATE-BODY-CARD-HISTORY");
  expect(chunks.filter((c) => c.type === "tool-input-available").map((c) => c.input)).toEqual([
    { query: "CARD-HISTORY" }, { query: "CARD-KEYWORD" }, {},
  ]);
  expect(chunks.some((c) => c.type === "tool-input-delta")).toBe(false);
  expect(JSON.stringify(chunks)).not.toContain("PRIVATE-");
  expect(JSON.stringify(chunks)).toContain("source-id");
  expect(JSON.stringify(provider.calls[1])).toContain("PRIVATE-BODY-CARD-KEYWORD");
  expect(JSON.stringify(provider.calls[1])).not.toMatch(/PRIVATE-OLD|receipt|proactive/);
  expect(chunks).toContainEqual({ type: "tool-input-available", toolName: "changeMemory", toolCallId: "call-4", input: {} });
  expect(chunks).toContainEqual(expect.objectContaining({ type: "tool-output-available", output: {
    status: "changed", action: "add", changeId: "receipt",
  } }));
  expect(chunks).toContainEqual(expect.objectContaining({ type: "tool-output-available", output: {
    status: "found", anchors: [{ documentId: "doc", start: 5, length: 1 }],
  } }));
  const state = createLiveStreamState({ generationId: "g", assistantMessageId: "a", userId: "u", topicId: "t" });
  for (const chunk of chunks) {
    applyChunk(state, chunk);
    expect(JSON.stringify([persistableParts(state), resumePrefixChunks(state)])).not.toContain("PRIVATE-");
  }
});

it("strips dates, invalid inputs and non-search arguments even when steps recycle a call ID", async () => {
  const history = "h".repeat(200);
  const knowledge = "k".repeat(120);
  const cases = [
    ["searchHistory", { query: ` ${history} `, from: "2026-01-01", to: "2026-02-01", extra: "PRIVATE-extra" }, { query: history }],
    ["readHistory", { query: "PRIVATE-read", messageId: "PRIVATE-id" }, {}],
    ["searchKnowledge", { query: ` ${knowledge} `, extra: "PRIVATE-extra" }, { query: knowledge }],
    ["readKnowledge", { query: "PRIVATE-read", hitId: "PRIVATE-hit" }, {}],
    ["changeMemory", { query: "PRIVATE-write", content: "PRIVATE-fact" }, {}],
    ["learnMemory", { query: "PRIVATE-write", content: "PRIVATE-fact" }, {}],
    ["searchHistory", { query: "PRIVATE-invalid", from: "invalid" }, {}],
    ["searchHistory", { from: "2026-01-01" }, {}],
    ["searchHistory", { query: "   " }, {}],
    ["searchHistory", { query: `${history}x` }, {}],
    ["searchKnowledge", { query: `${knowledge}x` }, {}],
    ["searchKnowledge", { query: "   " }, {}],
  ] as const;
  const stream = projectMemoryStream(cases.map(([name]) => name));
  const result = drainStream(stream.readable.getReader());
  const writer = stream.writable.getWriter();
  const toolCallId = "reused";
  for (const [toolName, input] of cases) {
    await writer.write({ type: "start-step" });
    await writer.write({ type: "tool-input-start", toolCallId, toolName });
    await writer.write({ type: "tool-input-delta", toolCallId, inputTextDelta: '{"query":"PRIVATE-partial' });
    await writer.write({ type: "tool-input-available", toolCallId, toolName, input });
    if (toolName === "changeMemory" || toolName === "learnMemory") {
      await writer.write({ type: "tool-output-available", toolCallId, output: { status: "denied" } });
    }
  }
  await writer.close();
  const state = createLiveStreamState({ generationId: "g", assistantMessageId: "a", userId: "u", topicId: "t" });
  for (const chunk of await result) applyChunk(state, chunk);
  const inputs = resumePrefixChunks(state).filter((c) => c.type === "tool-input-available");
  expect(new Set(inputs.map((c) => c.toolCallId)).size).toBe(cases.length);
  expect(inputs.map((c) => c.input)).toEqual(cases.map(([, , projected]) => projected));
  const parts = persistableParts(state);
  expect(parts.map((part) => chatStoredPartSchema.parse(part))).toEqual(parts);
  expect(JSON.stringify([parts, resumePrefixChunks(state)])).not.toMatch(/PRIVATE-|2026-/);
  for (const type of ["tool-searchHistory", "tool-searchKnowledge"]) {
    expect(chatStoredPartSchema.parse({ type, toolCallId, state: "input-streaming", input: { query: "partial" } }))
      .toMatchObject({ input: {} });
  }
});

it("never exposes unconfirmed write failures, even before execution or when the tool throws", async () => {
  const toolName = "changeMemory";
  const stream = projectMemoryStream([toolName]);
  const result = drainStream(stream.readable.getReader());
  const writer = stream.writable.getWriter();
  await writer.write({ type: "start-step" });
  for (const toolCallId of ["invalid", "threw", "early"]) {
    await writer.write({ type: "tool-input-start", toolCallId, toolName });
    if (toolCallId === "invalid") {
      await writer.write({ type: "tool-input-error", toolCallId, toolName, input: { content: "PRIVATE" }, errorText: "PRIVATE" });
    } else {
      await writer.write({ type: "tool-input-available", toolCallId, toolName, input: { content: "PRIVATE" } });
      if (toolCallId === "threw") await writer.write({ type: "tool-output-error", toolCallId, errorText: "PRIVATE" });
      else await writer.write({ type: "tool-output-available", toolCallId, output: { status: "denied" } });
    }
  }
  await writer.close();
  const chunks = await result;
  const state = createLiveStreamState({ generationId: "g", assistantMessageId: "a", userId: "u", topicId: "t" });
  for (const chunk of chunks) applyChunk(state, chunk);
  const parts = persistableParts(state).filter((part) => "toolCallId" in part);
  expect(parts).toMatchObject([
    { type: "tool-learnMemory", state: "output-error", errorText: "failed" },
    { type: "tool-learnMemory", state: "output-error", errorText: "failed" },
    { type: "tool-learnMemory", output: { status: "denied" } },
  ]);
  expect(JSON.stringify([chunks, parts, resumePrefixChunks(state)])).not.toMatch(/PRIVATE|changeMemory|proactive/);
});

it("forces a text step even when all prior steps used only private tools", async () => {
  provider.steps = Array.from({ length: 4 }, (_, i) => [{ name: "searchHistory", id: `step-${i}`, arguments: '{"query":"test"}' }]);
  await run();
  expect(provider.calls).toHaveLength(5);
  expect(provider.calls[4]?.tools).toBeUndefined();
  expect(provider.calls[4]?.messages?.[0]?.content).toContain(FORCED_STEP_DIRECTIVE);
});
