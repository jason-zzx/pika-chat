# Assistant memory

### 1. Scope / Trigger

Use this contract for assistant settings, history retrieval, explicit saved preferences, or changes to the generation/tool pipeline. The composer exposes memory and web search independently. Memory is assistant-scoped; the sidebar search is account-wide and is **not** a model tool. No new environment variables, index or external service.

### 2. Signatures

`src/lib/schemas/{assistant,memory}.ts` defines the HTTP and tool schemas. Routes use `requireActor` and `requireParam`; scope ownership in the service, not in the caller's choice of IDs. Let `A = /api/assistants/[id]`.

| Request | Successful response |
| --- | --- |
| `PATCH A` with `{memoryEnabled: boolean}` | Updated assistant; unrelated partial edits omit the switch |
| `GET A/memories` | `Array<{id, version, content, source: MemorySource \| null}>` |
| `PATCH A/memories/[memoryId]` with `{version, content}` | 204; manual edit clears the old source |
| `DELETE A/memories/[memoryId]` with `{version}` | 204; does not delete chat history |
| `POST A/memories/changes/[changeId]/undo` | 204; no client-supplied previous state |
| `GET /api/topics/[id]/messages/[messageId]/memory-activity` | `{sources, changes}` for the selected assistant answer only; derive source IDs from live or persisted parts, not query parameters |

Both memory GETs are `private, no-store`. A source carries `messageId, groupId, topicId, title, role, createdAt`, not an excerpt. A change carries `id, action, status, content` (content only when the exact write version still exists; never the previous value).

Migration `0010` adds `assistants.memory_enabled NOT NULL DEFAULT true`, `assistant_memories` (unique assistant + normalized content) and `assistant_memory_changes` (unique answer + tool call). Exclude these additions from the legacy PostgreSQL import. Deleting a source only nulls its FK; deleting the answer removes its receipts; deleting the assistant cascades both tables. Never rebuild message rows or FTS for this migration.

### 3. Contracts

**Admission and UI.** In `acceptTurn`'s immediate transaction, freeze `input.memorySnapshot` from the owned assistant for enabled, non-temporary, non-image-generation turns only. Absence means disabled (including old queued tasks); `[]` permits retrieval and a first save. A later toggle cannot alter admitted work. Title generation and compression do not receive the snapshot. Disabling does not erase entries, block management/undo, or alter normal history and summaries.

`SearchModePicker` shows temporary memory as off and disabled, without a PATCH. `useMemoryToggle` keys pending state by account and assistant, blocks new turns while saving and merges **only** the confirmed field into the account's assistant tree. Do not roll back this field on a failed model switch. Other devices pick it up on refetch; admission always uses server state. `use-memories.ts` scopes lists/activity by account and assistant, additionally by topic and answer for activity. Invalidate on mutation settlement, including conflicts. Live change cards open immediately; re-read state before offering Undo. `MemorySourceLink` revalidates the concrete version before navigating to `?m={groupId}&v={messageId}`; `ChatView` checks it again before highlighting. Never silently jump to a replacement version.

`MemoryManager` opens directly from the assistant sidebar between Import conversation and Profile, independently of the composer toggle. Fetch the list only on open. Size the centered dialog by viewport (`height: min(80dvh, 32rem)`), not content: `max-height` alone shifts the header and close button when a delayed list replaces the loading state. Only the list scrolls.

Each row shows the text and labelled edit/delete icons, not the source. Only the edit dialog shows the saved entry's source. Recheck the entry ID and source message ID on click. If the refetch fails, block navigation without unmounting the editor or losing the draft.

**Retrieval.** `planChatTools` reserves space below the 80% context threshold for the routed messages, instructions and saved `{id,content}` pairs (newest first; skip entries that do not fit). Private tools need more than 3,200 characters of remaining headroom; debit returned rows against a shared per-turn balance. Preferences are untrusted background; the current request wins.

- `searchHistory({query?, from?, to?})`: literal query up to 200 characters, inclusive local ISO dates in the turn's zone, recent topics if omitted. Use `message_search MATCH ftsPhrase(...)` and recheck `searchableText`; title/date-only anchors need a visible message. Return at most five hits, up to 300 body characters each.
- `readHistory({messageId})`: only a hit from this turn, rechecked for visibility. Return the anchor and at most two neighbours each way, up to 4,000 body characters total. Never include reasoning, tool contents, quoted parts or attachment text.
- Filter **before limiting** by owner, assistant, non-temporary topic and selected version. In this topic intersect with the frozen `historyMessageIds`, independent of the automatic message limit (including zero). Hide the current title on edit/regenerate. Other topics use the latest visible group order, not an original-answer timestamp cutoff.

