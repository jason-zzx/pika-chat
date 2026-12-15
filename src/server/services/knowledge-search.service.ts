import "server-only";

import { and, between, eq, inArray, ne, sql } from "drizzle-orm";

import {
  isKnowledgePart, KNOWLEDGE_QUERY_LIMIT, knowledgeResultSchema,
  type KnowledgeAnchor, type KnowledgeRange, type KnowledgeSources,
} from "@/lib/schemas/knowledge";
import { ftsQuery, searchTerms, searchWindows, textBoundary } from "@/lib/schemas/search";
import { listLiveGenerations } from "@/server/ai/generation-registry";
import type { Actor } from "@/server/auth/actor";
import { getDb } from "@/server/db/client";
import {
  assistants, chatMessages, files, knowledgeChunks as chunks, knowledgeDocuments as docs, topics,
} from "@/server/db/schema";
import { AppError } from "@/server/errors";
import { WINDOW_STEP } from "@/server/files/extract/knowledge";
import { knowledgeScope } from "./knowledge.service";
import { uiPartsFromJson } from "./message.service";

const fields = {
  id: chunks.id, documentId: docs.id, filename: files.filename, coverage: docs.coverage,
  start: chunks.start, body: chunks.body, locations: chunks.locations,
};

function passages() {
  return getDb().select(fields).from(chunks).innerJoin(docs, eq(docs.id, chunks.documentId))
    .innerJoin(assistants, eq(assistants.id, docs.assistantId)).innerJoin(files, eq(files.id, docs.fileId));
}

function hitLocations(ranges: KnowledgeRange[], hit: KnowledgeAnchor) {
  return ranges.flatMap(({ start, end, location }) =>
    location && start < hit.start + hit.length && end > hit.start ? [location] : []);
}

function excerptBounds(text: string, index: number, head: number, limit: number) {
  // Trim a split pair inwards at either edge. Moving the left edge back
  // instead can discard the last character of a hit at the document end.
  const from = textBoundary(text, Math.max(0, Math.min(index - head, text.length - limit)), "right");
  const to = textBoundary(text, Math.min(text.length, from + limit));
  return { from, to };
}

function* knowledgeMatches(row: Pick<typeof chunks.$inferSelect, "body" | "start" | "locations">, terms: string[]) {
  let best: { start: number; length: number } | undefined;
  for (const span of searchWindows(row.body, terms, KNOWLEDGE_QUERY_LIMIT)) {
    if (span.count !== terms.length) continue;
    // A window can start mid-word. Its first position is also in the
    // preceding window with the full query-length overlap and real boundary.
    if (row.start > 0 && span.start === 0) continue;
    const start = row.start + span.start;
    const end = row.start + span.end;
    // Absolute ranges also preserve boundaries with no display label.
    // Any range intersecting a match must contain it in full.
    if (row.locations.some((range) => range.start < end && range.end > start &&
      (range.start > start || range.end < end))) continue;
    // Repeated terms can produce nested or overlapping covers of one passage.
    if (best && start >= best.start + best.length) {
      yield best;
      best = undefined;
    }
    if (!best || end - start < best.length) best = { start, length: end - start };
  }
  if (best) yield best;
}

