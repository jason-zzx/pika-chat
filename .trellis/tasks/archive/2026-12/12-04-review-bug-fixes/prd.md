# Fix bugs found in full-project review

## Goal

Track every defect found in the 2026-12-03 full-project bug review (six
parallel area reviews: AI/streaming, DB/services/routes, files/auth/share,
chat client, other UI/lib, native shells + CI) and fix them in priority order.

**This pass (deliverable 1):** fix the three security issues S1–S3 only. Every
other item stays listed here as backlog for later passes of this same task (no
child tasks).

Baseline at review time: `pnpm typecheck` clean, `pnpm lint` clean, 1879/1879
tests passing. ✅ = re-verified by reading the code after the review.

## Deliverable 1 — security (this pass)

### S1 ✅ Stored XSS through public share file links

- `storedMediaType` (`src/server/files/file.service.ts`) persists the
  client-declared media type; `classifyFile` (`src/lib/files/media-types.ts`)
  still accepts the file by extension (e.g. `image/svg+xml` + `x.txt` → text).
- `servesInline` (`src/app/api/_lib/file-response.ts`) serves every `image/*`
  inline, so the SVG renders as a scriptable document on the app origin via
  `/api/shares/<id>/files/<fileId>` (relay) or on the bucket origin (S3 direct
  access). There is no CSP.
- **Requirement:** only the media types classification itself recognizes
  (`IMAGE_MEDIA_TYPES`, `AUDIO_MEDIA_TYPES`, `VIDEO_MEDIA_TYPES`,
  `PDF_MEDIA_TYPE`) may be served `inline`; every other stored type is served
  `attachment`. Applies to both relay and presigned-GET paths, and to rows
  already in the database.

### S2 ✅ Admin role-hierarchy bypass via non-string `userId`

- `readBodyUserId` (`src/server/auth/hierarchy.ts`) returns `undefined` for a
  non-string/non-number `userId`, and the hook then lets the request through.
  Better Auth validates later with `z.coerce.string()`, turning `["<id>"]`
  into `"<id>"`.
- Effect: an `admin` can `set-user-password` / `ban-user` the super_admin, or
  `set-role` themselves to `super_admin`.
- **Requirement:** a hierarchy-guarded request whose body carries a `userId`
  the hook cannot read as a plain string/number is rejected with `FORBIDDEN`.

### S3 ✅ Branch `workflow_dispatch` publishes a full release

- `.github/workflows/release.yml` allows `workflow_dispatch`; on a branch
  (e.g. `main`) `build-and-push` tags the manifest `latest` and
  `create-release` runs `gh release create main`, producing a non-prerelease
  "Latest" release whose `latest*.yml` electron-updater auto-installs.
- The step-level `if: github.ref_type == 'tag'` version checks show branch
  dispatch is meant to build artifacts for testing.
- **Requirement:** a branch dispatch may still build (docker digests, desktop,
  Android artifacts) but must never push the multi-arch manifest/tags or
  create a GitHub Release. Tag pushes and tag dispatches behave as before.

### Acceptance criteria (this pass)

- [x] A file stored as `image/svg+xml` (or any non-whitelisted `image/*`,
      `audio/*`, `video/*`) is served `Content-Disposition: attachment` on
      `GET /api/files/[id]` and the share file route, relay and presigned.
- [x] PNG/JPEG/GIF/WebP, PDF, and whitelisted audio/video stay `inline`.
- [x] `set-user-password`, `ban-user`, `set-role` with `userId: ["<id>"]`
      return 403 `FORBIDDEN` for an `admin` actor.
- [x] Existing hierarchy behaviour for string ids is unchanged.
- [x] `build-and-push` and `create-release` only run when
      `github.ref_type == 'tag'`.
- [x] Regression tests cover S1 and S2; `pnpm typecheck`, `pnpm lint`,
      `pnpm test` pass.
- [x] Specs updated: attachments serving rule, auth hierarchy hook input
      rule, release gating.

## Deliverable 2 — availability / abuse (P1, current pass)

Decisions (user, 2026-12-05):

- **D2.1 Zip bomb:** before any docx/xlsx/pptx/epub parser runs, stream-inflate
  every entry (JSZip `internalStream`) and fail extraction once the total
  inflated size exceeds 100 MiB; dedupe the epub spine.
