import { z } from "zod";

import {
  chatAttachmentOmittedPartSchema,
  chatQuotePartSchema,
  chatTextPartSchema,
  chatToolFetchPagePartSchema,
  chatToolSearchWebPartSchema,
} from "@/lib/schemas/chat";

export const CONVERSATION_FILE_NAME = "conversation.json";
export const CONVERSATION_FILE_FORMAT = "pika-chat.conversation";
export const CONVERSATION_FILE_PREFIX = "files/";

const conversationFilePartSchema = z.object({
  type: z.literal("file"),
  url: z.string().startsWith(CONVERSATION_FILE_PREFIX).min(CONVERSATION_FILE_PREFIX.length + 1),
  mediaType: z.string().min(1),
  filename: z.string().min(1).optional(),
});

const conversationPartSchema = z.union([
  chatTextPartSchema,
  chatQuotePartSchema,
  chatAttachmentOmittedPartSchema,
  chatToolSearchWebPartSchema,
  chatToolFetchPagePartSchema,
  conversationFilePartSchema,
]);

/** `conversation.json` v1: share-format messages (see `buildShareMessages`)
 * with file urls rewritten to archive paths. */
export const conversationFileSchema = z.object({
  format: z.literal(CONVERSATION_FILE_FORMAT),
  version: z.literal(1),
  title: z.string().trim().min(1),
  messages: z
    .array(
      z.object({
        id: z.string().min(1),
        role: z.enum(["user", "assistant"]),
        parts: z
          .array(conversationPartSchema)
          .refine((parts) => parts.some((part) => part.type !== "data-quote")),
        metadata: z.object({ modelId: z.string().optional() }).optional(),
      }),
    )
    .min(1)
    .max(2000)
    .refine(
      (messages) =>
        new Set(messages.map((message) => message.id)).size === messages.length,
    ),
});
export type ConversationFile = z.infer<typeof conversationFileSchema>;
