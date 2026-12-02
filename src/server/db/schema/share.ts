import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

import type { ChatUIMessage } from "@/lib/schemas/chat";

import { users } from "./auth";
import { timestampMs, timestampMsDefaultNow } from "./columns";

/** Immutable snapshot of selected messages, public or readable by any
 * signed-in user (`visibility`). Deleting the owner (guest purge, admin
 * removal) cascades the share away even before `expires_at`. */
export const shares = sqliteTable(
  "shares",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    assistantName: text("assistant_name").notNull(),
    assistantIcon: text("assistant_icon").notNull(),
    messages: text("messages", { mode: "json" })
      .$type<ChatUIMessage[]>()
      .notNull(),
    messageCount: integer("message_count").notNull(),
    visibility: text("visibility", { enum: ["public", "instance"] })
      .notNull()
      .default("public"),
    createdAt: timestampMsDefaultNow("created_at"),
    // null = never expires
    expiresAt: timestampMs("expires_at"),
  },
  (table) => [index("shares_user_created_idx").on(table.userId, table.createdAt)],
);

/** Files a share holds alive. No FK to `files`, same as `message_file_refs`. */
export const shareFileRefs = sqliteTable(
  "share_file_refs",
  {
    shareId: text("share_id")
      .notNull()
      .references(() => shares.id, { onDelete: "cascade" }),
    fileId: text("file_id").notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.shareId, table.fileId],
      name: "share_file_refs_pk",
    }),
    index("share_file_refs_file_idx").on(table.fileId),
  ],
);
