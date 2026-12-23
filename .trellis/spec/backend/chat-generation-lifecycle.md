# Server-Managed Chat Generation

## 1. Scope / Trigger

Applies to send, regenerate, edit-and-regenerate, image turns, stream resume,
stop/delete, and process startup/shutdown. The server owns admission, versions and terminal writes. For site inference,
HTTP responses are subscribers. For [Demo Mode](./demo-mode.md) browser work,
only the initiating POST receives `data-browser` events; observers never do. One application instance, embedded SQLite
(`better-sqlite3`), no Redis or separate worker. Different topics run
independently; no global/actor cap.

Primary owners:
- `services/generation.service.ts`: admission, receipts, durable transitions.
- `ai/generation-runner.ts`: scheduling, subscriptions, checkpoints, finalization.
- `ai/generation-stream.ts`: one authoritative `applyChunk` accumulator and
  current-state prefix encoding (not a historical chunk log).
- `ai/generation-registry.ts`: process-wide live entries/subscribers.
- `ai/generation-turn.ts`, `ai/image/turn.ts`: model execution and side effects.
- `src/app/api/chat/_lib/`: preflight and HTTP response (authorization on connect).

## 2. Signatures

| Boundary | Contract |
|---|---|
| `POST /api/chat` | Existing body + optional UUIDv7 `requestId`; 200 UIMessage SSE, `data-topic`, `x-pika-generation-id` |
| `POST /api/topics/[id]/messages/[messageId]/regenerate` | Existing body/edit + optional `requestId`; 200 SSE, no `data-topic`; `x-pika-stream-id` and `x-pika-generation-id` identify the generation |
| `GET /api/chat/generations?active=true` | `{ generations: GenerationSummary[] }`, current account only; optional `pendingApprovalIds: string[]` for live waits, no message body |
| `GET /api/chat/generations?requestId=...` | `{ generation: GenerationSummary }`; mutually exclusive query mode |
| `GET /api/chat/generations/[id]` | `{ generation: GenerationSummary }` of one own turn in any state, live approvals included; otherwise 404. For native shells that follow a turn without a page |
| `GET /api/chat/generations/[id]/stream` | Active: current-state prefix (leads with `start`, never `data-topic`) + live chunks. Terminal: 204, refetch history. Deleted target: 410 |
| `POST /api/chat/stop` | Existing `{ streamId }`; value is the durable generation ID, not an HTTP connection |
| `subscribeToGeneration(entry, { reconnect? }): ReadableStream<ChatChunk>` | Current-state prefix + live chunks; a send's POST prefix starts with `data-topic`, a `reconnect` prefix omits it; stream/reader cancellation detaches only this subscriber |
| `startGenerationRunner(): Promise<void>` | Shared boot/recovery, then queued work; normal admission dispatches immediately |
| `stopGenerationRunner(): Promise<void>` | Explicit runner stop used by tests; shared promise, abort and await live/starting work within one deadline. Not wired to process signals |
| `admitTurn(input, prepare, actor, { clock? })` | Sole exported admission entry; receipt/window check then authorized preparation and private transactional acceptance |

`GenerationSummary` lives in `src/lib/schemas/generation.ts` and includes ID,
nullable topic/assistant/message associations, kind/status, target-deleted flag,
error, and timestamps. Routes use `requireActor`/`requireParam`; all task reads
filter `userId`.

DB: baseline migration `0000`, `chat_generations` in
`src/server/db/schema/chat.ts`. Statuses: `queued`, `running`, `stopping`,
`completed`, `stopped`, `failed`, `interrupted`. Unique request receipt per
`(user_id, request_id)` and one active generation per topic (partial unique
index for queued/running/stopping). `chat_messages` gains nullable
`total_tokens`/`finish_reason`; existing outcome enum is unchanged.

## 3. Contracts

### Admission and context