- **D2.2 Body size:** `POST /api/files` and the conversation import route
  reject a missing or oversized `Content-Length` before reading the body
  (upload: max file size + 64 KiB; import: remaining storage quota + JSON
  margin). No `proxy.ts` (Next 16 buffers/truncates proxied bodies at 10 MB).
  JSON routes stay behind the reverse proxy's body limit (documented).
- **D2.3 Guests:** translate and compress consume the guest model quota (and
  the global one) only when they actually call the model (cache hit /
  nothing-to-compress are free). Guests cannot import conversations (403
  `auth.guestForbidden`). Forking a share consumes one guest `upload` unit,
  refunded if the write fails.
- **D2.4 Builtin search:** unchanged — bounded by the model quota (≤ turns ×
  provider max uses); documented in the demo-mode spec.
- **D2.5 S3 direct upload (full fix):** presign takes the declared size,
  checks size/quota and consumes the guest upload unit; the policy allows
  exactly that size; the row tracks an upload state (`pending` /
  `cancelled` / `complete`); pending rows count their declared size; delete of
  a pending row cancels it (row kept for the sweep) instead of removing it —
  the cancelled row keeps its declared size counted for 2 × the policy
  lifetime and the sweep reclaims it after that, because the policy can still
  land an object behind it (found during implementation: releasing the quota
  at cancel time reopened the uncounted-bytes hole); complete only finalizes a `pending` row and is idempotent on a
  completed one (also closes the P2 "re-call completeFile" item).
- **D2.6 Demo setup:** anonymous sign-in is refused until a `super_admin`
  exists.

Acceptance (this pass): each decision above has a regression test where a
test is practical; `pnpm typecheck`, `pnpm lint`, `pnpm test` pass; specs
(`demo-mode.md`, `chat-attachments.md`) updated. — done 2026-12-05 (D2.1–D2.6;
D2.5 also closes the P2 "re-call completeFile" item).

## Deliverable 3 — functional bugs (P2, current pass)

All items re-verified against the code on 2026-12-05. Decisions (user,
2026-12-06): Android cookie isolation is deferred; the Linux plain-text
secrets fallback is accepted; Stop before `data-topic` is deferred to the
announce, with an optimistic UI.

- **D3.1 Tool errors (`generation-turn.ts`):** `toUIMessageStream` passes
  `redactToolErrors: false`, so tool input/execute errors reach the UI with the
  same text the model received and no longer mark the turn `failed`; `onError`
  only sees real stream errors.
- **D3.2 Start chunk id (`generation-turn.ts`):** neither
  `createUIMessageStream` nor `toUIMessageStream` receives `originalMessages`
  (no `onEnd`/`onFinish` uses it); the start chunk always carries the
  placeholder id, even when the frozen history ends with an assistant message.
