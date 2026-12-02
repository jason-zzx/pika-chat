import "server-only";

import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, or } from "drizzle-orm";

import { FILE_URL_PREFIX } from "@/lib/files/media-types";
import { newShortId } from "@/lib/id";
import type {
  CreateShareInput,
  ShareSummary,
  ShareVisibility,
} from "@/lib/schemas/share";
import { buildShareMessages } from "@/lib/share/content";
import { shareKeyOf } from "@/lib/share/selection";
import { type Actor, resolveActor } from "@/server/auth/actor";
import { getDb } from "@/server/db/client";
import {
  assistants,
  files,
  shareFileRefs,
  shares,
  topics,
} from "@/server/db/schema";
import { insertWithShortId } from "@/server/db/short-id-insert";
import { isDemoMode, isLocalMode } from "@/server/env";
import { AppError } from "@/server/errors";
import { deleteFilesIfUnreferenced } from "@/server/files/file.service";
import { logger } from "@/server/logger";
import { listTopicMessages } from "@/server/services/message.service";

const DAY_MS = 24 * 60 * 60 * 1000;
const EXPIRY_DAYS = { "7d": 7, "30d": 30 } as const;

const liveShare = (now: Date) =>
  or(isNull(shares.expiresAt), gt(shares.expiresAt, now));

const summaryColumns = {
  id: shares.id,
  title: shares.title,
  messageCount: shares.messageCount,
  createdAt: shares.createdAt,
  expiresAt: shares.expiresAt,
  visibility: shares.visibility,
};

export async function createShare(
  input: CreateShareInput,
  actor: Actor,
): Promise<ShareSummary> {
  if (isLocalMode()) {
    throw new AppError("FORBIDDEN", 403, "share.localMode");
  }
  const db = getDb();
  const topic = db
    .select({
      title: topics.title,
      temporary: topics.temporary,
      assistantName: assistants.name,
      assistantIcon: assistants.icon,
    })
    .from(topics)
    .innerJoin(assistants, eq(assistants.id, topics.assistantId))
    .where(
      and(eq(topics.id, input.topicId), eq(assistants.ownerId, actor.userId)),
    )
    .get();
  if (!topic || topic.temporary) {
    throw new AppError("NOT_FOUND", 404, "topic.notFound");
  }

  const wanted = new Set(input.groupIds);
  const built = buildShareMessages(
    (await listTopicMessages({ topicId: input.topicId }, actor)).filter(
      (message) => wanted.has(shareKeyOf(message)),
    ),
    { includeAttachments: input.includeAttachments },
  );
  if (built.length === 0) {
    throw new AppError("VALIDATION_FAILED", 400, "share.empty");
  }

  const fileIds = [
    ...new Set(
      built.flatMap((message) =>
        message.parts.flatMap((part) =>
          part.type === "file" ? [part.url.slice(FILE_URL_PREFIX.length)] : [],
        ),
      ),
    ),
  ];
  const visibility = isDemoMode() ? "public" : input.visibility;
  const now = new Date();
  const expiresIn = actor.isGuest ? "7d" : input.expiresIn;
  const expiresAt =
    expiresIn === "never"
      ? null
      : new Date(now.getTime() + EXPIRY_DAYS[expiresIn] * DAY_MS);

  return db.transaction(
    (tx) => {
      const { id } = insertWithShortId({
        mint: () => newShortId("shr"),
        insert: (shareId) =>
          tx
            .insert(shares)
            .values({
              id: shareId,
              userId: actor.userId,
              title: topic.title,
              assistantName: topic.assistantName,
              assistantIcon: topic.assistantIcon,
              messages: built.map((message) => ({
                ...message,
                parts: message.parts.map((part) =>
                  part.type === "file"
                    ? {
                        ...part,
                        url: `/api/shares/${shareId}/files/${part.url.slice(FILE_URL_PREFIX.length)}`,
                      }
                    : part,
                ),
              })),
              messageCount: built.length,
              visibility,
              createdAt: now,
              expiresAt,
            })
            .run(),
      });
      if (fileIds.length > 0) {
        tx.insert(shareFileRefs)
          .values(fileIds.map((fileId) => ({ shareId: id, fileId })))
          .run();
      }
      return {
        id,
        title: topic.title,
        messageCount: built.length,
        createdAt: now,
        expiresAt,
        visibility,
      };
    },
    { behavior: "immediate" },
  );
}

