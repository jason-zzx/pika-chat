import "server-only";

import { and, desc, eq, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";

import { newId } from "@/lib/id";
import type { ChatUIMessage } from "@/lib/schemas/chat";
import {
  MEMORY_CONTEXT_CHARS, isMemoryPart, memoryResultSchema, serializeMemories,
  type MemoryActivity, type MemoryChange, type MemoryEntry, type MemoryResult,
} from "@/lib/schemas/memory";
import { searchableText } from "@/lib/schemas/search";
import { liveToolParts } from "@/server/ai/generation-registry";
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
    if (rows.some((row) => row.content === content)) {
      throw new AppError("CONFLICT", 409, "memory.duplicate");
    }
    if (serializeMemories([...rows.filter((row) => row.id !== id), { content }]).length > MEMORY_CONTEXT_CHARS) {
      throw new AppError("CONFLICT", 409, "memory.full");
    }
    const values = { content, version, sourceMessageId, updatedAt: now };
    if (previous) tx.update(memories).set(values).where(target).run();
    else tx.insert(memories).values({ ...values, id, assistantId, createdAt: restore?.createdAt ?? now }).run();
  } else {
    tx.delete(memories).where(target).run();
  }
  // Recreating the same normalized text invalidates its old delete receipt.
  // Reworded entries are independent: undo must not guess at equivalence.
  const applied = and(eq(changes.assistantId, assistantId), eq(changes.status, "applied"));
  tx.update(changes).set({ status: "superseded", ...clearPrevious, updatedAt: now })
    .where(and(applied, or(eq(changes.memoryId, id),
      content === undefined ? undefined : and(eq(changes.action, "delete"), eq(changes.previousContent, content))))).run();
  tx.update(assistants).set({ memoryRevision: sql`${assistants.memoryRevision} + 1` })
    .where(and(eq(assistants.id, assistantId), eq(assistants.ownerId, actor.userId))).run();
  return { previous, version };
}

export function manageMemory(assistantId: string, id: string, input: { version: number; content?: string }, actor: Actor) {
  getDb().transaction((tx) => {
    writeMemory(tx, actor, { assistantId, id, expected: input.version, content: input.content, sourceMessageId: null }, new Date());
  }, { behavior: "immediate" });
}

