# Chat Search Tools Contract

### 1. Scope / Trigger

Changes to assistant skills, [remote MCP tools](./mcp-client.md), search providers,
`searchMode`, builtin search, the shared tool loop or tool cards span schemas →
services → routes → `streamText` → stored parts → UI.

### 2. Signatures

**Skills** (`requireMember`). Summary = `{id, name, description}`.

| Endpoint | Contract |
| --- | --- |
| `GET/POST /api/skills` | List summaries with `revision` / create with `{name, description, body, assistantId?}` |
| `GET/PATCH/DELETE /api/skills/[id]` | Owner detail includes `body`, `revision` (updated_at in ms), sorted `resources?: {path,text}[]`. PATCH requires `revision` and at least one field or resource edit. Omitted paths and `resources: []` preserve existing resources. |
| `GET /api/skills/[id]/export` | Private no-store ZIP attachment: regenerated SKILL.md (YAML name and description plus saved body) and saved text resources at relative paths. No bindings, discarded metadata, skipped files or implicit directories. |
| `GET/PATCH /api/assistants/[id]/skills` | Summaries with `enabled` / set `{skillId, enabled}` |
| `POST /api/skills/import?mode=preview` | 200 `{name, description, files: [{path, kind}], target?: {id, revision, paths}}`; only same-owner name matches have a target. No contents or writes. |
| `POST /api/skills/import?mode=confirm` | Create only. Optional `&assistantId=…`; 201 summary |
| `POST /api/skills/import?mode=update&id=…&revision=…` | 200 summary. Match owner, target ID, revision and parsed name. Replace body, description and all resources atomically. No assistantId. |

All import modes take raw `application/zip` and return `private, no-store` on success.
`SkillEditor` resends only the current successful preview's `File`. Run
`parseSkillArchive(bytes)` each time; never stage the ZIP or trust a client manifest.

Never delete and recreate the skill on update: that would cascade away its bindings.
ZIP updates replace the entire resource set with accepted text files. If an old text
path becomes binary, show it once as skipped, but do not retain its previous text.
PATCH instead edits existing paths only, checks combined serialized text size and
rolls back all edits on unknown paths. Model reads still require separate resource grants.
A draft from a chat updates a skill of the same name through PATCH, never
through the ZIP path, so files and bindings stay. It sends the `revision` of the
list that matched the name: a skill renamed or edited meanwhile is `skill.stale`.

Both writes advance `updatedAt` to `max(Date.now(), revision + 1)` in the transaction.
`SkillEditor` freezes the initial detail and its revision together: never submit an
old draft with a newer revision from a background refetch. Export reads the saved
package, so disable it while the draft is dirty or saving.

`saveSkill(input, actor, resources = [], target?)` writes the skill, `{path, text}` rows
and optional binding in one SQLite `immediate` transaction. `0015` enforces unique
names per owner and owner-scoped `assistant_skills` FKs. Deleting an assistant
removes only its bindings. `0016` keys `skill_resources` by `(owner_id, skill_id, path)`, cascading
from `skills(owner_id, id)`. Body edits preserve resources. Exclude these tables
from legacy PostgreSQL import.

**Web search and shared APIs**

- DB: `searchProviderSettings` (`src/server/db/schema/search-provider.ts`) —
  `userId` FK cascade, `provider` text enum (`tavily`/`exa`/`firecrawl`/`brave`),
  `encryptedApiKey` + `apiKeyLastFour`, nullable `baseUrl`, `position`
  integer; unique `(userId, provider)`, index `(userId, position)`. No
  `visibility` — private-only by design. Exception: demo guests without browser search settings resolve the operator's credentials (see [Demo Mode](./demo-mode.md)).
- Service (`src/server/services/search-provider.service.ts`):
  `listSearchProviderSettings(actor)` (position-ordered),
  `upsertSearchProviderSetting(input, actor)` (create requires `apiKey`;
  omitted key on update preserves the stored one),
  `deleteSearchProviderSetting(provider, actor)` (compacts positions),
  `reorderSearchProviders(providers, actor)` (permutation-validated),
  `resolveSearchProviderCredentials(actor)` → `SearchProviderCredential[]`
  (decrypts at execution time; the only function returning usable keys).
