import "server-only";

import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import Database from "better-sqlite3";
import {
  drizzle,
  type BetterSQLite3Database,
} from "drizzle-orm/better-sqlite3";

import { fileListCategoryOf } from "@/lib/files/media-types";
import { searchableText, splitCjk } from "@/lib/schemas/search";
import * as schema from "@/server/db/schema";
import { getEnv } from "@/server/env";

const shared = globalThis as { sqlite?: Database.Database };

let db: BetterSQLite3Database<typeof schema> | undefined;

export function openSqlite(path: string): Database.Database {
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }
  const sqlite = new Database(path);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("synchronous = NORMAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma("cache_size = -4000"); // 4 MB; better-sqlite3 defaults to 16
  sqlite.function(
    "file_category",
    { deterministic: true },
    (mediaType: string, filename: string) =>
      fileListCategoryOf({ mediaType, filename }),
  );
  sqlite.function("casefold", { deterministic: true }, (text: string | null) =>
    text === null ? null : text.toLowerCase(),
  );
  sqlite.function("split_cjk", { deterministic: true }, splitCjk);
  sqlite.function("search_index_text", { deterministic: true }, (parts: string) =>
    splitCjk(searchableText(JSON.parse(parts))),
  );
  return sqlite;
}

export function getDb(): BetterSQLite3Database<typeof schema> {
  db ??= drizzle(getSqliteClient(), { schema });
  return db;
}

/** Exposes the underlying better-sqlite3 handle for pragmas and import. */
export function getSqliteClient(): Database.Database {
  // One SQLite handle per process: module reloads (vi.resetModules, Next dev
  // HMR) must reuse the same instance, or `:memory:` gets a second empty DB
  // and file DBs open redundant handles.
  return (shared.sqlite ??= openSqlite(getEnv().DATABASE_PATH));
}

/** Closes the SQLite handle during graceful shutdown. */
export function closeDb(): void {
  shared.sqlite?.close();
  shared.sqlite = undefined;
  db = undefined;
}

export type DbClient = BetterSQLite3Database<typeof schema>;
export type DbTransaction = Parameters<
  Parameters<DbClient["transaction"]>[0]
>[0];
export type DbExecutor = DbClient | DbTransaction;
