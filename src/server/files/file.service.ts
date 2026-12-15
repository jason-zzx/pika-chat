import "server-only";

import {
  and,
  desc,
  eq,
  inArray,
  lt,
  ne,
  not,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import {
  FILE_LIST_MAX_LIMIT,
  MAX_ATTACHMENTS_PER_MESSAGE,
} from "@/lib/files/constants";
import { formatBytes } from "@/lib/files/format";
import {
  avMediaTypeForExtension,
  classifyFile,
  type FileCategory,
  fileExtension,
  type FileListCategory,
  FILE_URL_PREFIX,
  normalizeMediaType,
} from "@/lib/files/media-types";
import { newId } from "@/lib/id";
import type { ChatFilePart } from "@/lib/schemas/chat";
import type {
  FileExtractionState,
  FileListResponse,
  PresignedUpload,
} from "@/lib/schemas/file";
import type { Actor } from "@/server/auth/actor";
import { getDb, type DbExecutor } from "@/server/db/client";
import {
  chatMessages,
  files,
  knowledgeDocuments,
  messageFileRefs,
  shareFileRefs,
} from "@/server/db/schema";
import { getEnv } from "@/server/env";
import { AppError } from "@/server/errors";
import { logger } from "@/server/logger";

import { extractDocument } from "./extract";
import {
  CANCELLED_UPLOAD_HOLD_MS,
  isS3DirectAccessEnabled,
  maxFileBytes,
  PRESIGN_EXPIRES_SEC,
} from "./limits";
import {
  deleteProviderFileReferences,
  processDeleteRetries,
} from "./provider-delete";
import { consumeDemoQuota } from "@/server/services/demo-usage.service";
import { assertUploadQuota, usageBytes } from "./quota";
import { getFileStorage } from "./storage";

/** Persisted attachment row, including the extraction cache. */
export type FileRecord = typeof files.$inferSelect;

export type { FileExtractionState };

/** Wire shape of an upload response. */
export type UploadedFile = {
  id: string;
  url: string;
  filename: string;
  mediaType: string;
  sizeBytes: number;
  extraction: { status: FileExtractionState; truncated: boolean };
};

/**
 * Storage key for a *new* attachment: `<userId>/<fileId>.<ext>`. The extension
 * comes from the original filename — lowercased, restricted to `[a-z0-9]`,
 * capped at 10 chars — and exists only so objects are recognizable in an
 * S3/RustFS console. It is never trusted for behaviour: the row's media_type
 * stays the source of truth for Content-Type, and `assertValidStorageKey`
 * accepts a dotted segment. Rows written before this layout keep their
 * extension-less keys forever (the column is the truth on read).
 */
export function storageKeyFor(
  userId: string,
  fileId: string,
  filename: string,
): string {
  const extension = fileExtension(filename)
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 10);
  return extension.length > 0
    ? `${userId}/${fileId}.${extension}`
    : `${userId}/${fileId}`;
}

/** Attachments unreferenced for this long are reclaimable by the sweeper. */
export const ORPHAN_FILE_TTL_MS = 24 * 60 * 60 * 1000;

export function fileUrl(fileId: string): string {
  return `${FILE_URL_PREFIX}${fileId}`;
}

/** Placeholder browsers send for content they cannot sniff. It says nothing. */
const GENERIC_BINARY_MEDIA_TYPE = "application/octet-stream";

/**
 * Media type to persist. Browsers send `""` for many code/text files, which
 * still classify by extension — this gives those a truthful stored type so the
 * download response and the native-transmission path are not octet-stream.
 */
export function storedMediaType(declared: string, filename: string): string {
  const normalized = normalizeMediaType(declared);
  // Audio/video first, for an empty *or* generic declared type: several mobile
  // pickers report `application/octet-stream` for media. `classifyFile` still
  // routes those by extension, so persisting the placeholder would let the
  // upload through and then fail every send on a type no endpoint can
  // serialize.
  if (
    normalized.length === 0 ||
    normalized === GENERIC_BINARY_MEDIA_TYPE
  ) {
    const avMediaType = avMediaTypeForExtension(filename);
    if (avMediaType !== null) {
      return avMediaType;
    }
  }
  if (normalized.length > 0) {
    return normalized;
  }
  switch (fileExtension(filename)) {
    case "md":
    case "markdown":
      return "text/markdown";
    case "csv":
      return "text/csv";
    case "tsv":
      return "text/tab-separated-values";
    case "json":
    case "jsonc":
      return "application/json";
    case "html":
    case "htm":
      return "text/html";
    case "css":
      return "text/css";
    default:
      return "text/plain";
  }
}