// These are vetoes on authorization, not a classifier for useful facts. A
// refusal applies to the entire request, including any otherwise valid command.
function indirectOrRefused(text: string) {
  const refused = text.split(/[，,。；;！？!?\n]|\.(?=\s|$)/u).some((clause) => {
    const negative = clause.search(/别|勿|不[要用必许能想]|不希望|无需|禁止|拒绝/u);
    if (negative >= 0 && /[记存]|删除/u.test(clause.slice(negative))) return true;
    return /\b(?:not|never|don['’]t|no need to)\s+(?:(?:ever|please|to|want you to)\s+)?(?:remember|memorize|save|store|record|forget|delete|update|(?:write|add|put|keep)\b.*\bmemory)\b/iu.test(clause);
  });
  return refused ||
    /翻译|[翻译]成|译为|怎么说|如何说|引用|原话|转述|改写|(?:网页|页面|文档|附件|原文|历史消息)(?:上|里|中|内容|说|要求)|\b(?:translate|translation|quote|rewrite|how do you say)\b/iu.test(text) ||
    /(?:^|\n)\s*>|(?:^|[\n：:])\s*[「『“‘"']|[「『“‘"'`]\s*(?:请|please\s+)?(?:记住|记下|忘记|忘掉|修改记忆|remember|memorize|forget|save)/iu.test(text);
}

const deletion = /忘记|忘掉|删除.*(?:记忆|偏好)|清除.*记忆|\b(?:forget|(?:remove|delete)\b.*\b(?:memory|preference))\b/iu;

function explicitMemoryAction(request: string) {
  const command = request.replace(/^(?:(?:请你?|麻烦你?|帮我|替我|以后|务必|只)\s*|(?:please|can you|could you)\s+)*/iu, "");
  // Recalling an earlier conversation ("Remember when …?") is not a
  // request to save it. A bare imperative has no unambiguous target either.
  if (/^(?:记住|记一下|记下|忘记|忘掉|remember|memorize|forget)[\s\p{P}]*$/iu.test(command) ||
    /^(?:(?:记住|忘记|忘掉)(?:了|吗|没|过)|忘记密码|remember\s+(?:when|what|how|why|where|who|whether|if)\b)/iu.test(command)) return;
  if (deletion.exec(command)?.index === 0) return "delete";
  // A separate follow-up question does not invalidate a save or correction.
  // A dot inside a name such as Node.js is not a sentence boundary.
  const firstSentence = command.split(/[。!！]|\.(?=\s|$)/u, 1)[0] ?? "";
  const question = /？|\?(?=\s|$)/u.test(firstSentence);
  if (command === request && question) return;
  // An explicit correction needs an existing target. Do not let a missing
  // memoryId turn it into a second, competing preference.
  if (/^(?:改记[为成]|更新.*(?:记忆|偏好)|(?:update|change)\b.*\b(?:memory|preference)\b)/iu.test(command) ||
    (/^(?:把|将).*(?:记忆|偏好)/u.test(command) && /改[成为]/u.test(command))) return "update";
  // “修改记忆” can also be the subject of a question about the feature.
  if (/^(?:修改(?:我的)?记忆\s*(?:[：:，,]|为)|(?:把|将).*(?:记忆|偏好)\s*更新[为成])\s*[^\s\p{P}]/u.test(command) &&
    !question && !/[吗呢]$|怎么|如何|什么|是否/u.test(firstSentence)) return "update";
  if (/^(?:记住|记一下|记下|(?:把|将).*(?:记为|(?:记住|存入记忆)[。.!！]?$)|(?:remember|memorize|save\b.*\b(?:memory|preference))\b)/iu.test(command) ||
    /(?:[，,。\s]请?记住|[,;] please remember(?: this)?)\s*[。.!！]?$/iu.test(request)) return "save";
}

/** Read only the original selected user text. Unrecognized languages may
 * learn under the stricter grant, but can never authorize deletion. */
export function memoryWriteIntent(text: string) {
  const request = normalize(text);
  if (!request || indirectOrRefused(text)) return;
  const action = explicitMemoryAction(request);
  if (action === "delete" && (/[?？]/u.test(request) || /(?:了|吗|呢|么)[\s\p{P}]*$/u.test(request))) return;
  if (action) return { kind: "explicit", action } as const;
  // Ambiguous or embedded commands (including recall questions) must not
  // fall through to automatic writes after failing the explicit check.
  if (deletion.test(request) || /记住|记下|记一下|改记|(?:修改|更新).*记忆|记忆(?:更新|修改|改)[成为]|\b(?:remember|memorize)\b/iu.test(request)) return;
  return { kind: "proactive" } as const;
}

// Check each proposed entry, not unrelated facts elsewhere in the message.
const sensitiveContent = [
  /\p{Nd}(?:[\s\p{Pd}]*\p{Nd}){10}/u,
  /身份证|护照|证件号|社保号|银行卡|信用卡|住址|(?<!邮箱|邮件|网站|网页)地址|住在|门牌|[路街巷]\s*\d+\s*号|病[史历]|患[有了病]|确诊|诊断|健康|疾病|治疗|糖尿病|高血压|抑郁|过敏|哮喘|癌/iu,
  /\b(?:ssn|passport|social security|id (?:card|number)|(?:credit|debit) card|bank account|(?<!e-?mail |web )address|live at|diagnos\w*|medical|health|disease|diabetes|asthma|cancer|allerg\w*|depression|hypertension)\b/iu,
  /密码|口令|令牌|密钥|凭据|凭证|验证码|私钥|api[ _-]?key|token|password|passphrase|secret|credential|private key|bearer\s+|\b(?:sk-|gh[pousr]_)[\w-]+/iu,
];

// Consume links and accounts before matching numbered words. For example,
// neither a query parameter nor the domain of an email is standalone evidence.
// CJK prose commonly touches identifiers without a separating space.
const wordChar = String.raw`(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])[\p{L}\p{M}\p{N}_])`;
const word = String.raw`${wordChar}+(?:[.%+~-]${wordChar}+)*`;
// Match the entire dot-atom local part (e.g. o'brien+work), never retrying
// at every suffix of a long punctuation run.
const emailChar = String.raw`(?:${wordChar}|[!#$%&'’*+/=?^\x60{|}~-])`;
const emailLocal = String.raw`(?<!${emailChar})${emailChar}+(?:\.${emailChar}+)*`;
const values = new RegExp([
  // Apostrophes can occur inside a path or query; only trim a closing quote.
  String.raw`((?:[a-z][a-z\d+.-]{0,31}:\/\/|www\.)[^\s<>"\x60「」『』“”‘’。！？，、；（）]+)`,
  String.raw`(?:${emailLocal})?@[\p{L}\p{M}\p{N}_]+(?:[.-][\p{L}\p{M}\p{N}_]+)*`,
  word,
].join("|"), "giu");

function concreteValues(text: string) {
  const result = new Set<string>();
  for (const match of text.matchAll(values)) {
    const [value, url] = match;
    if (url) {
      // Strip the wrapper of a quoted or Markdown link, not a path's own
      // parentheses, a query's apostrophe or an IPv6 host's closing bracket.
      const open = text[match.index - 1];
      const close = open === "(" ? ")" : open === "[" ? "]" : open === "'" ? "'" : undefined;
      const link = url.replace(/[.,;!]+$/u, "");
      result.add(close && link.endsWith(close) ? link.slice(0, -1) : link);
    } else if (/[@\p{N}]/u.test(value)) result.add(value);
  }
  return result;
}

function supportedValues(content: string, request: string, previous?: string) {
  if (sensitiveContent.some((rule) => rule.test(content))) return false;
  const required = concreteValues(content);
  if (!required.size) return true;
  for (const value of concreteValues(normalize(request))) required.delete(value);
  if (previous) for (const value of concreteValues(previous)) required.delete(value);
  return required.size === 0;
}

type WriteGrant = { tool: "changeMemory" | "learnMemory"; allowProactive: boolean };
// The channel is private to the executing tool loop, not part of MemoryResult.
type WriteResult = MemoryResult & { proactive?: boolean };

export function changeMemory(
  generationId: string, toolCallId: string, change: MemoryChange, visibleIds: ReadonlySet<string>,
  actor: Actor, grant: WriteGrant, now = new Date(),
): WriteResult {
  let proactive: boolean | undefined;
  try {
    return getDb().transaction((tx): WriteResult => {
      const task = tx.select({ input: chatGenerations.input, kind: chatGenerations.kind,
        assistantMessageId: chatMessages.id, assistantId: assistants.id, revision: assistants.memoryRevision,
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
      const receipts = tx.select({ id: changes.id, action: changes.action, status: changes.status,
        proactive: changes.proactive, toolCallId: changes.toolCallId }).from(changes)
        .where(and(eq(changes.assistantId, assistantId), eq(changes.assistantMessageId, assistantMessageId))).all();
      const existing = receipts.find((receipt) => receipt.toolCallId === toolCallId);
      if (existing) return existing.status === "applied"
        ? { status: "changed", changeId: existing.id, action: existing.action, proactive: existing.proactive }
        : { status: "conflict", proactive: existing.proactive };
      const source = tx.select({ parts: chatMessages.parts }).from(chatMessages)
        .where(and(eq(chatMessages.id, task.input.userMessageId), eq(chatMessages.topicId, task.input.topicId),
          eq(chatMessages.role, "user"), eq(chatMessages.isSelected, true))).get();
      const request = searchableText(source?.parts);
      const intent = memoryWriteIntent(request);
      if (!intent) return { status: "denied" };
      proactive = intent.kind === "proactive";
      const denied = { status: "denied", proactive } as const;
      const { memorySnapshot: snapshot, memoryRevision } = task.input;
      const target = snapshot.find((row) => row.id === change.memoryId);
      if (change.action === "add" ? change.memoryId !== undefined : !target || !visibleIds.has(target.id)) return denied;
      if (intent.kind === "proactive") {
        if (!grant.allowProactive || memoryRevision === undefined || change.action === "delete" ||
          !snapshot.every(({ id }) => visibleIds.has(id))) return denied;
      } else if (intent.action === "save" ? change.action === "delete" : change.action !== intent.action) {
        return denied;
      }
      // writeMemory treats missing content as deletion. Only an authorized
      // delete may take that path, independent of the caller's tool schema.
      const content = change.action === "delete" ? undefined : change.content && normalize(change.content);
      if (change.action === "delete" ? grant.tool !== "changeMemory"
        : !content || !supportedValues(content, request, target?.content)) return denied;
      // A new ID has no version to check. Allow this answer's own parallel
      // commits, but never resurrect a fact after another turn saved and undid it.
      if (change.action === "add" && memoryRevision !== undefined && task.revision !== memoryRevision + receipts.length) {
        return { status: "conflict", proactive };
      }
      const memoryId = target?.id ?? newId();
      const { previous, version } = writeMemory(tx, actor, {
        id: memoryId, assistantId, expected: target?.version, content,
        sourceMessageId: task.input.userMessageId,
      }, now);
      const changeId = newId();
      tx.insert(changes).values({
        id: changeId, assistantId, assistantMessageId, memoryId, version, toolCallId, action: change.action, proactive,
        previousContent: previous?.content, previousSourceMessageId: previous?.sourceMessageId,
        previousCreatedAt: previous?.createdAt, createdAt: now, updatedAt: now,
      }).run();
      return { status: "changed", changeId, action: change.action, proactive };
    }, { behavior: "immediate" });
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return { proactive, status: error.messageKey === "memory.full" ? "full" :
      error.messageKey === "memory.duplicate" ? "duplicate" : "conflict" };
  }
}

function receiptStatus(change: Pick<typeof changes.$inferSelect, "status" | "action" | "createdAt" | "previousContent">, now: Date) {
  if (change.status !== "applied") return change.status;
  // Cleanup is irreversible even if the clock moves back. Only undoing an add should delete a row.
  if (change.action !== "add" && change.previousContent === null) return "expired";
  return now.getTime() >= change.createdAt.getTime() + UNDO_MS ? "expired" : "applied";
}

export function undoMemory(assistantId: string, changeId: string, actor: Actor, now = new Date()) {
  getDb().transaction((tx) => {
    const change = tx.select({ receipt: changes }).from(changes)
      .innerJoin(assistants, eq(assistants.id, changes.assistantId))
      .where(and(eq(assistants.ownerId, actor.userId), eq(changes.assistantId, assistantId),
        eq(changes.id, changeId))).get()?.receipt;
    if (!change) throw new AppError("NOT_FOUND", 404, "memory.notFound");
    if (receiptStatus(change, now) !== "applied") {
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
  const expired = lte(changes.createdAt, new Date(now.getTime() - UNDO_MS));
  return getDb().transaction((tx) => {
    // Keep the link to the current write, never the value used to undo it.
    const removed = tx.delete(changes).where(and(expired,
      or(ne(changes.status, "applied"), eq(changes.action, "delete")))).run();
    tx.update(changes).set({ ...clearPrevious, updatedAt: now })
      .where(and(expired, isNotNull(changes.previousContent))).run();
    return removed.changes;
  }, { behavior: "immediate" });
}

/** A tool transaction may commit just before a stop/crash, before even one
 * output chunk was checkpointed. Repair only its projection, never rerun it. */
export function withCommittedChanges(tx: DbTransaction, answer: AssistantTurnWrite): AssistantTurnWrite {
  const receipts = tx.select({ id: changes.id, toolCallId: changes.toolCallId, action: changes.action, proactive: changes.proactive })
    .from(changes).innerJoin(topics, eq(topics.assistantId, changes.assistantId))
    .where(and(eq(topics.id, answer.topicId), eq(changes.assistantMessageId, answer.messageId))).all();
  if (!receipts.length) return answer;
  const parts = answer.parts?.slice() ?? uiPartsFromJson(tx.select({ parts: chatMessages.parts }).from(chatMessages)
    .where(and(eq(chatMessages.id, answer.messageId), eq(chatMessages.topicId, answer.topicId))).get()?.parts);
  for (const receipt of receipts) {
    const index = parts.findIndex((part) => (part.type === "tool-changeMemory" || part.type === "tool-learnMemory") &&
      part.toolCallId === receipt.toolCallId);
    const card: ChatUIMessage["parts"][number] = {
      type: receipt.proactive ? "tool-learnMemory" : "tool-changeMemory",
      state: "output-available", toolCallId: receipt.toolCallId, input: {},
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
  const parts = liveToolParts(actor.userId, topicId, messageId) ?? uiPartsFromJson(answer.parts);
  const ids = parts.flatMap((part) => {
    if (!isMemoryPart(part) || !("output" in part)) return [];
    const result = memoryResultSchema.safeParse(part.output).data;
    return result?.status === "found" ? result.messageIds : [];
  });
  const receipts = db.select({ id: changes.id, action: changes.action, status: changes.status,
    createdAt: changes.createdAt, previousContent: changes.previousContent, content: memories.content }).from(changes)
    .leftJoin(memories, and(eq(memories.id, changes.memoryId), eq(memories.assistantId, changes.assistantId),
      eq(memories.version, changes.version)))
    .where(and(eq(changes.assistantId, answer.assistantId), eq(changes.assistantMessageId, messageId))).all();
  return {
    sources: visibleMemorySources(answer.assistantId, actor, ids),
    changes: receipts.map((receipt) => ({
      id: receipt.id, action: receipt.action, status: receiptStatus(receipt, now), content: receipt.content,
    })),
  };
}