- Look up an existing receipt **before** mutable model/attachment/quota
  preflight. Same input follows the existing task without invoking the model;
  a different input conflicts. Missing IDs retain legacy POST behavior.
  `admitTurn` performs the lock-free receipt/window checks once and passes the
  computed expiry to private `acceptTurn`. Keep the receipt recheck as the
  **first** step of the immediate transaction, for new and existing topics
  alike (before a topic is created and before the guest-busy / topic-busy
  checks): concurrent retries of one request id serialize there and the loser
  returns the winner's task — a guest retry on a new topic must never surface
  as 409 `demo.busy`. It is not redundant preflight. With it and the
  in-transaction active-slot check, the only unique violation `acceptTurn` can
  still hit is a reused client-supplied user message id → 409
  `message.idConflict`; there is no post-catch receipt lookup.
- New UUIDv7 keys are accepted from app-clock now (synchronous
  `Clock = () => Date`, default `systemNow`; tests inject one; the embedded
  database shares the process clock) minus 24h through plus 5min.
  Existing active receipts remain valid regardless of age. Terminal cleanup
  waits until both `finishedAt + 24h` and key expiry have passed; an expired
  key cannot recreate a task after receipt deletion. Target deletion retains
  only a minimal tombstone until expiry.
- "Lock" in this spec means one synchronous `db.transaction(…, { behavior:
  "immediate" })` on the single better-sqlite3 connection; there is no
  `SELECT … FOR UPDATE`. The callback cannot await, so no other query
  interleaves with its check and write. That, plus the partial unique index,
  keeps one active generation per topic, makes the queued-to-running claim
  exclusive, and orders delete against finalize. See
  [Database Guidelines](./database-guidelines.md).