/** Deletes a stored object, logging rather than throwing — callers are
 * best-effort cleanup paths where a failure must not mask the real outcome. */
export async function removeObjectQuietly(
  storageKey: string,
  context: Record<string, unknown>,
): Promise<void> {
  try {
    await getFileStorage().delete(storageKey);
  } catch (error) {
    logger.warn({ err: error, ...context }, "failed to delete stored attachment");
  }
}

/**
 * True when a storage read failed because the object is absent — a direct
 * upload that never landed, or one whose policy expired. Only reachable with
 * direct access on, i.e. against S3: it raises NoSuchKey, and implementations
 * disagree on the error name, so the HTTP status is consulted as a fallback.
 */
function isObjectMissing(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  if (error.name === "NoSuchKey" || error.name === "NotFound") {
    return true;
  }
  const metadata =
    "$metadata" in error
      ? (error as { $metadata?: unknown }).$metadata
      : undefined;
  if (typeof metadata !== "object" || metadata === null) {
    return false;
  }
  return (
    "httpStatusCode" in metadata && metadata.httpStatusCode === 404
  );
}

/**
 * Removes a stored attachment, returning whether it is really gone.
 *
 * With direct access on, a file created within the presigned policy lifetime
 * may still receive an object (the policy cannot be revoked), so deleting it
 * immediately would let delete → re-POST store bytes no row accounts for. Such
 * a file is cancelled instead: row and object stay for
 * `CANCELLED_UPLOAD_HOLD_MS` (counted by `usageBytes`, hidden from lists and
 * reads) and the orphan sweep removes both afterwards. Otherwise the object
 * goes first, then the row, so a failed object delete leaves the row for the
 * sweep to retry instead of a row pointing at nothing.
 */
async function removeFileOrHold(
  file: Pick<FileRecord, "id" | "storageKey" | "createdAt" | "uploadState">,
): Promise<boolean> {
  // Claim the unreferenced row before awaiting object storage. An in-flight
  // parse must not publish the file between the reference check and DELETE.
  const db = getDb();
  const claimed = db.update(files).set({ uploadState: "cancelled", updatedAt: new Date() })
    .where(and(eq(files.id, file.id), eq(files.uploadState, file.uploadState), not(fileReferencedSql()))).run();
  if (!claimed.changes) return false;
  if (
    isS3DirectAccessEnabled() &&
    Date.now() - file.createdAt.getTime() < PRESIGN_EXPIRES_SEC * 1000
  ) {
    return false;
  }
  try {
    await getFileStorage().delete(file.storageKey);
  } catch (error) {
    // Outside the policy hold, leaving a failed delete cancelled hides the
    // file, releases its quota and makes a second DELETE a no-op.
    db.update(files).set({ uploadState: file.uploadState, updatedAt: new Date() })
      .where(and(eq(files.id, file.id), eq(files.uploadState, "cancelled"))).run();
    throw error;
  }
  db.delete(files).where(eq(files.id, file.id)).run();
  return true;
}

/**
 * Runs extraction and caches the outcome on the row. A corrupt or encrypted
 * file is recorded as `failed` instead of failing the upload — the send path
 * turns that into a user-visible `file.unreadable`.
 */