- **D3.3 Reasoning effort:** validated in `prepareSendTurn` /
  `prepareRegenerateTurn` (before admission, 400 `model.effortUnavailable`);
  the runner trusts the admitted value. `openai-compatible` keeps
  `providerOptions.openaiCompatible.reasoningEffort`; `claude` / `google` use
  the ai@7 top-level `reasoning` call option. For native formats a value
  outside the SDK levels (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`,
  `max`) is rejected at validation.
- **D3.4 Malformed bodies:** `withErrorHandling` maps `SyntaxError` (JSON body)
  to 400 `validation.failed`; the two multipart routes (`/api/files`, topic
  import) turn a `formData()` failure into their existing 400.
- **D3.5 Model preferences:** the PATCH validates only slots whose pair differs
  from the stored one; an unchanged stale slot is kept as is.
- **D3.6 Stop before `data-topic` (`ChatView.tsx`, `chat-pool.ts`):** a Stop
  while the send is not announced yet does not abort the fetch; the pool entry
  records the request and, when `data-topic` arrives (even with no view
  attached), calls `stopChatStream(streamId)` and aborts the local stream at
  once. Optimistic UI: from the click the view shows the turn as stopped (no
  Stop button, no pending indicator), while sending stays disabled until the
  Chat settles; the view then converges to the persisted state. A send that
  fails before announcing clears the request and shows its error as today.
- **D3.7 Regen across a session-created topic leave:** `regen` records its
  topic; every reader uses the regen of the active topic only, so a fresh
  draft is not locked and its Stop cannot stop another topic's regeneration.
- **D3.8 Context tokens:** strict integer parse (`/^\d+$/` after trim); other
  input shows `invalidContext`.
- **D3.9 Search provider dialog:** the form state lives in a component inside
  `DialogContent`, so every open starts from the stored setting with an empty
  key field.
- **D3.10 IME Enter:** `shouldSendOnEnter` also ignores `keyCode === 229`.
- **D3.11 Android old WebView:** `onCreate` installs the shell theme listener
  and appearance script only when `RemoteBridge.supportsRequiredFeatures()`.
- **D3.12 Desktop Linux without keyring:** when `safeStorage` encryption is
  unavailable on Linux, `setUsePlainTextEncryption(true)` before reading or
  writing `secrets.bin`.
- **D3.13 Desktop remote guards:** `setHotkey` accepts only accelerators made
  of known modifiers (at least one non-Shift) plus one non-modifier key; remote
  (non-local) views also guard `will-redirect` to a foreign origin in the main
  frame (prevent + open externally), like `will-navigate`.

Acceptance (this pass): regression tests for D3.1–D3.10 and D3.13 where a test
is practical; `pnpm typecheck`, `pnpm lint`, `pnpm test` pass; native desktop
typecheck passes; specs updated (`error-handling.md`, `model-preferences.md`,
`chat-generation-lifecycle.md`, `native-shell.md` as touched). — done 2026-12-06
(D3.1–D3.13; specs also: `component-guidelines.md`; Android not compiled here).

## Deliverable 4 — minor (P3, current pass)

All items re-verified against the code on 2026-12-06. Decisions (user,
2026-12-06): admin users list gets pagination plus a demo guest toggle; share
file presigned GETs are shortened to 5 minutes. The other approaches below are
the proposed defaults (no objection raised).

- **D4.1 Search case folding (`search.service.ts`, `db/client.ts`):** register
  a deterministic SQLite function `casefold` (JS `toLowerCase()`, null-safe)
  next to `file_category`; both queries match with
  `instr(casefold(col), casefold(query)) > 0`; `escapeLike` is removed.
- **D4.2 Admin users list (`AdminUsersScreen.tsx`):** `listUsers` sorted by
  `createdAt` desc, 50 per page, previous/next controls with the total; in
  demo mode anonymous guests are hidden by default (`isAnonymous` filter) with
  a "show guests" toggle. The filter is only sent in demo mode (the field
  exists in Better Auth only when the anonymous plugin is registered).
- **D4.3 Theme preference (`use-update-theme-preference.ts`):** one shared
  module-level store (zustand) holds the optimistic preference for every
  control (sidebar + settings mode, preset). Writes are serialized and only the
  latest value is sent; a failure reverts to the last server-confirmed value
  only when no newer value is pending; `router.refresh()` runs once the queue
  drains; the server prop is not synced while a write is pending.
- **D4.4 Search provider reorder:** the reorder mutation writes the PATCH
  response (full list) into the query cache on success, so the buttons
  re-enable on the new order.
- **D4.5 TOTP whitespace (`TwoFactorForm.tsx`, `TwoFactorCard.tsx`):** the code
  is normalized with `replace(/\s+/g, "")` before shape dispatch / verify.
- **D4.6 Sidebar role label:** `Layout.userMenu.admin` / `.user` keys (en +
  zh-CN); every role is translated.
- **D4.7 ZIP export links (`export-zip.ts`):** `encodeURIComponent` plus
  `(`/`)` → `%28`/`%29`. (`?` was already replaced by `assignZipNames`; `#` and
  unbalanced parentheses were the real breakage.)
- **D4.8 Mid-list reconnect failure (`ChatView.tsx`):** the status-error effect
  marks `liveMessageId` when it is in the list (falls back to the tail);
  `markAssistantOutcome` takes the error message; `failureShownInTranscript`
  reads the same target message.
- **D4.9 DB error after claim (`generation-runner.ts`):** the post-claim steps
  of `claimAndStart` run under a try; on failure the registered live entry is
  removed, the row and placeholder are closed `failed` via `persistTerminal`
  (generic message), and it returns null. `sweepQueued` catches/logs the
  fire-and-forget `ensureGenerationRunning`.
- **D4.10 Guest purge (`demo-cleanup.service.ts`):** batches of 100 until a
  short batch; a guest whose delete fails is excluded (`notInArray`) for the
  rest of the run and retried next run (simplified from a keyset cursor in the
  ponytail pass).
- **D4.11 Image batch cleanup (`image/turn.ts`):** the turn's own
  `cleanupStoredFiles` is removed; the runner's `cleanupGeneratedFiles` is the
  single owner (it also keeps files when a shutdown abandons the write).
