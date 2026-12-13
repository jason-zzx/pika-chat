# Indexed message search with FTS5

## Goal

Global message search (sidebar search and the search dialog) should stay fast
as a user's history grows. Today it is a linear scan. Because the SQLite
driver is synchronous, the scan stalls the whole server while it runs. The
scan is replaced with an FTS5 index, without shipping any native SQLite
extension.

## Background

- **Current matching** (`src/server/services/search.service.ts:46-75`):
  `json_each(parts)` → `casefold` JS UDF (`src/server/db/client.ts:35`) →
  `instr`, over the actor's selected versions in non-temporary topics,
  `ORDER BY created_at DESC LIMIT 20`. No index can serve it, so it scans
  every eligible row whenever it finds fewer than 20 hits.
- **Measured cost**: about 380 ms for 20k messages and about 1.9 s for 100k
  (`research/tokenizer-options.md`).
  - better-sqlite3 blocks the event loop for that whole time.
  - The sidebar runs a search after each debounced keystroke
    (`src/components/assistant/use-search.ts`).
- **Where SQLite runs**:
  - Docker `node:22-alpine` (musl), amd64 and arm64.
  - Electron 45 desktop: win-x64, mac-x64, mac-arm64, linux-x64.
  - Android is a WebView shell with no local database.
- **Approach**: built-in FTS5 `unicode61`. Before indexing, JS splits every
  CJK character (Han, Hiragana, Katakana, Hangul) into its own token. At 100k
  messages this gives an index of about 61 MB and queries of 0–36 ms.
  - Native tokenizer extensions were rejected. `wangfenjin/simple` has no
    musl prebuilds, has glibc floor problems, would need packaging work in
    five environments, and breaks case folding for non-CJK scripts. Signal's
    tokenizer is AGPL.
  - Technical design: `design.md`.

## Decisions

- **D1** (user, 2026-12-13): words in scripts written with spaces (English,
  Cyrillic, etc.) match from the start of a word, and each candidate is then
  checked exactly. The index finds candidates by word start (`plann` finds
  `planners`; `lanners` no longer does). Each candidate is then verified
  with today's case-folded substring rule, so every result truly contains the
  query (`C++` returns only real `C++`). CJK stays an exact substring match
  at any length.
- **D2** (user, 2026-12-13): a query with no letters, numbers or CJK
  characters (`%`, `->`, `😀`) returns no message hits. Topic-title search
  still runs. No linear-scan fallback is kept.
- **D3** (user, 2026-12-13): the `pnpm db:migrate` script (`drizzle-kit
  migrate`) is removed. It opens a connection without the
  `search_index_text` UDF, so migration 0009 fails there. Migrations run only
  at app startup; the README (English and Chinese) and
  `database-guidelines.md` now say so.
- **D4** (user, 2026-12-13): the latency target is relaxed after the check.
  At 100k messages, terms that match about 95% of messages take about
  105 ms, and single Latin letters about 134–157 ms. This is accepted
  instead of adding `prefix='1 2'` (which doubles the index) or a
  planner-hinted candidate query.

## Requirements

- **R1**: message search is answered from an FTS5 index, not a scan of
  `parts`.
- **R2**: no native SQLite extension. Use only what is compiled into
  better-sqlite3: FTS5 and `unicode61`.
- **R3**: CJK queries match as exact contiguous substrings at any length,
  including a single character.
- **R4**: Unicode case-insensitive matching stays as it is today (`É`/`é`,
  Cyrillic). There is no diacritic folding, and none is added.
- **R5**: every other part of the search contract in
  `.trellis/spec/backend/search.md` is preserved:
  - owner isolation and exclusion of temporary chats;
  - only selected versions match, and only text parts (no reasoning, tool
    payloads or attachment text);
  - the 20-result caps and `createdAt desc` order;
  - the snippet window and `?m=` navigation.
- **R6**: the index stays consistent with `chat_messages` on every write
  path:
  - insert and `parts` update (generation checkpoints, edits);
  - delete, including topic and assistant cascades;
  - conversation import and the PostgreSQL boot import.
- **R7**: existing databases are backfilled on upgrade without operator
  action, and a fresh install still migrates cleanly from an empty
  database.
- **R8**: topic-title search is unchanged, because titles are few and short.

## Acceptance Criteria

- [ ] **R1**: with 100k messages for one user, a no-hit query takes under
  10 ms, and every query, including single Latin letters and terms that
  match about 95% of messages, takes under about 160 ms (D4). This is
  measured by a benchmark script, not in CI.
- [ ] **R3**: `索`, `索引` and `数据库索引` each find a message containing
  `数据库索引的设计`. A message where `索` and `引` appear only apart is not
  returned for `索引`.
- [ ] **D1**: `plann` finds `planners`, `lanners` does not, and `C++`
  returns only messages that contain `C++`.
- [ ] **D2**: `%` and `😀` return no message hits, and a matching title is
  still returned.
- [ ] **R4**: `мир` finds `МИР`, and `élan` finds `Élan`.
- [ ] **R5**: the existing `search.service.integration.test.ts` cases pass.
  The only edit is the snippet-window fixture, where spaces now surround
  `needle`: a mid-word `needle` cannot match under D1, and the window maths
  is unchanged. They cover isolation, the literal `%` `_` `\` cases, the
  snippet window, unselected versions, non-text parts and temporary topics.
- [ ] **R6**: after a message's `parts` change, the message is deleted, or
  its topic is deleted, search reflects the change immediately.
- [ ] **R7**: a database that already holds messages has them all searchable
  after upgrading, and migrating from an empty database succeeds.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` pass.

## Out of Scope

- Topic-title search, which keeps the `instr(casefold(...))` scan.
- Relevance ranking, pinyin search, and word segmentation for scripts such
  as Thai.
- Moving search to a worker thread.
- Searching reasoning, tool output or attachment text.
- FTS index maintenance such as periodic `optimize`.
- Changelog entries, which are written at release time.
