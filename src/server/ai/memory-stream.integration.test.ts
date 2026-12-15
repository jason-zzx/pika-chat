import { streamText, tool, toUIMessageStream, type ToolSet } from "ai";
import { afterAll, beforeEach, expect, it } from "vitest";
import { z } from "zod";

import type { ChatUIMessage } from "@/lib/schemas/chat";
import { applyChunk, createLiveStreamState, persistableParts, resumePrefixChunks } from "./generation-stream";
import { withMemoryFallback, projectMemoryStream } from "./memory-stream";
import { createLanguageModel } from "./provider-factory";
import { FORCED_STEP_DIRECTIVE, toolTurnStepSettings } from "./search/tool";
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
  const tools: ToolSet = {
    searchHistory, ...(options.web ? { searchWeb: searchHistory } : {}), ...(options.knowledge ? { searchKnowledge } : {}),
  };
  const result = streamText({
    model: withMemoryFallback(model, "STATIC", () => { fallback = true; }),
    prompt: "hello", instructions: "STATIC + TOOL GUIDANCE", tools, ...toolTurnStepSettings(),
    maxRetries: 1, onError: () => {}, abortSignal: options.signal,
  });
  const chunks = await drainStream(toUIMessageStream<ToolSet, ChatUIMessage>({ stream: result.stream })
    .pipeThrough(projectMemoryStream()).getReader());
  return { chunks, fallback };
}

it.each([400, 422])("continues a first HTTP %s tools refusal once without dropping static memory or network mode", async (status) => {
  provider.failures.set(1, { ...unsupported, status });
  const { chunks, fallback } = await run({ builtin: true, web: true });
  expect(fallback).toBe(true);
  expect(provider.calls).toHaveLength(2);
  expect(provider.calls.map((call) => call.tools?.map((t) => t.function.name))).toEqual([["searchHistory", "searchWeb"], ["searchWeb"]]);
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

it("keeps parallel private inputs, results and errors out of UI, checkpoints and every resume prefix; no late retries", async () => {
  provider.steps = [[
    { name: "searchHistory", arguments: '{"query":"PRIVATE-INPUT"}' },
    { name: "searchHistory", arguments: '{"query":{"bad":"PRIVATE-ERROR"}}' },
    { name: "searchKnowledge", arguments: '{"query":"PRIVATE-KEYWORD"}' },
    { name: "searchKnowledge", arguments: '{"query":{"bad":"PRIVATE-DOCUMENT-ERROR"}}' },
  ]];
  provider.failures.set(2, unsupported);
  const { chunks, fallback } = await run({ knowledge: true });
  expect(fallback).toBe(false);
  expect(provider.calls).toHaveLength(2);
  expect(JSON.stringify(provider.calls[1])).toContain("PRIVATE-BODY-PRIVATE-INPUT");
  expect(JSON.stringify(chunks)).not.toContain("PRIVATE-");
  expect(JSON.stringify(chunks)).toContain("source-id");
  expect(JSON.stringify(provider.calls[1])).toContain("PRIVATE-BODY-PRIVATE-KEYWORD");
  expect(chunks).toContainEqual(expect.objectContaining({ type: "tool-output-available", output: {
    status: "found", anchors: [{ documentId: "doc", start: 5, length: 1 }],
  } }));
  const state = createLiveStreamState({ generationId: "g", assistantMessageId: "a", userId: "u", topicId: "t" });
  for (const chunk of chunks) {
    applyChunk(state, chunk);
    expect(JSON.stringify([persistableParts(state), resumePrefixChunks(state)])).not.toContain("PRIVATE-");
  }
});

it("forces a text step even when all prior steps used only private tools", async () => {
  provider.steps = Array.from({ length: 4 }, (_, i) => [{ name: "searchHistory", id: `step-${i}`, arguments: '{"query":"test"}' }]);
  await run();
  expect(provider.calls).toHaveLength(5);
  expect(provider.calls[4]?.tools).toBeUndefined();
  expect(provider.calls[4]?.messages?.[0]?.content).toContain(FORCED_STEP_DIRECTIVE);
});
