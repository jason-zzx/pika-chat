import { readFileSync } from "node:fs";

import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { expect, it } from "vitest";

import { openSqlite } from "./client";

it("backfills existing messages when the index migration is applied", () => {
  const sqlite = openSqlite(":memory:");
  migrate(drizzle(sqlite), { migrationsFolder: "./src/server/db/migrations" });
  sqlite.exec(`
    drop trigger chat_messages_search_ai;
    drop trigger chat_messages_search_au;
    drop trigger chat_messages_search_ad;
    drop table message_search;
  `);
  sqlite.pragma("foreign_keys = OFF");
  const insert = sqlite.prepare(
    "insert into chat_messages (id, topic_id, role, parts, group_id) values (?, 't', 'user', ?, ?)",
  );
  insert.run("m1", JSON.stringify([{ type: "text", text: "数据库索引" }]), "m1");
  insert.run(
    "m2",
    JSON.stringify([
      { type: "reasoning", text: "hidden" },
      { type: "text", text: "Query planners" },
    ]),
    "m2",
  );

  sqlite.exec(
    readFileSync(
      "./src/server/db/migrations/0009_message_search_fts.sql",
      "utf8",
    ),
  );

  const ids = (phrase: string) =>
    sqlite
      .prepare<[string], string>(
        "select c.id from chat_messages c where c.rowid in (select rowid from message_search where message_search match ?) order by c.id",
      )
      .pluck()
      .all(phrase);
  expect(ids('" 索  引 "')).toEqual(["m1"]);
  expect(ids('"plann"*')).toEqual(["m2"]);
  expect(ids('"hidden"')).toEqual([]);
  sqlite.close();
});
