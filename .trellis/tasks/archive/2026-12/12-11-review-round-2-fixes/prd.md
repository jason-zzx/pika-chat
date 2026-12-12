# Fix bugs found in the second full-project review

## Goal

Fix the 18 defects confirmed in the 2026-12-11 second full-project bug review
(six parallel area reviews: AI/streaming, DB/services/routes, files/auth/share,
chat client, other UI/lib, native shells + CI). Every item below was
re-verified by reading the code after the review; items marked 🧪 were also
reproduced with a throwaway script.

Baseline at review time (branch `feat/reasoning-live-timer` @ 40dc47f):
`pnpm typecheck` clean, `pnpm lint` clean, 1968/1968 tests passing.

Items already fixed or decided in the first review round
(`archive/2026-12/12-04-review-bug-fixes`) are not repeated here.

## D1 — availability / abuse (P1)

### D1.1 🧪 PDF decompression bomb

- `extractDocument` (`src/server/files/extract/index.ts:47`) runs the 100 MiB
  `archiveInflateFailure` bound only for `office` / `ebook`; `extractPdf`
  (`src/server/files/extract/pdf.ts:24-25`, unpdf 1.9.1 → bundled pdf.js)
  decodes every stream fully with no bound, and unpdf's `extractText` reads all
  pages in parallel.
- Measured: a 1.5 MB one-page PDF inflated 1.5 GB, peak RSS 4.8 GB, event
  loop blocked 5.2 s; at the 20 MiB upload limit the process is OOM-killed.
  Reachable by members and demo guests via `POST /api/files`, `completeFile`
  and import (post-commit `extractAndCache`).
- Research (`research/pdf-bomb.md`): Flate content is decoded through native
  `DecompressionStream` (whole stream collected; `/Contents` arrays in
  parallel, which OOM-killed the current code at a 1.5 GB cap with an 818 KB
  file); other filters use the uncapped sync `ensureBuffer`. A per-stream cap,
  a raw-byte pre-scan and worker `resourceLimits` each leave variants open; a
  process-global inflate budget patched into both decode paths bounds them
  all (prototype: ≤ 247 MB RSS, ≤ 0.7 s per refused PDF).
- Decision (user, 2026-12-11, option A over a pypdf-style per-stream cap):
  vendor patch of unpdf's bundled pdf.js + serialized, sequential page
  extraction with a 100 MiB inflate budget, stopping at `MAX_EXTRACTED_CHARS`
  (see `design.md`). Sequential reading measured as fast as today's parallel
  read (300-page PDF 209 vs 203 ms; 3 MB real PDF 82 vs 83 ms) and the early
  stop makes long PDFs faster (30 ms); the only cost is that concurrent PDF
  extractions queue.
- **Requirement:** a PDF whose extraction would decode more than 100 MiB fails
  extraction (`failed`, "PDF inflates beyond the extraction limit") with peak
  memory and event-loop blocking bounded; ordinary PDFs extract as today.

### D1.2 🧪 One prepended byte skips the zip-bomb bound for docx

- `archiveInflateFailure` (`src/server/files/extract/zip.ts:25`) returns `null`
  for a buffer that does not start with `PK\x03\x04`; `extractDocx`
  (`src/server/files/extract/office.ts:88`) calls `mammoth.convertToHtml` with
  no `isZipContainer` check (xlsx `:135`, pptx, epub have it). JSZip (inside
  mammoth) accepts archives with prepended data.
- Measured: `"\0" + bomb.docx` (307 KB) inflated 300 MB through mammoth.
- **Requirement:** an `office` / `ebook` buffer that is not a ZIP container is
  refused before any parser runs, so the inflate bound can never be skipped.

### D1.3 Direct upload: deleting a completed file leaves a reusable POST policy

- `deleteFile` (`src/server/files/file.service.ts:763-780`) removes a
  `complete` row and its object immediately; so do
  `deleteFilesIfUnreferenced` (`:817`) and `discardRejectedDirectUpload`
  (`:203`). The S3 POST policy (`PRESIGN_EXPIRES_SEC`, 900 s; conditions are
  only bucket, key, exact size) stays valid.
- Sequence: presign → POST → complete → delete → POST again with the same
  policy ⇒ an object with no row: never counted by `usageBytes`, never swept by
  `sweepOrphanFiles`; repeatable without bound for members.
- **Requirement (S3 direct mode):** while the policy that created a file can
  still land an object, deleting that file keeps its declared size counted and
  leaves the object to the sweep (same rule as the D2.5 pending-row cancel in
  round 1); after the hold, the sweep removes object and row.
