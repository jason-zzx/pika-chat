import "server-only";

import { and, desc, eq, gte, inArray, lt, ne, or, sql } from "drizzle-orm";
import type { z } from "zod";

import type { historySearchSchema } from "@/lib/schemas/memory";
import { containsTerms, ftsQuery, searchableText, searchTerms, windowAroundMatch } from "@/lib/schemas/search";
import type { Actor } from "@/server/auth/actor";
import { getDb } from "@/server/db/client";
import { assistants, chatMessages as m, topics } from "@/server/db/schema";
import { groupRows } from "./message.service";

export type HistoryScope = {
  assistantId: string;
  topicId: string;
  historyMessageIds: string[];
  /** Only a send is at the head of the topic; regenerations may predate a rename. */
  includeCurrentTitle?: boolean;
  timeZone?: string;
};

function visible(assistantId: string, actor: Actor, turn?: HistoryScope) {
  return and(
    eq(assistants.ownerId, actor.userId), eq(assistants.id, assistantId),
    eq(topics.temporary, false), eq(m.isSelected, true),
    turn && or(ne(m.topicId, turn.topicId),
      sql`${m.id} in (select value from json_each(${JSON.stringify(turn.historyMessageIds)}))`),
  );
}

const sourceFields = {
  messageId: m.id, groupId: m.groupId, topicId: m.topicId, title: topics.title,
  role: m.role, createdAt: m.createdAt,
};

export function visibleMemorySources(assistantId: string, actor: Actor, ids: string[]) {
  if (!ids.length) return [];
  return getDb().select(sourceFields).from(m)
    .innerJoin(topics, eq(topics.id, m.topicId))
    .innerJoin(assistants, eq(assistants.id, topics.assistantId))
    .where(and(visible(assistantId, actor), inArray(m.id, ids))).all();
}

function localDay(timeZone?: string) {
  try {
    return new Intl.DateTimeFormat("sv-SE", { timeZone });
  } catch {
    return new Intl.DateTimeFormat("sv-SE");
  }
}

// Find the first instant of the requested local day (or the next day for
// inclusive `to`). Midnight can move or disappear at a DST transition.
function boundary(date: string, day: Intl.DateTimeFormat, after: boolean) {
  const utc = Date.parse(date);
  let start = utc - 86_400_000;
  let end = utc + 2 * 86_400_000;
  while (start < end) {
    const mid = Math.floor((start + end) / 2);
    const local = day.format(mid);
    if (local < date || (after && local === date)) start = mid + 1;
    else end = mid;
  }
  return new Date(start);
}

function messages(scope: HistoryScope, actor: Actor, ids: string[]) {
  return getDb().select({ ...sourceFields, parts: m.parts }).from(m)
    .innerJoin(topics, eq(topics.id, m.topicId))
    .innerJoin(assistants, eq(assistants.id, topics.assistantId))
    .where(and(visible(scope.assistantId, actor, scope), inArray(m.id, ids)))
    .orderBy(desc(m.createdAt), desc(m.id)).all();
}

type Row = ReturnType<typeof messages>[number];

function excerpt(row: Row, scope: HistoryScope, query: string, limit: number) {
  const body = searchableText(row.parts);
  return {
    messageId: row.messageId,
    ...(row.topicId === scope.topicId && !scope.includeCurrentTitle ? {} : {
      title: windowAroundMatch(row.title, query, { head: 16, total: 148, title: true }),
    }),
    role: row.role, date: localDay(scope.timeZone).format(row.createdAt),
    text: windowAroundMatch(body, query, { head: 45, total: limit - 2 }),
    truncated: body.length > limit - 2,
  };
}

