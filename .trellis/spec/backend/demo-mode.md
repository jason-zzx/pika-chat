# Demo Mode Contract

> Env-gated public demo: per-device anonymous guests, operator-inherited
> models/search, daily usage counters, 7-day inactive-guest purge. Landed with
> `11-13-demo-site-mode`.

## Scenario: touching guests, demo counters, or anything gated by `DEMO_MODE`

### 1. Scope / Trigger

Any change to `DEMO_MODE`/`DEMO_*`/`CLIENT_IP_HEADER` env, the anonymous
plugin wiring, `actor.isGuest` branches, `demo_usage_counters`, or the guest
purge. Crosses env → auth → services → background turn → UI.

**Private feature**: demo mode exists only for this project's own demo
deployment. Do **not** document it in `README*`, `.env.example`, or changelogs;
this spec is its only documentation.

Operator notes: the proxy must overwrite (not append) `CLIENT_IP_HEADER` and
the app must not be reachable directly (nginx `proxy_set_header X-Real-IP
$remote_addr;` → `x-real-ip`; Caddy `header_up X-Real-IP {remote_host}`;
Cloudflare-locked origin → `cf-connecting-ip`). Models = shared, enabled
providers; search credentials and title/compression/translation preferences
come from the `super_admin` account. Operator signs in at `/sign-in?admin=1`.

**Gating rule** — keep both halves:

- Process-level code (plugin registration, auth hooks, purge scheduling,
  sign-in UI) checks `isDemoMode()`. The one exception is the client-IP header:
  `CLIENT_IP_HEADER`, when set, keys Better Auth's IP in every mode (see
  [Auth Guidelines](./auth-guidelines.md) "Client IP for rate limits"); demo
  only makes it required.
- Request/turn code checks `actor.isGuest`. Guests can only exist when the
  anonymous plugin is registered, so without the flag every guest branch is
  inert. Do **not** add `isDemoMode()` checks inside request paths.

### 2. Signatures

- Env (`src/server/env.ts`, defaults in the schema):
  `DEMO_MODE` (booleanFlag), `DEMO_DAILY_MODEL_CALLS`=10,
  `DEMO_DAILY_SEARCH_CALLS`=10 (searchWeb + fetchPage combined),
  `DEMO_DAILY_UPLOADS`=5, `DEMO_GUEST_STORAGE_MB`=20,
  `DEMO_GUESTS_PER_IP_DAILY`=5, `DEMO_GLOBAL_DAILY_MODEL_CALLS`=2000,
  `DEMO_MAX_OUTPUT_TOKENS`=16384, `CLIENT_IP_HEADER` (required in demo —
  boot fails in `src/instrumentation.ts`). `isDemoMode()`.
- DB: `users.is_anonymous` (`integer` boolean, not null, default false);
  `demo_usage_counters(subject, day text 'YYYY-MM-DD' UTC, kind, count)` PK
  `(subject, day, kind)`. `subject` = userId | `ip:<addr>` | `global`;
  `kind` = `model | search | upload | guest`.
- Service: `consumeDemoQuota({ subject, kind, limit, day?, tx? }) → boolean`,
  synchronous so it can run inside the admission transaction (atomic
  `insert … on conflict … do update … where count < limit returning`); `consumeGuestModelTurnQuota(userId, tx)` (guest + global,
  throws); `getGuestUsage(userId)`; `purgeInactiveGuests(now?)`
  (`demo-cleanup.service.ts`); `resolveOperatorId() → string` (the
  `super_admin`; throws if absent — setup guarantees it before any guest).
- Auth: `createAuthInstance()`; `Actor.isGuest?`; `requireMember(headers)`
  (403 `auth.guestForbidden`). Background turns: `ChatGenerationInput.actorIsGuest`
  captured at admission → `generationActor(row).isGuest`.
- Shares (`11-30-chat-share`): guests may create public links, but
  `createShare` forces `expiresAt = now + 7 d` on `actor.isGuest` regardless
  of the requested expiry. `purgeInactiveGuests` → `deleteUserAccount`
  removes the guest's shares through the `shares.user_id ON DELETE CASCADE`,
  possibly before that 7-day expiry (sessions refresh at most daily, so up
  to ~1 day early); the guest dialog says so. See [Chat Share](./chat-share.md).
- Route: `GET /api/demo/usage` → `{ model, search, upload: { used, limit } }`;
  404 `demo.notFound` when not demo or not guest.