- Routes: `GET /api/search-providers`,
  `PUT/DELETE /api/search-providers/[provider]`,
  `PATCH /api/search-providers/order`. Response DTOs carry
  `apiKeyLastFour`, never the key.
- Tool: `createSearchWebTool(credentials)` (`src/server/ai/search/tool.ts`)
  builds `searchWeb` with input `{ query: string }`; credentials are
  resolved **once per request** in the route, not per tool call.
- Fallback: one generic `runChain(entries, input)`
  (`src/server/ai/search/chain.ts`; entries `{ provider, call }`, all-fail
  throws `ChainError` with the attempted list) — used for both search and
  fetch.
- History replay: `replayModelMessages(messages)`
  (`src/lib/ai/model-messages.ts`) — both streaming routes MUST use it
  instead of bare `convertToModelMessages` (see Contracts).
- Instructions: `buildChatInstructions({ systemPrompt, searchEnabled,
  historySummary?, memories?, historyTools?, knowledgeTools?, writable?,
  loadedSkill?, skillCatalog?, skillResources?, extensionText?, extensionGuidance?,
  extensionTools?, mcpServices?, mcpReadOnly?, mcpLimited?, timeZone?, now? })`
  (`src/server/ai/instructions.ts`) — the single
  assembly point for both streaming routes (see Contracts).
- Builtin: `withBuiltinWebSearch(format, base?)`
  (`src/server/ai/builtin-search.ts`) returns a `fetch` that injects the
  provider format's builtin-search marker into POST bodies (see Contracts);
  wired via `createChatModelHandle(pair, actor, { builtinSearch: true })`,
  which delegates provider construction to `createLanguageModel`
  (`src/server/ai/provider-factory.ts`).
- Schemas (`src/lib/schemas/search-provider.ts`): `searchModeSchema` =
  `z.enum(["off", "builtin", "tool"])`, `searchWebToolInputSchema`,
  `searchWebToolOutputSchema` (union: success `{ provider, query, results }`
  | `{ error: "search_failed", attemptedProviders }`).

### 3. Contracts

