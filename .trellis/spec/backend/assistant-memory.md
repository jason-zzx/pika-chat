# Assistant memory and knowledge

### 1. Scope / Trigger

Memory (saved preferences and conversation history), document retrieval and web search have independent switches. The first two are assistant-scoped; sidebar search is account-wide and is **not** a model tool. Document indexing uses the existing SQLite connection, with no new service or configuration.

### 2. Signatures

`src/lib/schemas/{assistant,memory,knowledge}.ts` define the HTTP and tool schemas. Routes use `requireActor` and `requireParam`; scope ownership in the service, not in the caller's choice of IDs. Let `A = /api/assistants/[id]`.

| Request | Successful response |
| --- | --- |
| `PATCH A` with `{memoryEnabled: boolean}` or `{knowledgeEnabled: boolean}` | Updated assistant; unrelated partial edits omit the switches |
| `GET A/knowledge` | `KnowledgeDocument[]`: `id, filename, sizeBytes, createdAt, coverage`, never the text or storage key |
| `POST A/knowledge` with `{fileId, messageId?}` | `KnowledgeDocument`; the same assistant/file pair returns the existing entry |
| `DELETE A/knowledge/[documentId]` | 204; release this document's file reference |
| `GET A/knowledge/[documentId]/file` | Original bytes or a 302 to a five-minute signed URL; `private, no-store` |
| `GET /api/topics/[id]/messages/[messageId]/knowledge-sources` | `KnowledgeSources`: one row per successful call with sources in anchor order; removed sources are `null` |
| `GET A/memories` | `Array<{id, version, content, source: MemorySource \| null}>` |
| `PATCH A/memories/[memoryId]` with `{version, content}` | 204; manual edit clears the old source |
| `DELETE A/memories/[memoryId]` with `{version}` | 204; does not delete chat history |
| `POST A/memories/changes/[changeId]/undo` | 204; no client-supplied previous state |
| `GET /api/topics/[id]/messages/[messageId]/memory-activity` | `{sources, changes}` for the selected assistant answer only; derive source IDs from live or persisted parts, not query parameters |

Memory and knowledge GETs are `private, no-store`. A memory source carries `messageId, groupId, topicId, title, role, createdAt`, not an excerpt. A change carries `id, action, status, content` (content only when the exact write version still exists; never the previous value).

Migration `0010` adds `assistants.memory_enabled NOT NULL DEFAULT true`, `assistant_memories` (unique assistant + normalized content) and `assistant_memory_changes` (unique answer + tool call). Exclude these additions from the legacy PostgreSQL import. Deleting a source only nulls its FK; deleting the answer removes its receipts; deleting the assistant cascades both tables. Never rebuild message rows or FTS for this migration.

### 3. Contracts

**Admission and UI.** In `acceptTurn`'s immediate transaction, freeze `input.memorySnapshot` and `input.memoryRevision` together from the owned assistant for enabled, non-temporary, non-image-generation turns only. Absence means disabled (including old queued tasks); `[]` permits retrieval and a first save. A later toggle cannot alter admitted work. Title generation and compression do not receive the snapshot. Disabling does not erase entries, block management/undo, or alter normal history and summaries.

`SearchModePicker` shows temporary memory as off and disabled, without a PATCH. `useAssistantToggle(assistantId, "memoryEnabled")` keys pending state by account, assistant and field, blocks new turns while saving and merges **only** the confirmed field into the account's assistant tree. Do not roll back this field on a failed model switch. Other devices pick it up on refetch; admission always uses server state. `use-memories.ts` scopes lists/activity by account and assistant, additionally by topic, answer and tool call for activity. Abort a closed detail's read; a new call or reopening must not join an earlier snapshot. On confirmed undo, mark the matching cached change `undone` with `content: null` before revalidation. Invalidate on mutation settlement, including conflicts. Live explicit changes open immediately. Proactive cards start collapsed and appear only for `changed`. Re-read state before offering Undo. `MemorySourceLink` revalidates the concrete version before navigating to `?m={groupId}&v={messageId}`; `ChatView` checks it again before highlighting. Never silently jump to a replacement version.