export function searchKnowledge(assistantId: string, actor: Actor, query: string) {
  const terms = searchTerms(query);
  const db = getDb();
  const scope = knowledgeScope(assistantId, actor);
  const candidates = db.all<{ id: number }>(sql`
    select ${chunks.id} as id from knowledge_search
    join ${chunks} on ${chunks.id} = knowledge_search.rowid
    join ${docs} on ${docs.id} = ${chunks.documentId}
    join ${assistants} on ${assistants.id} = ${docs.assistantId}
    join ${files} on ${files.id} = ${docs.fileId}
    where knowledge_search match ${ftsQuery(terms)} and ${scope}
    order by knowledge_search.rank, ${docs.id}, ${chunks.ordinal}`);
  const hits = new Map<string, {
    anchor: KnowledgeAnchor; filename: string; coverage: typeof docs.$inferSelect.coverage;
    text: string; locations: ReturnType<typeof hitLocations>;
  }>();
  for (let i = 0; i < candidates.length && hits.size < 5; i += 50) {
    const ids = candidates.slice(i, i + 50).map(({ id }) => id);
    const rows = new Map(passages().where(and(scope, inArray(chunks.id, ids))).all().map((row) => [row.id, row]));
    for (const id of ids) {
      const row = rows.get(id);
      if (!row) continue;
      for (const match of knowledgeMatches(row, terms)) {
        const anchor = { documentId: row.documentId, ...match };
        const { from, to } = excerptBounds(row.body, anchor.start - row.start, 90, 300);
        hits.set(`${row.documentId}:${anchor.start}`, {
          anchor, filename: row.filename, coverage: row.coverage, locations: hitLocations(row.locations, anchor),
          text: row.body.slice(from, to),
        });
        if (hits.size === 5) break;
      }
      if (hits.size === 5) break;
    }
  }
  const gaps = db.selectDistinct({ coverage: docs.coverage }).from(docs)
    .innerJoin(assistants, eq(assistants.id, docs.assistantId)).innerJoin(files, eq(files.id, docs.fileId))
    .where(and(scope, ne(docs.coverage, "text"))).all();
  return { hits: [...hits.values()], gaps: gaps.map((row) => row.coverage) };
}

export function readKnowledge(assistantId: string, actor: Actor, hit: KnowledgeAnchor) {
  // At most two UTF-16 units of boundary adjustment per window. Over the
  // entire document this drifts less than one window, covered by the padding.
  const center = Math.floor(hit.start / WINDOW_STEP);
  const rows = passages().where(and(knowledgeScope(assistantId, actor), eq(docs.id, hit.documentId),
    between(chunks.ordinal, center - 3, center + 3))).orderBy(chunks.ordinal).all();
  const first = rows[0];
  if (!first) return null;
  let body = "";
  const ranges = new Map<number, KnowledgeRange>();
  for (const row of rows) {
    body += row.body.slice(first.start + body.length - row.start);
    for (const range of row.locations) ranges.set(range.start, range);
  }
  const index = hit.start - first.start;
  if (index < 0 || index + hit.length > body.length) return null;
  const { from, to } = excerptBounds(body, index, 1900, 4000);
  const locations = [...ranges.values()];
  const source = {
    documentId: hit.documentId, filename: first.filename, coverage: first.coverage,
    locations: hitLocations(locations, hit), text: body.slice(from, to), offset: index - from, length: hit.length,
    clippedBefore: first.start + from > 0, clippedAfter: to < body.length,
  };
  // Label only the portion of the context that actually falls at each location.
  const sections = locations.flatMap(({ start, end, location }) => {
    const left = Math.max(0, start - first.start - from);
    const right = Math.min(end - first.start - from, to - from);
    return location && left < right ? [{ start: left, end: right, location }] : [];
  });
  return { source, sections };
}

export function knowledgeSources(topicId: string, messageId: string, actor: Actor): KnowledgeSources {
  const answer = getDb().select({ parts: chatMessages.parts, assistantId: assistants.id }).from(chatMessages)
    .innerJoin(topics, eq(topics.id, chatMessages.topicId)).innerJoin(assistants, eq(assistants.id, topics.assistantId))
    .where(and(eq(assistants.ownerId, actor.userId), eq(topics.id, topicId), eq(chatMessages.id, messageId),
      eq(chatMessages.role, "assistant"), eq(chatMessages.isSelected, true))).get();
  if (!answer) throw new AppError("NOT_FOUND", 404, "message.notFound");
  const live = listLiveGenerations().find(({ state }) => state.userId === actor.userId &&
    state.topicId === topicId && state.assistantMessageId === messageId);
  const parts = live?.state.message.parts ?? uiPartsFromJson(answer.parts);
  return parts.flatMap((part) => {
    if (!isKnowledgePart(part) || part.state !== "output-available") return [];
    const output = knowledgeResultSchema.safeParse(part.output).data;
    if (output?.status !== "found") return [];
    return [{ toolCallId: part.toolCallId, sources: output.anchors.map((hit) =>
      readKnowledge(answer.assistantId, actor, hit)?.source ?? null) }];
  });
}