export async function extractAndCache(
  fileId: string,
  category: FileCategory,
  mediaType: string,
  filename: string,
  data: Buffer,
  userId: string,
): Promise<{ status: FileExtractionState; truncated: boolean }> {
  // Images are transmitted natively or rejected, never extracted. Audio and
  // video are the same in the other direction: they are only ever sent as
  // bytes to a model that declares the modality, and there is no
  // transcription service to fall back on, so `none` is their resting state.
  if (category === "image" || category === "audio" || category === "video") {
    return { status: "none", truncated: false };
  }

  let status: FileExtractionState = "failed";
  let text: string | null = null;
  let truncated = false;
  try {
    const result = await extractDocument(data, mediaType, filename);
    status = result.status;
    text = result.text.length > 0 ? result.text : null;
    truncated = result.truncated;
  } catch (error) {
    // extractDocument only throws on an unsupported branch; treat it like the
    // `failed` result it would otherwise return.
    logger.error(
      { err: error, userId, fileId, mediaType },
      "attachment extraction threw",
    );
  }

  await getDb()
    .update(files)
    .set({
      extractedText: text,
      extractionStatus: status,
      extractionTruncated: truncated,
      updatedAt: new Date(),
    })
    .where(eq(files.id, fileId));

  return { status, truncated };
}

export async function uploadFile(
  input: { filename: string; mediaType: string; data: Buffer },
  actor: Actor,
  options?: { skipSizeLimit?: boolean },
): Promise<UploadedFile> {
  const filename = input.filename.trim().length > 0 ? input.filename : "file";
  const category = classifyFile({ mediaType: input.mediaType, filename });
  if (!category) {
    throw new AppError("VALIDATION_FAILED", 400, "file.unsupportedType");
  }
  const sizeBytes = input.data.byteLength;
  const limitBytes = maxFileBytes();
  // skipSizeLimit is for server-generated bytes (image generation: a 4K PNG
  // outgrows the upload cap): the per-file limit guards user files, while the
  // storage quota below still applies to every byte.
  if (!options?.skipSizeLimit && sizeBytes > limitBytes) {
    throw new AppError("VALIDATION_FAILED", 400, "file.tooLarge", {
      limit: formatBytes(limitBytes),
    });
  }
  // Checked before the bytes reach storage, so a rejected upload leaves no
  // object behind (and no row, which is only written after the put).
  await assertUploadQuota(actor, sizeBytes);
  // Generated images pass skipSizeLimit and do not consume the daily user
  // upload counter (they are already counted against the model-call quota and
  // still count toward the guest's storage quota above).
  if (
    actor.isGuest &&
    !options?.skipSizeLimit &&
    !consumeDemoQuota({
      subject: actor.userId,
      kind: "upload",
      limit: getEnv().DEMO_DAILY_UPLOADS,
    })
  ) {
    throw new AppError("RATE_LIMITED", 429, "demo.uploadLimit");
  }

  const mediaType = storedMediaType(input.mediaType, filename);
  const id = newId();
  const storageKey = storageKeyFor(actor.userId, id, filename);
  const storage = getFileStorage();
  await storage.put(storageKey, input.data);

  // The row is written before extraction so every stored object has a row the
  // orphan sweeper can find if this request dies mid-parse.
  let inserted;
  try {
    inserted = await getDb()
      .insert(files)
      .values({
        id,
        userId: actor.userId,
        filename,
        mediaType,
        sizeBytes,
        storageKey,
      })
      .returning();
  } catch (error) {
    await removeObjectQuietly(storageKey, {
      userId: actor.userId,
      fileId: id,
    });
    throw error;
  }

  const row = inserted[0];
  if (!row) {
    throw new AppError("INTERNAL", 500, "file.uploadFailed");
  }

  const extraction = await extractAndCache(
    id,
    category,
    mediaType,
    filename,
    input.data,
    actor.userId,
  );

  logger.info(
    { userId: actor.userId, fileId: id, mediaType, sizeBytes },
    "attachment uploaded",
  );

  return {
    id,
    url: fileUrl(id),
    filename,
    mediaType,
    sizeBytes,
    extraction,
  };
}

/**
 * Starts a direct browser→storage upload. This is the last request the server
 * sees before bytes become durable, so every relay-path gate runs here against
 * the declared size: type whitelist, per-file limit, storage quota, and the
 * guest upload counter. The *pending* row reserves the declared size against
 * the quota and the policy admits exactly that many bytes, so usage stays
 * exact whether or not {@link completeFile} is ever called. An abandoned
 * upload is just an orphan the existing 24h sweep reclaims — no S3-side
 * reconciliation is needed.
 */