- Preflight has no business writes. Admission locks the topic, checks the
  prepared history/summary still matches, and atomically writes the user/edit,
  assistant placeholder and task. Stable message/group IDs exist before SSE.
  Frozen input includes history IDs, prompt, summary, locale and timezone,
  plus the assistant's `temperature` / `topP` / `contextMessageLimit` (omitted
  when the assistant leaves them null). Admission separately freezes
  [memory and knowledge](./assistant-memory.md): `memorySnapshot` (absent =
  disabled, `[]` = enabled with no entries), its `memoryRevision` (missing on
  legacy turns, which cannot learn proactively), and `knowledgeEnabled` (only
  `true` grants retrieval; recheck current documents on each read).
  Freeze [MCP grant IDs](./mcp-client.md#admission-discovery-and-execution)
  (`mcpGrantIds`), not tool names or credentials. This is an upper bound:
  revoked and re-created grants cannot authorize a queued or running turn.
  Background execution must not read request-scoped cookies/translations.
- Assistant sampling settings reach `streamText` as `temperature` / `topP` and
  are not sent when unset. They are not filtered per model: the claude adapter
  drops them itself (with a warning) under thinking, for models that reject
  sampling parameters, and drops `topP` when both are set; openai-compatible
  forwards them raw, so an upstream that rejects them fails through the normal
  provider-error path.
- `prepareSendTurn` / `prepareRegenerateTurn` establish assistant/topic ownership
  for admission. Shared message-service entry points (`appendUserMessage`,
  `appendUserMessageVersion`, `appendAssistantMessage`, `insertAssistantPlaceholder`)
  still authorize independently, including calls supplied with `tx`. They and
  authorized admission reuse `insertUserMessageRow`, `insertUserMessageVersionRow`
  and `insertAssistantRow`; routes must not call those lower-level writers.
  Passing a transaction is not proof of authorization; no `skipAuth` flag.
  Both Drizzle DB and transaction executors support `.transaction()` (a nested
  call uses a savepoint); do not detect the method or add a fallback path.
- `runGenerationTurn` resolves the model once per execution and passes the
  result to `runTextTurn`. Preparation and execution retain separate boundary
  resolutions; this is not a cache or a bypass of model access checks.
- Reasoning effort is validated in preparation, never in the runner:
  `assertReasoningEffort(selected, handle.apiFormat, request.reasoningEffort)`
  runs right after `requireModelForActor` in both `prepareSendTurn` and
  `prepareRegenerateTurn`, so an invalid value is a 400
  `model.effortUnavailable` with no row, no message and no guest quota spent.
  A value passes only if the model has `reasoning` and lists it in
  `reasoningOptions`; for `claude` / `google` it must also be an ai@7
  `reasoning` level (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`,
  `max`). The runner trusts `input.reasoningEffort` and maps it per format:
  `openai-compatible` → `providerOptions.openaiCompatible.reasoningEffort`
  (raw vendor string); `claude` / `google` → streamText's top-level
  `reasoning` (the providers map it to thinking / thinkingConfig). The
  openai-compatible provider option is silently ignored by native formats.
- The text turn's UI streams take **no `originalMessages`**
  (`createUIMessageStream` and `toUIMessageStream`): with them ai@7 uses the id
  of a trailing assistant history message for the `start` chunk instead of
  `generateMessageId()`. A frozen history can end with an assistant (its user
  message was deleted alone), and live state/clients would then render the new
  answer over that older message. The turn uses no `onEnd` / `onFinish`, so
  the option has no other purpose here.
- An edited user message appears once in model context, replacing its prior
  selected version; the assistant placeholder is never context.
- While a topic is active, new generation and manual compression return 409
  `generation.topicBusy`. Version selection stays available (the turn loads its
  frozen history by id and finalization never touches `is_selected`, so even
  the generating group may switch; its finished version then stays
  unselected). Message deletion is refused only for the version being
  generated (`generation.messageGenerating`) and until the live entry reports
  `contextSent` (`generation.contextPending`): the runner sets it right before
  the model call — after auto-compression and attachment resolution, which
  read history rows and their files — so queued turns and turns this process
  does not run stay locked. Title/favorite updates remain available.
  Automatic compression uses the task's frozen prefix, not the manual
  compression entry point that would reject its own active task.

### Current state, persistence and cancellation

- Registry/runner survive separately evaluated Next bundles and dev HMR via
  process-wide state. Conditional queued-to-running claim plus shared in-flight
  claim promises prevents duplicate execution. A failure after the claim
  (version metadata or the status re-read) closes the row and placeholder
  `failed` with the generic message through `persistTerminal`, drops the live
  entry if it was registered, and returns null (the route answers from the
  settled row); otherwise the row stayed `running` and the topic busy until
  restart. The sweep's fire-and-forget `ensureGenerationRunning` catches and
  logs `errorName` only.
- `applyChunk` updates one current message, active part IDs and unfinished
  tool input. `projectMemoryStream` drops private input deltas and projects
  allowlisted fields **before** they reach this accumulator. History and knowledge
  search may retain a validated `query`. [MCP cards](./mcp-client.md#business-results-and-private-cards)
  retain display names and executor-confirmed previews, never model drafts.
  A missing card after a crash is not permission to repeat a call.
  Finalization uses each memory receipt's `proactive` flag to restore
  the correct change card, never repeating a tool call.
  Publish live deltas, not repeated full answers. Capture the
  recovery prefix and attach its subscriber synchronously, with no `await`
  between them. Text/reasoning/tool IDs must match subsequent live chunks.
- [MCP approvals](./mcp-client.md#admission-discovery-and-execution) belong to
  `LiveGeneration.approvals`, not a route-local map or a new DB status. The turn
  stays `running` and occupies its topic. Total duration includes the wait;
  model output time and MCP call timing exclude it. On explicit stop, **before
  abort**, emit `tool-output-available` with `{ status: "not-executed" }` via
  `applyChunk` then `publishChunk` only for waiting cards whose IDs are still in
  `live.approvals`. Abort clears that map and can discard a buffered `executing`
  event even after dispatch. Neither card state alone nor a crash checkpoint
  proves non-execution.
- Active POST and resume GET streams send `: keep-alive` comments every 20s
  while idle after SDK encoding. They do not update the accumulator. Stop the
  timer on EOF or cancellation; subscriber cancellation never stops the turn.
- Accept and terminal transitions persist. A dirty current state is checkpointed
  every 10s for **crash retention**, never as the live resume source. At most
  one checkpoint write per task; consumption does not await it. A failed
  checkpoint does not cancel inference.
- Checkpoints and the final write store `persistableParts(state)`
  (`generation-stream.ts`): every part except framing `data-*` chunks.
  `step-start` **stays**: `replayModelMessages` → `convertToModelMessages`
  splits a multi-step assistant message into
  `assistant[tool-call] → tool[result] → assistant[text]` only at `step-start`;
  without it every later turn of a `searchMode: "tool"` topic replayed
  `assistant[tool-call, text] → tool[result]` — the answer before the results
  it was based on. The stored schema and `uiPartsFromJson` accept the part;
  `MessageItem` and share export skip it. Answers stored before the fix (since
  v0.4.0) keep the old replay order: no backfill, no replay-time
  reconstruction.
- Finalization stops the checkpoint timer, waits for an in-flight checkpoint,
  then writes message and task outcome in one transaction. Only after the
  durable decision publish finish/abort/error and release live state.
- Terminal DB failure retains final content and image references and retries
  **only persistence**, 200ms backoff capped at 2s. Do not reinvoke the model or
  release a running task with nowhere left to save its answer. A lost commit
  acknowledgement is resolved by reading authoritative status in the same
  finalizer: completed → finish, stopped → abort, failed/interrupted → error.
- Stop/delete races are decided in the finalization transaction, not by stale
  callback state. Unresolved saves cannot delete generated images; completed
  saves (including lost acknowledgements) keep them; authoritative discarded
  image batches are cleaned up. Images a **text** turn uploads (chat-turn image
  output) are not part of that reclamation: failed/stopped text turns keep the
  parts that reference them, and a deleted target leaves them to the orphan
  sweep. See [Image Generation](./image-generation.md).
- Disconnect only ends that subscription. Every new request/reconnect checks
  session and resource ownership, but an already-open SSE connection is not
  periodically reauthorized: revocation/ban may leave it receiving the current
  response. Explicit logout still destroys the client document/subscription;
  it does not cancel the account-owned generation. No periodic session wrapper.
- Explicit stop or topic/assistant/user deletion cancels inference and side
  effects. `deleteUserAccount` (admin `removeUser`, guest purge) follows
  `deleteAssistant`: one immediate transaction collects the user's topic ids,
  calls `markGenerationsForDeletedTopics` and deletes the user row (its cascade
  removes the generation rows), then `discardGenerationsForTopic` per topic
  after commit.
  Deletion clears live content and durable associations; late chunks cannot
  recreate rows.
- Subscriber queues are bounded (currently 1024 unread chunks). Drop a slow
  subscriber, never the producer or another subscriber.
- Unless `browserTitle` is set, title generation is a server-side, best-effort post-turn task started when
  the runner claims the turn (it only needs the stored user message), so it
  runs beside the answer. It is skipped when the claimed turn is already
  stopped or caught by shutdown; a first turn that later fails still gets a
  (usually truncated-text fallback) title. It is protected against overwriting manual titles
  and cancelled on deletion. No browser callback is required; it does not delay
  reply completion. Because no stream carries the title, the client calls
  `GET /api/topics/:id/title` on `data-topic` (unless the cached tree already
  shows a real title); the route checks ownership, awaits the topic's
  post-turn tasks, then the
  client refreshes the tree. Single-instance only, like the runner itself.
  There is no title `POST`: the runner's task is the only caller of
  `titleTopicFromFirstMessage`, so every title model call is tied to a
  counted turn (a route that named on demand let a guest repeat rename-to-
  default + POST without quota — see [Demo Mode](./demo-mode.md)).

### Client recovery and account boundary

- SDK baseline: `ai@7.1.15`, `@ai-sdk/react@4.0.211`. Keep POST SSE,
  `useChat`, the chat pool and regenerate placement; no custom UI state machine.
- Seed history **before** resume. Use `resumeStreamIsReplay: true` to replace
  the same message ID in place. A 204 resume requires canonical history
  refresh/reseed, not replay of an already seeded terminal answer. A duplicate
  POST uses the separate follow mode and may replay the saved answer once.
  The reconnect replay must lead with `start`: on the first `start` the SDK
  replaces its resumed-message state, so a data part written before it (the
  send's `data-topic`) stays behind as an extra empty assistant row. The
  reconnect already knows its generation, so the resume mode sends none.
- **The seed marker closes only on a settled fetch.** The seed effect shows the
  cached history at once but sets `seededFor` only while no history fetch is
  in flight: the cache of a freshly acquired chat can predate a turn that ended
  away from the topic (the previous version, or the empty placeholder cached by
  a mid-turn visit), and a marker set on it blocked the mount/finish-time
  refetch for the whole visit. `seededFrom` records each snapshot the effect
  accounted for — written, or passed over while seeded or live — so an explicit
  reseed (`clearChatSeeded` + invalidate) waits for the next snapshot instead
  of writing back the cache it refreshes. The resume effect reads `seededFor`
  inside the effect (the seed effect sets it earlier in the same commit) and
  re-runs on `history.isFetching`.
- Keep healthy SPA subscriptions; coalesce reconnects for one pool entry.
  The pool's single `generationId` serves Stop and reconnect; do not mirror it
  as a second pool field. HTTP `streamId` fields/headers remain unchanged.
  `noteSendStarted(chatId)` only marks an existing topic streaming immediately;
  drafts mark on `data-topic`. Do not restore dead `sendContext`/model-pick state
  for title generation, which is owned by the server.
  `noteSendStarted` also clears `generationId`: a target kept from an earlier
  dropped connection names an earlier turn, and a new send can only start once
  that turn is no longer active (discovery's `serverActive` blocks sending).
  A network error is not a failed server generation and must not trigger POST.
  The view never opens an SDK reconnect on a busy chat (`hasLiveChat`): a send
  whose `data-topic` has not named its generation yet (discovery can list the
  admitted turn first), a regenerate loop that outlived its view (topic
  switched away and back), or a running reconnect already consumes the turn,
  and a second consumer writes the answer twice. The view's regen state records
  its `topic`, and every reader uses `regen = regenState?.topic ===
  activeTopicId ? regenState : null`: leaving a session-created topic keeps
  ChatView mounted while the loop keeps writing the state, and a raw read would
  lock the fresh draft's composer and point its Stop at the other topic.
- **Regen bookkeeping is counted.** `PoolEntry.regenActive` is a count:
  `noteRegenStarted(chatId)` (before the POST) increments,
  `noteRegenGeneration(chatId, id)` (once the POST answered) only publishes the
  loop's generation id, and `noteRegenFinished(chatId, terminal?,
  ownGenerationId?)` decrements, unmarks the topic only at zero, and clears
  `generationId` only when it is the finishing loop's own id. A regenerate
  whose POST fails (e.g. 409 after a remount lost local regen state) passes no
  id, so it never releases a running loop's target or flags.
- **Eviction waits for `sendActive`.** ai@7 keeps `chat.status === "ready"`
  during a resume's `reconnectToStream` round-trip (`submitted` only once the
  stream returns), so `maybeEvict` also keeps an entry with `sendActive` (set
  by `resumeGeneration`), and `resumeGeneration` re-checks eviction once it
  settles (a 204 fires no `onFinish`). `isBusy` / `hasLiveChat` are unchanged.
- **A failed reconnect marks the live message.** The status-error effect marks
  `liveMessageId` (`serverGeneration.assistantMessageId`) when it is in the
  list, else the tail, and `failureShownInTranscript` reads the same message:
  after a reload during a mid-list regeneration the tail is a different,
  completed answer.
- **Approval changes.** Transient `data-approvals` invalidates the account's
  active query on send, edit and resume. The sidebar and native reminders use
  only that summary. `retainApprovalStreamOnStop` keeps the pooled reader
  attached for a waiting call's final result (`stopRequested: "approval"`),
  suppresses finish notifications and reseeds the stopped outcome. Clear the
  approval stop flag when resume settles, too: a 204 or failed reconnect skips
  `onFinish` and must not stop the next send.
- **Stop before `data-topic`.** `/api/chat` admits and runs the turn whatever
  the client connection does, so aborting the fetch before the announce leaves
  the turn running (orphan topic / re-attached answer). While
  `entry.sendActive && entry.generationId === null`,
  `deferStopUntilAnnounced(entry)` sets `entry.stopRequested = "announce"` (and unmarks an
  existing topic's sidebar spinner) instead of aborting. The pool's
  `data-topic` handler — view attached or not — does its normal bookkeeping,
  aborts the local stream at once (`void entry.chat.stop()`, so nothing of the
  turn renders), skips `markTopicStreaming`, and calls
  `stopChatStream(streamId)`; when that settles (either way) it clears
  `seededFor` and invalidates the topic so the persisted stopped placeholder is
  seeded. `onFinish` always clears `stopRequested`; for a stop at the announce
  it leaves the refresh to the stop call (an earlier refresh can still list the
  turn as active). The view shows the stopped state from the click
  (`stopPending`: Composer `inFlight={inFlight && !stopPending}`, no streaming
  row) while `inFlight` itself stays true until the Chat settles, so
  `sendMessage` is never called on a busy Chat. A send that fails before the
  announce reaches `onFinish` with `isError` and shows its error. Accepted
  trade-off: a request that hangs before admission cannot be cancelled locally.
- Account-scope history/detail/generation query keys. Clear document-owned
  pools, composer state and pending receipts only on confirmed logout/identity
  change, not transient auth loading/network errors. Both successful sign-out
  paths replace the document. Pending receipts store only `{ userId, requestId }`,
  never prompts or unused topic/timestamp fields; lookup after reload is GET only.
- Poll active discovery only when visible with known active work; entry/focus/
  reconnect/submission/stop are refresh triggers. Use Query's native visibility
  focus handling and default `refetchIntervalInBackground: false`, not a second
  visibility listener calling `refetch()` (which bypasses `enabled`). Hidden-page
  interval fetches are suppressed; this is not a promise that all timers stop.
  Fetch inactive history eagerly after finish so a later mount usually seeds
  fresh content; a return before that fetch lands is covered by the seed
  marker waiting for it.

### Startup/shutdown and deployment

- In `src/instrumentation.ts`, put Node imports **inside a positive**
  `if (process.env.NEXT_RUNTIME === "nodejs")` block. An early return followed
  by Node imports is not equivalent for webpack's Edge compilation. Builds
  must not start the runner.
- Leftover direct turns, even queued ones, cannot be reissued without the
  original browser. Boot marks prior running tasks interrupted and prior stopping tasks stopped,
  preserving saved parts. Queued tasks may start. Never reinvoke inference for
  an already-started task after process loss.
- Let Next own process signals. `pnpm dev` runs `next dev` directly; there is
  no project signal interception, `process.exit` replacement, parent-timeout
  wrapper or required shutdown environment setting.
- SIGTERM and SIGKILL both promise only already-persisted content, not a final
  tail flush. The 10s checkpoint cadence is an attempt interval, not a maximum
  loss window; before the first successful checkpoint the answer can be empty.
- The explicit `stopGenerationRunner` API remains for tests: repeated calls
  share one promise, abort live work before waiting on starting claims, and
  share a 10s deadline. Calling it directly is not a test of natural Next exit.
- Persistent DB failure keeps the topic occupied until save succeeds or the
  process exits; next boot recovers from the last persisted checkpoint. No
  zero-tail-loss guarantee or cross-instance takeover.
- Migrations run in `register()` on every boot before the runner starts.
  Rolling back past the SQLite switch means the previous image on its
  PostgreSQL database, which never receives writes made after the import.

## 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| Missing/foreign task | 404 `generation.notFound` |
| Deleted target/receipt | 410 `generation.targetDeleted` |
| Same request ID, different payload | 409 `generation.requestConflict` |
| New malformed/expired/future request key | 400 `generation.invalidRequestId` / `requestExpired` / `requestClockAhead`; time errors include `serverTime` |
| Topic active / prepared context changed | 409 `generation.topicBusy` / `generation.contextChanged` |
| Same request id retried on a new topic (incl. guests) | returns the winner's task, never `demo.busy` |
| Reused client user-message id on admission | 409 `message.idConflict` |
| DB error after the queued→running claim | row + placeholder closed `failed` (generic message); route answers from the settled row |
| Delete before the active turn sent its context / delete the generating version | 409 `generation.contextPending` / `generation.messageGenerating` |
| Active row cannot obtain producer during shutdown | 503 `generation.notRunning`, not an empty success |
| Terminal resume GET | 204, canonical history refresh |
| Provider failure after acceptance | Persist failed outcome + sanitized error before error chunk |
| Terminal persistence failure | Retain state and retry DB; no premature finish or model retry |
| Connection authorization expires | Reject new requests/reconnects; no periodic termination of an existing SSE subscription; task remains account-owned |

## 5. Good / Base / Bad Cases

- Good: close tab after `ABC`; model continues; reopen receives current `ABCDE`
  then `F` as `ABCDEF` on the same message, without a second model call.
- Base: leave the page open; ordinary POST SSE works, final state commits once.
- Bad: stop arrives during failed terminal save; a stale completed callback
  publishes finish or deletes images before the DB decides the outcome.

## 6. Tests Required

- `generation-response.test.ts`: idle comments on live send/resume and reader
  cancellation. `ChatView-pool.test.tsx`: waiting stop reaches the page before
  history refresh. Check persisted progress cards also survive restart.
- `generation-stream.test.ts`: current prefix + delta, unfinished tool JSON,
  reasoning/metadata/source identity; no historical replay requirement.
  "step boundaries": `persistableParts` keeps `step-start`, and the persisted
  multi-step tool answer replays assistant → tool → assistant.
- `generation.service.integration.test.ts`: real admission transactions,
  receipts/expiry/deletion, actual preparation ownership, topic exclusivity,
  selected versions, concurrent new/existing-topic receipt winners (incl. a
  guest's retry on a new topic), reused message id → `message.idConflict`; real session
  revocation leaves an already-open HTTP response readable but rejects new
  send/resume/query/stop requests.
- `message.service.integration.test.ts`: public writers reject a foreign topic
  even with an explicit transaction; retain actual DB coverage, not just a
  mocked ownership function.
- `generation-execution.integration.test.ts`: real runner with local provider,
  edit context once, automatic compression, five independent topics, metadata,
  terminal-write failures and lost acknowledgements, stop/delete/image races.
- `generation-runner.integration.test.ts`: generation claim/completion/stop
  lifecycle, boot recovery, finalized-image reclamation on topic/assistant
  delete, `deleteUserAccount` during a running turn (entry discarded, provider
  aborted), and slow-subscriber isolation without sleep-only proof.
- Real Next process validation: SIGTERM after an observed persisted checkpoint,
  restart pointing at the same isolated DB (`DATABASE_PATH`), and assert
  unchanged saved parts, interrupted state, and no additional provider call.
  Also cover exit before the first checkpoint (empty placeholder is valid). Test
  dev/start without installing signal hooks; direct runner-stop tests do not
  establish framework exit behavior.
- Pool/ChatView/account tests: seed-before-resume, 204 reseed, one reconnect,
  retained target after network failure, account-key isolation, no reconnect
  beside a send that discovery lists before its `data-topic`, and a return
  (remounted view) to a regeneration that ended away while the finish-time
  history fetch is still in flight. Topic switches in these tests remount the
  view, as the route segment does in the app. Real QueryClient
  tests cover hidden suppression, one return-visible fetch, resumed active
  polling, idle rediscovery, and disabled/anonymous queries staying inactive.
- `env.test.ts` imports real instrumentation in its runner-boot case:
  even a unit run needs explicit isolated `DATABASE_PATH` (`":memory:"`)
  with migrated schema and no queued work. Never let this test inherit an
  application DB; it can execute boot recovery.
- Release validation: isolated DB, original image migration/stop/restart,
  SIGKILL after checkpoint, provider call count unchanged; distinguish project
  dev/start/standalone entry points and actual container engine. Never use
  production DB, paid providers or user object storage for integration tests.
- Real browser/mobile/scroll behavior remains a separate manual acceptance
  step; green protocol tests are not evidence of DOM interaction acceptance.

## 7. Wrong vs Correct

```ts
// Wrong: the browser owns inference; a final DB outage loses the only answer.
request.signal.addEventListener("abort", () => controller.abort());
try { await finalizeGeneration(input); }
finally { removeLiveGeneration(id); }

// Correct boundary: disconnect unsubscribes; runner retains state until the
// authoritative persistence decision, then publishes its terminal signal.
const result = await persistTerminal(input, row);
// completed -> finish; stopped -> abort; failed/interrupted -> error
```

The last snippet illustrates the runner boundary, not an exported helper API.