- **`searchMode` absent = `off`** — old clients keep working. `tool`
  registers `tools: { searchWeb, fetchPage? }` (`fetchPage` only when a
  fetch-capable provider is configured — the model cannot call what is not
  registered) plus `toolTurnStepSettings(() => extended)`
  (`src/lib/ai/search/tool.ts`). `stopWhen` and `prepareStep` share a limit
  of 5 steps, or 10 while extension tools are registered. `prepareStep`
  forces an answer on the final allowed step, so a
  model that spends every step searching still ends the turn with a text
  answer instead of dangling on tool results. The forced step does three
  things (all required — `toolChoice: "none"` alone makes weak models leak
  their native Hermes-style `<tool_call>` markup as plain text, observed on
  sensenova-6.8-flash-lite): `toolChoice: "none"`, `activeTools: []`
  (definitions removed), and an `instructions` override appending
  `FORCED_STEP_DIRECTIVE` ("answer now, do not call tools or emit tool-call
  markup"). Without configured providers, omit web tools and log no secrets.
  `builtin` attaches the fetch wrapper; `off` attaches neither web mechanism.
  [Memory and document retrieval](./assistant-memory.md) are independent of web mode.
  `planChatTools` shares the step budget across registered functions; use
  `toolsEnabled()` / `onToolsChanged` for live and persisted markup stripping,
  including after a compatibility fallback. Regenerate inherits the composer's
  current web mode; old versions keep their own persisted parts.

#### Skill ZIP import and export

`src/server/files/skill-archive.ts` parses in memory only. Never extract to disk,
store in `files`, run code or install dependencies. String limits use UTF-16 units.

- **Bounds**: the route caps `Content-Length` and streamed bytes at 2 MiB before
  buffering. Count all entries, including directories and skipped files: 128 max,
  4 MiB total declared inflation. Keep `yauzl` stream size checks and verify
  CRC-32 per entry. `yauzl` stops at the declared count; reject central directory
  byte-length mismatches (except ZIP64 `0xffffffff`) so readers agree.
- **Paths**: raw UTF-8, flag optional, ≤512. Reject conflicting Unicode names,
  absolute paths, backslashes, empty/`.`/`..` or drive-prefixed segments,
  controls (including bidi), links, special or encrypted entries, nonempty
  directory records, NFC duplicates and file/directory conflicts.
- **Preview**: exactly one `SKILL.md` (`entry`) at root or in a single visible
  wrapper other than `scripts/`. Only top-level `__MACOSX/` is exempt from layout
  checks; mark it `hidden` with original paths. Otherwise use skill-relative paths:
  dot-prefixed segments → `hidden`, root `scripts/` → `script`, other files →
  `resource` or `nonText` regardless of extension.
- **Text**: UTF-8, strip BOM. Cap `SKILL.md` plus accepted resources at 500,000,
  including leading `---` YAML (≤8,192). Use `resolveKnownTags: false`, reject
  errors and warnings, and `doc.get` only `name` and `description`. Never expand
  aliases or honor `allowed-tools`.
- **Shared `skillFieldsSchema`**: trim name (1–100, no CR/LF) and description
  (1–1,024); preserve nonblank Markdown (≤100,000). Reject NUL and unpaired
  surrogates everywhere. All text, including pasted bodies, permits only TAB,
  CR and LF among control characters. Validate on write, not during export.

#### Skill loading

- **Composer**: inserting `/` or `、` at offset zero with the caret at 1 opens
  the menu; pasting a complete command does not. Filter owned skills by name,
  enabled first. A miss hides the list without ending the query. During IME
  composition keep filtering from the draft and accepting taps. Ignore only
  preedit whitespace (`/fan yi` → `/翻译`). Reject composition starting across
  the trigger or in the body. During composition derive the query end from
  the original tail length and check the tail text is unchanged, not the
  caret position: Rime can keep it at 1 throughout `/fj yi`. Replacing the
  trigger or adding another trigger still ends the query. Use `isImeKey` per
  keystroke, not a flag: tapping a match can clear the draft without a
  `compositionend`, and the next ordinary Enter must still work.
  Strip only the query before acting; Escape preserves it. Enter never sends
  while open (including pending or disabled matches) or on key repeat. `/new`
  follows sidebar temporary cleanup and focuses the new draft; `/compact`
  keeps confirmation. Both work without skills. Tools switches control
  automatic use only. With no text or files, an explicit choice sends `/name`
  on submit; a fresh Backspace on an empty textarea removes the choice.
- **Selection**: hash the request's optional top-level `skillId`. Clear only
  the submitted choice on `data-topic` (send) or a successful response stream
  (edit/regenerate). Keep it if rejected or unconfirmed. Reconnect uses the
  admitted generation.
- **Versions**: admission writes the effective explicit ID to `chat_messages.skill_id`
  (nullable text, migration `0019`) on each new user/edit and assistant row.
  Never copy automatic calls, expose the ID in message parts or UI metadata,
  or infer it from text. Text regeneration uses the request choice first,
  otherwise the clicked version's ID from `resolveRegenerateTarget`. New sends,
  edits and image turns do not inherit. Legacy rows default to automatic;
  exclude the column from PostgreSQL import. No FK: deleting the original skill
  must yield `skill.unavailable` on reuse, not silently select automatic mode.
- **Access**: explicit `skillId` requires ownership at admission and each read
  by original ID, never a binding. Omit the catalog. Otherwise freeze enabled
  `skillIds`, intersect with current bindings for the catalog (names and
  descriptions only), and recheck ownership and binding on each read. Neither
  mode freezes text or authorizes actions or [memory writes](./assistant-memory.md).
- **Built-in skill**: `SKILL_CREATOR` (`src/lib/schemas/skill.ts`) has a fixed ID
  and no row; its text is `src/server/ai/skill-creator.ts`. `use-slash-menu.tsx`
  adds it after the owned skills once their list has loaded: alone, Enter could
  confirm it in place of a skill still loading. No API lists it, so it has no
  switch and costs ordinary turns nothing. Admission and `skillExtensions` skip
  the row lookup for this ID only; bindings still require an owned skill. A
  follow-up turn sees the draft in the history but not the text, which is why it
  asks for a complete draft at once and, when it has to ask first, for the user
  to select it again. See [Artifact Preview](../frontend/artifact-preview.md)
  "Skill blocks" for saving.
- **Grants** (`src/server/ai/skill-tools.ts`): load the latest body with
  `resources?: string[]` (paths, not contents). Explicit selection supplies both
  in `<skill-reference>` JSON before step one, without `loadSkill`. Automatic
  `loadSkill({name})` stages grants in `pending` only after `budget.spend(model)`
  succeeds. `commitLoads()` grants access **next step** to block parallel guesses.
- **Reads**: register `readSkillResource({name, path})` only for a catalog or
  selection with resources. Require the exact turn-local name (stable across
  renames) and listed path. Use `readSelectedSkillResource(id, path, actor)`
  only for the explicitly selected ID; automatic reads use
  `readBoundSkillResource(assistantId, id, path, actor)`. Both read SQLite,
  never the filesystem. Grants expire with the turn.
- **Cards**: inputs are `{}`. `tool-loadSkill` shows status and name at load time;
  `tool-readSkillResource` adds only the approved path. Exclude private cards
  from replay, compression, sharing and export, not ordinary answer text.
- **Fallback**: on unsupported-tools 400/422 before the first stream opens,
  retain the explicit name and body only. Drop catalog, manifest, skill tools
  and read guidance. Never claim to have read unavailable files.

#### Shared tool loop

- **Initial budget**: `planChatTools` reserves the extra instruction length and
  non-deferred definitions together. If they do not fit, drop MCP search, aliases
  and service descriptions first, then retry with Skills against the same base
  instructions. Never let an optional directory crowd out an explicit skill.
- **Discovery** (`src/server/ai/tool-budget.ts`): `reserveDefinition(name,
  definition, match)` atomically charges the definition once per turn and the
  match on every return. A failed reservation or `spend` consumes nothing and
  does not force an answer. Stop at the first unaffordable match; earlier hits
  remain callable next step. A `budget` result can be followed by a narrower query.
- **Settlement**: `prepare(messages)` replaces provisional result charges with
  the actual step cost. Force an early answer on overflow before trimming or a
  settled balance `<= STATUS_CHARS` (1,024). Never drop signed thinking, arguments
  or call/result pairs. On overflow, replace only large result values
  (`JSON.stringify(output.value).length > 256`); keep short receipts intact,
  including `unknown` and its no-retry guidance.
- **Step-local receipts**: ai@7 calls `toModelOutput` once per final extension
  result before the next `prepareStep`. Record only `{ status, reason? }` from
  `output.model` by SDK `toolCallId`. When omitting a large result, retain these
  fields plus `truncated: true`; use `status: "budget"` only without a receipt.
  Clear receipts after every settlement: providers may reuse IDs next step.
- **Executor failures**: extension executors must convert **all exceptions**,
  including SQLite reads, to safe structured results. Throwing bypasses
  `toModelOutput` and sends exception text to the model. Keep SDK input
  validation feedback for correction. An MCP `isError` response is bounded
  business feedback, not an exception; see [MCP results](./mcp-client.md#business-results-and-private-cards).
- **Server tool errors**: keep `redactToolErrors: false` in server `turnStream`
  (no `onEnd`). Routing recoverable tool errors through `failure.describe`
  would mark the whole generation failed. `projectMemoryStream` allowlists
  private card fields; never log raw diagnostics or include them in cards.
- **Claude caching**: SDK `prepareStep` messages carry forward. Move the
  message-level `providerOptions.anthropic.cacheControl` breakpoint to the
  last message on every request, preserving other options and part-level
  thinking signatures. Appending marks exhausts Anthropic's four-breakpoint
  limit and causes the newest marks to be ignored.
- **Leaked tool-call markup is stripped** (`src/server/ai/search/markup-sanitizer.ts`):
  `stripToolCallMarkup(text)` removes complete/unterminated `<tool_call>`
  blocks and stray `<function=…>`/`<parameter=…>` fragments. It runs live via
  `experimental_transform: stripToolCallMarkupTransform()` on tool-mode turns
  (holdback buffer for chunk-split tags; clean text passes unbuffered), and
  again at onEnd via `stripMarkupFromTextParts` as a persistence safety net,
  dropping text parts that sanitize to whitespace. Accepted trade-off:
  legitimately quoted `<tool_call>` markup in an answer is also stripped in
  tool-mode turns. Non-tool turns are untouched.

#### Web search

- **Fallback semantics**: providers tried in `position` order; first
  error-free response wins; **an empty result set is a valid answer and does
  NOT trigger fallback**; only network/HTTP/timeout/malformed errors advance
  the chain. Total failure returns the `search_failed` output as a normal
  tool result (never thrown) so the model can answer gracefully.
- **Provider adapters** (`src/server/ai/search/providers.ts`). Search:
  Tavily POST `/search` Bearer; Exa POST `/search` `x-api-key` (500-char
  text); Firecrawl POST `/v2/search` Bearer; Brave (R10) GET-only
  `/res/v1/llm/context` `X-Subscription-Token` with `count=5`,
  `maximum_number_of_urls=5`, `maximum_number_of_tokens=4096` →
  `grounding.generic[].{url,title,snippets[]}`, each result's `snippet` is
  its extracted chunks joined (query-driven; tier-gated → access errors
  advance the chain like any failure). Fetch (R11): Tavily POST `/extract`
  `{ urls: [url] }` → `results[].raw_content` (`failed_results[]` counts as
  failure); Exa POST `/contents` `{ urls: [url], text: { maxCharacters } }`
  → `results[].text`; Firecrawl POST `/v2/scrape` `{ url, formats:
  ["markdown"] }` → `data.markdown` (`success: false` = failure); Brave has
  no URL-fetch endpoint and is excluded from the fetch chain. All: 10s
  `AbortSignal.timeout`, zod-parsed responses, error strings carry provider
  + status only (upstream bodies can echo secrets).
- **Fetch normalization**: `FetchResult = { url, title?, content,
  truncated }`; content capped at `FETCH_CONTENT_LIMIT = 8000` chars with
  `truncated: true` when cut. The fetch `runChain` call filters the user's
  chain to
  fetch-capable providers in position order (same win/fallback semantics as
  search); total failure returns `{ error: "fetch_failed",
  attemptedProviders }` as a normal tool output. No self-built generic
  scraping fallback (product decision).
- **`replayModelMessages` is load-bearing** (`ignoreIncompleteToolCalls:
  true`): interrupted streams persist incomplete tool parts by design
  (retained-versions contract), and converting such a part yields a
  tool-call with no matching tool result — strict vendors then 400 every
  follow-up turn, permanently wedging the topic. Never call bare
  `convertToModelMessages` in a streaming route. Step order on replay depends
  on the persisted `step-start` parts (see
  [Chat Generation Lifecycle](./chat-generation-lifecycle.md) "Current state,
  persistence and cancellation").
- **Source numbering + citation instruction** (R14): `buildSearchTools`
  owns a per-request counter shared by both tools via
  `createSourceNumbering().inOrder()`, ordering `num` assignment by
  call-invocation order while keeping concurrent tool calls parallel
  (failed or aborted calls release their slot without consuming numbers);
  every served `searchWeb` result and the `fetchPage` page is stamped with
  `num` (from 1, unique within the turn; error outputs carry no nums). `num`
  is OPTIONAL in the output zod schemas — pre-R14 rows parse and simply
  yield no citations. `collectCitationSources` sorts collected sources
  ascending by `num`, and `SearchToolCall` shows `result.num` in each
  result item's circular badge (falling back to the host initial for
  pre-R14 rows without `num`).
- **Result dates are passed through, never synthesized** (`publishedDate`
  on `SearchWebResult`, OPTIONAL like `num` so older rows still parse):
  exa reports ISO `publishedDate`, tavily reports `published_date` on the
  news topic only, firecrawl and brave have no date field and omit.
  Null/garbage values degrade to omitted instead of failing the parse; the
  tool description tells the model to weigh source recency for
  time-sensitive questions; the tool card shows the date next to the host.
  No provider-side freshness filtering — the model reasons over the dates.
- **`instructions` come from `buildChatInstructions` only**
  (`src/server/ai/instructions.ts`). Both streaming routes call it —
  never assemble `instructions` inline in a route, or the sections drift.
  Order: the assistant's system prompt → the current date (always) →
  history summary → saved preferences → history, document and write guidance →
  skills → MCP service or read-only guidance → extension guidance →
  (web functions registered only) `SEARCH_QUERY_GUIDANCE` → `CITATION_DIRECTIVE`.
  The date is always injected so time-sensitive reasoning ("latest") is
  anchored to today in every mode; it renders in the request's IANA
  `timeZone` (the `timeZone` field on `chatRequestSchema` /
  `regenerateMessageRequestSchema`), falling back to the server's zone when
  absent or invalid — without it a model whose training cutoff predates
  today dates its own search query and serves last year's answer.
  `SEARCH_QUERY_GUIDANCE` forbids hardcoding a year in a query unless the
  user named it; `CITATION_DIRECTIVE` requires inline `[n]` citations using
  each result's `num`. The forced-step override appends (never replaces),
  so both directives survive onto the answer step. The assistant's `[n]`
  markers are model-generated best-effort — weak models may skip citing;
  that is valid output.
- **Builtin injection is per provider format**: the wrapper picks one
  `FORMAT_INJECTION` entry by the config's `api_format` (see
  [Provider Configs](./provider-configs.md)), matches on the lowercased request
  URL, and rewrites the JSON body:

  | format | URL match | injected |
  |---|---|---|
  | `openai-compatible` | `/chat/completions` | `web_search_options: {}` |
  | `claude` | ends with `/messages` (so `/messages/count_tokens` is excluded) | `tools` **appended** with `{ type: "web_search_20250305", name: "web_search", max_uses: 5 }` |
  | `google` | contains `generatecontent` | `tools` **appended** with `{ googleSearch: {} }` |

  `web_search_options` cannot travel through `providerOptions` —
  `@ai-sdk/openai-compatible` parses options through a zod schema that strips
  unknown keys. The fetch wrapper rewrites the request body instead, passing
  through untouched on any mismatch/parse failure. `claude` and `google` append
  to `tools` rather than replacing it, so caller-registered function tools
  survive; a caller with neither field gets a `tools` array created.

  **Google's match must be case-insensitive**: the SDK streams, so the URL is
  `:streamGenerateContent`, and a case-sensitive `:generateContent` check
  silently never fires.

  Vendors ignoring the injected field degrade to a normal completion
  (best-effort by design).

  Considered and rejected: `anthropic.tools.webSearch_20250305()` and
  `google.tools.googleSearch()` are provider-executed tool factories and would
  be the AI-SDK-native route, but they must be registered on `streamText`'s
  `tools`, dragging both streaming routes and the tool-part persistence /
  rendering contract in — and leaving openai-compatible on a different
  mechanism than the other two.
- **Part rendering**: `tool-searchWeb` / `tool-fetchPage` parts persist in
  `parts` JSON via the state-discriminated union in
  `chatStoredPartSchema`. `MessageItem` renders parts interleaved in part
  order (adjacent reasoning parts still group into one block; `step-start`
  skipped). `SearchToolCall` / `FetchToolCall` take a `streaming` prop: an
  incomplete part renders as running ONLY while the message is live;
  persisted incomplete parts render collapsed as "Search/Read interrupted"
  — without the hint they spin forever on history reload. `FetchToolCall`
  header: "Read page" + title/domain + provider badge; body shows a
  truncated content preview, never the full text.
- **Tool-block header interaction** (R13): the whole row toggles expansion.
  The chevron follows the full label, including the query or page title and
  provider, even when truncated. `FetchToolCall` uses an `absolute inset-0`
  toggle under a `pointer-events-none` row; only the title re-enables pointer
  events (never nest buttons). The title, Streamdown's `linkSafety.renderModal`, and
  `SearchToolCall`'s result links all open `ExternalLinkDialog` (composed on
  the standard `AlertDialog` surface — `bg-popover`, `ring-1
  ring-foreground/10`, `AlertDialogHeader`/`AlertDialogFooter`/`Button` —
  with X close top-right, mono URL box over `bg-muted` scrolling past 100
  chars, Copy link via `copyTextToClipboard`, Open link via `window.open(...,
  "_blank", "noreferrer")`, and `max-w-[calc(100%-2rem)] sm:max-w-md` mobile
  width safety). Search result links keep their `<a>` semantics for preview
  and copy-link while `onClick` prevents direct navigation so confirmation is
  enforced consistently everywhere.