export async function presignFile(
  input: { filename: string; mediaType: string; sizeBytes: number },
  actor: Actor,
): Promise<PresignedUpload> {
  const filename = input.filename.trim().length > 0 ? input.filename : "file";
  const category = classifyFile({ mediaType: input.mediaType, filename });
  if (!category) {
    throw new AppError("VALIDATION_FAILED", 400, "file.unsupportedType");
  }
  const limitBytes = maxFileBytes();
  if (input.sizeBytes > limitBytes) {
    throw new AppError("VALIDATION_FAILED", 400, "file.tooLarge", {
      limit: formatBytes(limitBytes),
    });
  }
  await assertUploadQuota(actor, input.sizeBytes);
  if (
    actor.isGuest &&
    !consumeDemoQuota({
      subject: actor.userId,
      kind: "upload",
      limit: getEnv().DEMO_DAILY_UPLOADS,
    })
  ) {
    throw new AppError("RATE_LIMITED", 429, "demo.uploadLimit");
  }

  const storage = getFileStorage();
  const mediaType = storedMediaType(input.mediaType, filename);
  const id = newId();
  const storageKey = storageKeyFor(actor.userId, id, filename);
  await getDb().insert(files).values({
    id,
    userId: actor.userId,
    filename,
    mediaType,
    sizeBytes: input.sizeBytes,
    storageKey,
    uploadState: "pending",
  });

  // Optional in the interface because local disk cannot sign; the presign
  // route only runs with direct access on, which boot guarantees is S3.
  const post = await storage.createPresignedPost!(storageKey, {
    sizeBytes: input.sizeBytes,
    expiresSec: PRESIGN_EXPIRES_SEC,
  });

  logger.info(
    { userId: actor.userId, fileId: id, mediaType },
    "attachment upload presigned",
  );

  return { fileId: id, post };
}

/**
 * Finalizes a pending direct upload. The object's real size is read back from
 * storage and must equal the size presign reserved (and held to the limit) —
 * the policy's `content-length-range` is the first gate, not the only one, and
 * a client-reported size is never trusted. There is no quota check: presign
 * already counted these bytes. Extraction then runs here so the composer chip
 * shows its parse state exactly as on the relay path.
 *
 * Only a `pending` row is finalized. A `complete` one is returned as stored
 * (no re-read, no counter, never deleted — it may already be on a message),
 * so a repeated call is idempotent; a `cancelled` one is gone to the client.
 */
export async function completeFile(
  fileId: string,
  actor: Actor,
): Promise<UploadedFile> {
  const file = getOwnedFileInAnyState(fileId, actor);
  if (file.uploadState === "cancelled") {
    throw new AppError("NOT_FOUND", 404, "file.notFound");
  }
  if (file.uploadState === "complete") {
    return {
      id: fileId,
      url: fileUrl(fileId),
      filename: file.filename,
      mediaType: file.mediaType,
      sizeBytes: file.sizeBytes,
      extraction: {
        status: file.extractionStatus,
        truncated: file.extractionTruncated,
      },
    };
  }
  const storage = getFileStorage();

  let data: Buffer;
  try {
    data = await storage.get(file.storageKey);
  } catch (error) {
    if (isObjectMissing(error)) {
      // The pending row exists but no object landed behind it. A re-upload is
      // possible until the orphan sweep reclaims the row.
      throw new AppError("NOT_FOUND", 404, "file.uploadFailed");
    }
    throw error;
  }

  // Presign capped the declared size at the limit, so equality is the gate.
  if (data.byteLength !== file.sizeBytes) {
    await removeFileOrHold(file);
    throw new AppError("VALIDATION_FAILED", 400, "file.uploadFailed");
  }

  // `pending` in the predicate: a delete that cancelled the row meanwhile must
  // not be resurrected as a complete file.
  await getDb()
    .update(files)
    .set({ uploadState: "complete", updatedAt: new Date() })
    .where(and(eq(files.id, fileId), eq(files.uploadState, "pending")));

  // `!`: presign classified the same filename + stored media type pair
  // before signing, and `storedMediaType` only narrows toward classifiable.
  const category = classifyFile({
    mediaType: file.mediaType,
    filename: file.filename,
  })!;

  const extraction = await extractAndCache(
    fileId,
    category,
    file.mediaType,
    file.filename,
    data,
    actor.userId,
  );

  logger.info(
    {
      userId: actor.userId,
      fileId,
      mediaType: file.mediaType,
      sizeBytes: file.sizeBytes,
    },
    "attachment direct upload completed",
  );

  return {
    id: fileId,
    url: fileUrl(fileId),
    filename: file.filename,
    mediaType: file.mediaType,
    sizeBytes: file.sizeBytes,
    extraction,
  };
}