export async function listShares(actor: Actor): Promise<ShareSummary[]> {
  return getDb()
    .select(summaryColumns)
    .from(shares)
    .where(and(eq(shares.userId, actor.userId), liveShare(new Date())))
    .orderBy(desc(shares.createdAt), desc(shares.id));
}

export async function setShareVisibility(
  id: string,
  visibility: ShareVisibility,
  actor: Actor,
): Promise<ShareSummary> {
  if (isLocalMode()) {
    throw new AppError("FORBIDDEN", 403, "share.localMode");
  }
  if (isDemoMode()) {
    throw new AppError("FORBIDDEN", 403, "share.visibilityLocked");
  }
  const row = getDb()
    .update(shares)
    .set({ visibility })
    .where(
      and(
        eq(shares.id, id),
        eq(shares.userId, actor.userId),
        liveShare(new Date()),
      ),
    )
    .returning(summaryColumns)
    .get();
  if (!row) {
    throw new AppError("NOT_FOUND", 404, "share.notFound");
  }
  return row;
}

export async function revokeShare(id: string, actor: Actor): Promise<void> {
  const fileIds = getDb().transaction(
    (tx) => {
      const row = tx
        .select({ id: shares.id })
        .from(shares)
        .where(and(eq(shares.id, id), eq(shares.userId, actor.userId)))
        .get();
      if (!row) {
        return null;
      }
      const ids = tx
        .select({ fileId: shareFileRefs.fileId })
        .from(shareFileRefs)
        .where(eq(shareFileRefs.shareId, id))
        .all()
        .map((ref) => ref.fileId);
      tx.delete(shares).where(eq(shares.id, id)).run();
      return ids;
    },
    { behavior: "immediate" },
  );
  if (!fileIds) {
    throw new AppError("NOT_FOUND", 404, "share.notFound");
  }
  await deleteFilesIfUnreferenced(fileIds, actor);
}

/** The single visibility rule for every public boundary (page, API, shared
 * file): `instance` shares need a signed-in session, any session. */
export async function canViewShare(
  visibility: ShareVisibility,
  headers: Headers,
): Promise<boolean> {
  return visibility === "public" || (await resolveActor(headers)) !== null;
}

/** No actor: the link is the capability for public shares; callers gate
 * `instance` shares with `canViewShare`. */
export function getPublicShare(id: string) {
  return (
    getDb()
      .select({
        id: shares.id,
        title: shares.title,
        assistantName: shares.assistantName,
        assistantIcon: shares.assistantIcon,
        messages: shares.messages,
        createdAt: shares.createdAt,
        expiresAt: shares.expiresAt,
        visibility: shares.visibility,
      })
      .from(shares)
      .where(and(eq(shares.id, id), liveShare(new Date())))
      .get() ?? null
  );
}

/** Serves only files the live share itself references. */
export function getSharedFile(shareId: string, fileId: string) {
  return (
    getDb()
      .select({ file: files, visibility: shares.visibility })
      .from(shareFileRefs)
      .innerJoin(shares, eq(shares.id, shareFileRefs.shareId))
      .innerJoin(files, eq(files.id, shareFileRefs.fileId))
      .where(
        and(
          eq(shareFileRefs.shareId, shareId),
          eq(shareFileRefs.fileId, fileId),
          liveShare(new Date()),
        ),
      )
      .get() ?? null
  );
}

export async function purgeExpiredShares(): Promise<number> {
  const released = getDb().transaction(
    (tx) => {
      const expired = tx
        .select({ id: shares.id, userId: shares.userId })
        .from(shares)
        .where(
          and(isNotNull(shares.expiresAt), lte(shares.expiresAt, new Date())),
        )
        .all();
      if (expired.length === 0) {
        return [];
      }
      const ids = expired.map((share) => share.id);
      const refs = tx
        .select()
        .from(shareFileRefs)
        .where(inArray(shareFileRefs.shareId, ids))
        .all();
      tx.delete(shares).where(inArray(shares.id, ids)).run();
      return expired.map((share) => ({
        userId: share.userId,
        fileIds: refs
          .filter((ref) => ref.shareId === share.id)
          .map((ref) => ref.fileId),
      }));
    },
    { behavior: "immediate" },
  );
  for (const share of released) {
    await deleteFilesIfUnreferenced(share.fileIds, share);
  }
  if (released.length > 0) {
    logger.info({ purged: released.length }, "expired shares purged");
  }
  return released.length;
}
