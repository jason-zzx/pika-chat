import type { ToolUIPart, UIMessage } from "ai";
import { z } from "zod";

export const memoryPartTypes = ["tool-searchHistory", "tool-readHistory", "tool-changeMemory", "tool-learnMemory"] as const;
export const isMemoryTool = (name: string) => memoryPartTypes.some((type) => type === `tool-${name}`);
export const isMemoryPart = (
  part: UIMessage["parts"][number],
): part is ToolUIPart & { type: (typeof memoryPartTypes)[number] } =>
  memoryPartTypes.some((type) => type === part.type);

const memoryActionSchema = z.enum(["add", "update", "delete"]);
// These are the only fields allowed out of the model's private tool loop.
export const memoryResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("found"), messageIds: z.array(z.string()).max(5) }),
  z.object({ status: z.literal("changed"), action: memoryActionSchema, changeId: z.string() }),
  z.object({ status: z.enum([
    "empty", "unavailable", "budget", "denied", "conflict", "duplicate", "full", "failed",
  ]) }),
]);
export type MemoryResult = z.infer<typeof memoryResultSchema>;

export const historySearchSchema = z.object({
  query: z.string().trim().max(200).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});
export const historyReadSchema = z.object({ messageId: z.string().min(1) });
const memorySourceSchema = z.object({
  messageId: z.string(), groupId: z.string(), topicId: z.string(), title: z.string(),
  role: z.enum(["user", "assistant"]), createdAt: z.coerce.date(),
});
export type MemorySource = z.infer<typeof memorySourceSchema>;

export const MEMORY_CONTENT_LIMIT = 500;
export const MEMORY_CONTEXT_CHARS = 4_000;

export function memoryAlias(index: number) {
  return `m${index + 1}`;
}

export function serializeMemories(entries: readonly { content: string }[]) {
  return JSON.stringify(Object.fromEntries(entries.map(({ content }, i) => [memoryAlias(i), content])));
}

const content = z.string().trim().min(1).max(MEMORY_CONTENT_LIMIT).refine((value) => !value.includes("\0"));
export const memoryVersionSchema = z.object({ version: z.number().int().positive() });
export const editMemorySchema = memoryVersionSchema.extend({ content });
const memoryEntrySchema = editMemorySchema.extend({ id: z.string() });
export type MemoryEntry = z.infer<typeof memoryEntrySchema>;
export const memoryListSchema = z.array(memoryEntrySchema.extend({ source: memorySourceSchema.nullable() }));
export const memoryActivitySchema = z.object({
  sources: z.array(memorySourceSchema),
  changes: z.array(z.object({
    id: z.string(), action: memoryActionSchema, status: z.enum(["applied", "undone", "superseded", "expired"]),
    content: z.string().nullable(),
  })),
});
export type MemoryActivity = z.infer<typeof memoryActivitySchema>;

// A flat object keeps the root JSON schema compatible with function APIs.
export const changeMemorySchema = z.object({
  action: memoryActionSchema,
  memoryId: z.string().min(1).optional(),
  content: content.optional(),
}).refine((value) => (value.action === "add") === (value.memoryId === undefined) &&
  (value.action === "delete") === (value.content === undefined));
export type MemoryChange = z.infer<typeof changeMemorySchema>;

export const learnMemorySchema = z.strictObject({
  action: z.enum(["add", "update"]),
  content,
  memoryId: z.string().min(1).optional(),
}).refine((value) => (value.action === "add") === (value.memoryId === undefined));