/**
 * Batch owned-row lookup, keyed by id. A key that is absent means the row is
 * missing, belongs to someone else, or is an unfinished/cancelled direct
 * upload — deliberately indistinguishable. Unverified bytes are never served
 * or attached to a message.
 */
export async function getFilesForActor(
  ids: string[],
  actor: Actor,
): Promise<Map<string, FileRecord>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) {
    return new Map();
  }
  const rows = await getDb()
    .select()
    .from(files)
    .where(
      and(
        eq(files.userId, actor.userId),
        inArray(files.id, unique),
        eq(files.uploadState, "complete"),
      ),
    );
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * Owned-row lookup. A foreign id is indistinguishable from a missing one on
 * purpose — otherwise the endpoint becomes an existence oracle.
 */
export async function getFileForActor(
  id: string,
  actor: Actor,
): Promise<FileRecord> {
  const row = (await getFilesForActor([id], actor)).get(id);
  if (!row) {
    throw new AppError("NOT_FOUND", 404, "file.notFound");
  }
  return row;
}

/**
 * Owned row in any upload state, for the direct-upload lifecycle (complete and
 * delete). Every other read goes through {@link getFileForActor}.
 */
function getOwnedFileInAnyState(id: string, actor: Actor): FileRecord {
  const row = getDb()
    .select()
    .from(files)
    .where(and(eq(files.userId, actor.userId), eq(files.id, id)))
    .get();
  if (!row) {
    throw new AppError("NOT_FOUND", 404, "file.notFound");
  }
  return row;
}

/**
 * Batch lookup by id without an ownership filter, for the send-path attachment
 * router: one turn replays many file parts and must not fan out into N
 * queries. Callers must have authorized the ids first — they come from the
 * actor's own message history or from {@link resolveOwnedFileParts}.
 */
export async function getFilesByIds(
  ids: string[],
): Promise<Map<string, FileRecord>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) {
    return new Map();
  }
  const rows = await getDb()
    .select()
    .from(files)
    .where(inArray(files.id, unique));
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * Validates the attachment parts of an incoming user message against the
 * stored rows and canonicalizes them: the client's declared mediaType and
 * filename are discarded in favour of what was actually uploaded, and the url
 * is rewritten to its canonical form. Ownership is enforced here, so a part
 * referencing a foreign or missing file is NOT_FOUND (not FORBIDDEN).
 */
export async function resolveOwnedFileParts(
  parts: ChatFilePart[],
  actor: Actor,
): Promise<ChatFilePart[]> {
  if (parts.length === 0) {
    return [];
  }
  if (parts.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    throw new AppError("VALIDATION_FAILED", 400, "file.tooMany", {
      max: MAX_ATTACHMENTS_PER_MESSAGE,
    });
  }
  const ids = parts.map((part) => part.url.slice(FILE_URL_PREFIX.length));
  const rows = await getFilesForActor(ids, actor);
  return parts.map((part) => {
    const id = part.url.slice(FILE_URL_PREFIX.length);
    const row = rows.get(id);
    if (!row) {
      throw new AppError("NOT_FOUND", 404, "file.notFound");
    }
    // A declared type that disagrees with the stored row is a forged part, not
    // a file we are willing to route to a model.
    if (normalizeMediaType(part.mediaType) !== row.mediaType) {
      throw new AppError("VALIDATION_FAILED", 400, "file.unsupportedType");
    }
    return {
      type: "file" as const,
      url: fileUrl(row.id),
      mediaType: row.mediaType,
      filename: row.filename,
      sizeBytes: row.sizeBytes,
    };
  });
}

/**
 * Single attachment-lifetime predicate for the list, sweep, deletion and
 * admission of previously unreferenced uploads to an assistant library.
 */
