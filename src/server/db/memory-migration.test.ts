import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { expect, it } from "vitest";

import { openSqlite } from "./client";

it.each([10, 11])("upgrades a populated database with %i migrations without renumbering versions or losing FTS triggers", (count) => {
  const sqlite = openSqlite(":memory:");
  const config = { migrationsFolder: "./src/server/db/migrations" };
  const existing = readMigrationFiles(config).slice(0, count);
  sqlite.exec("create table __drizzle_migrations(id integer primary key, hash text, created_at numeric)");
  for (const migration of existing) {
    for (const sql of migration.sql) sqlite.exec(sql);
    sqlite.prepare("insert into __drizzle_migrations(hash,created_at) values(?,?)").run(migration.hash, migration.folderMillis);
  }
  sqlite.exec(`
    insert into users(id, name, username, email) values ('u', 'User', 'user', 'u@example.org');
    insert into assistants(id, owner_id, name, icon) values ('a', 'u', 'Work', 'X');
    insert into topics(id, assistant_id, title) values ('t', 'a', 'Old');
    insert into chat_messages(rowid,id,topic_id,role,parts,group_id,is_selected) values
      (10,'old','t','user','[{"type":"text","text":"older"}]','g',0),
      (20,'new','t','user','[{"type":"text","text":"current"}]','g',1);
  `);
  migrate(drizzle(sqlite), config);
  expect(sqlite.pragma("foreign_key_check")).toEqual([]);
  expect(sqlite.pragma("quick_check", { simple: true })).toBe("ok");
  expect(sqlite.prepare("select knowledge_enabled from assistants").pluck().get()).toBe(1);
  expect(sqlite.prepare("select count(*) from knowledge_search").pluck().get()).toBe(0);
  expect(sqlite.prepare("select memory_enabled from assistants").pluck().get()).toBe(1);
  const search = sqlite.prepare("select rowid from message_search where message_search match ?").pluck();
  expect(search.all("current")).toEqual([20]);
  sqlite.exec(`update chat_messages set parts='[{"type":"text","text":"next"}]' where id='new'`);
  expect(search.all("next")).toEqual([20]);
  sqlite.exec("delete from assistants");
  expect(search.all("next")).toEqual([]);
  sqlite.close();
});
