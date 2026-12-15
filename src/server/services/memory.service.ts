import "server-only";

import { and, desc, eq, isNull, lte, or } from "drizzle-orm";

import { newId } from "@/lib/id";
import type { ChatUIMessage } from "@/lib/schemas/chat";
import {
  MEMORY_CONTEXT_CHARS, isMemoryPart, memoryResultSchema,
  type MemoryActivity, type MemoryChange, type MemoryEntry, type MemoryResult,
} from "@/lib/schemas/memory";
import { searchableText } from "@/lib/schemas/search";
import { listLiveGenerations } from "@/server/ai/generation-registry";
import type { Actor } from "@/server/auth/actor";
import { getDb, type DbExecutor, type DbTransaction } from "@/server/db/client";
import {
  assistantMemories as memories, assistantMemoryChanges as changes, assistants,
  chatGenerations, chatMessages, topics,
} from "@/server/db/schema";
import { AppError } from "@/server/errors";
import { visibleMemorySources } from "./history-search.service";
import { uiPartsFromJson, type AssistantTurnWrite } from "./message.service";

const UNDO_MS = 24 * 60 * 60 * 1000;
const clearPrevious = { previousContent: null, previousSourceMessageId: null, previousCreatedAt: null };

function entries(db: DbExecutor, assistantId: string, actor: Actor) {
  return db.select({
    id: memories.id, content: memories.content, version: memories.version,
    sourceMessageId: memories.sourceMessageId, createdAt: memories.createdAt,
  })
    .from(memories).innerJoin(assistants, eq(assistants.id, memories.assistantId))
    .where(and(eq(memories.assistantId, assistantId), eq(assistants.ownerId, actor.userId)))
    .orderBy(desc(memories.updatedAt), desc(memories.id)).all();
}

export function memorySnapshot(db: DbExecutor, assistantId: string, actor: Actor): MemoryEntry[] {
  return entries(db, assistantId, actor).map(({ id, content, version }) => ({ id, content, version }));
}

export function listMemories(assistantId: string, actor: Actor) {
  const db = getDb();
  const owned = db.select({ id: assistants.id }).from(assistants)
    .where(and(eq(assistants.id, assistantId), eq(assistants.ownerId, actor.userId))).get();
  if (!owned) throw new AppError("NOT_FOUND", 404, "assistant.notFound");
  const rows = entries(db, assistantId, actor);
  const ids = rows.flatMap((row) => row.sourceMessageId ? [row.sourceMessageId] : []);
  const sources = new Map(visibleMemorySources(assistantId, actor, ids).map((s) => [s.messageId, s]));
  return rows.map(({ id, version, content, sourceMessageId }) => ({
    id, version, content, source: sourceMessageId ? sources.get(sourceMessageId) ?? null : null,
  }));
}

function normalize(text: string) {
  return text.normalize().trim().replace(/\s+/gu, " ");
}

/** A version is required for every edit/removal. Restoring a deleted row
 * gets a new version too, so no outstanding edit can pass an ABA check. */
function writeMemory(tx: DbTransaction, actor: Actor, input: {
  assistantId: string; id: string; expected?: number; content?: string;
  sourceMessageId: string | null; restore?: { version: number; createdAt: Date };
}, now: Date) {
  const { assistantId, id, expected, sourceMessageId, restore } = input;
  const rows = entries(tx, assistantId, actor);
  const previous = rows.find((row) => row.id === id);
  if (expected !== undefined && !previous) throw new AppError("NOT_FOUND", 404, "memory.notFound");
  if (previous?.version !== expected) throw new AppError("CONFLICT", 409, "memory.conflict");
  const content = input.content === undefined ? undefined : normalize(input.content);
  const version = (expected ?? restore?.version ?? 0) + 1;
  const target = and(eq(memories.assistantId, assistantId), eq(memories.id, id));
  if (content !== undefined) {
    if (rows.some((row) => row.content === content)) throw new AppError("CONFLICT", 409, "memory.duplicate");
    const next = rows.filter((row) => row.id !== id).map(({ id, content }) => ({ id, content }));
    if (JSON.stringify([...next, { id, content }]).length > MEMORY_CONTEXT_CHARS) {
      throw new AppError("CONFLICT", 409, "memory.full");
    }
    const values = { content, version, sourceMessageId, updatedAt: now };
    if (previous) tx.update(memories).set(values).where(target).run();
    else tx.insert(memories).values({ ...values, id, assistantId, createdAt: restore?.createdAt ?? now }).run();
  } else {
    tx.delete(memories).where(target).run();
  }
  tx.update(changes).set({ status: "superseded", ...clearPrevious, updatedAt: now })
    .where(and(eq(changes.assistantId, assistantId), eq(changes.status, "applied"),
      or(eq(changes.memoryId, id), content === undefined ? undefined :
        and(eq(changes.action, "delete"), eq(changes.previousContent, content))))).run();
  return { previous, version };
}

