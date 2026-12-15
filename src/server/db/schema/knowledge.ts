import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { knowledgeCoverage, type KnowledgeRange } from "@/lib/schemas/knowledge";
import { assistants } from "./assistant";
import { timestampMsDefaultNow } from "./columns";
import { files } from "./file";

export const knowledgeDocuments = sqliteTable("assistant_knowledge_documents", {
  id: text("id").primaryKey(),
  assistantId: text("assistant_id").notNull().references(() => assistants.id, { onDelete: "cascade" }),
  fileId: text("file_id").notNull().references(() => files.id, { onDelete: "cascade" }),
  coverage: text("coverage", { enum: knowledgeCoverage }).notNull(),
  createdAt: timestampMsDefaultNow("created_at"),
}, (table) => [
  uniqueIndex("knowledge_documents_assistant_file_idx").on(table.assistantId, table.fileId),
  index("knowledge_documents_file_idx").on(table.fileId),
]);

export const knowledgeChunks = sqliteTable("assistant_knowledge_chunks", {
  id: integer("id").primaryKey(),
  documentId: text("document_id").notNull().references(() => knowledgeDocuments.id, { onDelete: "cascade" }),
  ordinal: integer("ordinal").notNull(),
  start: integer("start").notNull(),
  body: text("body").notNull(),
  locations: text("locations", { mode: "json" }).$type<KnowledgeRange[]>().notNull(),
  createdAt: timestampMsDefaultNow("created_at"),
}, (table) => [
  uniqueIndex("knowledge_chunks_document_ordinal_idx").on(table.documentId, table.ordinal),
]);
