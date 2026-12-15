import "server-only";

import { and, desc, eq, inArray, sql } from "drizzle-orm";

import {
  containsTerms,
  ftsQuery,
  type MessageHit,
  type SearchResponse,
  searchableText,
  searchTerms,
  SNIPPET_HEAD,
  SNIPPET_TOTAL,
  windowAroundMatch,
} from "@/lib/schemas/search";
import type { Actor } from "@/server/auth/actor";
import { getDb } from "@/server/db/client";
import {
  assistants,
  chatMessages,
  topicColumns,
  topics,
} from "@/server/db/schema";

const RESULT_LIMIT = 20;
const VERIFY_CHUNK = 50;

/** Global search over the actor's own data: topic titles plus the text parts
 * of selected message versions. Ownership rides the assistants join in both
 * queries — a foreign row is indistinguishable from a missing one. */
export async function searchForActor(
  actor: Actor,
  query: string,
): Promise<SearchResponse> {
  const terms = searchTerms(query);
  if (!terms.length) return { topics: [], messages: [] };
  const db = getDb();

  const topicHits = await db
    .select({ ...topicColumns, assistantId: topics.assistantId })
    .from(topics)
    .innerJoin(assistants, eq(assistants.id, topics.assistantId))
    .where(
      and(
        eq(assistants.ownerId, actor.userId),
        eq(topics.temporary, false),
        ...terms.map((term) => sql`instr(casefold(${topics.title}), casefold(${term})) > 0`),
      ),
    )
    .orderBy(desc(topics.updatedAt))
    .limit(RESULT_LIMIT);

  const candidateIds = await db
    .select({ id: chatMessages.id })
    .from(chatMessages)
    .where(
      and(
        inArray(
          chatMessages.topicId,
          db
            .select({ id: topics.id })
            .from(topics)
            .innerJoin(assistants, eq(assistants.id, topics.assistantId))
            .where(
              and(
                eq(assistants.ownerId, actor.userId),
                eq(topics.temporary, false),
              ),
            ),
        ),
        // Unselected versions are hidden alternative answers; jumping to one
        // would land on different content than the snippet promised.
        eq(chatMessages.isSelected, true),
        sql`${chatMessages}.rowid in (select rowid from message_search where message_search match ${ftsQuery(terms)})`,
      ),
    )
    .orderBy(desc(chatMessages.createdAt));

  // The index checks word starts, but only the original text preserves punctuation.
  const messages: MessageHit[] = [];
  for (
    let start = 0;
    start < candidateIds.length && messages.length < RESULT_LIMIT;
    start += VERIFY_CHUNK
  ) {
    const rows = await db
      .select({
        messageId: chatMessages.id,
        groupId: chatMessages.groupId,
        role: chatMessages.role,
        parts: chatMessages.parts,
        createdAt: chatMessages.createdAt,
        topicId: topics.id,
        topicTitle: topics.title,
        assistantId: topics.assistantId,
      })
      .from(chatMessages)
      .innerJoin(topics, eq(topics.id, chatMessages.topicId))
      .where(
        inArray(
          chatMessages.id,
          candidateIds
            .slice(start, start + VERIFY_CHUNK)
            .map((candidate) => candidate.id),
        ),
      )
      .orderBy(desc(chatMessages.createdAt));
    for (const row of rows) {
      const text = searchableText(row.parts);
      if (!containsTerms(text, terms)) {
        continue;
      }
      messages.push({
        messageId: row.messageId,
        groupId: row.groupId,
        topicId: row.topicId,
        assistantId: row.assistantId,
        topicTitle: row.topicTitle,
        role: row.role,
        createdAt: row.createdAt,
        snippet: windowAroundMatch(text, query, {
          head: SNIPPET_HEAD,
          total: SNIPPET_TOTAL,
        }),
      });
      if (messages.length === RESULT_LIMIT) break;
    }
  }

  return { topics: topicHits, messages };
}
