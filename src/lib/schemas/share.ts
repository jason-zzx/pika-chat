import { z } from "zod";

export const SHARE_EXPIRY_OPTIONS = ["7d", "30d", "never"] as const;

export const SHARE_VISIBILITY = ["public", "instance"] as const;

export type ShareVisibility = (typeof SHARE_VISIBILITY)[number];

export const createShareSchema = z.object({
  topicId: z.string().min(1),
  // Version-group keys; the server resolves each to its current selected
  // version.
  groupIds: z.array(z.string().min(1)).min(1).max(2000),
  includeAttachments: z.boolean(),
  expiresIn: z.enum(SHARE_EXPIRY_OPTIONS),
  visibility: z.enum(SHARE_VISIBILITY),
});
export type CreateShareInput = z.infer<typeof createShareSchema>;

export const shareSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  messageCount: z.number().int().nonnegative(),
  createdAt: z.coerce.date(),
  expiresAt: z.coerce.date().nullable(),
  visibility: z.enum(SHARE_VISIBILITY),
});
export type ShareSummary = z.infer<typeof shareSummarySchema>;

export const createShareResponseSchema = z.object({ share: shareSummarySchema });

export const shareListSchema = z.object({
  shares: z.array(shareSummarySchema),
});

export const updateShareVisibilitySchema = z.object({
  visibility: z.enum(SHARE_VISIBILITY),
});

export const forkShareSchema = z.object({ assistantId: z.string().min(1) });

/** Response of fork and import: the new topic. */
export const writtenTopicResponseSchema = z.object({
  topic: z.object({ id: z.string(), assistantId: z.string() }),
});
