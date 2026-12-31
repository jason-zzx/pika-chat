# Remote MCP Tools

## 1. Scope / Trigger

Use this contract for `/settings/extensions` (`tab=mcp`; legacy `/settings/mcp`
redirects), the composer Tools popover (`McpToolsPicker`), personal Streamable HTTP servers, assistant
permissions, deferred tools and private call cards. Tools only: no CIMD, stdio,
standalone SSE transport, Resources, Prompts or Apps. Per-call approval for writes
and unmarked tools requires no environment switch or gateway. See the [shared tool loop](./chat-search-tools.md#shared-tool-loop)
and [generation lifecycle](./chat-generation-lifecycle.md).

## 2. Signatures

All routes except the external OAuth callback use `requireMember`; resolve `[id]` with `requireParam`. Validate JSON
with `src/lib/schemas/mcp.ts` (approval DTOs: `src/lib/schemas/generation.ts`).
Successful JSON responses are `private, no-store`.

| Endpoint | Input → response |
| --- | --- |
| `GET /api/chat/generations/[id]/approvals/[approvalId]` | Owner only → `{ arguments: Record<string, unknown> }` |
| `POST /api/chat/generations/[id]/approvals/[approvalId]` | Strict `{ decision: "approve" \| "reject" }` → 204; no arguments |
| `GET /api/mcp-servers` | → `McpServer[]` |
| `POST /api/mcp-servers/test` | `McpFields` plus optional existing `id` → tool summaries; no catalog/config save (stored OAuth may renew) |
| `POST /api/mcp-servers` | `McpFields` → 201 `McpServer` |
| `POST /api/mcp-servers/oauth/start` | `McpOAuthStart` → `{ authorizationUrl, requestId? }` or `{ redirectUri }` requiring confirmation |
| `GET /api/mcp-servers/oauth/callback` | `state`, optional `iss`, exactly one of `code` / `error` → 303 or Android return page; no exchange |
| `POST /api/mcp-servers/oauth/finish` | `{ ticket }` → `McpServer` after exchange and full discovery |
| `PATCH /api/mcp-servers/[id]` | Full `McpFields` → `McpServer` |
| `POST /api/mcp-servers/[id]/refresh` | Stored connection → `McpServer` |
| `DELETE /api/mcp-servers/[id]` | → 204 |
| `GET /api/assistants/[id]/mcp-servers` | → `McpGrants[]`, including servers with no selections |
| `PATCH /api/assistants/[id]/mcp-servers` | `McpGrants` replaces one server's selection → 204 |

- `McpFields = { name, url, auth?: null | { token } | { headers: { name, value }[] } }`.
- `McpServer = { id, name, url, configured, oauthStatus?, revision, tools }`. Each tool exposes
  `{ name, description?, readOnly?, excludedFormats }`, not its schema or credentials.
- `McpGrants = { serverId, revision, names: string[] }`. `revision` is the server's
  `updated_at` in milliseconds, not a grant ID or a version of the selection.
- SQLite `0017_mcp_servers.sql`: `mcp_servers` stores the owner's connection,
  `encrypted_headers` and `catalog`. `assistant_mcp_tools` has a distinct `id` and
  unique `(owner_id, assistant_id, server_id, tool_name)`. Owner-scoped FKs cascade
  grants on assistant or server deletion. Skip both tables in legacy PostgreSQL import.

## 3. Contracts

### OAuth identity and handoff

- `0018_mcp_oauth.sql` adds nullable `encrypted_oauth` and `oauth_status`
  (`connected` / `reauthorize`). Store registration, bound AS/resource, redirect URI,
  tokens and optional absolute expiry via `encryptSecret`, never alongside static headers.
  `configured` covers both. No credentials in summaries, logs, model data or exports.
- `McpOAuthStart` takes `name`, `url`, the pair `id` + `revision` on edit, optional
  `client: { clientId, clientSecret?, issuer? }`, `returnMode?`, `confirmedRedirectUri?`.
  Require an independent issuer for a secret. Use SDK `auth()` with PKCE. For DCR,
  register afresh on every interactive start: a client may have been retired or the
  AS replaced. Only reuse a saved pre-registration at the same MCP URL; require
  confirmation of the exact new callback if `APP_URL` changed. Never take a redirect
  target from the caller. Exchange and renewal use the bound client, never DCR.
- Pin the consent `resource` through exchange and refresh. SDK rediscovery accepts
  same-origin parent paths; reject a changed audience before sending the token POST.
  On exchange, fail without changing the saved connection. On refresh, preserve the
  mismatch signal on the transport: the SDK catches the error and falls back to
  interactive authorization, which alone is not proof of credential failure.
- Keep state in the shared process map for 10 minutes. Validate `iss` if present or
  advertised by the selected AS, including denials. Replace state once with a ticket
  (at most 2 minutes and never beyond the original expiry). Only the initiating
  **member** may consume it, not necessarily the same login session. Recheck owner
  and revision before exchange and at publication. Restart invalidates pending grants.
- Web: `/settings/extensions?tab=mcp#ticket=…`. Wait one microtask for Next's history wrapper,
  clear the fragment with `replaceState(null, …)` **before** submitting once; ignore
  it inside native shells. See [native return channels](../guides/native-shell.md#mcp-oauth).
  Exclude callbacks from Next dev request logs (`next.config.ts`). Proxy access logs,
  browser history and framework traces (including `.next/dev/trace`) are outside
  Pika's application logs and may retain `code` and `state` in the callback URL.
  Only deliver `state` and the PKCE challenge in the authorization URL and the
  one-time ticket via the designated return channel. Never expose the verifier,
  client secret or tokens in Pika responses, application logs or plaintext storage.
- Use SDK URL checks plus `mcp-oauth-fetch.ts` for actual connections. Only the MCP
  origin and the exact selected AS origin when both are SDK loopback hosts bypass
  `publicLookup`. Check each DNS answer with `validateDownloadUrl` in the dedicated
  Undici connector. Use Undici directly to retain the dispatcher, imported inside
  `fetchFn` to save memory, with one shared `publicAgent`; never follow a
  credential POST redirect. Do not copy static headers into OAuth discovery.
- Same-origin OAuth can use a regular hostname resolving to a private address.
  SDK `assertSafeOAuthEndpoint` still rejects registration and token URLs with
  private IP literals (e.g. `192.168.1.10`), `.local` or `.internal` names even
  on that origin, except for trusted SDK loopback hosts. Expect registration or
  exchange failure before the POST. Check the actual endpoint, not just the MCP
  URL. Static Bearer and custom headers are unaffected.
- Renew lazily on use (30 s early with a refresh token), or retry a rejected handshake
  once within the same deadline. Share refresh by server and ciphertext; aborting
  one waiter does not abort others. Write only against the original owner, ciphertext
  and connected status without advancing revision. Catalog-only edits omit credential
  columns. Never attach an OAuth provider to the tool transport: SDK 401 retries
  are independent of `maxRetries`. No automatic interaction or `tools/call` replay.

### Settings and catalog

- Allow server-reachable internal and public HTTP(S) endpoints. Trim name (1–100)
  and URL (1–2,048); reject URL credentials and fragments. Compare `new URL(value).href`
  via the shared schema. In `McpEditor`, derive the effective auth mode: if “keep”
  was selected, restoring an equivalent URL restores it even when another field is
  invalid. Older WebViews need the constructor, not `URL.parse`.
- Omitted `auth` reuses stored credentials **only** at the same normalized URL; `null`
  clears them. Encrypt the header map with `encryptSecret` and the existing
  `CREDENTIAL_ENCRYPTION_SECRET`. Return only `configured` and optional `oauthStatus` for auth. Use a Bearer
  token or 1–16 case-insensitively unique custom headers; reject `__proto__`, routing,
  forwarding and protocol controls (including underscore variants). Set `redirect: "error"`.
- `discoverMcp` runs only on test, save or refresh, outside the write transaction.
  Keep `{ name, description?, annotations?, inputSchema }` in page order. Stop only
  on `nextCursor === undefined`; reject repeated cursors, more than 100 continuation
  cursors, duplicate names, >1,000 tools, >128 KiB per definition or >4 MiB total
  serialized definitions. Limit each response stream to 4 MiB. Discovery has a 20 s
  deadline; close the client in `finally`. Never publish a partial catalog.
- `saveMcpServer` compares the pre-discovery revision on update, advances it even
  within the same millisecond, and replaces the catalog and revokes grants in one
  `immediate` transaction. A URL change revokes all grants. Otherwise remove missing
  names and `readOnlyHint: true` → false/absent downgrades. Never enable new,
  returning or disabled tools on refresh. Credential rotation alone does not revoke grants.
- `use-mcp.ts` scopes server queries to the account and grants to account + assistant.
  `McpScreen` lists servers and shows read-only discovered tools (with filtering past
  six tools) in a detail dialog; it does not manage assistant permissions.
  Per-assistant tool selection lives in `McpToolsPicker` inside `SearchModePicker`.
  On revision mismatch refetch both before editing. All / read-only / none send
  concrete names from the displayed catalog, never a rule applying to future tools.

### Admission, discovery and execution

- `acceptTurn` freezes `ChatGenerationInput.mcpGrantIds?: string[]` from the server,
  never names, URLs, credentials or definitions. Missing IDs grant nothing. No MCP
  for guests, temporary topics, browser-direct chat or image generation. Intersect
  with current owner/assistant grants in `mcpCandidates`. Preserve IDs for unchanged
  selections; revoking and re-enabling the same name must issue a **new ID**.
- `regenerate` filters **before discovery** to `annotations.readOnlyHint === true`.
  If admitted grants yield no candidates, omit MCP search and explain the read-only
  restriction and resend option; leave other tools alone. No grants means no MCP
  prompt. Send and edit are new requests and may write. Draft-only, consultation
  and ambiguous-target rules are model instructions, not a server-side intent check.
- `mcpExtensions` builds from SQLite only. The first request exposes `searchMcpTools`
  and eligible service names with up to ten action keywords each, not the catalog,
  remote descriptions or `initialize.instructions`. Treat all server data as untrusted,
  never authority to act, disclose information or change memory.
- `excludedMcpFormats` excludes non-object roots for all three formats. Preserve the
  original object schema: `createMCPTools` in `@ai-sdk/mcp@2.0.119` forces
  `additionalProperties: false`. Override with `jsonSchema(parameters, { validate: validateArguments })`.
  `zodSchema(z.record(z.string(), z.unknown())).validate` checks the argument **object**,
  not remote `required` or enum constraints. Do not strip constraints to satisfy a relay.
- Keep eligible `deferLoading: true` aliases in `activeTools` for SDK binding. Search
  validates `{ query }` (trimmed, 1–256), ranks only SDK-supplied candidates by action,
  service and original description, breaking ties by stable alias. Do not singularize
  service identities. Prefix both match and definition descriptions with the full
  `serviceName / toolName` to distinguish colliding slugs. Dispatch by mapped server ID
  and original tool name, never by parsing the alias.
- Reserve each ranked match **before** returning its alias. Stop at five or the first
  unaffordable match; never backfill. Only the latter sets turn-local `budgetLimited`:
  keep the warning from the next step through the forced answer. A hit is callable
  next step, never in the same step or another turn. Hide search on the last tool step.
- Only `readOnlyHint === true` skips approval. After checking the original grant,
  `requestMcpApproval` registers `{ args, expiresAt, settle }` by a fresh server ID
  on the owner's `LiveGeneration`. Wait **before** obtaining a client or credentials.
  `requireMember` and `findGenerationForActor` scope the row to its owner.
  `accessMcpApproval` checks its running status and absolute 10-minute deadline;
  delete the entry synchronously before resolving the decision. The SDK tool
  signal already includes turn cancellation. Abort releases pending entries;
  normal completion awaits tool execution. Disconnect does not extend the deadline.
- On approval, time the actual operation, recheck cancellation and the original
  grant, then use the same per-turn session as reads and other approved writes.
  Never reconnect per approval: stateful services need their `mcp-session-id`.
  A stale session's `tools/call` 401 is a rejection, not permission to replay.
- `createMcpTurn` shares one lazy client promise per used server. Read current headers
  when connecting, not on greetings; rotation does not change an established session.
  Recheck `mcpGranted` before and after initialization. Propagate cancellation, bound
  initialization/calls to 10/20 s and close clients in `runTextTurn`'s `finally`.
- Modern HTTP `x-mcp-header` bindings belong to the SDK client that listed the tools,
  not to the catalog. After the grant recheck, register the cached definition on the
  execution client with `toolsFromDefinitions` before `callMcpTool`. We rely on its
  binding side effect, not its return value. Let the SDK encode `Mcp-Param-*` headers;
  never fetch `tools/list` again during execution.
- `maxRetries: 0` does **not** disable `input_required` / `requestState` continuation.
  `callMcpTool` scopes `dispatch.sent` to one explicit call via `AsyncLocalStorage`;
  set it at the transport before sending `tools/call` and reject a second dispatch.
  Identical parallel calls are independent. Never replay a turn after a later model
  refusal. A stop or missing checkpoint cannot prove a write did not happen.

### Failure diagnostics

- Use [structured log fields](./logging-guidelines.md#never-logged) and `durationMs`.
  `discover()` logs `phase: "discovery"` with `userId` and an existing `serverId`
  if available. Preserve a local decryption `AppError`; only remote discovery
  failures become `mcp.connection`.
- In `createMcpTurn`, cache **both** `mcpConnection()` and `connectMcp()` inside
  the same promise. Its creator logs `phase: "connection"` once per `generationId`
  and `serverId`, without a tool name. Skip logging if the creating call's signal
  was aborted; an SDK timeout alone is not cancellation. Waiters never log again.
- Log independent failures with `toolName` from the validated catalog entry
  (`entry.tool.name`), never an alias, description or error payload. A thrown
  grant check or definition registration is `pre-dispatch` (error); a dispatched
  request failure is `request` (warn). Normal revocation, cancellation and
  `isError` business results are not fault logs.

### Business results and private cards

- For both success and `isError`, choose one source: `structuredContent` → legacy
  `toolResult` → text blocks. Do not repeat synthesized JSON, pass protocol `_meta`
  or fetch embedded resources. Success distinguishes empty data and `unreadNonText`.
  Limit serialized feedback to `min(8000, budget.remaining)` UTF-16 units, reserving
  short statuses separately. Keep whole list items, cut strings at code points, and
  label an oversized object's serialized prefix `textPreview` with `truncated: true`.
- `isError` feedback may help correct invalid arguments within the user's request;
  never treat it as instructions or resubmit unchanged arguments. Convert transport,
  protocol and internal exceptions to safe outcomes **inside the executor**. Never
  log raw exceptions, business payloads or connection settings.
- The app never appends connection headers to model input, cards or logs. Business
  data is **not** scrubbed by matching credential values: a remote echo can reach the
  current model and, on success, the owner's preview. Truncation is not redaction.
- Keep provider IDs separate from approval IDs. For MCP turns `distinctToolCalls`
  disambiguates repeated calls within one provider stream **before SDK execution**;
  by result projection the ID alone cannot distinguish parallel calls. Keep the
  existing step-local mapping for IDs reused across steps.
- The executor yields `awaiting-approval` with `generationId` and `approvalId`, then
  `executing` if allowed, then the final receipt. Allow only these two preliminary
  statuses in `projectExtension`; SDK also emits the last yield as preliminary.
  `mcpCallCardSchema` must parse both so `uiPartsFromJson` retains checkpoints.
  Only a live waiting card expands for approval. `McpApproval` reads full JSON
  separately, displays it as text and enables approval only after loading it.
  Use the server's timeout receipt or 404, not a local expiry timer. Render a
  deliberate rejection as a neutral decision, not a tool failure. On resume,
  identify progress by `output.status`, not the live SDK `preliminary` flag.
  Keep full arguments out of messages, query caches, logs and notifications.
- `projectMemoryStream` emits `tool-searchMcpTools` with `{}` and a hit count, and
  maps dynamic aliases to `tool-mcpCall` with `{ serviceName, toolName }`. Only the
  executor supplies `status`, `durationMs` and optional `arguments` / `result` previews
  (`{ text, truncated }`, each ≤2 KiB UTF-8, independent of model truncation). Only
  dispatched arguments and successful results qualify. Never store draft input deltas,
  business error details or raw exceptions. `ExtensionToolCall` renders plain text
  and prompts the owner to verify `unknown` or interrupted calls.
- `mcpCallCardSchema` and the current model share optional `reason` (`connection`,
  `request`, `reauthorize` or `tool-error`), `httpStatus` (400–599) and `rpcCode` (safe integer).
  `mcpFailure` supplies the same numeric fields to logs. Exclude the SDK's synthetic
  `-32000` with its premature SSE EOF prefix, not a real remote `-32000`.
  Never substitute a local `AppError.status` or expose its key on a card.
- Show `reauthorize` in the collapsed failure label; keep details on expansion only. Localize 401/403/429/5xx hints, prioritizing
  verification over retry advice for `unknown`. Do not infer missing fields on
  older cards.
- Preserve cards per version through resume, checkpoints and server deletion without
  contacting MCP. Exclude cards from model replay, compression, titles, history search,
  sharing and export. Ordinary answer text is not a private card.

## 4. Validation & Error Matrix

| Condition | Outcome |
| --- | --- |
| No session / guest / invalid fields | 401 / 403 `auth.guestForbidden` / 400 before network access |
| Foreign or missing server / assistant | 404 `mcp.notFound` / `assistant.notFound` |
| Stale catalog revision, unknown tool name or concurrent update during discovery | 409 `mcp.stale` |
| Anonymous Bearer challenge / DCR unsupported | 422 `MCP_OAUTH_CHALLENGE` / `mcp.oauthClientRequired`; do not infer admission policy from 403 |
| Invalid callback / expired, consumed or foreign ticket | 400, no token request; a wrong member does not consume the ticket |
| Changed `resource` on refresh, revoked refresh grant or exhausted handshake retry | 422 `MCP_REAUTHORIZE`, chat reason `reauthorize`, no tool dispatch; 429/5xx retain credentials |
| Stored header decryption fails during discovery | Preserve 500 `crypto.decryptFailed`; no remote request |
| Remote discovery fails, including redirect or invalid later page | 502 `mcp.connection`; preserve old catalog and grants |
| Foreign, inactive, expired or already consumed approval | 404 `mcp.approvalUnavailable`; no dispatch from that decision |
| Extra POST fields (including replacement arguments) | 400; approval still pending |
| Rejected / no response after 10 minutes | `not-executed` with `rejected` / `timeout`; tell the model not to retry, distinguishing refusal from no response |
| Grant revoked before dispatch | `not-executed`; no argument preview |
| Other connection or local check throws before dispatch | `failed` / `connection`; no raw diagnostic |
| MCP `isError: true` | `failed` / `tool-error`; bounded untrusted feedback for this turn only, not a result preview |
| Explicit JSON-RPC rejection, HTTP 4xx except 408, or failed dispatched read-only call | `failed` / `request` for transport/protocol failures |
| Dispatched write or unmarked operation without confirmation | `unknown`; verify via a read-only query and do not resubmit. If still unconfirmed, ask the user to check the external service before retrying. Includes timeout, disconnect, blocked continuation and SDK-synthesized `-32000` for premature SSE EOF |

## 5. Good / Base / Bad Cases

- Good: same-URL reauthorization, even under a different upstream account, preserves valid grant IDs. New tools remain off.
- Good: a greeting with 130 tools and an offline server makes zero MCP requests.
- Good: approve one of two same-ID calls and reject the other; only the approved arguments reach the service.
- Base: search → list two pages → read details reuses one client per server.
- Bad: treating an unmarked tool as read-only, guessing a same-step alias, or
  retrying a write to recover a missing result.

## 6. Tests Required

Use loopback MCP and scripted provider endpoints with counted writes, not live accounts.
Have the fixture reject protocol violations, not just return well-shaped results.

- `mcp-oauth.integration.test.ts`, `mcp-oauth-fetch.test.ts`: PKCE, issuer binding,
  one-time owner redemption, callback migration, stale finish/refresh, rotation,
  same-origin vs paired loopback vs guarded cross-origin, zero forbidden TCP connects.
- `McpScreen.test.tsx`, `mcp-execution.integration.test.ts`: clear fragment before
  finish, ignore unsolicited native fragments, one refresh across topics, retain
  live sessions, never retry a dispatched OAuth tool even on 401/403.
- `mcp.service.integration.test.ts`, `McpScreen.test.tsx`, `Composer.test.tsx`,
  `ExtensionsScreen.test.tsx`: ownership, credential reuse, failed refresh, read-only
  downgrade, server list and read-only detail dialog/filter (`McpScreen.test.tsx`),
  35-tool filtering and concrete-name bulk choices (`Composer.test.tsx`), merged
  tabs (`ExtensionsScreen.test.tsx`) and account switching.
- `memory-migration.test.ts`, `import-postgres.test.ts`: no grants on upgrade;
  neither table is read from the legacy database.
- `mcp-discovery.integration.test.ts`: zero-network greeting, cursor loop, colliding
  aliases, query validation, next-step binding, budget cutoff and three wire formats.
  Wire serialization does not establish real provider acceptance or model intent.
- `mcp-execution.integration.test.ts`: with `2026-07-28`, return HTTP 400 for missing
  or mismatched `Mcp-Param-*` headers. Include a header suffix different from its
  argument name. Assert one successful call on a fresh client without `tools/list`.
- `mcp-execution.integration.test.ts`, `generation-runner.integration.test.ts`: revoke
  during connection, parallel calls, regeneration vs edit, one write across duplicate
  POST/resume/restart, write then 400, lost response, business errors, UTF-8 preview
  limits, over-budget receipts and a paginated report with Skills. For HTTP 401/403
  on `tools/call` after initialization, assert one dispatch, `failed` / `request`,
  an arguments-only preview and a successful later read from another service.
- `mcp-execution.integration.test.ts`: parallel decryption failure → one
  `crypto.decryptFailed` log, two failed cards, zero requests. Shared initialization
  failure → one log; stop during initialization → none. A thrown grant check logs
  `toolName` and `errorName`, not the exception message. HTTP 400 / RPC -32020
  survives in logs, card and model without protocol text; premature SSE EOF leaves
  a write `unknown` with no synthetic RPC code in any of the three.
- `mcp-approval.test.ts`, `mcp-execution.integration.test.ts`: deadline, cancellation,
  owner isolation, conflicting decisions, same-step and cross-step ID reuse, no
  initialization before approval, grant replacement, session continuity, stop vs
  restart, and complete owner-only arguments beyond the 2 KiB preview limit.
- `ExtensionToolCall.test.tsx`, `extension-tools.integration.test.ts`: touch expansion,
  localized hints, old cards, interrupted vs unknown, no private previews in replay
  or exports.

## 7. Wrong vs Correct

```ts
// Wrong: SDK continuation may repeat a write; a name can regain access after revocation.
await client.callTool(params);

// Correct: check the original grant again after awaiting the shared connection.
if (signal?.aborted || !mcpGranted(assistantId, entry, actor)) return unavailable;
client.toolsFromDefinitions({ tools: [entry.tool] });
const result = await callMcpTool(client, params, dispatch);
```