export function fileReferencedSql(): SQL<boolean> {
  return sql`(exists (
    select 1 from ${messageFileRefs}
    where ${eq(messageFileRefs.fileId, files.id)}
  ) or exists (
    select 1 from ${knowledgeDocuments}
    where ${eq(knowledgeDocuments.fileId, files.id)}
  ) or exists (
    select 1 from ${shareFileRefs}
    where ${eq(shareFileRefs.fileId, files.id)}
  ))`.mapWith(Boolean);
}

/**
 * Distinct attachment ids referenced by any message in `topicIds`, read from
 * the indexed `message_file_refs` table without scanning `chat_messages.parts`.
 */
export function fileIdsForTopics(
  executor: DbExecutor,
  topicIds: string[],
): string[] {
  if (topicIds.length === 0) {
    return [];
  }
  const rows = executor
    .selectDistinct({ fileId: messageFileRefs.fileId })
    .from(messageFileRefs)
    .innerJoin(chatMessages, eq(chatMessages.id, messageFileRefs.messageId))
    .where(inArray(chatMessages.topicId, topicIds))
    .all();
  return rows.map((row) => row.fileId);
}

/**
 * Newest-first page of the actor's attachments, plus the filtered row count and
 * the actor's whole storage usage. Ownership is never broader than the actor:
 * there is no admin view over other users' files. Pending direct uploads are
 * listed (they hold quota, and deleting one cancels them); cancelled ones are
 * not (they only wait for the sweep).
 */
export async function listFilesForActor(
  actor: Actor,
  opts: { offset: number; limit: number; category?: FileListCategory },
): Promise<FileListResponse> {
  // Clamp rather than reject: pagination knobs are cosmetic, and a client
  // asking for 1000 rows still deserves a well-formed page.
  const limit = Math.min(Math.max(opts.limit, 1), FILE_LIST_MAX_LIMIT);
  const offset = Math.max(opts.offset, 0);
  const visible = and(
    eq(files.userId, actor.userId),
    ne(files.uploadState, "cancelled"),
  );
  const where = opts.category
    ? and(
        visible,
        sql`file_category(${files.mediaType}, ${files.filename}) = ${opts.category}`,
      )
    : visible;

  const [rows, countRows, totalBytes] = await Promise.all([
    getDb()
      .select({
        id: files.id,
        filename: files.filename,
        mediaType: files.mediaType,
        sizeBytes: files.sizeBytes,
        extractionStatus: files.extractionStatus,
        createdAt: files.createdAt,
        referenced: fileReferencedSql(),
      })
      .from(files)
      .where(where)
      // created_at is not unique; the id tiebreak keeps offset pages stable.
      .orderBy(desc(files.createdAt), desc(files.id))
      .limit(limit)
      .offset(offset),
    // A separate count, not a window over the page: an offset past the end
    // would otherwise report 0 instead of the real filtered total.
    getDb()
      .select({ total: sql<number>`count(*)` })
      .from(files)
      .where(where),
    // Usage answers "how much storage do I use", so the category selection
    // must not move this number — it stays the full usage, matching the card.
    usageBytes(actor.userId),
  ]);

  return {
    files: rows.map((row) => ({
      id: row.id,
      filename: row.filename,
      mediaType: row.mediaType,
      sizeBytes: row.sizeBytes,
      extractionStatus: row.extractionStatus,
      createdAt: row.createdAt.toISOString(),
      referenced: row.referenced,
    })),
    totalCount: countRows[0]?.total ?? 0,
    totalBytes,
  };
}

/**
 * True when any message, share or knowledge document still references the attachment.
 * Not scoped to the owner: a file referenced by anyone must survive until that
 * reference is gone. Reuses {@link fileReferencedSql}, the same predicate
 * as the list badge and the orphan sweep.
 */
function isFileReferenced(fileId: string): boolean {
  return (
    getDb()
      .select({ referenced: fileReferencedSql() })
      .from(files)
      .where(eq(files.id, fileId))
      .get()?.referenced === true
  );
}