- Instance: `GET /api/instance` always carries `demo: boolean`;
  `allowRegistration` is forced false in demo.
- Health: `GET /api/health` returns `{ ok: true, version, mobileApi, demo: isDemoMode() }`
  (always retains `mobileApi` so the Expo mobile client distinguishes demo sites
  from outdated servers and blocks demo connections with a "use browser" notice;
  mobile browsers remain fully supported).

- Guest IndexedDB `pika-demo/settings`: `models`, `search`, `defaults`, `assistants` are origin-local, independent of expiring guest IDs. Only the guest UI merges local and shared models. Member-only provider APIs remain forbidden.
- Send and regenerate: `modelId` is required. Site turns carry `providerConfigId`; guest direct turns instead carry `browser.chat` with `localModelId` and text/image capabilities. Migration 0014 stores the UUID in `chat_messages.local_model_id` for selection; `model_id` preserves the display name per version. Never send provider IDs for local models, keys, endpoints or model lists.
- Only the admitting POST receives transient `data-browser` work. `POST /api/chat/generations/[id]/browser` accepts owned active replies and tool calls; no replay to observers. Direct stop aborts upstream work including site tools, then saves partial output. Initiator disconnect interrupts direct turns; site inference continues without browser tools.

### 3. Contracts

| Concern | Rule |
|---|---|
| Guest creation | `POST /api/auth/sign-in/anonymous`; `databaseHooks.user.create.before` fills `username` (`users.username` is NOT NULL, the plugin omits it). Refused (403 `SETUP_REQUIRED`, no IP slot used) while `getInstanceState().needsSetup` — a guest row would otherwise be the first user and lock `/setup` |
| IP | Read from `CLIENT_IP_HEADER` only (single value, proxy-overwritten), via `advanced.ipAddress.ipAddressHeaders` — set whenever the variable is, demo or not. better-auth `getIP` returns null for multi-hop XFF; `trustedProxyHeaders` does not affect client IP |
| Model calls | Counted inside `acceptTurn` tx after the duplicate-receipt return → rollback refunds. Send/regenerate/edit/image count. A guest's translation (cache miss only) and **manual** compression (only when there is something to compress) each run `consumeGuestModelTurnQuota` in a small tx right before the model call. Title generation and in-turn auto-compression do not count: they are bounded by counted turns. That holds only because no HTTP route calls the title model: the runner's post-turn task (started by a counted turn) is the sole caller of `titleTopicFromFirstMessage`; the old `POST /api/topics/[id]/title` let rename-to-default + POST repeat uncounted calls and was removed (`GET` only waits for the task). Any new route that reaches a model must count or be member-only |
| Concurrency | One active turn per topic. In the immediate admission transaction only site-backed turns check other site turns (`json_extract(input, '$.providerConfigId') IS NOT NULL`) and consume model quota. Direct turns can overlap on different topics. |
| Search/fetch | Tool search uses configured browser credentials first for either model source, never falling back to site after failure. Only site tools consume one `search` counter per call; over limit → tool output `{ error: "limit_reached", attemptedProviders: [] }` |
| Uploads | `uploadFile` (skipped when `skipSizeLimit`, i.e. generated images), `presignFile` for direct uploads, and one unit per share fork (inside the write tx, so a failed write refunds it) |
| Import / fork | Conversation import is member-only (`requireMember`): it would bring in messages and files no counted turn or upload produced, which translation/compression could then spend. Fork stays open to guests and counts as an upload |
| Builtin search | `searchMode: "builtin"` (provider-side search) does **not** consume the `search` counter — deliberately left bounded by the model quota × the provider's per-turn cap (Anthropic `max_uses: 5`) |
| Storage | `effectiveQuotaBytes` returns `DEMO_GUEST_STORAGE_MB` for guests |
| Output | Only site models use `DEMO_MAX_OUTPUT_TOKENS`; direct calls use the model's output/context budget |
| Operator inheritance | Without local search use operator search. Automatic auxiliary calls use site policy for shared chats or the direct chat model otherwise. Explicit local overrides run in-browser. Title PATCH, compression and translation PUT save results without invoking a site model. |
| Retention | Hourly sweep: anonymous, `created_at < now-7d`, no session `updated_at >= now-7d`; batches of 100 until a short batch; a guest whose delete fails is excluded (`notInArray`) for the rest of the run instead of re-selected forever, while deleted guests leave the table on their own; blobs + file rows + provider refs first, user row only if no file failed; counter rows older than yesterday dropped |
| Admin users list | `AdminUsersScreen` (`demo` prop = `isDemoMode()`): `list-users` sorted `createdAt` desc, 50 per page with previous/next + total. In demo mode guests are hidden by default (`filterField: "isAnonymous"`, `filterOperator: "ne"`, `filterValue: true` — Better Auth turns the query string `"true"` into `1` for the boolean field) behind a "show guests" toggle that resets to page 1. Never send the filter outside demo mode: `isAnonymous` is a Better Auth field only with the anonymous plugin |

