import "server-only";

import { eq } from "drizzle-orm";

import { MAX_ATTACHMENTS_PER_MESSAGE } from "@/lib/files/constants";
import { formatBytes } from "@/lib/files/format";
import { classifyFile } from "@/lib/files/media-types";
import { newId, newTopicId } from "@/lib/id";
import type { ChatUIMessage } from "@/lib/schemas/chat";
import {
  CONVERSATION_FILE_PREFIX,
  type ConversationFile,
} from "@/lib/schemas/conversation-file";
import type { Actor } from "@/server/auth/actor";
import { getDb } from "@/server/db/client";
import {
  chatMessages,
  files,
  shareFileRefs,
  topics,
} from "@/server/db/schema";
import { insertWithShortId } from "@/server/db/short-id-insert";
import { getEnv } from "@/server/env";
import { AppError } from "@/server/errors";
import {
  extractAndCache,
  fileUrl,
  removeObjectQuietly,
  storageKeyFor,
  storedMediaType,
} from "@/server/files/file.service";
import { maxFileBytes } from "@/server/files/limits";
import { assertUploadQuota } from "@/server/files/quota";
import { getFileStorage } from "@/server/files/storage";
import { logger } from "@/server/logger";
import { requireOwnedAssistant } from "@/server/services/assistant.service";
import { consumeDemoQuota } from "@/server/services/demo-usage.service";
import {
  canViewShare,
  getPublicShare,
} from "@/server/services/share.service";

type Extraction = Pick<
  typeof files.$inferInsert,
  "extractedText" | "extractionStatus" | "extractionTruncated"
>;

type IncomingFile = {
  /** The url the messages' file parts use for this file. */
  key: string;
  filename: string;
  mediaType: string;
  sizeBytes: number;
  read(): Promise<Buffer>;
  /** Fork copies the source row's cache; import extracts after commit. */
  extraction?: Extraction;
};

/**
 * Writes share-format messages and their file bytes as a new topic under one
 * of the actor's assistants. Fork and import share it; all-or-nothing: every
 * check runs before the first write, and a failure after the first object put
 * removes what was stored.
 */
async function writeConversationTopic(
  input: {
    assistantId: string;
    title: string;
    messages: ChatUIMessage[];
    files: IncomingFile[];
    /** Import: user attachments obey the per-file limit and count. */
    enforceFileLimit: boolean;
  },
  actor: Actor,
): Promise<{ topicId: string; assistantId: string }> {
  const assistant = await requireOwnedAssistant(input.assistantId, actor);

  const roles = new Map<string, "user" | "assistant">();
  for (const message of input.messages) {
    let attachments = 0;
    for (const part of message.parts) {
      if (part.type !== "file") {
        continue;
      }
      attachments += 1;
      if (message.role === "user") {
        roles.set(part.url, "user");
      } else if (!roles.has(part.url)) {
        roles.set(part.url, "assistant");
      }
    }
    if (
      input.enforceFileLimit &&
      message.role === "user" &&
      attachments > MAX_ATTACHMENTS_PER_MESSAGE
    ) {
      throw new AppError("VALIDATION_FAILED", 400, "import.invalidFile");
    }
  }

  const prepared = input.files.map((file) => {
    const role = roles.get(file.key);
    if (!role) {
      throw new AppError("VALIDATION_FAILED", 400, "import.invalidFile");
    }
    const filename = file.filename.trim().length > 0 ? file.filename : "file";
    const category = classifyFile({ mediaType: file.mediaType, filename });
    if (!category || (role === "assistant" && category !== "image")) {
      throw new AppError("VALIDATION_FAILED", 400, "import.fileUnsupported", {
        filename,
      });
    }
    // Generated images skip the per-file limit, like `uploadFile`'s
    // `skipSizeLimit`: only the quota bounds them.
    if (
      input.enforceFileLimit &&
      role === "user" &&
      file.sizeBytes > maxFileBytes()
    ) {
      throw new AppError("VALIDATION_FAILED", 400, "import.fileTooLarge", {
        filename,
        limit: formatBytes(maxFileBytes()),
      });
    }
    const id = newId();
    return {
      source: file,
      category,
      filename,
      mediaType: storedMediaType(file.mediaType, filename),
      id,
      storageKey: storageKeyFor(actor.userId, id, filename),
    };
  });
  await assertUploadQuota(
    actor,
    prepared.reduce((total, file) => total + file.source.sizeBytes, 0),
  );

  const fileByKey = new Map(prepared.map((file) => [file.source.key, file]));
  const messageIds = new Map(
    input.messages.map((message) => [message.id, newId()]),
  );
  // One ms apart, ending now: the next message sent in the topic sorts last.
  const base = Date.now() - input.messages.length;
  const rows = input.messages.map((message, index) => {
    const id = messageIds.get(message.id) ?? newId();
    const createdAt = new Date(base + index);
    return {
      id,
      role: message.role === "assistant" ? "assistant" : "user",
      parts: message.parts.map((part) => {
        if (part.type === "file") {
          const file = fileByKey.get(part.url);
          if (!file) {
            throw new AppError("VALIDATION_FAILED", 400, "import.invalidFile");
          }
          return {
            type: "file" as const,
            url: fileUrl(file.id),
            mediaType: file.mediaType,
            filename: file.filename,
            sizeBytes: file.source.sizeBytes,
          };
        }
        if (part.type === "data-quote") {
          return {
            ...part,
            data: {
              ...part.data,
              messageKey:
                messageIds.get(part.data.messageKey) ?? part.data.messageKey,
            },
          };
        }
        return part;
      }),
      outcome: message.role === "assistant" ? "completed" : null,
      modelId:
        message.role === "assistant" ? (message.metadata?.modelId ?? null) : null,
      groupId: id,
      createdAt,
      groupCreatedAt: createdAt,
    } satisfies Omit<typeof chatMessages.$inferInsert, "topicId">;
  });

  const storage = getFileStorage();
  const stored: string[] = [];
  let topicId: string;
  try {
    for (const file of prepared) {
      await storage.put(file.storageKey, await file.source.read());
      stored.push(file.storageKey);
    }
    topicId = getDb().transaction(
      (tx) => {
        // Only a fork reaches here for a guest (import is member-only); it
        // counts as one upload, refunded by the rollback if the write fails.
        if (
          actor.isGuest &&
          !consumeDemoQuota({
            subject: actor.userId,
            kind: "upload",
            limit: getEnv().DEMO_DAILY_UPLOADS,
            tx,
          })
        ) {
          throw new AppError("RATE_LIMITED", 429, "demo.uploadLimit");
        }
        for (const file of prepared) {
          tx.insert(files)
            .values({
              id: file.id,
              userId: actor.userId,
              filename: file.filename,
              mediaType: file.mediaType,
              sizeBytes: file.source.sizeBytes,
              storageKey: file.storageKey,
              ...file.source.extraction,
            })
            .run();
        }
        const { id } = insertWithShortId({
          mint: newTopicId,
          insert: (candidate) =>
            tx
              .insert(topics)
              .values({
                id: candidate,
                assistantId: assistant.id,
                title: input.title,
              })
              .run(),
        });
        for (const row of rows) {
          tx.insert(chatMessages).values({ ...row, topicId: id }).run();
        }
        return id;
      },
      { behavior: "immediate" },
    );
  } catch (error) {
    await Promise.all(
      stored.map((storageKey) =>
        removeObjectQuietly(storageKey, { userId: actor.userId }),
      ),
    );
    throw error;
  }

  // After commit: the rows are durable, so nothing below may remove objects.
  for (const file of prepared) {
    if (!file.source.extraction) {
      await extractAndCache(
        file.id,
        file.category,
        file.mediaType,
        file.filename,
        await file.source.read(),
        actor.userId,
      );
    }
  }
  logger.info(
    {
      userId: actor.userId,
      topicId,
      messageCount: rows.length,
      fileCount: prepared.length,
    },
    "conversation written",
  );
  return { topicId, assistantId: assistant.id };
}

