import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import { assistants } from "./assistant";
import { chatMessages } from "./chat";
import { timestampMs, timestampMsDefaultNow } from "./columns";

export const assistantMemories = sqliteTable("assistant_memories", {
  id: text("id").primaryKey(),
  assistantId: text("assistant_id").notNull().references(() => assistants.id, { onDelete: "cascade" }),
  content: text("content").notNull(),
  sourceMessageId: text("source_message_id").references(() => chatMessages.id, { onDelete: "set null" }),
  version: integer("version").notNull().default(1),
  createdAt: timestampMsDefaultNow("created_at"),
  updatedAt: timestampMsDefaultNow("updated_at"),
}, (table) => [
  uniqueIndex("assistant_memories_content_idx").on(table.assistantId, table.content),
  index("assistant_memories_source_idx").on(table.sourceMessageId),
]);

export const assistantMemoryChanges = sqliteTable("assistant_memory_changes", {
  id: text("id").primaryKey(),
  assistantId: text("assistant_id").notNull().references(() => assistants.id, { onDelete: "cascade" }),
  assistantMessageId: text("assistant_message_id").notNull().references(() => chatMessages.id, { onDelete: "cascade" }),
  toolCallId: text("tool_call_id").notNull(),
  action: text("action", { enum: ["add", "update", "delete"] }).notNull(),
  proactive: integer("proactive", { mode: "boolean" }).notNull().default(false),
  memoryId: text("memory_id").notNull(),
  version: integer("version").notNull(),
  previousContent: text("previous_content"),
  previousSourceMessageId: text("previous_source_message_id").references(() => chatMessages.id, { onDelete: "set null" }),
  previousCreatedAt: timestampMs("previous_created_at"),
  status: text("status", { enum: ["applied", "undone", "superseded"] }).notNull().default("applied"),
  createdAt: timestampMsDefaultNow("created_at"),
  updatedAt: timestampMsDefaultNow("updated_at"),
}, (table) => [
  uniqueIndex("assistant_memory_changes_call_idx").on(table.assistantMessageId, table.toolCallId),
  index("assistant_memory_changes_target_idx").on(table.assistantId, table.memoryId),
  index("assistant_memory_changes_source_idx").on(table.previousSourceMessageId),
  index("assistant_memory_changes_expiry_idx").on(table.createdAt),
]);
