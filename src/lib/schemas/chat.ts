import type { UIMessage } from "ai";
import { z } from "zod";

import {
  extensionErrorSchema, isExtensionPart, loadSkillCardSchema, mcpCallCardSchema,
  mcpCallInputSchema, readSkillResourceCardSchema, searchMcpToolsCardSchema,
} from "@/lib/schemas/extension-tools";
import { isKnowledgePart, knowledgePartTypes, knowledgeResultSchema, knowledgeSearchSchema } from "@/lib/schemas/knowledge";
import { historySearchSchema, isMemoryPart, memoryPartTypes, memoryResultSchema } from "@/lib/schemas/memory";
import {
  fetchPageToolOutputSchema,
  searchModeSchema,
  searchWebToolOutputSchema,
} from "@/lib/schemas/search-provider";
import { skillIdSchema } from "@/lib/schemas/skill";
import { TRANSLATE_TARGET_LANGUAGE_CODES } from "@/lib/translate/languages";

export const chatMessageOutcomeSchema = z.enum([
  "completed",
  "stopped",
  "failed",
]);
export type ChatMessageOutcome = z.infer<typeof chatMessageOutcomeSchema>;

export const chatUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  totalTokens: z.number().int().nonnegative().optional(),
  cacheReadTokens: z.number().int().nonnegative().optional(),
  cacheWriteTokens: z.number().int().nonnegative().optional(),
  durationMs: z.number().int().nonnegative().optional(),
  ttftMs: z.number().int().nonnegative().optional(),
  outputMs: z.number().int().nonnegative().optional(),
});
export type ChatUsage = z.infer<typeof chatUsageSchema>;

export const chatMetadataSchema = z.object({
  outcome: chatMessageOutcomeSchema.optional(),
  errorMessage: z.string().optional(),
  providerConfigId: z.string().optional(),
  modelId: z.string().optional(),
  localModelId: z.uuid().optional(),
  usage: chatUsageSchema.optional(),
  finishReason: z.string().optional(),
  // ISO 8601, message creation time (server-persisted or stream-start).
  createdAt: z.string().optional(),
  // Reasoning phase duration in milliseconds (total across phases).
  reasoningMs: z.number().int().nonnegative().optional(),
  // Per-phase reasoning durations in phase order (multi-step tool turns
  // produce one reasoning phase per step).
  reasoningDurations: z.array(z.number().int().nonnegative()).optional(),
  // Version group the message belongs to (assistant rows only).
  groupId: z.string().optional(),
  // 1-based position of the selected version within its group.
  versionIndex: z.number().int().positive().optional(),
  versionCount: z.number().int().positive().optional(),
  // All version ids in the group, oldest first.
  versionIds: z.array(z.string()).optional(),
  // Per-version translations keyed by BCP-47 target language code.
  translations: z.record(z.string(), z.string()).optional(),
});
export type ChatMetadata = z.infer<typeof chatMetadataSchema>;

/**
 * Quoted excerpt of another message, carried as a `data-quote` part on the
 * user message that quotes it. `messageKey` is the source row's version-group
 * key (`groupId ?? id`); `offset` is the excerpt's start within the source
 * body's concatenated rendered text, so a repeated phrase resolves to the
 * occurrence that was quoted.
 */
const chatQuoteSchema = z.object({
  messageKey: z.string().min(1),
  text: z.string().min(1),
  offset: z.number().int().nonnegative(),
});
export type ChatQuote = z.infer<typeof chatQuoteSchema>;

export type ChatDataParts = {
  browser: unknown; // transient initiator-only work, never stored
  approvals: null; // transient: refresh the owner-scoped active generation list
  topic: { topicId: string; streamId: string; browserTitle?: boolean };
  quote: ChatQuote;
  // Stands in for a user attachment the sharer withheld. Persisted in topics
  // forked or imported from a share.
  "attachment-omitted": Record<string, never>;
};

export type ChatUIMessage = UIMessage<ChatMetadata, ChatDataParts>;

export const chatTextPartSchema = z.object({
  type: z.literal("text"),
  text: z.string(),
});

/**
 * Attachment reference persisted in a user message. Only the canonical
 * `/api/files/<id>` path is accepted — the server re-reads the row and ignores
 * every other client-declared field, so a forged url or mediaType cannot make
 * it route an arbitrary payload to the model.
 */
export const chatFilePartSchema = z.object({
  type: z.literal("file"),
  url: z.string().regex(/^\/api\/files\/[\w-]+$/),
  mediaType: z.string().min(1),
  filename: z.string().min(1).optional(),
  // Stamped server-side from the stored row so attachment cards can show the
  // size; optional to stay compatible with messages persisted before it.
  sizeBytes: z.number().int().nonnegative().optional(),
});
export type ChatFilePart = z.infer<typeof chatFilePartSchema>;

export const chatQuotePartSchema = z.object({
  type: z.literal("data-quote"),
  data: chatQuoteSchema,
});

