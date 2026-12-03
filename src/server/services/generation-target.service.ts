import "server-only";

import { and, eq, inArray, ne } from "drizzle-orm";

import { getLiveGeneration } from "@/server/ai/generation-registry";
import type { DbExecutor } from "@/server/db/client";
import { chatGenerations, topics } from "@/server/db/schema";
import { AppError } from "@/server/errors";

/**
 * Target-deletion bookkeeping shared by the topic/assistant delete
 * transactions and the generation service (chat task §8).
 *
 * Kept in its own module — DB statements plus the dependency-free live
 * registry — so the delete paths can mark generations inside their own
 * transaction without importing the generation service (which imports the
 * message service, which imports the topic service: a cycle).
 */

const ACTIVE_STATUSES = ["queued", "running", "stopping"] as const;

/**
 * Runs inside the caller's synchronous immediate transaction:
 *
 * - every generation targeting these topics loses its content association
 *   (input, receipt hash, assistant message id) and is marked deleted, so a
 *   late finalize can recognize the deletion and drop its output instead of
 *   re-creating rows;
 * - turns that were still active become `stopped` here, which also releases
 *   the topic's partial unique slot before the row disappears.
 */
export function markGenerationsForDeletedTopics(
  executor: DbExecutor,
  topicIds: string[],
): void {
  if (topicIds.length === 0) {
    return;
  }
  const now = new Date();
  // Stop the active turns FIRST: the clearing statement below also nulls
  // `topic_id` (the FK would do it on delete anyway), so a status update after
  // it would match nothing.
  executor
    .update(chatGenerations)
    .set({ status: "stopped", finishedAt: now, errorMessage: null, updatedAt: now })
    .where(
      and(
        inArray(chatGenerations.topicId, topicIds),
        inArray(chatGenerations.status, [...ACTIVE_STATUSES]),
      ),
    )
    .run();
  executor
    .update(chatGenerations)
    .set({
      targetDeletedAt: now,
      updatedAt: now,
      input: null,
      requestHash: null,
      assistantMessageId: null,
      topicId: null,
    })
    .where(inArray(chatGenerations.topicId, topicIds))
    .run();
}

/** Locks the topic row and returns its active turn, if any. */
function lockTopicAndFindActive(
  tx: DbExecutor,
  topicId: string,
  exceptGenerationId?: string,
) {
  const locked = tx
    .select({ id: topics.id })
    .from(topics)
    .where(eq(topics.id, topicId))
    .get();
  if (!locked) {
    throw new AppError("NOT_FOUND", 404, "topic.notFound");
  }
  return tx
    .select({
      id: chatGenerations.id,
      assistantMessageId: chatGenerations.assistantMessageId,
    })
    .from(chatGenerations)
    .where(
      and(
        eq(chatGenerations.topicId, topicId),
        inArray(chatGenerations.status, [...ACTIVE_STATUSES]),
        exceptGenerationId === undefined
          ? undefined
          : ne(chatGenerations.id, exceptGenerationId),
      ),
    )
    .limit(1)
    .get();
}

/**
 * Manual compression is refused while the topic has an active turn (chat
 * task §8): the summary would change underneath the running answer. The
 * authoritative check runs inside the write transaction that performs the
 * mutation.
 */
export function lockTopicAndAssertIdle(
  tx: DbExecutor,
  topicId: string,
  options: {
    /**
     * Auto-compression runs INSIDE its own turn: the turn's active generation
     * row is the caller, not a competing writer, so it must not make the
     * compaction refuse itself (chat task §7).
     */
    exceptGenerationId?: string;
  } = {},
): void {
  if (lockTopicAndFindActive(tx, topicId, options.exceptGenerationId)) {
    throw new AppError("CONFLICT", 409, "generation.topicBusy");
  }
}

/**
 * Message deletion under an active turn. The turn reads its frozen history
 * (and the attachment files behind it) by id while it builds the model
 * request, so until the live entry reports the context sent a delete could
 * silently drop part of that context. Afterwards only the version being
 * generated stays locked. Queued turns and turns this process does not run
 * have no live entry and stay locked.
 */
export function lockTopicAndAssertDeletable(
  tx: DbExecutor,
  topicId: string,
  messageId: string,
): void {
  const active = lockTopicAndFindActive(tx, topicId);
  if (!active) {
    return;
  }
  if (active.assistantMessageId === messageId) {
    throw new AppError("CONFLICT", 409, "generation.messageGenerating");
  }
  if (!getLiveGeneration(active.id)?.contextSent) {
    throw new AppError("CONFLICT", 409, "generation.contextPending");
  }
}
