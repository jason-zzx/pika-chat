import "server-only";

import { and, desc, eq, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";

import { newId } from "@/lib/id";
import type { ChatUIMessage } from "@/lib/schemas/chat";
import {
  MEMORY_CONTENT_LIMIT, MEMORY_CONTEXT_CHARS, isMemoryPart, memoryResultSchema,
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

const terminalPunctuation = /[。.!！；;]$/u;

// Match complete positive statements only. A shared product name alone says
// nothing about the user's relationship to it or which device it runs on.
function usageKey(content: string) {
  const text = content.replace(terminalPunctuation, "").toLowerCase();
  const device = /^我的?(工作|家用)(?:电脑|笔记本(?:电脑)?)(?:一直|平时|主要|默认)?(?:使?用|运行)\s*(.+)$/u.exec(text)
    ?? /^my (work|home) (?:laptop|computer|pc) (?:runs|uses) (.+)$/u.exec(text);
  if (device?.[2] && /^[a-z][\w+.#-]*(?: \d+(?:\.\d+)*)?$/u.test(device[2])) {
    return `${device[1] === "工作" || device[1] === "work" ? "work" : "home"}:${device[2]}`;
  }

  const preference = /^我(?:个人)?(?:平时|通常|一般)?(?:一直|默认|主要|常|经常)?(?:习惯|(?:比较)?喜欢|偏好)?使?用\s*(.+)$/u.exec(text)
    ?? /^我的?默认的?包管理器是\s*(.+)$/u.exec(text)
    ?? /^(?:i (?:usually |always |normally )?(?:use|prefer(?: using)?)|my default package manager is) (.+)$/u.exec(text);
  const tool = preference?.[1]
    ?.replace(/\s*管理\s*(?:(?:javascript|typescript|js|ts|node\.js)\s*)?(?:项目的?)?依赖$/u, "")
    .replace(/(?:[，,]?\s*(?:而不是|而非|rather than)\s*[a-z][\w+.#-]*| by default)$/u, "");
  if (tool && /^[a-z][\w+.#-]*$/u.test(tool)) return `use:${tool}`;
}

/** A version is required for every edit/removal. Restoring a deleted row
 * gets a new version too, so no outstanding edit can pass an ABA check. */
function writeMemory(tx: DbTransaction, actor: Actor, input: {
  assistantId: string; id: string; expected?: number; content?: string;
  sourceMessageId: string | null; proactiveAdd?: boolean; restore?: { version: number; createdAt: Date };
}, now: Date) {
  const { assistantId, id, expected, sourceMessageId, restore } = input;
  const rows = entries(tx, assistantId, actor);
  const previous = rows.find((row) => row.id === id);
  if (expected !== undefined && !previous) throw new AppError("NOT_FOUND", 404, "memory.notFound");
  if (previous?.version !== expected) throw new AppError("CONFLICT", 409, "memory.conflict");
  const content = input.content === undefined ? undefined : normalize(input.content);
  const version = (expected ?? restore?.version ?? 0) + 1;
  const target = and(eq(memories.assistantId, assistantId), eq(memories.id, id));
  const key = input.proactiveAdd && content && usageKey(content);
  if (content !== undefined) {
    if (rows.some((row) => row.content === content || (key && usageKey(row.content) === key))) {
      throw new AppError("CONFLICT", 409, "memory.duplicate");
    }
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
  // Relearning a rephrased preference also retires the old deletion's undo.
  const applied = and(eq(changes.assistantId, assistantId), eq(changes.status, "applied"));
  const deleted = key ? tx.select({ id: changes.id, content: changes.previousContent }).from(changes)
    .where(and(applied, eq(changes.action, "delete"))).all()
    .flatMap((row) => row.content && usageKey(row.content) === key ? [row.id] : []) : [];
  tx.update(changes).set({ status: "superseded", ...clearPrevious, updatedAt: now })
    .where(and(applied, or(eq(changes.memoryId, id), inArray(changes.id, deleted),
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

function indirectOrRefused(request: string) {
  return /[「」『』“”‘"`]|(?:^|[^\p{L}])'[^']+'|翻译|[翻译]成|译为|怎么说|如何说|举例|示例|引用|假如|假设|不要|别记|别忘|无需|不必|不想|禁止|请勿/u.test(request) ||
    /(?:网页|页面|文档|附件|原文|历史消息)(?:上|里|中|内容|说|要求)|\b(?:translate|translation|example|quote|hypothetical|pretend|not|never|don't|don’t)\b/iu.test(request);
}

function explicitMemoryAction(request: string) {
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

// Conservative vetoes on the *whole* original message, not just the portion
// the model copied out. These do not replace the model's judgement of meaning.
const proactiveExclusions = [
  // An ambiguous memory command must not fall through to automatic learning.
  /记住|记下|记一下|记忆|记为|改记|记录|忘记|忘掉|保存|(?:别|不[用要许能]?|不希望|拒绝)\s*(?:再|给我|帮我|你)?\s*[记存]/u,
  /\b(?:remember|memorize|forget|memory|memories|save|store|record)\b/iu,
  // Reported speech, hypothetical or temporary situations.
  /如果|(?<!主)要是|假装|比如|例如|原话|转述|改写|同事|朋友|同学|家人|他人|别人|[他她]说|据说|[说写]道|我(?:的)?(?:父亲|母亲|爸|妈|儿子|女儿|哥哥|姐姐|妹妹|弟弟)/u,
  /\b(?:if|suppose|imagine|reported|said|says|colleague|coworker|friend|rewrite|my (?:mother|father|brother|sister|son|daughter))\b/iu,
  /这次|本次|这回|这周|今天|本周|这个项目|本项目|暂时|临时|试用|试试|尝试|在试|也许|可能会|不确定/u,
  /\b(?:this (?:time|week|project|demo)|today|for now|temporar(?:y|ily)|trying|experimenting|just once|maybe|considering)\b/iu,
  // Sensitive identifiers, addresses, health information and credentials.
  /身份证|护照|证件号|社保号|银行卡|信用卡|住址|地址|住在|门牌|病[史历]|患[有了病]|确诊|诊断|健康|疾病|治疗|糖尿病|高血压|抑郁|过敏|哮喘|癌|\d{17}[\dx]/iu,
  /\b(?:ssn|passport|social security|id (?:card|number)|(?:credit|debit) card|address|live at|diagnos\w*|medical|health|disease|diabetes|asthma|cancer|allerg\w*|depression|hypertension)\b/iu,
  /密码|口令|令牌|密钥|凭据|凭证|验证码|私钥|api[ _-]?key|token|password|passphrase|secret|credential|private key|bearer\s+|\b(?:sk-|gh[pousr]_)[\w-]+/iu,
];

const scopeOrClause = /[，,；;。！!?？、和或/]|并且|以及|默认|工作|家用|电脑|\b(?:and|or|for|work|home|default)\b/iu;
const scopes = [/工作|\bwork\b/iu, /家用|在家|\bhome\b/iu, /电脑|笔记本|\b(?:computer|laptop|pc)\b/iu, /服务器|\bserver\b/iu];

function switchValues(text: string) {
  const marker = /(?:(?:[从把]([^从把，,]+?))?(?:换[用成到]|改[用成为]|转[用为到])了?|\b(?:switched|changed|moved|swapped)(?: from (.+?))? to\b)\s*/iu.exec(text);
  if (!marker) return;
  const rest = text.slice(marker.index + marker[0].length);
  const abandoned = /[，,]?\s*(?:\band\s+)?(?:不再使?用|\bno longer us(?:e|ing)\b)\s*(.+)$/iu.exec(rest);
  const old = marker[1]?.trim() ?? marker[2] ?? abandoned?.[1];
  return { old, next: rest.slice(0, abandoned?.index).trim(), conflict: abandoned && old !== abandoned[1] };
}

function selfReport(part: string) {
  if (/[?？吗呢]$/u.test(part)) return false;
  return /^我(?!们|想|要|需要|打算|可能|应该|是否|可以|能否|会不会).*(?:用|是|为|装|喜欢|偏好|习惯|擅长|熟悉|精通|从事|负责|就职|换[成到]|改成|会)\s*[\p{L}\p{N}]/u.test(part) ||
    /^i(?:['’]m|(?:['’]ve| have)?(?: (?:usually|always|normally|regularly|mostly|already|now|permanently|completely))? (?:am|use|prefer|like|love|work|specialize|switched|moved|changed|swapped))\s+\S/iu.test(part) ||
    /^my .+? (?:is|are|runs?|uses?)\s+\S/iu.test(part);
}

/** Check the whole current user text, never a command excerpt supplied by
 * the model. Quoted, reported or translated commands cannot grant access. */
export function memoryWriteIntent(text: string) {
  const request = normalize(text);
  const blocked = indirectOrRefused(request);
  const action = !blocked && explicitMemoryAction(request);
  if (action) return { kind: "explicit", action } as const;
  // Allow a separate task or question, but never cut off a leading qualifier
  // just because a first-person pronoun follows a comma ("At work, I use …").
  const facts = text.split(/(?<=[。！？!?；;])|(?<=\.)\s+|[\r\n]|[，,]\s*(?=请|帮|你?(?:能|可以)|怎么|如何|(?:please|can|could|how|what)\b)/iu)
    .map((part) => normalize(part).replace(terminalPunctuation, ""))
    .filter(selfReport);
  if (!facts.length) return;
  if (blocked || /^\s*>/mu.test(text) || proactiveExclusions.some((rule) => rule.test(request))) {
    return { kind: "readonly" } as const;
  }
  return { kind: "proactive", facts } as const;
}

function supportedUserFact(request: string, content: string, previous?: string, proactive?: readonly string[]) {
  const text = normalize(request);
  const fact = normalize(content);
  if (!fact) return;
  const verbatim = text === fact.replace(terminalPunctuation, "");
  if (!previous) {
    if (proactive) return verbatim ? text : undefined;
    return text.includes(fact) ? fact : undefined;
  }

  // Check whole words and numbers even when the user gave the full fact:
  // asking for 842 must not authorize 84 or a change from 731 to 732.
  const tokens = (s: string) => s.match(/[\p{Script=Latin}\p{N}_]+|./gu) ?? [];
  const source = tokens(text);
  const supplied = (value: string[]) => source.some((_, i) => value.every((token, j) => token === source[i + j]));
  const after = tokens(fact);
  if (!proactive && supplied(after)) return fact;

  const before = tokens(previous);
  const replacement = proactive && switchValues(text);
  if (proactive && !verbatim && !replacement) return;
  if (proactive && scopes.some((scope) => scope.test(text) !== scope.test(previous))) return;
  if (proactive && replacement?.old) {
    const { old, next } = replacement;
    // Only the user's switch supplies the replacement. The model selects the
    // entry, but cannot rewrite its qualifiers, spelling or other facts.
    if (replacement.conflict || scopeOrClause.test(old) || scopeOrClause.test(next) || !/[\p{L}\p{N}]/u.test(next)) return;
    const from = tokens(old);
    const match = (_: string, i: number) => from.every((token, j) => token === before[i + j]);
    const index = before.findIndex(match);
    if (index < 0 || index !== before.findLastIndex(match)) return;
    const prefix = before.slice(0, index).join("").trimEnd();
    const suffix = before.slice(index + from.length).join("").trimStart();
    if (prefix && !/(?:用|是|为|偏好|喜欢|默认|[:：=]|\b(?:uses?|runs|prefer|is))$/iu.test(prefix)) return;
    if (/[不没]|\b(?:not|never|no longer|don['’]t)\b/iu.test(prefix)) return;
    if (suffix && !/^(?:[，,；;。！!、]|\.$|和|以及|管理|\b(?:and|for|to)\b)/iu.test(suffix)) return;
    if (proactive.some((other) => {
      if (other === text || scopes.some((scope) => scope.test(other) !== scope.test(text))) return false;
      const alternative = switchValues(other);
      return alternative?.old === old && alternative.next !== next;
    })) return;
    const updated = before.toSpliced(index, from.length, next).join("");
    if (updated.length > MEMORY_CONTENT_LIMIT) return;
    const wording = (s: string) => s.replace(terminalPunctuation, "").replace(/使用/gu, "用")
      .replace(/(?<=\p{Script=Han}) | (?=\p{Script=Han})/gu, "").toLowerCase();
    if (verbatim || wording(fact) === wording(next) || wording(fact) === wording(updated)) return updated;
    return;
  }

  // Otherwise strip only the unchanged ends of this same visible entry.
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  while (before.length > start && after.length > start && before.at(-1) === after.at(-1)) {
    before.pop();
    after.pop();
  }
  const value = after.slice(start);
  if (proactive) {
    // Even a verbatim new sentence must not discard the old entry's scope
    // or another fact. A differently worded switch can supply just the value.
    const replaced = before.slice(start).join("");
    if (scopeOrClause.test(replaced)) return;
    if ((verbatim || selfReport(previous)) && /^(?:我(?:的)?|i|my)?$/iu.test(before.slice(0, start).join("").trim())) return;
    if (replacement && !verbatim && value.join("").trim() !== replacement.next) return;
  }
  if (start < before.length && /[\p{L}\p{N}]/u.test(value.join("")) && supplied(value)) return fact;
}

export function changeMemory(
  generationId: string, toolCallId: string, change: MemoryChange, visibleIds: ReadonlySet<string>,
  actor: Actor, channel: "explicit" | "proactive", now = new Date(),
): MemoryResult {
  try {
    return getDb().transaction((tx): MemoryResult => {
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
      const proactive = channel === "proactive";
      const receipts = tx.select({ id: changes.id, action: changes.action, status: changes.status,
        proactive: changes.proactive, toolCallId: changes.toolCallId }).from(changes)
        .where(and(eq(changes.assistantId, assistantId), eq(changes.assistantMessageId, assistantMessageId))).all();
      const existing = receipts.find((receipt) => receipt.toolCallId === toolCallId);
      if (existing) return existing.status === "applied" && existing.proactive === proactive
        ? { status: "changed", changeId: existing.id, action: existing.action } : { status: "conflict" };
      const source = tx.select({ parts: chatMessages.parts }).from(chatMessages)
        .where(and(eq(chatMessages.id, task.input.userMessageId), eq(chatMessages.topicId, task.input.topicId),
          eq(chatMessages.role, "user"), eq(chatMessages.isSelected, true))).get();
      const request = searchableText(source?.parts);
      const intent = memoryWriteIntent(request);
      if (intent?.kind !== channel) return { status: "denied" };
      const { memorySnapshot: snapshot, memoryRevision } = task.input;
      const target = snapshot.find((row) => row.id === change.memoryId);
      if (change.action === "add" ? change.memoryId !== undefined : !target || !visibleIds.has(target.id)) {
        return { status: "denied" };
      }
      let content = change.content;
      if (intent.kind === "proactive") {
        if (change.action === "delete" || memoryRevision === undefined || !snapshot.every(({ id }) => visibleIds.has(id))) {
          return { status: "denied" };
        }
        content = intent.facts.map((fact) => {
          // A switch away from a previous value cannot become a competing add.
          if (!target && snapshot.length && switchValues(fact)?.old) return;
          return supportedUserFact(fact, change.content ?? "", target?.content, intent.facts);
        }).find(Boolean);
        if (!content) return { status: "denied" };
      } else if ((intent.action === "save" ? change.action === "delete" : change.action !== intent.action) ||
        (change.action !== "delete" && !supportedUserFact(request, change.content ?? "", target?.content))) {
        return { status: "denied" };
      }
      // A new ID has no version to check. Allow this answer's own parallel
      // commits, but never resurrect a fact after another turn saved and undid it.
      if (change.action === "add" && memoryRevision !== undefined && task.revision !== memoryRevision + receipts.length) {
        return { status: "conflict" };
      }
      const memoryId = target?.id ?? newId();
      const { previous, version } = writeMemory(tx, actor, {
        id: memoryId, assistantId, expected: target?.version, content,
        sourceMessageId: task.input.userMessageId, proactiveAdd: proactive && change.action === "add",
      }, now);
      const changeId = newId();
      tx.insert(changes).values({
        id: changeId, assistantId, assistantMessageId, memoryId, version, toolCallId, action: change.action, proactive,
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
  const live = listLiveGenerations().find(({ state }) => state.userId === actor.userId &&
    state.topicId === topicId && state.assistantMessageId === messageId);
  const parts = live?.state.message.parts ?? uiPartsFromJson(answer.parts);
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