- **D4.12 Admission (`generation.service.ts`):** the in-transaction receipt
  re-check runs first for new and existing topics (a duplicate request id on a
  new topic returns the winner, never `demo.busy`); the post-catch request id
  lookup is removed (unreachable under the immediate transaction); the only
  remaining unique violation — a reused client user-message id — maps to 409
  `message.idConflict` (en + zh-CN).
- **D4.13 Remove user (`user-delete.service.ts`):** like `deleteAssistant`, one
  immediate transaction collects the user's topic ids, calls
  `markGenerationsForDeletedTopics` and deletes the user row; after commit
  `discardGenerationsForTopic` runs per topic (guest purge shares it).
- **D4.14 Share revocation:** the share file route's presigned GET lives 5
  minutes and its redirect is cached at most 60 s; `/api/files/[id]` keeps 1 h.
- **D4.15 Chat pool (`chat-pool.ts`, `ChatView.tsx`):** `maybeEvict` also keeps
  an entry with `sendActive` (true during a resume round-trip, where the SDK
  still reports `ready`), and `resumeGeneration` re-checks eviction when it
  ends. `regenActive` becomes a count: the pre-POST start increments, the
  post-POST call only records the generation id, `noteRegenFinished`
  decrements and clears flags at zero, and clears `generationId` only when it
  is the finishing regen's own id.
- **D4.16 IME Escape (`UserMessageEditor.tsx`):** Escape is ignored while
  composing (`isComposing` or `keyCode === 229`).
- **D4.17 Desktop nav state (`native/desktop/src/main.ts`):** `webNavReady` is
  cleared on main-frame `did-navigate` (committed cross-document) instead of
  `did-start-navigation`, so navigations cancelled by `will-navigate` /
  `will-redirect` keep it.

Acceptance (this pass): regression tests for D4.1–D4.16 where a test is
practical; `pnpm typecheck`, `pnpm lint`, `pnpm test` pass; native desktop
typecheck passes; specs updated as touched (`chat-generation-lifecycle.md`,
`chat-attachments.md`, `demo-mode.md`, `state-management.md`,
`native-shell.md`). — done 2026-12-06 (D4.1–D4.17; specs also: `search.md`,
`image-generation.md`, `chat-share.md`, `auth-guidelines.md`, `theming.md`,
`component-guidelines.md`, `hook-guidelines.md`, `quality-guidelines.md`;
D4.9 and D4.17 have no automated test).

## Backlog (later passes)

### P1 — availability / abuse (public demo especially)

- [ ] ✅ Zip bomb: `src/server/files/extract/pptx.ts`, `epub.ts`, `office.ts`
      have no decompressed-size bound; one small upload can OOM the process.
- [ ] ✅ `src/app/api/files/route.ts` (and topic import) buffers the whole
      body via `formData()` / `arrayBuffer()` before the size check; no
      proxy/middleware body limit.
- [ ] ✅ Guests bypass model quota: `/api/translate`, `/api/topics/[id]/compress`
      and conversation import never call `consumeDemoQuota`; import also skips
      the daily upload quota.
- [ ] Guests' `searchMode: "builtin"` provider-side search is not counted
      against `DEMO_DAILY_SEARCH_CALLS` (`src/server/ai/generation-turn.ts`).
- [ ] S3 direct upload: presign has no quota check; the POST policy is
      reusable for 900 s (overwrite after `completeFile`, row size stale);
      presign → delete row → upload leaves an untracked object
      (`file.service.ts` presign/complete, `storage.ts`).
- [ ] ✅ Demo mode: anonymous sign-in does not check setup is done, so the
      first guest flips `needsSetup` and locks `/setup`
      (`src/server/auth/index.ts`, `instance-settings.service.ts`,
      `setup.service.ts`).

### P2 — functional bugs

- [x] ✅ `generation-turn.ts` `toUIMessageStream({ onError })`: ai@7 defaults
      `redactToolErrors` to true, so any tool error (invalid input, unknown
      tool, execute throw) sets `sawFailure` → whole turn `failed` with
      "provider unreachable" even when the model recovers.
- [x] `generation-turn.ts` passes `originalMessages`; when history ends in an
      assistant message (delete a user message, then regenerate) the SDK
      reuses that id for the `start` chunk instead of the placeholder id.
- [x] ✅ `ChatView.tsx` `handleStop`: Stop before `data-topic` arrives only
      aborts the local fetch; the server keeps generating (orphan topic on a
      new chat; answer re-attaches on an existing topic).