- Decision (user, 2026-12-11) — accepted trade-off: deleting a file within 15 min of its
  upload keeps its size counted until 30 min after the upload; the file
  leaves the list at once. Relay mode and older files are unaffected.

### D1.4 Guests get unlimited model calls through `POST /api/topics/[id]/title`

- The POST handler (`src/app/api/topics/[id]/title/route.ts:34-45`) uses
  `requireActor` and `titleTopicFromFirstMessage`
  (`src/server/services/title.service.ts:79,114`) calls `generateText` with no
  guest quota. `PATCH /api/topics/[id]` accepts `{"title":"New topic"}`
  (`renameTopicSchema` is `trim().min(1)`), which makes the title default
  again, so rename + POST repeats without limit on the operator's shared
  provider. `demo-mode.md` assumes titles are "bounded by counted turns".
- The web client no longer calls the POST (`src/lib/api/topic.ts:43` is GET
  only; no other caller). The runner's own title task
  (`generation-runner.ts:849`) is tied to a counted turn.
- Decision (user, 2026-12-11): remove the unused POST handler; GET
  (wait for the server title task) stays.
- **Requirement:** no HTTP path lets a guest trigger an uncounted title model
  call.

### D1.5 Unreachable models.dev stalls every model resolution

- `hydrateUnsourcedModels` (`src/server/ai/model-fill.ts:77-80`) calls
  `fillMetadataForModelId` once per `default`-sourced model, sequentially; each
  goes through `loadCatalog` (`src/server/ai/model-catalog.ts:225-270`), which
  caches only success and waits up to `FETCH_TIMEOUT_MS` (20 s) per attempt.
  Models the catalog does not know (ollama, vLLM, llama.cpp…) stay `default`
  forever, so they are re-hydrated on every call.
- With models.dev unreachable (dropped egress, region blocks), 3 such models
  add ~60 s to every `resolveAvailableModels`; a send resolves twice (~120 s
  before admission); `/api/models`, `/api/providers`, title, translation,
  assistant and preference saves pay the same, per concurrent request.
- **Requirement:** a failing catalog costs at most one bounded fetch per
  failure-retry window per process, not one per model per request; concurrent
  callers share the in-flight fetch.

## D2 — functional bugs (P2)

### D2.1 Auth rate limits ignore `CLIENT_IP_HEADER` outside demo mode

- `src/server/auth/index.ts:199` sets `ipAddress.ipAddressHeaders` only in
  demo mode; otherwise Better Auth 1.7.28 reads `x-forwarded-for`. Next 16.4.6
  fills a missing XFF with the socket address (`base-server.js:604`, `??=`),
  so direct exposure has correct per-client buckets, but a client-supplied XFF
  is kept: rotating it bypasses the sign-in (3 / 10 s) and two-factor
  (3 / 10 s) limits. Proxies that do not forward XFF, or multi-hop chains
  (≥ 2 XFF entries → Better Auth returns null), put every client in one shared
  bucket.
- Decision (user, 2026-12-11): when `CLIENT_IP_HEADER` is configured it applies
  in every mode; when it is not, behaviour stays as today. Demo mode and its
  env vars stay out of user-facing docs (README, `.env.example`) by project
  convention; only `.trellis/spec` records the contract.
- **Requirement:** with `CLIENT_IP_HEADER` set, Better Auth rate-limits by that
  header in demo and non-demo mode alike.

### D2.2 🧪 Tool-mode answers lose their step boundaries on save

- `persistableParts` (`src/server/ai/generation-stream.ts:446-452`) drops
  `step-start`; checkpoints and the final save use it
  (`generation-runner.ts:569`). `convertToModelMessages` splits a multi-step
  assistant message on `step-start` (`node_modules/ai/dist/index.js:7848`).
- Effect: every later turn of a `searchMode: "tool"` topic replays
  `assistant[tool-call, text "Answer"] → tool[result] → user`, i.e. the answer
  before the results it was based on, for every provider format.
  Stored schema and `uiPartsFromJson` already accept `step-start`;
  `MessageItem` and share export already skip it.
- Decision (user, 2026-12-11): new turns only. Answers stored since v0.4.0
  (dfd4c6d, 2026-11-13) keep their current replay order; no backfill and no
  replay-time reconstruction.
- **Requirement:** new turns persist `step-start`, and replay of a multi-step
  answer yields `assistant[tool-call] → tool[result] → assistant[text]`.

