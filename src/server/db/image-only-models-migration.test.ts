import { readFileSync } from "node:fs";

import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { expect, it } from "vitest";

it("rewrites known image families to image-only, idempotently", () => {
  const sqlite = new Database(":memory:");
  migrate(drizzle(sqlite), { migrationsFolder: "./src/server/db/migrations" });
  const rows: [string, string, string | null][] = [
    ["google/gemini-2.5-flash-image", '["text","image"]', "user"],
    ["doubao-seedream-4-5-251128", '["text"]', "default"],
    ["doubao-seedream-4-5-251129", '["text"]', null],
    ["doubao-seedream-4-5-251130", '["text"]', "user"],
    ["openrouter/auto", '["image","text"]', "catalog"],
  ];
  const insert = sqlite.prepare(
    "insert into provider_models (id, provider_config_id, model_id, output_modalities, metadata_source) values (?, 'c', ?, ?, ?)",
  );
  sqlite.pragma("foreign_keys = OFF");
  rows.forEach(([modelId, output, source], index) =>
    insert.run(`m${index}`, modelId, output, source),
  );
  const sql = readFileSync(
    "./src/server/db/migrations/0004_image_only_models.sql",
    "utf8",
  );
  const read = () =>
    sqlite
      .prepare<[], string>("select output_modalities from provider_models order by id")
      .pluck()
      .all();

  sqlite.exec(sql);
  const once = read();
  expect(once).toEqual([
    '["image"]',
    '["image"]',
    '["image"]',
    '["text"]',
    '["image","text"]',
  ]);
  sqlite.exec(sql);
  expect(read()).toEqual(once);
  sqlite.close();
});
