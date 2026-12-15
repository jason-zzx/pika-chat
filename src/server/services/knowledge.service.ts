import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { newId } from "@/lib/id";
import type { AddKnowledge, KnowledgeDocument } from "@/lib/schemas/knowledge";
import type { Actor } from "@/server/auth/actor";
import { getDb, type DbExecutor } from "@/server/db/client";
import {
  assistants, chatMessages, files, knowledgeChunks, knowledgeDocuments as docs, messageFileRefs, topics,
} from "@/server/db/schema";
import { AppError } from "@/server/errors";
import { extractKnowledge } from "@/server/files/extract";
import { deleteFilesIfUnreferenced, fileReferencedSql } from "@/server/files/file.service";
import { getFileStorage } from "@/server/files/storage";

const summary = {
  id: docs.id, createdAt: docs.createdAt, coverage: docs.coverage,
  filename: files.filename, sizeBytes: files.sizeBytes,
};

export function knowledgeScope(assistantId: string, actor: Actor) {
  return and(eq(docs.assistantId, assistantId), eq(assistants.ownerId, actor.userId),
    eq(files.userId, actor.userId), eq(files.uploadState, "complete"));
}

function documents(db: DbExecutor) {
  return db.select(summary).from(docs).innerJoin(assistants, eq(assistants.id, docs.assistantId))
    .innerJoin(files, eq(files.id, docs.fileId));
}

export function hasKnowledge(db: DbExecutor, assistantId: string, actor: Actor) {
  return !!documents(db).where(knowledgeScope(assistantId, actor)).limit(1).get();
}

export function listKnowledge(assistantId: string, actor: Actor): KnowledgeDocument[] {
  const db = getDb();
  const owned = db.select({ id: assistants.id }).from(assistants)
    .where(and(eq(assistants.id, assistantId), eq(assistants.ownerId, actor.userId))).get();
  if (!owned) throw new AppError("NOT_FOUND", 404, "assistant.notFound");
  return documents(db).where(knowledgeScope(assistantId, actor)).orderBy(desc(docs.createdAt), desc(docs.id)).all();
}

function source(db: DbExecutor, assistantId: string, { fileId, messageId }: AddKnowledge, actor: Actor) {
  const file = db.select({ filename: files.filename, mediaType: files.mediaType,
    storageKey: files.storageKey, referenced: fileReferencedSql() }).from(files)
    .innerJoin(assistants, eq(assistants.ownerId, files.userId))
    .where(and(eq(files.id, fileId), eq(files.userId, actor.userId), eq(files.uploadState, "complete"),
      eq(assistants.id, assistantId))).get() ?? missingDocument();
  if (messageId) {
    const visible = db.select({ id: chatMessages.id }).from(messageFileRefs)
      .innerJoin(chatMessages, eq(chatMessages.id, messageFileRefs.messageId))
      .innerJoin(topics, eq(topics.id, chatMessages.topicId))
      .innerJoin(assistants, eq(assistants.id, topics.assistantId))
      .where(and(eq(messageFileRefs.messageId, messageId), eq(messageFileRefs.fileId, fileId),
        eq(assistants.id, assistantId), eq(assistants.ownerId, actor.userId),
        eq(topics.temporary, false), eq(chatMessages.isSelected, true))).get();
    if (!visible) missingDocument();
  }
  const existing = documents(db).where(and(knowledgeScope(assistantId, actor), eq(docs.fileId, fileId))).get();
  if (!existing && !messageId && file.referenced) missingDocument();
  return { file, existing };
}

export async function addKnowledge(assistantId: string, input: AddKnowledge, actor: Actor): Promise<KnowledgeDocument> {
  const db = getDb();
  const { file, existing } = source(db, assistantId, input, actor);
  if (existing) return existing;
  const bytes = await getFileStorage().get(file.storageKey);
  const result = await extractKnowledge(bytes, file.mediaType, file.filename);
  if (result.status !== "ok") {
    if (!input.messageId) await deleteFilesIfUnreferenced([input.fileId], actor);
    throw new AppError("VALIDATION_FAILED", 400, `knowledge.${result.status}`);
  }
  return db.transaction((tx) => {
    const { existing } = source(tx, assistantId, input, actor);
    if (existing) return existing;
    const id = newId();
    tx.insert(docs).values({ id, assistantId, fileId: input.fileId, coverage: result.coverage }).run();
    tx.insert(knowledgeChunks).values(result.chunks.map((chunk) => ({ ...chunk, documentId: id }))).run();
    return documents(tx).where(and(knowledgeScope(assistantId, actor), eq(docs.id, id))).get();
  }, { behavior: "immediate" }) ?? missingDocument();
}

function missingDocument(): never {
  throw new AppError("NOT_FOUND", 404, "knowledge.notFound");
}

export function knowledgeFile(assistantId: string, documentId: string, actor: Actor) {
  return getDb().select({ file: files }).from(docs)
    .innerJoin(assistants, eq(assistants.id, docs.assistantId)).innerJoin(files, eq(files.id, docs.fileId))
    .where(and(knowledgeScope(assistantId, actor), eq(docs.id, documentId))).get()?.file ?? missingDocument();
}

export async function removeKnowledge(assistantId: string, documentId: string, actor: Actor) {
  const db = getDb();
  const row = db.delete(docs).where(and(eq(docs.id, documentId), eq(docs.assistantId, assistantId),
    eq(docs.assistantId, db.select({ id: assistants.id }).from(assistants)
      .where(and(eq(assistants.id, assistantId), eq(assistants.ownerId, actor.userId))))))
    .returning({ fileId: docs.fileId }).get() ?? missingDocument();
  await deleteFilesIfUnreferenced([row.fileId], actor);
}