### D2.3 Top safe-area inset lost at `md`+ (regression from 82783ee)

- `AppShell.tsx:50` turned `pt-[env(safe-area-inset-top)]` into
  `border-t-[length:env(safe-area-inset-top)] border-t-sidebar`; at `md`+
  `md:peer-data-[variant=inset]:border` (`border-width: 1px`, later and more
  specific) overrides it. Android is edge-to-edge (`MainActivity.kt:122`), so
  landscape phones (≈ 800–930 CSS px) and tablets put `InsetHeader` under the
  status bar.
- **Requirement:** at every width the inset's content starts below
  `env(safe-area-inset-top)`; below `md` the `--sidebar` band still runs under
  the status bar; desktop (inset > 0 = 0) looks unchanged.

### D2.4 Docker image (incl. `:latest`) ships when the release is invalid

- `.github/workflows/release.yml`: `build-and-push` (`:119`) needs only
  `build-docker` (← `quality-gate`); the tag-vs-`package.json` version check
  lives in `build-desktop` / `build-android`, and `create-release` (`:353`)
  needs all three.
- A mismatched tag, or any failed desktop/Android job, skips the GitHub
  Release but still pushes `:X.Y.Z`, `:vX.Y.Z`, `:X.Y` and `:latest`.
- Decision (user, 2026-12-11): the version check runs once in `quality-gate`,
  and `build-and-push` waits for `build-docker`, `build-desktop` and
  `build-android`, so the image and the GitHub Release publish together or not
  at all (the image publishes later; a flaky native runner holds it until
  re-run).
- **Requirement:** a tag whose version does not match `package.json` builds
  nothing past `quality-gate`; a failed desktop or Android build pushes no
  Docker tags.

### D2.5 Desktop on multi-user Linux: shared `/tmp/pika-chat` blocks startup

- `native/desktop/src/main.ts:44-45` uses `join(tmpdir(), "pika-chat")` /
  `"pika-share"`; `start()` runs `rmSync(..., { force: true })` (`:168-169`)
  before the window exists, and `void app.whenReady().then(start)` (`:155`)
  has no rejection handler. A directory owned by another user makes `rmSync`
  throw EACCES/EPERM, the app never shows a window and keeps the
  single-instance lock; a later-created foreign directory is silently reused
  for downloads (`mkdirSync({ recursive: true })`, `:534`).
- **Requirement:** download / share temp files live in a per-user directory
  the app owns; startup cleanup cannot be blocked by another user.

## D3 — minor (P3)

### D3.1 Live reasoning timer restarts at 0 on remount (current branch)

- `ReasoningBlock.tsx:44-52` takes `startMs = Date.now()` inside the effect,
  i.e. at block mount. Switching topics and back (pooled stream keeps running,
  ChatView remounts) or reloading mid-phase shows "Thinking (0.0s)" again.
  The server sends `reasoningMs` only when a phase ends
  (`generation-turn.ts:854-870`).
- Decision (user, 2026-12-11): keep the elapsed time across a remount within
  the same page (topic switch and back); after a reload the count may restart
  from 0. No server change.
- **Requirement:** switching away from and back to a topic whose answer is
  still thinking continues the count from the phase's first render.

### D3.2 Model preferences: two failed quick changes show an unsaved choice

- `useUpdateModelPreferences` (`src/hooks/use-model-preferences.ts:30-44`)
  restores `context.previous` on error; overlapping mutations make the second
  one's `previous` the first one's unsaved optimistic value.
  `ModelPreferencesScreen.tsx:73-80` builds each save from the cache, and the
  pickers are disabled only while the query is pending.
- **Requirement:** after any sequence of failed saves the screen shows the
  server's stored preferences.

### D3.3 Translation ignores the model's output limit and the guest cap

- `translation.service.ts:112-119` calls `generateText` with no
  `maxOutputTokens`; chat turns use `resolvedMaxOutputTokens(selected,
  isGuest)` (`generation-turn.ts:787`).
- **Requirement:** translation passes the same output cap a chat turn with that
  model and actor would use.

### D3.4 ZIP export: long emoji filenames crash the export, long names lose the extension

- `assignZipNames` (`src/components/share/export-zip.ts:24-29`) slices to 120
  UTF-16 code units, which can split a surrogate pair; `encodeURIComponent`
  (`:67-70`) then throws `URIError` and the whole export fails (verified in
  Node). Names over 120 chars also lose their extension.
- **Requirement:** truncation never splits a code point and keeps the
  extension; any filename exports.