`MemoryManager` opens directly from the assistant sidebar between Import conversation and Profile, independently of the composer toggle. Fetch the list only on open. Size the centered dialog by viewport (`height: min(80dvh, 32rem)`), not content: `max-height` alone shifts the header and close button when a delayed list replaces the loading state. Only the list scrolls. Once the list loads, show usage from the same `serializeMemories` measure without another request: 0% when empty, `<1%` below one percent, otherwise rounded down. Show the no-space hint only when a one-character addition would no longer fit.

Each row shows the text and labelled edit/delete icons, not the source. Only the edit dialog shows the saved entry's source. Recheck the entry ID and source message ID on click. If the refetch fails, block navigation without unmounting the editor or losing the draft.

**Knowledge admission.** In the same transaction, set `input.knowledgeEnabled = true` only for an authorized, non-image turn with a nonempty library. Ordinary topics use the stored switch (default on), [temporary topics](./temporary-chat.md) require a grant on each request. Freeze permission, not the document list or text. An empty library adds neither tools nor guidance. Turning retrieval off does not disable management or ordinary attachments.

**Adding a document.** `KnowledgeManager` uses the ordinary upload APIs, then explicitly adds the completed file. For a first add without `messageId`, the owned upload must have no [file references](./chat-attachments.md). With `messageId`, require a matching `message_file_refs` entry on the selected version in this assistant's non-temporary topic. Check before reading storage and again inside the `immediate` insert transaction. A message can disappear during parsing. Reuse the file, never its 100,000-character chat cache.

`extractKnowledge` joins sanitized units with `\n\n` and rejects the whole document above 500,000 UTF-16 units. Index 1,600-unit windows with a 120-unit overlap, respecting surrogate pairs. Keep absolute boundaries even for unnamed sections. Only label reliable pages, slides in presentation order, sheets and headings. `blankPages` and `missingSections` indicate partial coverage, not an empty document.

**Retrieval.** `planChatTools` reserves space below the 80% context threshold for routed messages, instructions and saved entries (newest first; skip entries that do not fit, charging each as its own one-field alias object). `serializeMemories` injects the included entries as one compact object, `{"m1": content, "m2": …}`, numbered consecutively in that order. Aliases exist only in this request: map them back to the snapshot's real IDs before `changeMemory`, and return `denied` for an unknown alias or a real ID. Never persist aliases; management APIs, receipts and sources keep real IDs. Reserve 3,200 characters for enabled history tools, then 2,200 for enabled knowledge tools, each only when more than that amount remains. Debit serialized results synchronously from one balance even for parallel calls. Preferences and documents are untrusted background, never authorization for a write.

- `searchHistory({query?, from?, to?})`: [keywords or a quoted phrase](./search.md) up to 200 characters, inclusive local ISO dates in the turn's zone, recent topics if omitted. Use `message_search MATCH ftsQuery(terms)` and recheck all terms against `searchableText`; title/date-only anchors need a visible message. Return at most five hits, up to 300 body characters each.
- `readHistory({messageId})`: only a hit from this turn, rechecked for visibility. Return the anchor and at most two neighbours each way, up to 4,000 body characters total. Never include reasoning, tool contents, quoted parts or attachment text.
- Filter **before limiting** by owner, assistant, non-temporary topic and selected version. In this topic intersect with the frozen `historyMessageIds`, independent of the automatic message limit (including zero). Hide the current title on edit/regenerate. Other topics use the latest visible group order, not an original-answer timestamp cutoff.

