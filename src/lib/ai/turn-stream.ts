import {
  createUIMessageStream, streamText, toUIMessageStream, wrapLanguageModel,
  type LanguageModel, type ModelMessage, type ToolSet,
  type UIMessageStreamOnEndCallback, type UIMessageChunk,
} from "ai";
import { z } from "zod";

import { newId } from "@/lib/id";
import type { ChatDataParts, ChatMetadata, ChatUIMessage } from "@/lib/schemas/chat";
import type { McpCallInput } from "@/lib/schemas/extension-tools";
import { isMemoryTool } from "@/lib/schemas/memory";
import { isKnowledgeTool } from "@/lib/schemas/knowledge";
import type { ProviderApiFormat } from "@/lib/provider-format";
import { openAiCompatibleImagesTransform } from "./chat-image-output";
import { type createToolCallIds, distinctToolCalls, projectMemoryStream, withMemoryFallback } from "./memory-stream";
import { replayModelMessages } from "./model-messages";
import { nativeReasoningLevel } from "./reasoning-effort";
import { createReasoningTimer } from "./reasoning-timer";
import { stripToolCallMarkupTransform } from "./search/markup-sanitizer";
import { isWebTool, toolTurnStepSettings } from "./search/tool";

const openaiRawUsageCacheSchema = z.object({
  prompt_tokens_details: z
    .object({
      cached_tokens: z.number().int().nonnegative().optional(),
    })
    .optional(),
  prompt_cache_hit_tokens: z.number().int().nonnegative().optional(),
  cached_tokens: z.number().int().nonnegative().optional(),
});

function extractOpenAICompatibleCacheRead(raw: unknown): number | undefined {
  const usage = openaiRawUsageCacheSchema.safeParse(raw).data;
  return (
    usage?.prompt_tokens_details?.cached_tokens ??
    usage?.prompt_cache_hit_tokens ??
    usage?.cached_tokens
  );
}

export type TurnPrompt = {
  instructions: string;
  fallback: string;
  privateTools: boolean;
};

type Chunk = UIMessageChunk<ChatMetadata, ChatDataParts>;

/** Both locations run the same SDK loop. Only the producer holding the key
 * sees provider errors. Only the browser needs the SDK response accumulator. */