export function manageMemory(assistantId: string, id: string, input: { version: number; content?: string }, actor: Actor) {
  getDb().transaction((tx) => {
    writeMemory(tx, actor, { assistantId, id, expected: input.version, content: input.content, sourceMessageId: null }, new Date());
  }, { behavior: "immediate" });
}

/** Check the whole current user text, never a command excerpt supplied by
 * the model. Quoted, reported or translated commands cannot grant access. */
export function explicitMemoryAction(text: string) {
  const request = normalize(text);
  if (/[「」『』“”‘"`]|(?:^|[^\p{L}])'[^']+'|翻译|[翻译]成|译为|怎么说|如何说|举例|示例|引用|假如|假设|不要|别记|别忘|无需|不必|不想|禁止|请勿/u.test(request) ||
    /(?:网页|页面|文档|附件|原文|历史消息)(?:上|里|中|内容|说|要求)|\b(?:translate|translation|example|quote|hypothetical|pretend|not|never|don't|don’t)\b/iu.test(request)) return;
  const command = request.replace(/^(?:(?:请你?|麻烦你?|帮我|替我|以后|务必)\s*|(?:please|can you|could you)\s+)*/iu, "");
  // Recalling an earlier conversation ("Remember when …?") is not a
  // request to save it. A bare imperative has no unambiguous target either.
  if (/^(?:记住|记一下|记下|忘记|忘掉|remember|memorize|forget)[\s\p{P}]*$/iu.test(command) ||
    /^(?:(?:记住|忘记|忘掉)(?:了|吗|没|过)|忘记密码|remember\s+(?:when|what|how|why|where|who|whether|if)\b)/iu.test(command) ||
    (command === request && /[?？]$/u.test(request))) return;
  if (/^(?:忘记|忘掉|删除.*(?:记忆|偏好)|清除.*记忆|(?:forget|(?:remove|delete)\b.*\b(?:memory|preference))\b)/iu.test(command)) return "delete";
  // An explicit correction needs an existing target. Do not let a missing
  // memoryId turn it into a second, competing preference.
  if (/^(?:改记[为成]|更新.*(?:记忆|偏好)|(?:update|change)\b.*\b(?:memory|preference)\b)/iu.test(command) ||
    (/^(?:把|将).*(?:记忆|偏好)/u.test(command) && /改[成为]/u.test(command))) return "update";
  // “修改记忆” can also be the subject of a question about the feature.
  if (/^(?:修改(?:我的)?记忆\s*(?:[：:，,]|为)|(?:把|将).*(?:记忆|偏好)\s*更新[为成])\s*[^\s\p{P}]/u.test(command) &&
    !/[?？]|[吗呢][。.]?$|怎么|如何|什么|是否/u.test(command)) return "update";
  if (/^(?:记住|记一下|记下|(?:把|将).*(?:记为|(?:记住|存入记忆)[。.!！]?$)|(?:remember|memorize|save\b.*\b(?:memory|preference))\b)/iu.test(command) ||
    /(?:[，,。\s]请?记住|[,;] please remember(?: this)?)\s*[。.!！]?$/iu.test(request)) return "save";
}

function matchesUserFact(request: string, content: string, previous?: string) {
  const text = normalize(request);
  const fact = normalize(content);
  if (!fact) return false;
  if (!previous) return text.includes(fact);

  // Check whole words and numbers even when the user gave the full fact:
  // asking for 842 must not authorize 84 or a change from 731 to 732.
  const tokens = (s: string) => s.match(/[\p{Script=Latin}\p{N}_]+|./gu) ?? [];
  const source = tokens(text);
  const supplied = (value: string[]) => source.some((_, i) => value.every((token, j) => token === source[i + j]));
  const after = tokens(fact);
  if (supplied(after)) return true;

  // Otherwise strip only the unchanged ends of this same visible entry.
  const before = tokens(previous);
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  while (before.length > start && after.length > start && before.at(-1) === after.at(-1)) {
    before.pop();
    after.pop();
  }
  const value = after.slice(start);
  return start < before.length && /[\p{L}\p{N}]/u.test(value.join("")) && supplied(value);
}

export function changeMemory(
  generationId: string, toolCallId: string, change: MemoryChange, visibleIds: ReadonlySet<string>,
  actor: Actor, now = new Date(),
): MemoryResult {
  try {
    return getDb().transaction((tx): MemoryResult => {
      const task = tx.select({ input: chatGenerations.input, kind: chatGenerations.kind,
        assistantMessageId: chatMessages.id, assistantId: assistants.id,
      }).from(chatGenerations).innerJoin(topics, eq(topics.id, chatGenerations.topicId))
        .innerJoin(assistants, eq(assistants.id, topics.assistantId))
        .innerJoin(chatMessages, and(eq(chatMessages.id, chatGenerations.assistantMessageId),
          eq(chatMessages.topicId, topics.id), eq(chatMessages.role, "assistant")))
        .where(and(eq(chatGenerations.id, generationId), eq(chatGenerations.userId, actor.userId),
          eq(assistants.ownerId, actor.userId), eq(topics.temporary, false),
          eq(chatGenerations.status, "running"), isNull(chatGenerations.targetDeletedAt))).get();
      if (!task?.input?.memorySnapshot || task.kind === "regenerate" ||
        !task.input.userMessageId || task.assistantId !== task.input.assistantId) return { status: "denied" };
      const { assistantId, assistantMessageId } = task;
      const existing = tx.select({ id: changes.id, action: changes.action, status: changes.status }).from(changes)
        .where(and(eq(changes.assistantId, assistantId), eq(changes.assistantMessageId, assistantMessageId),
          eq(changes.toolCallId, toolCallId))).get();
      if (existing) return existing.status === "applied"
        ? { status: "changed", changeId: existing.id, action: existing.action } : { status: "conflict" };
      const source = tx.select({ parts: chatMessages.parts }).from(chatMessages)
        .where(and(eq(chatMessages.id, task.input.userMessageId), eq(chatMessages.topicId, task.input.topicId),
          eq(chatMessages.role, "user"), eq(chatMessages.isSelected, true))).get();
      const request = searchableText(source?.parts);
      const intent = explicitMemoryAction(request);
      if (!intent || (intent === "save" ? change.action === "delete" : change.action !== intent)) return { status: "denied" };
      const target = task.input.memorySnapshot.find((row) => row.id === change.memoryId);
      if (change.action !== "add" && (!target || !visibleIds.has(target.id))) return { status: "denied" };
      if (change.action !== "delete" &&
        !matchesUserFact(request, change.content ?? "", change.action === "update" ? target?.content : undefined)) {
        return { status: "denied" };
      }
      const memoryId = target?.id ?? newId();
      const { previous, version } = writeMemory(tx, actor, {
        id: memoryId, assistantId, expected: target?.version, content: change.content,
        sourceMessageId: task.input.userMessageId,
      }, now);
      const changeId = newId();
      tx.insert(changes).values({
        id: changeId, assistantId, assistantMessageId, memoryId, version, toolCallId, action: change.action,
        previousContent: previous?.content, previousSourceMessageId: previous?.sourceMessageId,
        previousCreatedAt: previous?.createdAt, createdAt: now, updatedAt: now,
      }).run();
      return { status: "changed", changeId, action: change.action };
    }, { behavior: "immediate" });
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return { status: error.messageKey === "memory.full" ? "full" :
      error.messageKey === "memory.duplicate" ? "duplicate" : "conflict" };
  }
}

export function undoMemory(assistantId: string, changeId: string, actor: Actor, now = new Date()) {
  getDb().transaction((tx) => {
    const change = tx.select({ receipt: changes }).from(changes)
      .innerJoin(assistants, eq(assistants.id, changes.assistantId))
      .where(and(eq(assistants.ownerId, actor.userId), eq(changes.assistantId, assistantId),
        eq(changes.id, changeId))).get()?.receipt;
    if (!change) throw new AppError("NOT_FOUND", 404, "memory.notFound");
    if (change.status !== "applied" || now.getTime() >= change.createdAt.getTime() + UNDO_MS) {
      throw new AppError("CONFLICT", 409, "memory.expired");
    }
    writeMemory(tx, actor, {
      assistantId, id: change.memoryId,
      expected: change.action === "delete" ? undefined : change.version,
      content: change.previousContent ?? undefined, sourceMessageId: change.previousSourceMessageId,
      restore: change.previousCreatedAt ? { version: change.version, createdAt: change.previousCreatedAt } : undefined,
    }, now);
    tx.update(changes).set({ status: "undone", ...clearPrevious, updatedAt: now })
      .where(and(eq(changes.id, changeId), eq(changes.assistantId, assistantId))).run();
  }, { behavior: "immediate" });
}

export function purgeMemoryChanges(now = new Date()) {
  return getDb().delete(changes).where(lte(changes.createdAt, new Date(now.getTime() - UNDO_MS))).run().changes;
}

/** A tool transaction may commit just before a stop/crash, before even one
 * output chunk was checkpointed. Repair only its projection, never rerun it. */
export function withCommittedChanges(tx: DbTransaction, answer: AssistantTurnWrite): AssistantTurnWrite {
  const receipts = tx.select({ id: changes.id, toolCallId: changes.toolCallId, action: changes.action })
    .from(changes).innerJoin(topics, eq(topics.assistantId, changes.assistantId))
    .where(and(eq(topics.id, answer.topicId), eq(changes.assistantMessageId, answer.messageId))).all();
  if (!receipts.length) return answer;
  const parts = answer.parts?.slice() ?? uiPartsFromJson(tx.select({ parts: chatMessages.parts }).from(chatMessages)
    .where(and(eq(chatMessages.id, answer.messageId), eq(chatMessages.topicId, answer.topicId))).get()?.parts);
  for (const receipt of receipts) {
    const index = parts.findIndex((part) => part.type === "tool-changeMemory" && part.toolCallId === receipt.toolCallId);
    const card: ChatUIMessage["parts"][number] = {
      type: "tool-changeMemory", state: "output-available", toolCallId: receipt.toolCallId, input: {},
      output: { status: "changed", action: receipt.action, changeId: receipt.id },
    };
    if (index < 0) parts.push(card);
    else parts[index] = card;
  }
  return { ...answer, parts };
}

export function memoryActivity(topicId: string, messageId: string, actor: Actor, now = new Date()): MemoryActivity {
  const db = getDb();
  const answer = db.select({ parts: chatMessages.parts, assistantId: assistants.id }).from(chatMessages)
    .innerJoin(topics, eq(topics.id, chatMessages.topicId)).innerJoin(assistants, eq(assistants.id, topics.assistantId))
    .where(and(eq(assistants.ownerId, actor.userId), eq(topics.id, topicId), eq(topics.temporary, false),
      eq(chatMessages.id, messageId), eq(chatMessages.role, "assistant"), eq(chatMessages.isSelected, true))).get();
  if (!answer) throw new AppError("NOT_FOUND", 404, "message.notFound");
  const live = listLiveGenerations().find(({ state }) => state.userId === actor.userId &&
    state.topicId === topicId && state.assistantMessageId === messageId);
  const parts = live?.state.message.parts ?? uiPartsFromJson(answer.parts);
  const ids = parts.flatMap((part) => {
    if (!isMemoryPart(part) || !("output" in part)) return [];
    const result = memoryResultSchema.safeParse(part.output).data;
    return result?.status === "found" ? result.messageIds : [];
  });
  const receipts = db.select({ id: changes.id, action: changes.action, status: changes.status,
    createdAt: changes.createdAt, content: memories.content }).from(changes)
    .leftJoin(memories, and(eq(memories.id, changes.memoryId), eq(memories.assistantId, changes.assistantId),
      eq(memories.version, changes.version)))
    .where(and(eq(changes.assistantId, answer.assistantId), eq(changes.assistantMessageId, messageId))).all();
  return {
    sources: visibleMemorySources(answer.assistantId, actor, ids),
    changes: receipts.map(({ createdAt, status, ...receipt }) => ({ ...receipt,
      status: now.getTime() >= createdAt.getTime() + UNDO_MS ? "expired" : status,
    })),
  };
}