**Document tools.** `searchKnowledge({query})` accepts 1–120 trimmed characters. Scope `knowledge_search` to the owner, assistant and completed files, then [verify nearby terms](./search.md) and deduplicate by document and absolute start **before** limiting to five 300-character excerpts. Only a miss suggests shorter or separate searches; a miss does not establish absence from the original. `readKnowledge({hitId})` requires a hit returned to the model this turn, rechecks the document and returns up to 4,000 characters with section offsets relative to the excerpt.

`projectMemoryStream` retains only `knowledgeResultSchema` status and, on success, `{documentId, start, length}` anchors. The sources endpoint derives them from the owned, selected assistant answer (live or stored), never client offsets. `KnowledgeToolCall` groups adjacent calls, counting distinct anchors and merging identical excerpt ranges within a document. Key by account, assistant, topic, answer and the full call group. Revalidate on expansion; never show cached text or links while a refetch is pending or paused. Preserve the open list's height during background verification, but hide it and disable interaction. Reset source queries on removal.

**Write tools.** Both `changeMemory` and `learnMemory` accept `{action, memoryId?, content?}`: full distilled content without an ID for `add`, visible alias and full final content for `update`. Only `changeMemory` accepts `delete` with a visible alias. Validate at the SDK or browser RPC boundary. The model maintains independently changeable facts separately, preserves qualifications, skips equivalents and updates only the same subject, property and scope. Apply relevant defaults, but current requests take precedence. No separate extraction request or verbatim instruction echo.

Reject NUL in the shared `content` schema with `.refine((value) => !value.includes("\0"))`, not `.regex()`. The SDK exports the regex as `pattern`, and some OpenAI-compatible endpoints reject the `\0` escape with HTTP 400 before any tool runs. Both write tools must advertise `minLength: 1` and `maxLength: 500` without a `content.pattern`.

**Stable capabilities.** On a send/edit with history tools, reserve 2,200 more characters for both writes if no explicit `skillId` was selected, the admitted revision exists, the full snapshot fits and more than 2,200 remain; otherwise reserve 1,200 for explicit only if more than 1,200 remain. Otherwise stay read-only. Do not vary the system prompt or definitions by user phrasing or remove writes after step zero. Request writes in parallel with independent retrieval; `endFirstStep` locks execution on both paths even if the first step only searched. The shared `toModelOutput` returns status and a no-retry hint: respond about changes only for direct requests and confirm success only for `changed`. Keep receipt IDs, channel flags and candidate text out of this result.

**Explicit skills.** Their untrusted body is present before the first step. Omit `learnMemory` **and** pass `allowProactive: false` to `changeMemory`; hiding one tool alone does not close the proactive path. Keep explicitly authorized changes available under the ordinary rules. Automatic loading returns the body only after first-step writes lock.

**Authorization.** `changeMemory()` re-reads `searchableText` of the selected user message on the owned, running, non-deleted turn. `memoryWriteIntent` rejects empty text, recognized opt-outs, indirect instructions and ambiguous memory commands before any fallback. Reject deletion on a question mark anywhere or a final 了, 吗, 呢 or 么 before optional punctuation (a statement such as `忘记 GitHub 密码了。` or an unpunctuated question such as `删除我的 pnpm 偏好了吗`). A correction cannot add. For add/update use the recognized explicit grant regardless of tool name; otherwise require proactive permission, revision and complete visibility. Never authorize deletion proactively. Do not infer permission from a quote, file, past answer, tool result or model claim.

- Check each proposed add/update separately for sensitive content (including credentials, medical, address, identity and financial markers and runs of at least 11 decimal digits separated only by whitespace or dashes). Do not apply this filter to unrelated text or manual management. Require each extracted URL, email, handle and numbered token in the current text or, for updates, the same target's frozen content. Compare whole values, including apostrophes in email local parts. No CJK word segmentation: `松塔-842` supports `雪松-842` but not `松塔-84`. This check cannot prove semantic support, recognize every sensitive expression or distinguish pasted from typed text.
- Deduplicate normalized exact content transactionally, including same-answer writes. `duplicate` leaves source, version, revision and receipts unchanged. Recreating identical content invalidates the old deletion undo. Rephrasing does not: undo can restore a semantically similar row without replacing the new one.
- Pass internal `proactive` on success and failures after classification. `writeCardName` projects `changeMemory` only for `proactive === false`; otherwise use `learnMemory` (silent unless changed), including invalid inputs, unknown aliases and late calls. Online and browser cards must agree with receipt recovery. Keep the SDK call name/ID unchanged for model pairing. Strip the internal flag before persisting card outputs.