### D3.5 Temporary chat can be purged while a turn is running

- `acceptTurn` (`generation.service.ts` ~505) never touches
  `topics.updatedAt`; only `finalizeGeneration` (`:845`) bumps it.
  `purgeIdleTemporaryTopics` (`topic.service.ts:228-256`, hourly) deletes
  `temporary && updatedAt < now − 24h` with no active-generation check, which
  aborts a running turn. `temporary-chat.md` §5 says a follow-up refreshes
  `updatedAt`.
- **Requirement:** the purge never deletes a temporary topic whose generation
  is queued, running or stopping.

### D3.6 Failed auto-update install leaves local mode stopped

- `native/desktop/src/updater.ts:44-48` awaits `beforeInstall()` (deletes the
  temporary topic, shuts the local server down) and then calls
  `quitAndInstall()`; in electron-updater 6.8.11 a failed install (cancelled
  pkexec, missing dpkg/apt, AppImage without `APPIMAGE`) does not quit, so the
  app keeps running against a stopped local server.
- **Requirement:** when the install does not quit the app, local mode is
  running again.

### D3.7 Long titles silently drop native notifications and share links

- Host validators: desktop `notifyInput.title` `.max(200)`, `shareLinkInput`
  `.max(500)` (`native/desktop/src/main.ts:48,53`); Android
  `RemoteBridge.kt:98,109` the same limits. The web sends raw titles
  (`ChatPoolBridge.tsx:120-124`, `SharesScreen.tsx:145`,
  `CreateShareLinkDialog.tsx:204`); topic titles have no length limit
  (`renameTopicSchema`, import schema).
- **Requirement:** a topic or share with any title length still produces the
  notification / share sheet.

### D3.8 Docker image without compose stores attachments in the container layer

- `Dockerfile:28-36` sets `DATABASE_PATH=/data/files/pika-chat.db` and
  prepares `/data/files` as the volume, but not `FILE_STORAGE_DIR`; storage
  falls back to `.data/files` (`src/server/files/storage.ts:265`) =
  `/app/.data/files`. Compose files set it, so only `docker run` is affected.
- **Requirement:** the image's default attachment directory is `/data/files`.

## Acceptance criteria

- [x] D1.1 Single-stream, many-pages and `/Contents`-array PDF bombs fail
      extraction with "PDF inflates beyond the extraction limit"; ordinary
      multi-page PDFs extract the same text as before; the Docker image
      still builds with the patch (`pnpm build` standalone passed and bundles the
      patched pdf.js; the Docker image itself was not built locally).
- [x] D1.2 `"\0" + docx` (and any non-ZIP office/ebook buffer) is refused
      before mammoth / SheetJS / epub parsing.
- [x] D1.3 In direct mode, delete → re-POST with the old policy cannot leave
      an uncounted, unswept object; usage drops after the hold.
- [x] D1.4 A guest cannot trigger a model call through the title route.
- [x] D1.5 With the catalog failing, N `default` models cost one fetch attempt
      per retry window, and concurrent callers share it.
- [x] D2.1 With `CLIENT_IP_HEADER` set and demo off, the rate limiter keys on
      that header; unset keeps today's behaviour.
- [x] D2.2 A new tool-mode answer persists `step-start` and replays in step
      order.
- [x] D2.3 Inset top spacing equals the safe-area inset at `md`+ as well.
- [x] D2.4 A version-mismatched tag stops after `quality-gate`; a failed
      native build pushes no Docker tags.
- [x] D2.5 A foreign-owned `/tmp/pika-chat` no longer blocks desktop startup.
- [x] D3.1–D3.8 behave as their requirement states.
- [x] Regression tests where practical; `pnpm typecheck`, `pnpm lint`,
      `pnpm test` pass; `native/desktop` typecheck passes.
- [x] Specs updated where contracts change; no README / `.env.example` changes
      for demo-mode or `CLIENT_IP_HEADER`.

Done 2026-12-12: 12 commits (2965f7c..16cea25); `pnpm typecheck`, `pnpm lint`,
`pnpm test` 1997/1997, `native/desktop` typecheck + 10/10 tests. Not verified at
runtime: Docker image build, D2.3 on a device, D3.6 in Electron, D2.4 until the
next tag.

## Out of scope

- Per-account sign-in failure lockout (would close the direct-exposure XFF
  spoof for D2.1; separate feature).
- Documenting `CLIENT_IP_HEADER` / demo mode for users.
- Items deferred in round 1 (Android per-server cookie isolation, CSP header,
  rewriting stored media types).