**Writes.** `changeMemory({action, memoryId?, content?})` takes content for `add`, ID and full updated content for `update`, ID for `delete`. Offer only on step zero of a send/edit with an explicit request. In `memory.service.ts` re-read the entire selected user text for the running, non-deleted owned turn. Do not ask the model to echo `instruction`: a missing punctuation mark must not veto an authorized change. Require a matching intent and a target shown in this turn for update/delete. A correction cannot become an add. Never authorize from a quote, translation, prior turn, web result or model guess. Intent matching is conservative, not a semantic guarantee.

`matchesUserFact` requires a normalized verbatim substring for additions. Updates can use a whole fact from the request or keep the same target's unchanged prefix and suffix around one non-empty replacement from the request. Match complete Latin/number/underscore runs, not fragments: changing `松塔-731` to `松塔-842` does not authorize `松塔-732` just because the user typed a `2`.

Commit the version-checked change and receipt in one SQLite `immediate` transaction. Repeating the same answer/call returns its still-applied receipt, not another write. Later edits supersede old receipts; recreating deleted content invalidates its old undo too. Undo is valid for **less than 24 hours**, and restoring an edit/deletion advances the version. Clear previous values on undo/supersession; the runner purges expired receipts. A stop before commit prevents a new write. Finalization/recovery uses `withCommittedChanges` to reconstruct missing cards after commit, never to execute writes again.

**Tool transport.** Use one five-step budget with web tools and force text on step five. Only web results consume `[n]`. `withMemoryFallback` may retry once without private definitions/guidance when the first `doStream` rejects before opening with an explicit unsupported-tools 400/422. Keep static preferences and the chosen web mode. Never use this for authentication, unrelated validation, cancellation, an open stream or a later step. Never let a retryable fallback failure restart the original request.

`projectMemoryStream()` runs **before** `applyChunk`. Keep raw inputs and results in this SDK loop only. Drop input deltas, project input to `{}`, errors to `failed`, and outputs through `memoryResultSchema`: `found` + message IDs, `changed` + action and receipt ID, or status alone. Remap reused call IDs across steps on the UI side only. Private provider error bodies must not reach logs or transcripts. Omit private parts from later model replay, token estimation, sharing, copying and export; selected ordinary text stays ordinary text.

### 4. Validation & Error Matrix

| Condition | Result |
| --- | --- |
| Missing authentication / absent or foreign resource / invalid JSON or schema | 401 / 404 / 400 |
| Non-positive or non-integer version, empty or NUL-containing content, over 500 trimmed characters | 400 on management routes |
| Stale version, duplicate normalized text, serialized `{id,content}` array over 4,000 characters | 409 `memory.conflict`, `memory.duplicate`, `memory.full` respectively; no eviction |
| Undone, superseded or expired receipt | 409 `memory.expired`; 404 after purge |
| No search hit / invalidated read anchor / insufficient result budget | `empty` / `unavailable` / `budget` |
| Unauthorized write / racing write / duplicate / full | `denied` / `conflict` / `duplicate` / `full`; no success card |

### 5. Good / Base / Bad Cases

- Good: a zero-message window excludes old text from the initial request; the model can still look it up and the user can open its source.
- Base: enabled with no entries or web credentials still allows the first explicit save. Pure regenerate is read-only even if the original save failed.
- Bad: replaying a prior search result or undoing over a newer edit reintroduces information the user removed.

### 6. Tests Required

- `history-search.service.integration.test.ts`, `memory-migration.test.ts`: real SQLite, FTS plan and triggers, scope before limits, DST day, hidden and deleted versions.
- `memory.service.integration.test.ts`: HTTP ownership, admission vs later toggles, cancellation, receipt recovery, cross-topic conflicts, deletion and expiry. Exercise a full-sentence correction without an instruction echo, partial and fabricated values, invisible targets, translation and undo.
- `memory-stream.integration.test.ts`, `generation-execution.integration.test.ts`: capture local HTTP requests, refusal counts, step five, mixed tool IDs and web numbering. Check private markers against each resume prefix, storage, replay and logs. Check `share.service.integration.test.ts` for snapshot exclusion.
- `use-assistants`, `Composer`, `MemoryManager`, `MemoryToolCall` and `ChatView` tests: account and toggle isolation, temporary override, versioned mutations, receipt refresh, exact-version navigation. Scripted calls do not establish a real model's intent or retrieval quality.

### 7. Wrong vs Correct

```ts
// Wrong: an empty assistant could never save its first preference.
const enabled = Boolean(input.memorySnapshot?.length);

// Correct: admission grants access independently of the number of entries.
const permitted = input.memorySnapshot !== undefined;
```