export function searchHistory(scope: HistoryScope, actor: Actor, input: z.infer<typeof historySearchSchema>) {
  const db = getDb();
  const day = localDay(scope.timeZone);
  const query = input.query?.trim() ?? "";
  const terms = searchTerms(query);
  // An empty quoted phrase is not a request for recent topics.
  if (query && !terms.length) return [];
  const filters = and(
    visible(scope.assistantId, actor, scope),
    input.from ? gte(m.createdAt, boundary(input.from, day, false)) : undefined,
    input.to ? lt(m.createdAt, boundary(input.to, day, true)) : undefined,
  );
  const hits = new Map<string, Row>();
  if (query) {
    const candidates = db.select({ id: m.id }).from(m)
      .innerJoin(topics, eq(topics.id, m.topicId))
      .innerJoin(assistants, eq(assistants.id, topics.assistantId))
      .where(and(filters,
        sql`${m}.rowid in (select rowid from message_search where message_search match ${ftsQuery(terms)})`,
      )).orderBy(desc(m.createdAt), desc(m.id)).all();
    for (let i = 0; i < candidates.length && hits.size < 5; i += 50) {
      for (const row of messages(scope, actor, candidates.slice(i, i + 50).map(({ id }) => id))) {
        if (containsTerms(searchableText(row.parts), terms)) hits.set(row.messageId, row);
        if (hits.size === 5) break;
      }
    }
  }
  // One anchor per topic for title, recent and calendar searches, never the
  // topic's updatedAt (which does not identify a visible message).
  const latest = db.select({ id: m.id, createdAt: m.createdAt,
    rank: sql<number>`row_number() over (partition by ${m.topicId} order by ${m.createdAt} desc, ${m.id} desc)`.as("rank"),
  }).from(m).innerJoin(topics, eq(topics.id, m.topicId))
    .innerJoin(assistants, eq(assistants.id, topics.assistantId))
    .where(and(filters, query && !scope.includeCurrentTitle ? ne(m.topicId, scope.topicId) : undefined,
      ...terms.map((term) => sql`instr(casefold(${topics.title}), casefold(${term})) > 0`),
    )).as("latest");
  const anchors = db.select({ id: latest.id }).from(latest).where(eq(latest.rank, 1))
    .orderBy(desc(latest.createdAt), desc(latest.id)).limit(5).all();
  for (const row of messages(scope, actor, anchors.map(({ id }) => id))) hits.set(row.messageId, row);
  return [...hits.values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, 5).map((row) => excerpt(row, scope, query, 300));
}

export function readHistory(scope: HistoryScope, actor: Actor, anchor: string, query: string) {
  const target = messages(scope, actor, [anchor])[0];
  if (!target) return [];
  const current = target.topicId === scope.topicId;
  // Read only group metadata to put the selected versions in the same order
  // as the transcript. Only the five visible neighbours need their bodies.
  const rows = getDb().select({
    id: m.id, groupId: m.groupId, isSelected: m.isSelected,
    groupCreatedAt: m.groupCreatedAt, createdAt: m.createdAt,
  }).from(m).innerJoin(topics, eq(topics.id, m.topicId))
    .innerJoin(assistants, eq(assistants.id, topics.assistantId))
    .where(and(eq(m.topicId, target.topicId), eq(assistants.ownerId, actor.userId),
      eq(assistants.id, scope.assistantId), eq(topics.temporary, false),
      current ? visible(scope.assistantId, actor, scope) : undefined,
    )).orderBy(m.createdAt, m.id).all();
  const selected = new Set(rows.filter((row) => row.isSelected).map((row) => row.id));
  const ids = current ? scope.historyMessageIds.filter((id) => selected.has(id))
    : groupRows(rows).flatMap((group) => group.filter((row) => row.isSelected).map((row) => row.id));
  const index = ids.indexOf(anchor);
  if (index < 0) return [];
  const window = ids.slice(Math.max(index - 2, 0), index + 3);
  const byId = new Map(messages(scope, actor, window).map((row) => [row.messageId, row]));
  return window.flatMap((id) => {
    const row = byId.get(id);
    return row ? [excerpt(row, scope, query, id === anchor ? 4000 - (window.length - 1) * 600 : 600)] : [];
  });
}