export const chatAttachmentOmittedPartSchema = z.object({
  type: z.literal("data-attachment-omitted"),
  data: z.object({}),
});

export const chatRequestPartSchema = z.union([
  chatTextPartSchema,
  chatFilePartSchema,
  chatQuotePartSchema,
]);
export type ChatRequestPart = z.infer<typeof chatRequestPartSchema>;

export const chatRequestMessageSchema = z.object({
  id: z.string().min(1),
  role: z.literal("user"),
  // `.min(1)` still holds for an attachment-only message: the file part is a
  // part. PRD R4 allows sending attachments with no text.
  parts: z
    .array(chatRequestPartSchema)
    .min(1)
    // A quote is context for the user's own text or files: at most one, and
    // never the whole message.
    .refine(
      (parts) =>
        parts.filter((part) => part.type === "data-quote").length <= 1 &&
        parts.some((part) => part.type !== "data-quote"),
    ),
});

/**
 * Image-generation parameters, accepted only when the selected model
 * advertises the `image` output modality; validated against the capability
 * table (`imageCapabilityFor`) at the route before any provider call.
 */
export const imageGenerationParamsSchema = z.object({
  size: z.string().trim().min(1).max(32).optional(),
  n: z.number().int().min(1).max(10).optional(),
  quality: z.string().trim().min(1).max(16).optional(),
  // Gemini `imageConfig.imageSize` tier ("1K" | "2K" | "4K").
  imageSize: z.string().trim().min(1).max(16).optional(),
});
export type ImageGenerationParams = z.infer<typeof imageGenerationParamsSchema>;

export const browserWorkSchema = z.strictObject({
  chat: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("text"), localModelId: z.uuid(), contextTokens: z.int().positive(),
      native: z.array(z.enum(["image", "pdf", "audio", "wav-mp3", "video"])).max(5),
    }),
    z.strictObject({ kind: z.literal("image"), localModelId: z.uuid(), references: z.int().nonnegative() }),
  ]).optional(),
  search: z.enum(["search", "fetch"]).optional(),
  title: z.literal(true).optional(),
  compression: z.literal(true).optional(),
});
export type BrowserWork = z.infer<typeof browserWorkSchema>;
const turnModel = {
  providerConfigId: z.string().min(1).optional(),
  modelId: z.string().min(1),
  browser: browserWorkSchema.optional(),
};
function validTurnModel(input: {
  providerConfigId?: string; browser?: BrowserWork;
  reasoningEffort?: string; image?: ImageGenerationParams; searchMode?: string;
}) {
  if (input.browser?.search && input.searchMode !== "tool") return false;
  return input.browser?.chat
    ? !input.providerConfigId && !input.reasoningEffort && !input.image
    : !!input.providerConfigId;
}

export const chatRequestSchema = z.object({
  assistantId: z.string().min(1),
  // Optional idempotency key (UUIDv7 from the client). Same id + same request
  // returns the same generation instead of a second model call; a differing
  // request under the same id is a conflict (chat task §4, G2).
  requestId: z.string().min(1).max(64).optional(),
  topicId: z.string().min(1).optional(),
  // Creates the new topic as a temporary chat; ignored with `topicId`.
  temporary: z.boolean().optional(),
  ...turnModel,
  reasoningEffort: z.string().trim().min(1).optional(),
  searchMode: searchModeSchema.optional(),
  temporaryKnowledge: z.boolean().optional(),
  skillId: skillIdSchema.optional(),
  image: imageGenerationParamsSchema.optional(),
  // Browser IANA zone; the server falls back to its own zone when unset.
  timeZone: z.string().trim().min(1).max(64).optional(),
  message: chatRequestMessageSchema,
}).refine(validTurnModel);
export type ChatRequest = z.infer<typeof chatRequestSchema>;
export const stopChatRequestSchema = z.object({
  streamId: z.string().min(1),
});

export const regenerateMessageRequestSchema = z.object({
  requestId: z.string().min(1).max(64).optional(),
  ...turnModel,
  reasoningEffort: z.string().trim().min(1).optional(),
  searchMode: searchModeSchema.optional(),
  temporaryKnowledge: z.boolean().optional(),
  skillId: skillIdSchema.optional(),
  image: imageGenerationParamsSchema.optional(),
  timeZone: z.string().trim().min(1).max(64).optional(),
  // Edit-and-regenerate: the new user-message version to persist before
  // regenerating. Same shape as a sent message, so an attachment-only edit
  // (no text part) is legal.
  edit: chatRequestMessageSchema.optional(),
}).refine(validTurnModel);

export const translateMessageRequestSchema = z.object({
  browser: z.literal(true).optional(),
  messageId: z.string().min(1),
  targetLang: z.enum(TRANSLATE_TARGET_LANGUAGE_CODES),
  // Optional: the server prefers the caller's `translation` model preference.
  providerConfigId: z.string().min(1).optional(),
  modelId: z.string().min(1).optional(),
});
export type TranslateMessageRequest = z.infer<
  typeof translateMessageRequestSchema
