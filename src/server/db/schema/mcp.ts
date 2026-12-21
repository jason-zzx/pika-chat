import { foreignKey, index, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import type { McpTool } from "@/server/ai/mcp-client";
import { assistants } from "./assistant";
import { users } from "./auth";
import { timestampMsDefaultNow } from "./columns";

export const mcpServers = sqliteTable("mcp_servers", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  url: text("url").notNull(),
  encryptedHeaders: text("encrypted_headers"),
  encryptedOAuth: text("encrypted_oauth"),
  oauthStatus: text("oauth_status", { enum: ["connected", "reauthorize"] }),
  catalog: text("catalog", { mode: "json" }).$type<McpTool[]>().notNull(),
  createdAt: timestampMsDefaultNow("created_at"),
  updatedAt: timestampMsDefaultNow("updated_at"),
}, (table) => [
  uniqueIndex("mcp_servers_owner_id_uidx").on(table.ownerId, table.id),
]);

// Removing and re-enabling a name creates a different grant. An admitted
// generation cannot regain a revoked capability, even after an address change.
export const assistantMcpTools = sqliteTable("assistant_mcp_tools", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull(),
  assistantId: text("assistant_id").notNull(),
  serverId: text("server_id").notNull(),
  toolName: text("tool_name").notNull(),
  createdAt: timestampMsDefaultNow("created_at"),
}, (table) => [
  uniqueIndex("assistant_mcp_tools_name_uidx").on(table.ownerId, table.assistantId, table.serverId, table.toolName),
  index("assistant_mcp_tools_server_idx").on(table.ownerId, table.serverId),
  foreignKey({ columns: [table.ownerId, table.assistantId], foreignColumns: [assistants.ownerId, assistants.id] }).onDelete("cascade"),
  foreignKey({ columns: [table.ownerId, table.serverId], foreignColumns: [mcpServers.ownerId, mcpServers.id] }).onDelete("cascade"),
]);
