# Benchmark: FTS5 message search vs the linear scan (2026-12-13)

Throwaway script `/tmp/pika-search-bench/bench3.mjs` (not kept). better-sqlite3
13.x (SQLite 3.54.1), Node 24, Linux x64, file database in WAL mode, warm cache
(one warm-up call, then the mean of 5 runs).

Setup: the real migrations 0000-0009 applied through drizzle's migrator, one
user with one assistant and 1,000 topics, 100,000 selected messages. Odd rows
are assistant messages with reasoning (1.5k chars), text (3k) and a tool output
part (1k); even rows are user messages of 300 chars. The text is a random mix of
Latin words and CJK characters. The query shape is the one in
`search.service.ts`: candidate ids joined to topics and assistants with the
owner / temporary / selected filters, ordered by `created_at desc`, then
verified in chunks of 50 until 20 hits.

Database size 479 MB, of which the FTS index is 61 MB.

| Query | Indexed (ms) | Candidates | Verified rows | Old scan (ms) |
|---|---|---|---|---|
| 火星人 (no hit) | 0.1 | 0 | 0 | 1897 |
| zebracorn (no hit) | 0.1 | 0 | 0 | 1870 |
| 我们今 | 17.2 | 82 | 20 | 1860 |
| 索引 | 28.3 | 6,965 | 20 | 1830 |
| 数 (1 char, ~94% of rows) | 109.4 | 93,929 | 20 | 1642 |
| planners (~97% of rows) | 110.7 | 97,066 | 20 | 1633 |
| plann (prefix, ~97%) | 110.5 | 97,066 | 20 | 1626 |
| database planners the (common words, rare phrase) | 41.7 | 2,761 | 20 | 1883 |
| `->` (no word characters) | 0.0 | 0 | 0 | 1828 |
| database index query (words never adjacent) | 0.0 | 0 | 0 | 1890 |

- No-hit queries: well under the 10 ms target.
- Queries matching nearly every message (the 94-97% rows) land at 105-111 ms,
  slightly over the 100 ms target on this machine. The FTS lookup itself is
  about 6 ms (`select rowid ... match`); the rest is the per-candidate
  point lookups into `chat_messages` for `is_selected`, `topic_id` and
  `created_at`. In this schema those columns come after `parts`, so for large
  assistant rows SQLite follows the overflow chain to reach them.
- Cost of migration 0009 on 100,000 existing messages (virtual table, backfill,
  triggers): 6.8 s once, at boot.
- Insert of 100,000 messages with the triggers active (including generating and
  JSON-encoding the data): 18.9 s.

## Check pass: owner-topic subquery (applied)

The candidate query now filters `topic_id in (select topics.id from topics
join assistants … where owner_id = ? and temporary = 0)` instead of joining
topics and assistants per candidate row. The row set is identical (both ids
are primary keys). Measured through the real `searchForActor` (tsx, same
`b3.db`), median of 15 runs after 2 warm-ups, the old and new shapes run
back to back:

| Query | Per-row joins (ms) | Owner-topic subquery (ms) |
|---|---|---|
| 火星人 / zebracorn (no hit) | 0.5 | 0.6 |
| 我们今 | 16.9 | 17.6 |
| 索引 | 28.4 | 28.0 |
| 数 (~94%) | 113.6 | 104.6 |
| planners (~97%) | 113.6 | 106.2 |
| plann (~97%) | 115.6 | 106.4 |
| database planners the | 44.0 | 42.2 |
| d (1-letter prefix) | 164.8 | 156.8 |
| q (1-letter prefix) | 142.9 | 134.1 |

The candidate step alone, interleaved 15×: 110 → 102 ms (数), 112 → 103 ms
(planners). The ~95% queries are still just over 100 ms.

## Open: one-letter Latin prefixes and the remaining gap

- A one-letter Latin query (the first debounced keystroke) is the worst case.
  The FTS prefix lookup merges every term starting with that letter. In a
  separate 100k-document FTS table built from a Zipf sample of 30k
  dictionary words, the lookup alone took 47-113 ms (`a`, `s`, `t`), before
  the candidate join. With `prefix='1 2'` on the FTS table it took 4-9 ms,
  and the index grew from 52 MB to 105 MB; 3+ letter prefixes were unchanged.
- Candidate step from the covering index `chat_messages_topic_created_idx`
  (`topic_id`, `created_at`, rowid): select `rowid` with
  `+rowid in (fts)` so the planner drives from the owner's topics, and move
  `is_selected = 1` into the chunk fetch. Raw SQL on `b3.db`: 37 ms instead
  of 102 ms for the ~94% queries, 37 ms vs 39 ms for 索引, but no-hit queries
  rise from 0.1 ms to 5 ms (it scans the owner's index entries). Not applied:
  it moves a filter between steps and relies on a planner hint.

## Real database trial (dev database copy)

Copy of the dev database (62 messages, 48 searchable for one user) migrated
with `openSqlite` + drizzle `migrate` (two runs): 0009 applied in 4-7 ms;
`message_search` has 62 rows, matching `chat_messages` rowid for rowid, and
the FTS5 `integrity-check` passes. CJK 1-2 characters, a Latin word, its
4-letter prefix, `%`, `->` and `😀` all ran in 0.3-2.3 ms. Every hit contained
the query. Results matched the literal-substring top 20 except where D1/D2
apply (a mid-word Latin query, punctuation-only queries).