- **Trailing thinking indicator**: while the tail message streams, the
  Thinking shimmer shows when there are no content blocks yet OR the last
  block is a *finished* tool call (the model is composing the next step). A
  running tool shows a shimmer on its own label instead. The trailing shimmer
  hides when reasoning/text starts or the stream ends (R8).
- **Per-step reasoning durations**: multi-step tool turns produce one
  reasoning phase per step; each phase collapses to "Thought" with its own
  duration as soon as that phase ends. See chat-message-metadata.md for the
  `reasoningDurations` early-emit/persistence contract (R6).

### 4. Validation & Error Matrix

| Skill import or read condition | Result |
| --- | --- |
| No session / guest / invalid mode or query fields / foreign assistant | 401 / 403 / 400 / 404 |
| Wrong media type, missing body, malformed ZIP, unsafe path, CRC or stream size mismatch | 400 `skill.invalidArchive` (including a forged low size) |
| Raw filename not UTF-8 | 400 `skill.invalidFilename` |
| Missing, misplaced or multiple `SKILL.md` files, invalid front matter or fields | 400 `skill.invalidEntry` |
| Invalid UTF-8 or disallowed controls in `SKILL.md` / ordinary resource | 400 `skill.invalidText` / skip as `nonText` |
| Upload, entry count, total inflation or total text above limit | 413 `skill.packageLimit` |
| Duplicate owner/name on create, confirm or rename / failed binding insert | 409 `skill.duplicate` / 500 `unexpected`; roll back all writes |
| Stale update target or mismatched PATCH revision / unknown resource path | 409 `skill.stale` / 404 `skill.notFound`; no partial writes |
| Invalid pasted body on create or PATCH / missing PATCH revision or no edits | 400; never silently strip content |
| Explicit skill on guest, temporary or image turn / foreign or deleted selection | 403 `skill.unsupported` / 404 `skill.unavailable` |
| Automatic catalog plus definitions do not fit | Omit catalog, `loadSkill` and `readSkillResource`; retain ordinary chat limits |
| Oversized explicit selection / automatic load or resource result | `generation.extensionTooLarge` without substitution / `budget` without text |
| Unloaded, unlisted, cross-skill or revoked resource | Model `unavailable`, card `not-executed` without a path |
| Skill executor exception | Model and card `failed`, never the diagnostic |