export async function forkShare(
  shareId: string,
  assistantId: string,
  actor: Actor,
  headers: Headers,
) {
  const share = getPublicShare(shareId);
  if (!share) {
    throw new AppError("NOT_FOUND", 404, "share.notFound");
  }
  if (!(await canViewShare(share.visibility, headers))) {
    throw new AppError("UNAUTHENTICATED", 401, "share.signInRequired");
  }
  const storage = getFileStorage();
  const rows = getDb()
    .select({ file: files })
    .from(shareFileRefs)
    .innerJoin(files, eq(files.id, shareFileRefs.fileId))
    .where(eq(shareFileRefs.shareId, shareId))
    .all();
  return writeConversationTopic(
    {
      assistantId,
      title: share.title,
      messages: share.messages,
      files: rows.map(({ file }) => ({
        key: `/api/shares/${shareId}/files/${file.id}`,
        filename: file.filename,
        mediaType: file.mediaType,
        sizeBytes: file.sizeBytes,
        read: () => storage.get(file.storageKey),
        extraction: {
          extractedText: file.extractedText,
          extractionStatus: file.extractionStatus,
          extractionTruncated: file.extractionTruncated,
        },
      })),
      enforceFileLimit: false,
    },
    actor,
  );
}

/** `uploads` are keyed by archive path (`files/<name>`); a referenced path
 * without an upload is `import.invalidFile`, unreferenced uploads are unused. */
export async function importConversation(
  assistantId: string,
  conversation: ConversationFile,
  uploads: Map<string, File>,
  actor: Actor,
) {
  const parts = conversation.messages.flatMap((message) =>
    message.parts.flatMap((part) => (part.type === "file" ? [part] : [])),
  );
  return writeConversationTopic(
    {
      assistantId,
      title: conversation.title,
      messages: conversation.messages,
      files: [...new Map(parts.map((part) => [part.url, part])).values()].map((part) => {
        const upload = uploads.get(part.url);
        if (!upload) {
          throw new AppError("VALIDATION_FAILED", 400, "import.invalidFile");
        }
        return {
          key: part.url,
          filename: part.filename ?? part.url.slice(CONVERSATION_FILE_PREFIX.length),
          mediaType: part.mediaType,
          sizeBytes: upload.size,
          read: async () => Buffer.from(await upload.arrayBuffer()),
        };
      }),
      enforceFileLimit: true,
    },
    actor,
  );
}