export async function deleteFile(id: string, actor: Actor): Promise<void> {
  const file = getOwnedFileInAnyState(id, actor);
  // Only complete rows can be attached, so an unfinished one is never in use.
  // The presigned policy can still land an object until it expires, so a
  // pending row is cancelled, not removed: it keeps its declared size counted
  // for `CANCELLED_UPLOAD_HOLD_MS` (see `usageBytes`) and the sweep then
  // removes object and row. Cancelling again is a no-op.
  if (file.uploadState !== "complete") {
    await getDb()
      .update(files)
      .set({ uploadState: "cancelled", updatedAt: new Date() })
      .where(and(eq(files.id, id), eq(files.uploadState, "pending")));
    logger.info(
      { userId: actor.userId, fileId: id },
      "pending direct upload cancelled",
    );
    return;
  }
  if (isFileReferenced(id)) {
    throw new AppError("CONFLICT", 409, "file.inUse");
  }
  if (!(await removeFileOrHold(file))) {
    // Held for the sweep, which also removes the provider copies.
    logger.info({ userId: actor.userId, fileId: id }, "attachment held for sweep");
    return;
  }
  logger.info({ userId: actor.userId, fileId: id }, "attachment deleted");
  // The local row is gone; the provider copy (if any) is now an orphan. This
  // never throws and never blocks the delete that already succeeded.
  await deleteProviderFileReferences(file);
}

/**
 * Best-effort cleanup of the actor's files after their last reference is removed.
 * Never throws — the deletion has committed; `sweepOrphanFiles` reclaims leftovers.
 */
export async function deleteFilesIfUnreferenced(
  ids: string[],
  actor: Pick<Actor, "userId">,
): Promise<void> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) {
    return;
  }
  const db = getDb();
  for (const id of unique) {
    try {
      const rows = await db
        .select({
          id: files.id,
          storageKey: files.storageKey,
          createdAt: files.createdAt,
          uploadState: files.uploadState,
          providerReferences: files.providerReferences,
        })
        .from(files)
        .where(and(eq(files.id, id), eq(files.userId, actor.userId)))
        .limit(1);
      const row = rows[0];
      if (!row || !(await removeFileOrHold(row))) {
        continue;
      }
      logger.info(
        { userId: actor.userId, fileId: id },
        "attachment cleaned up with its message",
      );
      await deleteProviderFileReferences(row);
    } catch (error) {
      logger.warn(
        { err: error, userId: actor.userId, fileId: id },
        "failed to clean up attachment",
      );
    }
  }
}

/**
 * Reclaims the actor's attachments that were uploaded more than
 * `ORPHAN_FILE_TTL_MS` ago and never referenced by a message — in every upload
 * state, so abandoned and cancelled direct uploads go too (their policy expired
 * long before the TTL). Best-effort by contract: it runs alongside uploads and
 * must never surface a failure.
 */
export async function sweepOrphanFiles(actor: Actor): Promise<void> {
  try {
    const db = getDb();
    const cutoff = new Date(Date.now() - ORPHAN_FILE_TTL_MS);
    const cancelledCutoff = new Date(Date.now() - CANCELLED_UPLOAD_HOLD_MS);
    const rows = await db
      .select({
        id: files.id,
        storageKey: files.storageKey,
        createdAt: files.createdAt,
        uploadState: files.uploadState,
        providerReferences: files.providerReferences,
      })
      .from(files)
      .where(
        and(
          eq(files.userId, actor.userId),
          or(
            lt(files.createdAt, cutoff),
            and(
              eq(files.uploadState, "cancelled"),
              lt(files.createdAt, cancelledCutoff),
            ),
          ),
          not(fileReferencedSql()),
        ),
      );

    for (const row of rows) {
      try {
        if (!(await removeFileOrHold(row))) continue;
        logger.info(
          { userId: actor.userId, fileId: row.id },
          "orphan attachment swept",
        );
        await deleteProviderFileReferences(row);
      } catch (error) {
        logger.warn(
          { err: error, userId: actor.userId, fileId: row.id },
          "failed to sweep orphan attachment",
        );
      }
    }
  } catch (error) {
    logger.warn(
      { err: error, userId: actor.userId },
      "orphan attachment sweep failed",
    );
  }
  // Drained after the local sweep so a failed orphan query above cannot starve
  // the provider-side queue. An empty queue is a single indexed read.
  await processDeleteRetries();
}