- `PUT` create without `apiKey` → `VALIDATION_FAILED`; update omitting
  `apiKey` → stored key preserved.
- Reorder body not a permutation of the user's configured providers →
  `VALIDATION_FAILED`.
- Cross-user read/write of a setting → `NOT_FOUND` (ownership filter in
  WHERE, no existence oracle).
- All providers fail → tool output `{ error: "search_failed",
  attemptedProviders }`, assistant still answers; UI shows the error state.
- Tool mode with zero configured providers → turn runs without web tools;
  composer disables "Search tool" with a `/settings/search` link.

### 5. Good / Base / Bad Cases

- Good: a greeting reads no bodies. Base: a bound skill edited after admission
  loads its latest text. Bad: resolving a deleted skill by its replacement's name.
- With `weekly/SKILL.md`, import `references/scripts/usage.md`, skip `scripts/run`,
  and reject a bad CRC even under `__MACOSX/`.

- Good: new search provider → add enum value on `search_provider_settings.provider` + adapter + `provider-meta`
  entry + fixtures/tests; chain, service, UI pick it up generically.
- Base: legacy message rows have no tool parts; unknown/malformed persisted
  parts are dropped per-item on load (`uiPartsFromJson`), never failing the
  message.
- Bad: forcing a search per turn (search is model-decided function calling);
  throwing on total failure (exposes error text to the model); falling
  back on empty results (a valid "nothing found" answer).

