# Implementation plan

## Checklist (in order)

1. **Shared text contract**: in `src/lib/schemas/search.ts`, add
   `searchableText`, `splitCjk` and `ftsPhrase` (see design.md). Unit-test
   `ftsPhrase` and `splitCjk` in the existing schema test, or in a new
   `search.test.ts` next to it if there is none:
   - mixed CJK/Latin input;
   - escaping of `"`;
   - the trailing `*` rule;
   - punctuation-only input.
2. **UDF**: in `src/server/db/client.ts`, register the deterministic
   `search_index_text(parts TEXT)`, which returns
   `splitCjk(searchableText(JSON.parse(parts)))`. Export `openSqlite`.
3. **Migration**: run
   `pnpm drizzle-kit generate --custom --name message_search_fts`, then fill
   in `0009_message_search_fts.sql`:
   - create the virtual table;
   - backfill;
   - add the three triggers.
   Separate statements with `--> statement-breakpoint`.
4. **Raw-DB tests**: in `image-only-models-migration.test.ts` and
   `import-postgres.test.ts` (`freshSqlite`), replace
   `new Database(":memory:")` with `openSqlite(":memory:")`.
5. **Service**: rewrite the message half of `searchForActor`:
   - candidate ids;
   - chunked walk (50);
   - verification;
   - snippet built from the same `searchableText`.
   Drop the `json_each` clause and the `uiPartsFromJson` import. The topic
   query does not change.
6. **Integration tests** (`search.service.integration.test.ts`, real DB). The
   existing cases must pass unchanged. Add:
   - CJK: `索`, `索引` and `数据库索引` each hit `数据库索引的设计`; text
     containing only `索…引` apart does not hit `索引`;
   - word start: `plann` hits `planners`, `lanners` does not;
   - `C++` hits only real `C++` text;
   - a punctuation-only query (`%`, `😀`) returns no messages, while title
     search still works;
   - index sync: a `parts` update (`updateMessage` / checkpoint path) changes
     the hits, deleting a message removes its hit, and deleting a topic
     (cascade) removes its hits.
7. **Upgrade backfill test**: migrate an `openSqlite(":memory:")` up to 0008,
   insert messages, then apply 0009 and assert that they are searchable.
   Alternatively, apply 0009's SQL to a pre-seeded database, following the
   `image-only-models-migration.test.ts` pattern.
8. **Benchmark**: re-run the `/tmp/pika-search-bench` style script against
   the real migration and service query at 100k messages. Record the numbers
   in `research/` to show the latency criteria are met (no-hit < 10 ms,
   common term < 100 ms).
9. **Specs**:
   - `.trellis/spec/backend/search.md`: replace the matching contract with
     the D1/D2 semantics and the single JavaScript text contract, and remove
     "FTS5 is deferred".
   - `.trellis/spec/backend/database-guidelines.md`: document the 0009
     custom migration, the UDF dependency for writers and migrations, the
     rowid key, and the rebuild duty for any `chat_messages` table-recreate
     migration.

## Validation

- `pnpm lint`
- `pnpm typecheck`
- `pnpm test`
- `pnpm build`: `next build` opens `:memory:` and runs migrations, which
  exercises the UDF during the build.

## Risky points / rollback

- Migration 0009 runs at boot. If it fails, the server does not start. Test
  it on a database copy with real data before release.
- Rollback is a new migration that drops the triggers and
  `message_search`, plus a revert of the service. The index is derived data.
