# Topic & Message Search

> Cross-layer contract for the sidebar full-text search over the user's own
> topic titles and message text. Landed with `09-29-topic-message-search`.

## Scope / Trigger

Any work touching `GET /api/search`, `search.service.ts`, the sidebar search
UI, `?m=` navigation or the shared query syntax of the private search tools.

## Signatures

- `GET /api/search?q=…` → `{ topics, messages }`. The sidebar queries the account.
- `searchHistory({query?, from?, to?})` and `searchKnowledge({query})` query
  the authorized assistant. They share the parser, not the sidebar's scope.

## Contracts

- **Query syntax** (`src/lib/schemas/search.ts`): `searchTerms(query)` splits
  on whitespace (including full-width spaces) and deduplicates ignoring case.
  Require **all** terms in any order even if some results contain the exact query.
  Double quotes around the entire input preserve one literal phrase, including
  internal whitespace. Do not segment unspaced Chinese or parse FTS operators.
- **Topic titles** apply `instr(casefold(title), casefold(?)) > 0` to each
  term (`casefold` UDF from `openSqlite`). Never combine words across a title
  and a message, or across two messages.
- **Ownership & temporary exclusion**: both queries filter by
  `assistants.ownerId = actor.userId` and `topics.temporary = false` in the
  WHERE clause (topics join assistants directly; message candidates filter
  `topic_id in` the owner's non-temporary topics, a subquery joining topics +
  assistants, which measured faster than joining both per candidate row).
  No fetch-then-check. Temporary chats are never searchable — see
  [Temporary Chat](./temporary-chat.md).
- **Matching is indexed candidates + an exact check** (landed with
  `12-13-fts5-message-search`). Message search is two steps:
  1. **Candidate ids** from the contentless FTS5 table `message_search`
     (`unicode61 remove_diacritics 0`), joined to `chat_messages.rowid`, with
     the owner / `temporary = false` / `is_selected = 1` filters in the same
     `WHERE`, ordered `created_at desc`, ids only.
  2. **Verification** in chunks of 50, in candidate order, until 20 hits:
     `containsTerms(searchableText(parts), terms)` checks every literal,
     including terms that produced no FTS token.
  Semantics: CJK (Han, Hiragana, Katakana, Hangul) matches as an exact
  contiguous substring at any length, including one character. Words in other
  scripts match from the **start of a word** (`plann` finds `planners`,
  `lanners` does not), with Unicode case folding (`МИР`/`мир`, `Élan`/`élan`)
  and no diacritic folding (`elan` does not find `Élan`). A term ending in
  a letter or number prefix-matches its last word; a term ending in
  punctuation (`C++`, `100%`) pins it, and verification keeps `%`, `_` and `\`
  literal. A query with no letters, numbers or CJK characters (`%`, `->`,
  `😀`) returns **no message hits** (an empty FTS phrase matches nothing);
  topic-title search still runs. Do not reintroduce a scan fallback, and do
  not use `LIKE` / `lower()` for message text (ASCII folding only).
- **One JavaScript text contract** (`src/lib/schemas/search.ts`):
  `searchableText(parts)` is the text of every `{ type: "text", text: string }`
  part joined with `"\n"` (no reasoning, tool payloads or attachment text).
  The index body (`search_index_text` UDF), the verification and the snippet
  all call it; there is no SQL twin of this filter any more. `splitCjk` puts
  every CJK character into its own token. `ftsQuery(terms)` joins indexable
  terms with `AND`; `ftsPhrase` escapes each (`"` doubled, NUL turned into a separator, because
  FTS5 ends a quoted string at NUL), so no input raises an FTS5 syntax
  error. Changing what counts as searchable text means
  changing `searchableText` **and** rebuilding the index (a new migration with
  `DELETE FROM message_search` + the backfill `INSERT`).
- **Index maintenance is trigger-based** (custom migration
  `0009_message_search_fts.sql`): `AFTER INSERT`, `AFTER UPDATE OF parts` and
  `AFTER DELETE` on `chat_messages` keep `message_search` in sync, including
  FK cascades and the PostgreSQL boot import. Every message version is
  indexed (the query filters `is_selected` / `temporary`), so switching a
  version or toggling temporary needs no index write. Details and the
  constraints on writers: [Database Guidelines](./database-guidelines.md).
- Result caps: 20 topics (`updatedAt desc`) + 20 messages
  (`createdAt desc`). Empty `q` (after trim) is a 200 with empty groups,
  not a validation error. `q` is truncated at `SEARCH_QUERY_MAX_LENGTH`.
- **Windows**: `windowAroundMatch` prefers the most distinct terms, then the
  tightest span, then the first. `SearchDialog` marks visible terms, merging
  overlapping marks without duplicating text. A quoted phrase is one mark.
  Knowledge matches require one span of at most `KNOWLEDGE_QUERY_LIMIT` (120)
  UTF-16 units in one document, not crossing known location boundaries. Use
  absolute offsets: a single indexed chunk can contain multiple PDF pages.
- **Navigation anchor**: message hits link to
  `/assistant/{assistantId}/{topicId}?m={groupId}`. `ChatView` consumes `m`
  once per (topic, key) — scroll + 2s highlight, then `router.replace`
  strips it. The consumption guard re-arms when the param is absent, so a
  repeat click on the same result works; do not make the guard one-shot
  per mount.
- Highlight styling (the `?m=` row flash and the result `<mark>`) uses
  `--primary` tints rather than a dedicated color family; the token contract
  lives in
  [frontend/theming.md](../frontend/theming.md) and
  [frontend/component-guidelines.md](../frontend/component-guidelines.md).
- The search dependency on **unpaginated message history** is load-bearing
  for navigation: `scrollToMessage` can only find rows that rendered. If
  message pagination is ever introduced, search navigation must be
  revisited.

## Validation & Error Matrix

| Query | Expected behavior |
|---|---|
| `""` or `"   "` | No hits; not a request for recent history |
| `plan b` / `"plan b"` | Both find `Plan B`; only the former finds `plan-b` |
| `申请 -> 完成` | Find `申请 -> 完成` but not `申请完成`; querying `->` alone never scans message bodies |

## Good / Base / Bad Cases

- Good: `雾桥项目 复验码` finds both `雾桥项目的复验码` and `复验码见雾桥项目`.
- Base: `雾桥项目` remains a single literal term.
- Bad: treating terms on pages 1 and 3 of a PDF as evidence for one hit.

## Tests Required

Integration (real DB): hit matching on both groups, cross-user isolation,
literal `%`/`_` queries, exact snippet window, unselected-version and
non-text-part exclusion, CJK substrings, word-start matching, `C++`,
punctuation-only queries, the 20-hit cap past failed candidates, and index
sync on update / delete / topic cascade. See
`search.service.integration.test.ts`. Unit: `search.test.ts`
(`splitCjk` / `ftsPhrase` / `searchableText`). Migration backfill:
`message-search-migration.test.ts`. Cross-entry assertions live in
`history-search.service.integration.test.ts`, `knowledge.service.integration.test.ts`
(same-location spans, offsets, symbols) and `SearchDialog.test.tsx` (marks and navigation).

## Wrong vs Correct

- Wrong: `terms.map(ftsPhrase).join(" AND ")` makes standalone `->` an
  empty-token phrase that vetoes **all** candidates. Dropping it from the
  final verification instead admits text without the arrow.
- Correct: bind `ftsQuery(terms)` to `MATCH`, then check the **original**
  terms via `containsTerms` or the location-aware knowledge window. An
  all-symbol input produces the valid no-hit MATCH expression `""`.