### 6. Tests Required

- `skill-archive.test.ts`: both layouts, Finder, unflagged UTF-8, collisions,
  invalid YAML, links, CRC, entry counts and limits.
- `skill.service.integration.test.ts`: isolation, confirm reparses, paths match
  preview, failed binding rolls back all three tables. Check stale update rejection,
  replacement rollback, preserved multi-assistant grants and export/reparse after edits.
  `memory-migration.test.ts`
  and `import-postgres.test.ts`: preserve bindings, skip legacy resource import.
- `Composer` and `ChatView`: typed vs pasted triggers, pending results during
  IME composition, preedit spaces, tap without `compositionend` followed by
  Enter, keyboard confirmation, typo correction and undo, held Enter,
  draft preservation and independence of automatic switches from the one-turn choice.
- `skill-tools.integration.test.ts`: skill-only regeneration from either role,
  per-version override, deletion, no inheritance on edit or follow-up, disable during
  queue or resource read (only automatic access is revoked), foreign IDs,
  grant timing, parallel guesses, rename, deletion, same-name replacement,
  smaller read after `budget`, fallback,
  explicit memory limits and no private cards in replay, compression or shares.
- `SkillsScreen`, `ExtensionsScreen` and `ChatView`: both locales, invalid file replaces valid preview,
  confirm only the previewed file and chosen binding; under `/settings/extensions?tab=skills`,
  row click opens `SkillEditor` directly and lazily loads body and attached text files;
  keep one dialog mounted across loading, retry and success. Drafts survive file switching,
  canceled discard and canceled deletion. Update preview hides binding controls and marks
  only paths absent from the incoming ZIP as removed, not files already listed as skipped;
  acceptance, rejection and a newer selection while pending.