### 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| `DEMO_MODE` set, `CLIENT_IP_HEADER` unset | boot error |
| `DEMO_MODE` unset | `/api/auth/sign-in/anonymous` 404 |
| IP header missing / invalid / multi-value | better-auth 403 `IP_UNAVAILABLE`, `logger.error` |
| IP over `DEMO_GUESTS_PER_IP_DAILY` | 429 `GUEST_IP_LIMIT` (existing guest session skips the counter) |
| Guest on `/update-user`, `/change-password`, `/change-email`, `/delete-user`, `/revoke-*`, `/list-sessions`, `/list-accounts`, `/unlink-account`, `/two-factor/*` | 403 |
| Guest on providers/*, search-providers/*, account/2fa | 403 `auth.guestForbidden` |
| Guest writes non-`chat` model preference slot | 403 `auth.guestForbidden` |
| Guest over model / global limit | 429 `demo.modelLimit` / `demo.globalLimit`, nothing persisted |
| Second site generation on another topic | 409 `demo.busy` |
| Guest over upload limit (upload, presign, fork) | 429 `demo.uploadLimit` |
| Guest translation / manual compression over model or global limit | 429 `demo.modelLimit` / `demo.globalLimit`, model not called |
| Guest on conversation import | 403 `auth.guestForbidden` |
| Anonymous sign-in before setup (`needsSetup`) | better-auth 403 `SETUP_REQUIRED` |

### 5. Good/Base/Bad Cases

- Good: guest sends 10 site-backed messages, 11th gets `demo.modelLimit`; next UTC day works.
- Base: operator lowers a limit mid-day below a stored count → UI shows 0
  remaining (`Math.max(0, …)` in `DemoUsageCard`), consume returns false.
- Bad: operator's title preference points at a private provider → guest
  falls back like any stale preference (must not abort the turn).

### 6. Tests Required

- `browser-turn.integration.test.ts`: direct history retains model names, only the initiator executes, mixed search charges only site calls, and concurrent direct turns do not block site quota admission.
- `demo-usage.service.integration.test.ts`: limit boundary, concurrent
  consume, UTC rollover, tx rollback refunds guest + global.
- `demo-mode.integration.test.ts`: anonymous sign-in refused before setup,
  gets username, IP cap, missing-IP reject, guest auth blocks; acceptTurn limit/busy, output cap,
  upload/storage, operator preference fallback.
- `demo-cleanup.service.integration.test.ts`: stale guest + blobs removed,
  active guest and regular user kept, old counters dropped.
- `auth.integration.test.ts`: anonymous endpoint 404 without flag;
  `/api/instance` includes `demo`.
- `health.service.test.ts`: `/api/health` includes `demo: isDemoMode()` alongside `mobileApi`.
- `env.test.ts`: demo defaults (unset and `""`), boot check.
- `translation.service.integration.test.ts` / `compression.service.integration.test.ts`:
  guest translation and manual compression count one model call; cache hit,
  nothing-to-compress and the auto path do not.
- `conversation-import.service.integration.test.ts`: guest fork counts one
  upload; over the limit → 429 and nothing written.

### 7. Wrong vs Correct

#### Wrong

```ts
// Read-then-write: two concurrent sends both pass the check.
const used = await getCount(userId, "model");
if (used >= limit) throw limitError;
await increment(userId, "model");
```

#### Correct

```ts
// One atomic statement inside the admission tx; rollback refunds.
if (!consumeDemoQuota({ subject: userId, kind: "model", limit, tx })) {
  throw new AppError("RATE_LIMITED", 429, "demo.modelLimit");
}
```

#### Wrong

```ts
// Guest flag lost in the background executor → no counters, no operator creds.
return { userId: row.userId, role: row.input.actorRole };
```

#### Correct

```ts
return { userId: row.userId, role, isGuest: row.input?.actorIsGuest === true };
```