- [x] `ChatView.tsx`: URL leaving a session-created topic does not reset
      `regen`; the fresh draft's composer stays locked and Stop stops the
      other topic's regeneration.
- [x] ✅ `completeFile` on an already-completed file double-counts its bytes
      against quota and, on rejection, deletes it without the
      `isFileReferenced` check. (closed by D2.5)
- [x] ✅ `ModelPreferencesScreen.tsx`: one stale preference slot makes every
      save fail (`model.notAvailable`) because all four slots are re-sent.
- [x] ✅ `ModelEditorDialog.tsx` context tokens use `parseInt`: `128k` → 128,
      truncating replies and forcing compression every send.
- [x] ✅ `SearchProvidersScreen.tsx` dialog reset only runs on
      `onOpenChange(true)`, which a controlled open never fires; a cancelled
      API key is later saved over the stored one.
- [x] ✅ `enter-to-send.ts`: no `keyCode === 229` check; Safari IME
      confirmation Enter sends the message.
- [x] ✅ `with-error-handling.ts`: malformed JSON / non-multipart bodies
      return 500 "unhandled error" instead of 400.
- [x] Reasoning effort only mapped for openai-compatible (ignored for Claude /
      Gemini native); effort validated after admission so a bad value burns
      guest quota (`generation-turn.ts`).
- [x] ✅ Android `MainActivity.kt`: `addWebMessageListener` /
      `addDocumentStartJavaScript` called without WebView feature checks;
      old system WebView crashes at launch.
- [ ] Android: one global CookieManager; two servers on the same host but
      different ports clobber each other's sessions and removal logs out both.
      (deferred by the user 2026-12-06; full fix = one WebView Profile per
      server, needs device testing)
- [x] Desktop `local-server.ts`: Linux without keyring → `safeStorage`
      unavailable → local mode never starts, no recovery path.
- [x] Desktop `main.ts`: any remote origin can register an arbitrary
      persistent global hotkey (`setHotkey`); remote views don't guard
      `will-redirect` to foreign origins.

### P3 — minor

- [x] Search `LIKE` is ASCII-only case-insensitive (`search.service.ts`).
- [x] Admin users list capped at 100, no pagination; demo guests fill it
      (`AdminUsersScreen.tsx`).
- [x] Theme preference controls overwrite each other / roll back to the wrong
      state under fast clicks (`use-update-theme-preference.ts`).
- [x] Search provider reorder: a fast second click recomputes from the stale
      order (`SearchProvidersScreen.tsx`).
- [x] TOTP `123 456` (inner space) is routed to backup-code verification
      (`TwoFactorForm.tsx`, `TwoFactorCard.tsx`).
- [x] Sidebar role label not translated for admin/user (`SidebarUserMenu.tsx`).
- [x] ZIP export links use `encodeURI`; `#`/`?` in filenames break
      (`export-zip.ts`).
- [x] Failed reconnect of a mid-list answer marks the tail answer failed
      (`ChatView.tsx` status-error effect).
- [x] DB error after claim leaves a `running`/`stopping` row and an unhandled
      rejection (`generation-runner.ts`).
- [x] Guest purge: 100-row batch, no ORDER BY; persistently failing deletes
      can stall it (`demo-cleanup.service.ts`).
- [x] Failed/stopped image batch deletes generated files twice (warning noise
      only) (`image/turn.ts`, `generation-runner.ts`).
- [x] Duplicate `requestId` on a new topic returns 409 `demo.busy` for guests;
      constraint failures during admission map to wrong errors
      (`generation.service.ts`).
- [x] Admin `removeUser` does not stop the target's in-flight generations.
- [x] Share revocation does not stop presigned-GET access for up to 1 h
      (S3 direct access; inherent to presigned URLs).
- [x] Chat pool: entry can be evicted during a resume round-trip; failed
      second regeneration clears a running one's pool flags (`chat-pool.ts`).
- [x] IME Escape in `UserMessageEditor.tsx` closes the editor.
- [x] Desktop `did-start-navigation` clears `webNavReady` for navigations
      `will-navigate` then cancels.
- [x] Demo-mode instance before setup / UI items above that need product
      decisions are re-confirmed before their pass.

## Out of scope for this pass

- Rewriting the stored media type at upload time (defence in depth for S1);
  the serve-side allowlist covers new and existing rows.
- Adding a CSP header.
- Removing `workflow_dispatch` from `release.yml`.
