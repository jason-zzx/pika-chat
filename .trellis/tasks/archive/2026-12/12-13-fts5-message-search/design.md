# Design: indexed message search with FTS5

## Overview

```
write path                                   read path (searchForActor)
──────────                                   ──────────────────────────
chat_messages INSERT / UPDATE OF parts /     1. phrase = ftsPhrase(query)
DELETE (incl. FK cascades, imports)          2. candidate ids: rowid IN (FTS MATCH)
        │ triggers                              + owner / temporary / selected filters
        ▼                                       ORDER BY created_at DESC  (ids only)
search_index_text(parts)  ── JS UDF          3. walk candidates in chunks of 50:
  = splitCjk(searchableText(parts))             fetch rows, verify with
        ▼                                       searchableText(parts).toLowerCase()
message_search (FTS5, contentless,                .includes(query.toLowerCase()),
  unicode61 remove_diacritics 0)                stop at 20 verified hits
                                             4. snippet = windowAroundMatch(same text)
```

## Index

- The virtual table `message_search` is created as
  `fts5(body, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 0')`.
  - **Contentless** keeps only the index; at 100k messages this is about
    61 MB, against 212 MB of text. Verification and snippets read `parts`,
    never the FTS body.
  - `contentless_delete=1` needs SQLite 3.43 or later. better-sqlite3 bundles
    3.54.1.
  - `remove_diacritics 0` keeps today's contract: case folding, but no
    diacritic folding.
- **Key**: the FTS rowid equals the implicit `rowid` of `chat_messages`. The
  table's primary key is `id TEXT`, so its rowid is not aliased.
  - In a probe on 3.54.1, `VACUUM` kept all 1,667 rowids after deletes left
    gaps. SQLite's documentation still says rowids "may change", so the spec
    will record the constraint (see Rollout).
  - The alternatives cost more: a mapping table and a second write per
    message, or rebuilding `chat_messages` with an explicit
    `INTEGER PRIMARY KEY`.
- **Body**: `search_index_text(parts)`, a deterministic JS UDF registered in
  `openSqlite` (`src/server/db/client.ts`) next to `casefold` and
  `file_category`. It returns `splitCjk(searchableText(JSON.parse(parts)))`.
- Every message version is indexed, including unselected versions and
  temporary topics. The query filters on `is_selected` and `temporary`, so
  switching versions or toggling temporary needs no index writes.

## Shared text contract (`src/lib/schemas/search.ts`)

There is now one JavaScript definition of "the text a message is searched
by". It replaces the SQL `json_each` clause plus the TypeScript
`uiPartsFromJson` filter, which were two implementations of one rule.

- `searchableText(parts: unknown[]): string` returns the `text` of every
  element that is an object with `type === "text"` and a string `text`,
  joined with `"\n"`. This is exactly today's SQL match scope: no reasoning,
  tool payloads or attachment text.
- `splitCjk(text)` surrounds every `\p{Script=Han}`, `Hiragana`, `Katakana`
  and `Hangul` character with spaces, so `unicode61` emits each one as its
  own token.
- `ftsPhrase(query)` returns
  `"` + splitCjk(query) with `"` escaped as `""` + `"`, followed by `*` only
  when the query ends with a letter or number (`/[\p{L}\p{N}]$/u`).
  - A query that ends in punctuation (`C++`, `100%`) pins its last word to
    an exact token, so the candidate set stays small.
  - A query with no letters or numbers produces an empty phrase. FTS5
    returns zero rows for it without raising an error (probed), which
    implements D2 with no extra branch.

## Matching semantics (D1 and D2)

- A message matches when its searchable text contains the query,
  case-folded with JS `toLowerCase()`. For non-CJK text, the match must also
  begin at a word start. CJK characters are single tokens, so a CJK match
  can begin anywhere.
- The FTS phrase finds candidates, and the substring check decides. Because
  of that check, the existing literal `%`, `_` and `\` integration test
  still holds unchanged: `100%` → `"100"` → verified, and `C:\t` →
  `"c t"*` → verified.
- A query with no letters, numbers or CJK characters returns no message
  hits. Topic-title search still runs.

## Query (`src/server/services/search.service.ts`)

1. **Candidate ids**: a drizzle query on `chat_messages ⋈ topics ⋈ assistants`
   with today's owner, `temporary = false` and `is_selected = true` filters,
   plus
   `sql\`${chatMessages}.rowid in (select rowid from message_search where message_search match ${phrase})\``,
   ordered `created_at desc`. It selects only `id`, so the sort carries no
   `parts`.
