import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { expect, it } from "vitest";

import { openSqlite } from "./client";

it.each([10, 11, 13, 15, 16, 17, 18])("upgrades a populated database with %i migrations without renumbering versions or losing FTS triggers", (count) => {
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
  if (count === 13) sqlite.exec(`
    insert into chat_messages(id,topic_id,role,parts,group_id,is_selected) values ('answer','t','assistant','[]','a',1);
    insert into assistant_memories(id,assistant_id,content,source_message_id,version) values ('m','a','pnpm','new',2);
    insert into assistant_memory_changes(id,assistant_id,assistant_message_id,tool_call_id,action,memory_id,version)
      values ('c','a','answer','call','update','m',2);
    insert into files(id,user_id,filename,media_type,size_bytes,storage_key) values ('f','u','doc','text/plain',5,'key');
    insert into assistant_knowledge_documents(id,assistant_id,file_id,coverage) values ('d','a','f','complete');
    insert into assistant_knowledge_chunks(id,document_id,ordinal,start,body,locations) values (8,'d',0,0,'hello','[]');
  `);
  if (count >= 16) sqlite.exec(`
    insert into skills(id,owner_id,name,description,body) values ('s','u','Weekly','Reports','Draft');
    insert into assistant_skills(owner_id,assistant_id,skill_id) values ('u','a','s');
  `);
  if (count >= 18) sqlite.exec(`
    insert into mcp_servers(id,owner_id,name,url,encrypted_headers,catalog) values ('srv','u','Example','http://localhost','ciphertext','[]');
    insert into assistant_mcp_tools(id,owner_id,assistant_id,server_id,tool_name) values ('g1','u','a','srv','read');
  `);
  migrate(drizzle(sqlite), config);
  expect(sqlite.pragma("foreign_key_check")).toEqual([]);
  expect(sqlite.pragma("quick_check", { simple: true })).toBe("ok");
  expect(sqlite.prepare("select count(*) from assistant_skills").pluck().get()).toBe(count >= 16 ? 1 : 0);
  expect(sqlite.prepare("select count(*) from skill_resources").pluck().get()).toBe(0);
  expect(sqlite.prepare("select id from assistant_mcp_tools").pluck().all()).toEqual(count >= 18 ? ["g1"] : []);
  if (count >= 18) expect(sqlite.prepare("select encrypted_headers, encrypted_oauth, oauth_status from mcp_servers").get())
    .toEqual({ encrypted_headers: "ciphertext", encrypted_oauth: null, oauth_status: null });
  expect(sqlite.prepare("select knowledge_enabled from assistants").pluck().get()).toBe(1);
  expect(sqlite.prepare("select memory_revision from assistants").pluck().get()).toBe(0);
  expect(sqlite.prepare("select rowid from knowledge_search where knowledge_search match 'hello'").pluck().all()).toEqual(count === 13 ? [8] : []);
  if (count === 13) {
    expect(sqlite.prepare("select id, version, source_message_id from assistant_memories").get()).toEqual({ id: "m", version: 2, source_message_id: "new" });
    expect(sqlite.prepare("select id, version, proactive from assistant_memory_changes").get()).toEqual({ id: "c", version: 2, proactive: 0 });
  }
  expect(sqlite.prepare("select memory_enabled from assistants").pluck().get()).toBe(1);
  const search = sqlite.prepare("select rowid from message_search where message_search match ?").pluck();
  expect(search.all("current")).toEqual([20]);
  sqlite.exec(`update chat_messages set parts='[{"type":"text","text":"next"}]' where id='new'`);
  expect(search.all("next")).toEqual([20]);
  sqlite.exec("delete from assistants");
  expect(search.all("next")).toEqual([]);
  expect(sqlite.prepare("select count(*) from knowledge_search").pluck().get()).toBe(0);
  sqlite.close();
});
