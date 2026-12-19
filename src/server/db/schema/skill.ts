import { foreignKey, index, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

import { assistants } from "./assistant";
import { users } from "./auth";
import { timestampMsDefaultNow } from "./columns";

export const skills = sqliteTable("skills", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description").notNull(),
  body: text("body").notNull(),
  createdAt: timestampMsDefaultNow("created_at"),
  updatedAt: timestampMsDefaultNow("updated_at"),
}, (table) => [
  uniqueIndex("skills_owner_name_uidx").on(table.ownerId, table.name),
  uniqueIndex("skills_owner_id_uidx").on(table.ownerId, table.id),
]);

// Both foreign keys share the owner: a binding cannot join two accounts.
export const assistantSkills = sqliteTable("assistant_skills", {
  ownerId: text("owner_id").notNull(),
  assistantId: text("assistant_id").notNull(),
  skillId: text("skill_id").notNull(),
  createdAt: timestampMsDefaultNow("created_at"),
}, (table) => [
  primaryKey({ columns: [table.ownerId, table.assistantId, table.skillId] }),
  index("assistant_skills_skill_idx").on(table.ownerId, table.skillId),
  foreignKey({ columns: [table.ownerId, table.assistantId], foreignColumns: [assistants.ownerId, assistants.id] }).onDelete("cascade"),
  foreignKey({ columns: [table.ownerId, table.skillId], foreignColumns: [skills.ownerId, skills.id] }).onDelete("cascade"),
]);

export const skillResources = sqliteTable("skill_resources", {
  ownerId: text("owner_id").notNull(),
  skillId: text("skill_id").notNull(),
  path: text("path").notNull(),
  text: text("text").notNull(),
  createdAt: timestampMsDefaultNow("created_at"),
}, (table) => [
  primaryKey({ columns: [table.ownerId, table.skillId, table.path] }),
  foreignKey({ columns: [table.ownerId, table.skillId], foreignColumns: [skills.ownerId, skills.id] }).onDelete("cascade"),
]);