- Service: CRUD/reorder/isolation integration tests; raw key never in any
  HTTP response.
- Adapters: fixture-response parsing per provider (including `publishedDate`
  passthrough for tavily/exa and null-date omission); non-2xx/timeout throws;
  error strings exclude upstream bodies.
- Chain: fallback order, empty-results-not-fallback, all-fail error carries
  attemptedProviders.
- `tool-budget.test.ts` and `extension-tools.integration.test.ts`: invoke an
  earlier match after partial discovery, retry smaller results after a failed
  reservation, and force an answer on actual overflow or at the status reserve.
  Verify receipt retention and isolation across reused IDs, invalid input can
  be corrected without failing the turn, raw exceptions stay private, and
  Claude requests beyond step four each contain one
  final `cache_control` and preserve signed thinking.
- `model-messages.test.ts`: incomplete tool parts dropped on replay;
  `output-available` parts replay with results.
- `instructions.test.ts`: date formatting honors an IANA zone and falls back
  for an unknown zone; section composition/order with and without a system
  prompt and with/without search enabled.
- `chat-model.test.ts`: fetch wrapper attached only when
  `builtinSearch: true`.
- `provider-factory.test.ts`: fetch wrapper attached per format only when
  `builtinSearch: true`; each format builds the corresponding SDK provider.
