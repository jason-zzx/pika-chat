# Chat Search Tools Contract

> Cross-layer contract for web search: user-level search provider settings,
> the `searchWeb` function-calling tool with provider fallback, the composer
> `searchMode` (off / builtin / tool), builtin search via fetch injection, and
> tool-call part persistence/rendering. Landed with `09-07-web-search-tools`.

## Scenario: touching search tools, search provider settings, or tool-call parts

### 1. Scope / Trigger

Any change to assistant skills, search provider configuration, the `searchWeb` tool, the
`searchMode` request field, builtin search injection, or `tool-searchWeb`
message parts. These cross schema → service → routes → streamText → persisted
parts → UI — change them together.

### 2. Signatures

- Member-only skills: `GET/POST /api/skills` (list summaries / create with
  `{name, description, body, assistantId?}`), `GET/PATCH/DELETE /api/skills/[id]`
  (detail / partial edit / delete). Only detail returns the Markdown body.
  `GET /api/assistants/[id]/skills` adds `enabled` to each summary;
  `PATCH` takes `{skillId, enabled}`. Migration `0015` makes `skills` names
  unique per owner and scopes both `assistant_skills` foreign keys by owner.
  Deleting an assistant removes its bindings, not the skills.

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
  (`src/server/ai/model-messages.ts`) — both streaming routes MUST use it
  instead of bare `convertToModelMessages` (see Contracts).
- Instructions: `buildChatInstructions({ systemPrompt, searchEnabled,
  historySummary?, memories?, historyTools?, knowledgeTools?, writable?, timeZone?, now? })` (`src/server/ai/instructions.ts`) — the single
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
- **Skill selection**: send, edit and regenerate hash the current menu's
  optional top-level `skillId`, never a previous message's choice. Clear only
  the submitted choice on `data-topic` (send) or a successful response stream
  (edit/regenerate). Keep it on rejection or uncertain acceptance. Reconnect
  follows the existing generation without consulting the menu.
- **Skill access**: admission freezes enabled IDs, not text. Intersect with
  current bindings for the automatic catalog (names and descriptions only).
  Resolve `loadSkill({name})` to that catalog's ID; recheck owner and binding
  when reading the latest body. Explicit selection loads it before step one
  as untrusted reference data, retained on compatibility fallback. Project only
  name/status into private `tool-loadSkill` cards. Neither path grants actions.
- **Extension budget** (`src/server/ai/tool-budget.ts`): `reserveDefinition`
  charges each accepted name once. A failed reservation or `spend` returns
  `false` without consuming the balance or forcing an answer. Stop discovery
  at the first unaffordable match; earlier matches remain callable next step.
  A `budget` result can be followed by a narrower query. `prepare(messages)`
  replaces provisional result charges with the actual step cost. Force an
  early answer only if that step exceeded the allowance before trimming or
  the settled balance is `<= STATUS_CHARS`. Replace oversized results only;
  never drop signed thinking, arguments, call/result pairs or short receipts.
- **Executor failures**: executors must not throw to the SDK. Convert remote
  failures to safe structured results inside the executor. A thrown error
  bypasses `toModelOutput` and the SDK sends its text to the model. Keep
  SDK input validation feedback available for correction.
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

- Duplicate skill name → 409 `skill.duplicate`. Explicit skill on guest,
  temporary or image turn → 403 `skill.unsupported`; unbound → `skill.unavailable`.
- Initial catalog plus definitions do not fit → omit both and keep ordinary
  chat limits. Oversized automatic read → `budget`; oversized explicit text
  → `generation.extensionTooLarge`, never substitute another skill.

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

- Good: new search provider → add enum value on `search_provider_settings.provider` + adapter + `provider-meta`
  entry + fixtures/tests; chain, service, UI pick it up generically.
- Base: legacy message rows have no tool parts; unknown/malformed persisted
  parts are dropped per-item on load (`uiPartsFromJson`), never failing the
  message.
- Bad: forcing a search per turn (search is model-decided function calling);
  throwing on total failure (exposes error text to the model); falling
  back on empty results (a valid "nothing found" answer).

### 6. Tests Required

- `skill.service.integration.test.ts`, `skill-tools.integration.test.ts`: owner
  isolation, grant changes, budget fallback, explicit memory restrictions and
  private card exclusion from replay/share. `ChatView` tests: acceptance,
  rejection and a newer choice made while the previous request is pending.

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
  Verify invalid input can be corrected without failing the turn, remote error
  text stays private, and Claude requests beyond step four each contain one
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
const modelMessages = await replayModelMessages(originalMessages);
```

```ts
// Normal tool output; the model reacts gracefully.
return { error: "search_failed", attemptedProviders };
```