>;

export const translateMessageResponseSchema = z.object({
  translation: z.string(),
});

export function isPrivateToolPart(part: ChatUIMessage["parts"][number]) {
  return isMemoryPart(part) || isKnowledgePart(part) || isExtensionPart(part);
}

// Persisted shape of a tool invocation. Mirrors the
// AI SDK's static ToolUIPart states minus approval variants (the tools never
// request approval); discriminated by `state` so the inferred type stays
// assignable to the SDK's per-state part union. `input` is partial because
// `input-streaming` parts carry an incrementally parsed query/url.
const searchWebToolInputPartSchema = z.object({ query: z.string().optional() });

// Only complete searches can carry a query. Preserve {} for older cards and
// date-only searches, and never project the dates themselves.
const emptyInput = z.object({});
const historyCardInput = historySearchSchema.transform(({ query }) => query ? { query } : {});
const knowledgeCardInput = knowledgeSearchSchema.partial();
export function privateSearchInputSchema(type: string) {
  if (type === "tool-searchHistory") return historyCardInput;
  if (type === "tool-searchKnowledge") return knowledgeCardInput;
}

/** Shared state-discriminated tool-part builder. */
function toolPartSchema<
  TType extends string,
  TInput extends z.ZodType,
  TOutput extends z.ZodType,
  TStreaming extends z.ZodType = TInput,
>(
  type: TType,
  inputSchema: TInput,
  outputSchema: TOutput,
  streamingInput?: TStreaming,
  errorSchema: z.ZodType<string> = z.string(),
) {
  return z.discriminatedUnion("state", [
    z.object({
      type: z.literal(type),
      toolCallId: z.string(),
      state: z.literal("input-streaming"),
      input: (streamingInput ?? inputSchema).optional(),
    }),
    z.object({
      type: z.literal(type),
      toolCallId: z.string(),
      state: z.literal("input-available"),
      input: inputSchema,
    }),
    z.object({
      type: z.literal(type),
      toolCallId: z.string(),
      state: z.literal("output-available"),
      input: inputSchema,
      output: outputSchema,
    }),
    z.object({
      type: z.literal(type),
      toolCallId: z.string(),
      state: z.literal("output-error"),
      input: inputSchema,
      errorText: errorSchema,
    }),
  ]);
}

export const chatToolSearchWebPartSchema = toolPartSchema(
  "tool-searchWeb",
  searchWebToolInputPartSchema,
  searchWebToolOutputSchema,
);
const fetchPageToolInputPartSchema = z.object({ url: z.string().optional() });
export const chatToolFetchPagePartSchema = toolPartSchema(
  "tool-fetchPage",
  fetchPageToolInputPartSchema,
  fetchPageToolOutputSchema,
);

export const chatStoredPartSchema = z.union([
  chatTextPartSchema,
  chatFilePartSchema,
  chatQuotePartSchema,
  chatAttachmentOmittedPartSchema,
  z.object({
    type: z.literal("reasoning"),
    text: z.string(),
    id: z.string().optional(),
    // Per-phase thinking duration in ms, zipped in at persistence time so
    // reloaded history shows the same per-step durations the live stream
    // announced (no dedicated column needed).
    durationMs: z.number().int().nonnegative().optional(),
  }),
  z.object({
    type: z.literal("step-start"),
  }),
  chatToolSearchWebPartSchema,
  chatToolFetchPagePartSchema,
  toolPartSchema("tool-loadSkill", emptyInput, loadSkillCardSchema, emptyInput, extensionErrorSchema),
  toolPartSchema("tool-readSkillResource", emptyInput, readSkillResourceCardSchema, emptyInput, extensionErrorSchema),
  toolPartSchema("tool-searchMcpTools", emptyInput, searchMcpToolsCardSchema, emptyInput, extensionErrorSchema),
  toolPartSchema("tool-mcpCall", mcpCallInputSchema, mcpCallCardSchema, emptyInput, extensionErrorSchema),
  ...knowledgePartTypes.map((type) => toolPartSchema(type, privateSearchInputSchema(type) ?? emptyInput, knowledgeResultSchema, emptyInput)),
  ...memoryPartTypes.map((type) => toolPartSchema(type, privateSearchInputSchema(type) ?? emptyInput, memoryResultSchema, emptyInput)),
]);

export const chatUIMessageSchema = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  parts: z.array(chatStoredPartSchema),
  metadata: chatMetadataSchema.optional(),
});

export const chatMessagesResponseSchema = z.object({
  messages: z.array(chatUIMessageSchema),
});
export type ChatMessagesResponse = z.infer<typeof chatMessagesResponseSchema>;

/**
 * UI-side message-list shape (`chatKeys.history`): the parsed wire messages
 * widened to the `ChatUIMessage` role union. `listTopicMessages` widens once at
 * the API boundary, which is what lets cache writers map entries without a
 * cast — see the translation spec's cache-merge contract.
 */
export type ChatHistoryData = { messages: ChatUIMessage[] };
