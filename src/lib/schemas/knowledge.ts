import type { ToolUIPart, UIMessage } from "ai";
import { z } from "zod";

export const KNOWLEDGE_CHAR_LIMIT = 500_000;
export const KNOWLEDGE_QUERY_LIMIT = 120;
export const knowledgeCoverage = ["text", "blankPages", "missingSections"] as const;
export type KnowledgeCoverage = (typeof knowledgeCoverage)[number];

export const addKnowledgeSchema = z.object({
  fileId: z.string().min(1), messageId: z.string().min(1).optional(),
});
export type AddKnowledge = z.infer<typeof addKnowledgeSchema>;
export const knowledgeDocumentSchema = z.object({
  id: z.string(), filename: z.string(), sizeBytes: z.number(), createdAt: z.coerce.date(),
  coverage: z.enum(knowledgeCoverage),
});
export type KnowledgeDocument = z.infer<typeof knowledgeDocumentSchema>;

export const knowledgeSearchSchema = z.object({ query: z.string().trim().min(1).max(KNOWLEDGE_QUERY_LIMIT) });
export const knowledgeReadSchema = z.object({ hitId: z.string().min(1) });
const location = z.union([
  z.object({ page: z.number() }), z.object({ slide: z.number() }),
  z.object({ sheet: z.string() }), z.object({ heading: z.string() }),
]);
export type KnowledgeLocation = z.infer<typeof location>;
// Structural boundaries may be known even when a section has no reliable label.
export type KnowledgeRange = { start: number; end: number; location?: KnowledgeLocation };
const anchor = z.object({
  documentId: z.string().min(1), start: z.int().nonnegative().max(KNOWLEDGE_CHAR_LIMIT),
  length: z.int().positive().max(KNOWLEDGE_QUERY_LIMIT),
});
export type KnowledgeAnchor = z.infer<typeof anchor>;
export const knowledgePartTypes = ["tool-searchKnowledge", "tool-readKnowledge"] as const;
export const isKnowledgeTool = (name: string) => knowledgePartTypes.some((type) => type === `tool-${name}`);
export const isKnowledgePart = (
  part: UIMessage["parts"][number],
): part is ToolUIPart & { type: (typeof knowledgePartTypes)[number] } =>
  knowledgePartTypes.some((type) => type === part.type);

export const knowledgeResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("found"), anchors: z.array(anchor).min(1).max(5) }),
  z.object({ status: z.enum(["empty", "unavailable", "budget", "denied", "failed"]) }),
]);
export const knowledgeSourcesSchema = z.array(z.object({
  toolCallId: z.string(),
  sources: z.array(z.object({
    documentId: z.string(), filename: z.string(), coverage: z.enum(knowledgeCoverage),
    locations: z.array(location), text: z.string(), offset: z.number(), length: z.number(),
    clippedBefore: z.boolean(), clippedAfter: z.boolean(),
  }).nullable()),
}));
export type KnowledgeSources = z.infer<typeof knowledgeSourcesSchema>;