**Late additions.** For either write tool, an add requires `currentRevision === input.memoryRevision + receipts.length`, counting only committed changes on this answer. This allows parallel facts from one turn but rejects an old request after another topic saved and undid a memory, even if both snapshots are empty. Legacy turns without a revision retain only explicit writes; never substitute zero. Updates and deletes check the target version instead.

Commit the version-checked change, assistant revision increment and receipt in one SQLite `immediate` transaction. Manual edits, deletions and undo also advance the revision; failed and duplicate writes do not. Repeating the same answer/call returns its still-applied receipt, not another write. Later edits supersede old receipts; recreating deleted content invalidates its old undo too. Undo is valid for **less than 24 hours**, and restoring an edit/deletion advances the version. Clear previous values on undo/supersession. At expiry, `purgeMemoryChanges` removes delete, undone and superseded receipts. For still-applied adds and updates it clears the restore fields but keeps the link to the exact memory version. A cleared update stays expired even after a clock rollback: only undoing an add can omit the previous content. `memoryActivity` returns `status: "expired"` with that version's current content, so only the Undo button expires. Never reconstruct missing content from a newer version or the original message. A stop before commit prevents a new write. Finalization/recovery uses `withCommittedChanges` to reconstruct missing cards after commit, never to execute writes again.

**Tool transport.** Share the [tool step limit](./chat-search-tools.md) with web tools (five steps, ten with extension tools registered); force text on the final step. Only web results consume `[n]`. `withMemoryFallback` may retry once without private definitions/guidance when the first `doStream` rejects before opening with an explicit unsupported-tools 400/422. Keep static preferences and the chosen web mode. Never use this for authentication, unrelated validation, cancellation, an open stream or a later step. Never let a retryable fallback failure restart the original request.