2. **Walk**: take 50 ids at a time in candidate order. Fetch their rows
   (`id`, `groupId`, `role`, `parts`, `createdAt`, topic id/title,
   `assistantId`) with `inArray`. Iterate the slice in candidate order, keep
   rows whose `searchableText` contains the folded query, and stop at 20.
3. The snippet uses `windowAroundMatch` on the same `searchableText`, so the
   snippet and the match can no longer disagree.

The topic query is unchanged.

Expected cost at 100k messages (research): a no-hit query is close to 0 ms;
a query that matches most rows takes about 35 ms for step 1 plus one chunk.
The worst case is a query whose words are common but whose exact string is
rare. Verification then walks many candidates, tending toward the old scan.
This is accepted as a consequence of D1.

## Sync: triggers (custom migration)

`drizzle-kit generate --custom --name message_search_fts` produces
`0009_message_search_fts.sql`. Statements are separated by
`--> statement-breakpoint`:

1. `CREATE VIRTUAL TABLE message_search USING fts5(...)`
2. Backfill:
   `INSERT INTO message_search(rowid, body) SELECT rowid, search_index_text(parts) FROM chat_messages`
3. `AFTER INSERT ON chat_messages`: insert `(NEW.rowid, search_index_text(NEW.parts))`.
4. `AFTER UPDATE OF parts ON chat_messages`: delete `OLD.rowid`, then insert
   the new row.
5. `AFTER DELETE ON chat_messages`: delete `OLD.rowid`. A probe confirmed
   that FK `ON DELETE CASCADE` from topics fires this trigger.

Why triggers instead of app-level writes:

- `chat_messages` has about 10 write sites in `message.service.ts`, plus
  conversation import and the PostgreSQL boot import.
- Triggers cover all of them, and cascades too. This is the same reasoning as
  decision D5 for `message_file_refs`.
- The PostgreSQL boot import inserts through the app connection after
  `migrate()`, so imported rows are indexed by the trigger. It needs no
  data-migration hook.

Consequences:

- **Every connection that writes `chat_messages` or runs migrations needs the
  UDF.** Migration 0009 calls it at prepare time even on an empty table.
  - `openSqlite` is exported. The two tests that build a raw
    `new Database(":memory:")` and migrate it
    (`image-only-models-migration.test.ts`, `import-postgres.test.ts`)
    switch to `openSqlite(":memory:")`.
  - External tools such as the sqlite3 CLI can still read the database, but
    can no longer insert or update `chat_messages`.
- **Write cost**: each insert and each `parts` update re-tokenizes that one
  message. Checkpoints run every 10 s (`CHECKPOINT_INTERVAL_MS`), which is
  negligible.
- **Upgrade cost**: the backfill runs once at boot inside `migrate()`. It
  takes about 4–5 s per 100k messages before the server listens. No operator
  action is needed.

## Rollout, compatibility, and rollback

- A fresh install works: the migration creates an empty table and the
  backfill inserts nothing.
- drizzle-kit does not model virtual tables or triggers. A later
  `pnpm db:generate` neither reproduces nor drops them; this is the same as
  migration `0001`.
- **Maintenance hazard**: a future migration that rebuilds `chat_messages`
  (drizzle's `__new_chat_messages` copy, drop and rename pattern) drops these
  triggers and may renumber rowids. Such a migration must recreate the
  triggers and rebuild the index:
  `DELETE FROM message_search` followed by the backfill `INSERT`. This goes
  into `database-guidelines.md`.
- **Rollback**: drop the triggers and the table in a new migration, and
  restore the scan query from git. No user data is touched; the index is
  derived.

## Rejected alternatives

The numbers are in `research/tokenizer-options.md`.

- Native tokenizer extensions (`simple`, Signal's): see the research note.
- trigram: queries shorter than 3 characters cannot use the index, and the
  index is about 6× larger.
- `Intl.Segmenter` word segmentation: loses substring recall, and gains no
  ranking benefit because results are time-ordered.
- Sorting by FTS rowid instead of `created_at` to stream without a sort:
  imported conversations would sort as new, which breaks the R5 order.