- `builtin-search.test.ts`: per-format payload shape; `tools` append preserves
  caller-registered tools; google covers both `:generateContent` and
  `:streamGenerateContent`; cross-format and non-object bodies pass through.
- `SearchToolCall` tests: running calls expand; persisted incomplete
  calls render collapsed as interrupted; result
  `publishedDate` renders next to the host and unparseable values hide; clicking
  a search result link opens `ExternalLinkDialog` instead of navigating directly.

### 7. Wrong vs Correct

#### Wrong

Clear the skill on submit or clear the current selection unconditionally on acknowledgement.

```ts
// A parallel read could succeed before the model has seen the manifest.
grants.set(entry.name, grant); // inside loadSkill.execute
```

```ts
// Bare conversion in a streaming route — interrupted topics wedge on the
// next turn (tool-call with no tool result → vendor 400).
const modelMessages = await convertToModelMessages(originalMessages);
```

```ts
// Throwing bypasses the executor's structured failure result and sends
// the exception message to the model.
throw new ChainError(attempted);
```

#### Correct

On acknowledgement, use `setSkill(current => current === submitted ? null : current)`.

```ts
// Stage only an affordable load. Publish pending grants at the next step.
if (!budget.spend(model)) return { name: skill.name, ...limited };
if (skill.resources) pending.set(entry.name, { id: entry.id, name: skill.name, paths: skill.resources });
```

```ts
const modelMessages = await replayModelMessages(originalMessages);
```

```ts
// Normal tool output; the model reacts gracefully.
return { error: "search_failed", attemptedProviders };
```