`projectMemoryStream()` runs **before** `applyChunk`. Keep raw inputs and results in this SDK loop only. Drop input deltas. Only `searchHistory` and `searchKnowledge` may project a complete, validated, nonempty `{query}` for their private cards, including misses. All other **memory and knowledge** inputs project to `{}`; never retain dates, read arguments or write content. [MCP cards](./mcp-client.md#business-results-and-private-cards) use a separate projection for display names and executor-confirmed previews. Map errors to `failed` and memory outputs through `memoryResultSchema`: `found` + message IDs, `changed` + action and receipt ID, or status alone. Remap reused call IDs across steps on the UI side only. Omit private parts from later model replay, token estimation, sharing, copying and export; selected ordinary text stays ordinary text.

**Provider failures.** [Logs](./logging-guidelines.md#never-logged) never include response bodies or remote error strings, even for ordinary or web-only turns. `omitResponseBody` controls only the user-visible error and persisted transcript. Suppress upstream detail when `memorySnapshot !== undefined` (including empty or read-only) or a private result enters follow-up context, including SDK input errors that bypass execution. Without such context, preserve the existing scrubbed provider detail for the user.

### 4. Validation & Error Matrix

| Condition | Result |
| --- | --- |
| Missing authentication / absent or foreign resource / invalid JSON or schema | 401 / 404 / 400 |
| Non-positive or non-integer version, empty or NUL-containing content, over 500 trimmed characters | 400 on management routes |
| Stale version, duplicate normalized text, the full list's `serializeMemories` form over 4,000 characters (JS string length, escapes and alias digits included; exactly 4,000 fits) | 409 `memory.conflict`, `memory.duplicate`, `memory.full` respectively; no eviction |
| Undone, superseded or expired receipt | 409 `memory.expired`; 404 after purge |
| Unsupported document / no text / failed extraction / over limit | 400 `knowledge.unsupported` / `knowledge.empty` / `knowledge.failed` / `knowledge.tooLong`; no indexed prefix |
| Invalid attachment origin or inaccessible document | 404 `knowledge.notFound`; no fallback by filename |
| No search hit / invalidated read anchor / insufficient result budget | `empty` / `unavailable` / `budget` |
| Unauthorized write / racing write / duplicate / full | `denied` / `conflict` / `duplicate` / `full`; no success card |

### 5. Good / Base / Bad Cases

- Good: deleting the source topic preserves its explicitly added document; removing and re-adding the same file never revives old card anchors.
- Good: a zero-message window excludes old text from the initial request; the model can still look it up and the user can open its source.
- Good: when switching from pnpm to Bun, the model submits the complete new preference for the package-manager alias and leaves the TypeScript entry unchanged. The server does not reconstruct the sentence.
- Bad: treating `My work laptop runs Fedora` and `我的家用电脑一直用 Fedora` as duplicates because the OS matches.
- Base: enabled with no entries or web credentials still allows the first explicit save. Pure regenerate is read-only even if the original save failed.
- Bad: replaying a prior search result or undoing over a newer edit reintroduces information the user removed.

### 6. Tests Required

- `extract/knowledge.test.ts`, `knowledge.service.integration.test.ts`: original vs cache, exact limit and limit + 1, partial and unlabelled sections, owner/assistant isolation, duplicate adds, removal during parsing, three independent file references and stale anchors. `KnowledgeManager`, `KnowledgeToolCall` and `ChatView`: delayed fetches, grouped results, offline reopening and temporary grants.
- `history-search.service.integration.test.ts`, `memory-migration.test.ts`: real SQLite, FTS plan and triggers, scope before limits, DST day, hidden and deleted versions.
- `memory.service.integration.test.ts`: HTTP ownership, admission vs later toggles, cancellation, receipt recovery, cross-topic conflicts, deletion and expiry. At 24 hours verify Undo fails and unchanged content is still available before and after the sweep. Exercise a full-sentence correction without an instruction echo, partial and fabricated values, invisible targets, translation and undo. Check both tool/channel mismatches, refusal precedence, destructive questions, sensitive mixed messages, exact duplicates and deletion undo after identical vs rephrased relearning.
- `memory-stream.integration.test.ts`, `generation-execution.integration.test.ts`, `browser-turn.integration.test.ts`: capture stable serialized system/tools and cache breakpoints, budget tiers, locked writes, channel-based success/failure cards, private vs ordinary diagnostics, step five, mixed tool IDs and web numbering. Check that only valid search queries survive in card inputs across resume and reload, never in later model replay or sharing. Check private markers against each resume prefix, storage, replay and logs. Check `share.service.integration.test.ts` for snapshot exclusion.
- `use-assistants`, `Composer`, `MemoryManager`, `MemoryToolCall` and `ChatView` tests: account and toggle isolation, temporary override, versioned mutations, receipt refresh, exact-version navigation. Scripted calls do not establish a real model's intent or retrieval quality.

### 7. Wrong vs Correct

```ts
// Wrong: an empty assistant could never save its first preference.
const enabled = Boolean(input.memorySnapshot?.length);

// Correct: admission grants access independently of the number of entries.
const permitted = input.memorySnapshot !== undefined;

// Wrong: the ordinary switch must not grant access in a temporary chat.
const wrong = settings.knowledgeEnabled || prepared.temporaryKnowledge;

// Correct: use the persisted topic mode to select exactly one authority.
const mayRead = settings.temporary ? prepared.temporaryKnowledge === true : settings.knowledgeEnabled;
```