export async function turnStream(options: {
  model: LanguageModel;
  apiFormat: ProviderApiFormat;
  maxOutputTokens: number;
  imageOutput: boolean;
  assistantMessageId: string;
  startedAt: Date;
  modelId?: string;
  providerConfigId?: string;
  temperature?: number;
  topP?: number;
  reasoningEffort?: string;
  messages: ChatUIMessage[];
  signal: AbortSignal;
  prompt: TurnPrompt;
  tools: ToolSet;
  extension?: {
    hasTools: boolean;
    loadedSkill?: string;
    aliases: ReadonlyMap<string, McpCallInput>;
    prepare: (messages: ModelMessage[]) => { messages: ModelMessage[]; forceAnswer: boolean; instructions?: string };
  };
  toolCallIds?: ReturnType<typeof createToolCallIds>;
  endFirstStep: () => void | Promise<void>;
  disablePrivate: () => void;
  describeError: (error: unknown) => string;
  onPrivateContext?: () => void;
  onContextSent?: () => void;
  onEnd?: UIMessageStreamOnEndCallback<ChatUIMessage>;
  images: (signal: AbortSignal) => TransformStream<Chunk, Chunk>;
}) {
  const { assistantMessageId, tools, prompt } = options;
  const { instructions, fallback } = prompt;
  const openaiCompatible = options.apiFormat === "openai-compatible";
  // Anthropic caches nothing without an explicit breakpoint. A block-level
  // mark on the last message, re-applied every tool step, caches the tools +
  // system + history prefix; unlike the top-level `cache_control` it also
  // passes through Anthropic-format relays.
  function markCacheBreakpoint(messages: ModelMessage[]): ModelMessage[] {
    if (options.apiFormat !== "claude") return messages;
    return messages.map((message, index) => {
      const last = index === messages.length - 1;
      const { providerOptions } = message;
      // prepareStep carries the previous mark forward. Move it without
      // replacing unrelated options or touching signed thinking parts.
      if (!last && providerOptions?.anthropic?.cacheControl === undefined) return message;
      const anthropic = { ...providerOptions?.anthropic };
      if (last) anthropic.cacheControl = { type: "ephemeral" };
      else delete anthropic.cacheControl;
      return { ...message, providerOptions: { ...providerOptions, anthropic } };
    });
  }
  const modelMessages = await replayModelMessages(options.messages);
  const names = Object.keys(tools);
  const webNames = names.filter(isWebTool);
  const extended = options.extension?.hasTools === true;
  let privateEnabled = prompt.privateTools || extended;
  const toolsEnabled = () => privateEnabled || webNames.length > 0;
  const model = privateEnabled ? withMemoryFallback(options.model, fallback, () => {
    privateEnabled = false;
    options.disablePrivate();
  }) : options.model;
  const step = toolTurnStepSettings(() => privateEnabled && extended);
  const settings = {
    model: options.extension?.aliases.size && typeof model !== "string"
      ? wrapLanguageModel({ model, middleware: distinctToolCalls }) : model,
    instructions,
    ...(toolsEnabled() ? {
      tools,
      stopWhen: step.stopWhen,
      prepareStep: async ({ stepNumber, messages }: { stepNumber: number; messages: ModelMessage[] }) => {
        options.toolCallIds?.beginStep(stepNumber);
        if (stepNumber === 1) await options.endFirstStep();
        // The SDK forwards invalid arguments and validation errors even if
        // execute never ran. Protect diagnostics once they enter the prompt.
        const last = messages.at(-1);
        if (stepNumber && last?.role === "tool" && last.content.some((part) =>
          part.type === "tool-result" && (isMemoryTool(part.toolName) || isKnowledgeTool(part.toolName)))) {
          options.onPrivateContext?.();
        }
        // Keep the cacheable definitions stable. endFirstStep locks execution
        // independently of what the provider still sees or tries to call.
        // Include deferred candidates here: the SDK filters this set BEFORE
        // binding toolSearch. Only discovered definitions reach the provider.
        // Explicit text still occupies context on a Web-only compatibility
        // attempt, even though its tools and extra steps have been disabled.
        const prepared = options.extension?.prepare(messages);
        const current = privateEnabled ? prepared?.instructions ?? instructions : fallback;
        const activeTools = privateEnabled ? names : webNames;
        return {
          activeTools: step.lastToolStep(stepNumber) ? activeTools.filter((name) => name !== "searchMcpTools") : activeTools,
          instructions: current,
          messages: markCacheBreakpoint(prepared?.messages ?? messages),
          ...step.prepareStep({ stepNumber, instructions: current, forceAnswer: prepared?.forceAnswer }),
        };
      },
    } : {}),
  };
  options.onContextSent?.();
  const reasoningTimer = createReasoningTimer();
  let emittedReasoningPhaseCount = 0;
  let emitReasoningMetadata: (() => void) | null = null;
  // Turn-start time from the app clock; the placeholder row was written with
  // admission time, so the final metadata reuses the row's own createdAt.
  const startedAt = options.startedAt;
  const turnStartMs = Date.now();
  let outputMs = 0;
  // The first model call that reports a TTFT wins; later tool-loop calls never
  // overwrite it.
  let ttftMs: number | undefined;
  let cacheReadTokens: number | undefined;

  // Aborts the provider request when storing a model image fails; the turn
  // outcome still comes from the caller's signal, so this stays a failure.
  const imageAbort = new AbortController();
  const rawImages =
    options.imageOutput && options.apiFormat === "openai-compatible";
  const googleImages = options.imageOutput && options.apiFormat === "google";
  const turnSignal = AbortSignal.any([options.signal, imageAbort.signal]);

  const result = streamText({
    ...settings,
    messages: toolsEnabled() ? modelMessages : markCacheBreakpoint(modelMessages),
    abortSignal: turnSignal,
    includeRawChunks: rawImages,
    // One retry, not the SDK default of two: the backoff doubles otherwise.
    maxRetries: 1,
    maxOutputTokens: options.maxOutputTokens,
    // Unset means not sent. The claude adapter drops them itself (with a
    // warning) under thinking or for models that reject sampling parameters.
    temperature: options.temperature,
    topP: options.topP,
    // claude/google map the SDK level onto their native thinking settings;
    // openai-compatible forwards the raw value as `reasoning_effort`. Both
    // were validated at preparation (`assertReasoningEffort`).
    reasoning: openaiCompatible
      ? undefined
      : nativeReasoningLevel(options.reasoningEffort),
    // An empty object resolves like no options at all in both providers.
    providerOptions: {
      ...(openaiCompatible && options.reasoningEffort !== undefined
        ? { openaiCompatible: { reasoningEffort: options.reasoningEffort } }
        : {}),
      ...(googleImages
        ? { google: { responseModalities: ["TEXT", "IMAGE"] } }
        : {}),
    },
    experimental_transform: [
      ...(rawImages ? [openAiCompatibleImagesTransform<ToolSet>(turnSignal)] : []),
      ...(toolsEnabled() ? [stripToolCallMarkupTransform<ToolSet>(toolsEnabled)] : []),
    ],
    // Override the SDK's console.error(error). Only the UI stream below
    // describes fatal errors, leaving recoverable tool errors alone.
    onError: () => {},
    onChunk: ({ chunk }) => {
      reasoningTimer.onChunk(chunk);
      emitReasoningMetadata?.();
    },
    onLanguageModelCallEnd: ({ usage: callUsage, performance, content }) => {
      ttftMs ??= performance.timeToFirstOutputMs;
      // Billed reasoning that never streams is generated before the first
      // output chunk; time such a call from its start, or its reasoning tokens
      // would count against only the answer's streaming time and inflate TPS.
      outputMs +=
        performance.responseTimeMs -
        (callUsage.outputTokenDetails.reasoningTokens &&
        !content.some((part) => part.type === "reasoning" && part.text.length > 0)
          ? 0
          : (performance.timeToFirstOutputMs ?? performance.responseTimeMs));
      const callCacheRead =
        options.apiFormat === "openai-compatible"
          ? extractOpenAICompatibleCacheRead(callUsage.raw)
          : callUsage.inputTokenDetails.cacheReadTokens;
      if (callCacheRead !== undefined) {
        cacheReadTokens = (cacheReadTokens ?? 0) + callCacheRead;
      }
    },
  });

  void result.consumeStream();

  // No `originalMessages` (here or below): with them the SDK reuses the id of
  // a trailing assistant history message for the start chunk, and a frozen
  // history can end with one (its user message was deleted).
  return createUIMessageStream<ChatUIMessage>({
    generateId: newId,
    onEnd: options.onEnd,
    execute: ({ writer }) => {
      if (!assistantMessageId) {
        return;
      }
      // Mid-stream metadata REPLACES what the client already holds (AI SDK
      // message-metadata semantics), so a partial emission must still carry
      // every stable field — most importantly the message created time, which
      // anchors ordering, and the model identity.
      const liveMetadata = () => ({
        providerConfigId: options.providerConfigId,
        modelId: options.modelId,
        createdAt: startedAt.toISOString(),
        reasoningMs: reasoningTimer.measure(),
      });
      emitReasoningMetadata = () => {
        const reasoningDurations = reasoningTimer.durations();
        if (reasoningDurations.length === emittedReasoningPhaseCount) {
          return;
        }
        emittedReasoningPhaseCount = reasoningDurations.length;
        writer.write({
          type: "message-metadata",
          messageMetadata: { ...liveMetadata(), reasoningDurations },
        });
      };
      writer.merge(
        toUIMessageStream<ToolSet, ChatUIMessage>({
          stream: result.stream,
          // The start chunk must carry the placeholder id so the client
          // replaces that row in place — live, on resume, and after reload.
          generateMessageId: () => assistantMessageId,
          sendStart: true,
          sendReasoning: true,
          // On the server describeError marks the entire turn failed. Leave
          // recoverable tool errors to the private card projection instead.
          redactToolErrors: options.onEnd !== undefined,
          onError: (error: unknown) => options.describeError(error),
          messageMetadata: ({ part }) => {
            if (part.type !== "finish") {
              return undefined;
            }
            return {
              providerConfigId: options.providerConfigId,
              modelId: options.modelId,
              // Timings are rounded to satisfy the int usage schema.
              usage: {
                inputTokens: part.totalUsage.inputTokens,
                outputTokens: part.totalUsage.outputTokens,
                totalTokens: part.totalUsage.totalTokens,
                cacheReadTokens,
                cacheWriteTokens:
                  part.totalUsage.inputTokenDetails.cacheWriteTokens,
                durationMs: Date.now() - turnStartMs,
                ttftMs: ttftMs === undefined ? undefined : Math.round(ttftMs),
                outputMs: Math.round(outputMs),
              },
              finishReason: part.finishReason,
              createdAt: startedAt.toISOString(),
              reasoningMs: reasoningTimer.measure(),
              ...(reasoningTimer.durations().length > 0
                ? { reasoningDurations: reasoningTimer.durations() }
                : {}),
            };
          },
        }).pipeThrough(projectMemoryStream(
          names, options.extension?.aliases, options.toolCallIds, options.extension?.loadedSkill,
        )).pipeThrough(options.images(turnSignal)),
      );
    },
    // A failed image upload errors the merged stream and lands here: record
    // its text first, then stop the provider instead of letting it stream on
    // unread (consumeStream keeps its own tee alive).
    onError: (error: unknown) => {
      const text = options.describeError(error);
      imageAbort.abort();
      return text;
    },
  });
}
