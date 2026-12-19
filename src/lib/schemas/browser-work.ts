import { z } from "zod";

import { privateDefinitions, type PrivateToolName } from "@/lib/ai/private-tools";
import { isExtensionPart } from "./extension-tools";
import {
  chatFilePartSchema, chatMessageOutcomeSchema, chatMetadataSchema, chatStoredPartSchema,
  chatUIMessageSchema, type ChatUIMessage,
} from "./chat";
import {
  fetchPageToolInputSchema, fetchPageToolOutputSchema,
  searchWebToolInputSchema, searchWebToolOutputSchema,
} from "./search-provider";

export const auxiliaryTaskSchema = z.object({
  instructions: z.string(), prompt: z.string(), maxOutputTokens: z.int().positive().optional(),
});
export type AuxiliaryTask = z.infer<typeof auxiliaryTaskSchema>;

const toolCallId = z.string();
const webCalls = [
  searchWebToolInputSchema.extend({ kind: z.literal("searchWeb"), toolCallId }).strict(),
  fetchPageToolInputSchema.extend({ kind: z.literal("fetchPage"), toolCallId }).strict(),
] as const;

// Only the first POST sees these transient events. The SDK validates the chunk
// envelope, not its data. Validate the event before dispatching any local work.
export const browserEventSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("title"), topicId: z.string().min(1), task: auxiliaryTaskSchema }),
  z.strictObject({ kind: z.literal("compression"), task: auxiliaryTaskSchema }),
  ...webCalls,
  z.strictObject({ kind: z.literal("image"), prompt: z.string(), references: chatFilePartSchema.array() }),
  z.strictObject({
    kind: z.literal("text"),
    messages: chatUIMessageSchema.array().transform((messages): ChatUIMessage[] => messages),
    prompt: z.object({
      instructions: z.string(), fallback: z.string(), privateTools: z.boolean(),
    }),
    tools: z.custom<PrivateToolName>((name) => typeof name === "string" && Object.hasOwn(privateDefinitions, name)).array(),
    siteSearch: z.enum(["search", "fetch"]).optional(),
    temperature: z.number().optional(),
    topP: z.number().optional(),
  }),
]);
export type BrowserEvent = z.infer<typeof browserEventSchema>;

// Project site upload errors to catalog keys and formatBytes labels only.
const sizeLabel = z.string().regex(/^\d{1,8}(?:\.\d)? [KMG]?B$/);
export const browserUploadErrorSchema = z.discriminatedUnion("messageKey", [
  z.object({ messageKey: z.enum(["demo.uploadLimit", "file.uploadFailed"]), params: z.undefined().optional() }),
  z.object({ messageKey: z.literal("file.tooLarge"), params: z.object({ limit: sizeLabel }) }),
  z.object({ messageKey: z.literal("file.quotaExceeded"), params: z.object({ used: sizeLabel, quota: sizeLabel }) }),
]);

export const browserReplySchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("answer"),
    outcome: chatMessageOutcomeSchema,
    uploadError: browserUploadErrorSchema.optional(),
    parts: z.array(chatStoredPartSchema.refine((part) => !part.type.startsWith("data-") && !isExtensionPart(part))),
    metadata: chatMetadataSchema.pick({ usage: true, reasoningMs: true, reasoningDurations: true, finishReason: true }),
  }).refine((answer) => !answer.uploadError || answer.outcome === "failed"),
  z.strictObject({ kind: z.literal("compression"), summary: z.string() }),
  z.strictObject({ kind: z.literal("searchWeb"), toolCallId, output: searchWebToolOutputSchema }),
  z.strictObject({ kind: z.literal("fetchPage"), toolCallId, output: fetchPageToolOutputSchema }),
  z.strictObject({ kind: z.literal("web"), call: z.discriminatedUnion("kind", webCalls) }),
  z.strictObject({ kind: z.literal("private"), name: z.string(), toolCallId, input: z.unknown() }),
  z.strictObject({ kind: z.literal("endFirstStep") }),
]);
export type BrowserReply = z.infer<typeof browserReplySchema>;
export type BrowserAnswer = Extract<BrowserReply, { kind: "answer" }>;
export type BrowserToolCall = Extract<BrowserReply, { kind: "private" | "web" | "endFirstStep" }>;
