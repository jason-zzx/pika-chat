# Design — review round 2 fixes

Each section names the boundary that owns the fix, the change, and what it
deliberately does not do. IDs match `prd.md`.

## D1 — availability / abuse

### D1.1 PDF bound — process-global inflate budget

Evidence and rejected options: `research/pdf-bomb.md`. In short, pdf.js
decodes Flate content through native `DecompressionStream` (whole stream
collected, `/Contents` arrays in parallel) and everything else through the
uncapped sync `DecodeStream.ensureBuffer`; neither a per-stream cap, a raw
pre-scan nor worker `resourceLimits` bounds all variants.

- **Vendor patch** (`pnpm patch unpdf@1.9.1` → `patches/unpdf@1.9.1.patch`,
  `patchedDependencies` in `pnpm-workspace.yaml`), two hunks in
  `dist/pdfjs.mjs`, each debiting `globalThis.__pikaPdfInflateBudget` and
  throwing `PDF inflates beyond the extraction limit` when it drops below 0:
  the native chunk loop in `asyncGetBytesFromDecompressionStream`, and
  `DecodeStream.ensureBuffer` before it allocates. Unset global → `NaN`, no
  effect. pnpm refuses to install if the version or minified text changes.
- **`extractPdf`** (`src/server/files/extract/pdf.ts`):
  - a module-level promise chain serializes PDF extractions (the budget is
    process-global);
  - sets the budget to 100 MiB (same as the archive bound) before
    `getDocumentProxy`, so xref / object streams count;
  - reads pages one by one (replacing unpdf's parallel `extractText`) and stops
    once the joined text reaches `MAX_EXTRACTED_CHARS` (100 000), so large
    legitimate PDFs stay far below the budget;
  - `loadingTask.destroy()` in `finally`;
  - budget `< 0` afterwards → `failed` ("PDF inflates beyond the extraction
    limit"); this post-check makes the outcome deterministic because pdf.js
    catches the native-path throw and may swallow the sync one
    (`ignoreErrors`).
- **Dockerfile** `deps` stage copies `patches/` with the lockfile before
  `pnpm install --frozen-lockfile`.
- Measured with the prototype (128 MiB): every bomb variant refused at
  ≤ 247 MB RSS, ≤ 0.7 s, ≤ 232 ms event-loop lag; ordinary PDF unchanged.
- Tests generate small bombs in-process (zlib-deflated spaces; single stream,
  many pages, `/Contents` array) sized just above the budget, plus an
  ordinary multi-page PDF; keep them small so the suite's memory stays low.

### D1.2 Fail closed on non-ZIP office/ebook buffers

- Owner: `archiveInflateFailure` (`src/server/files/extract/zip.ts`), which
  `extractDocument` already runs before every `office` / `ebook` parser.
- Change: a buffer without the `PK\x03\x04` signature returns
  `extractionFailure("not a ZIP container")` instead of `null`. `office` is
  only docx/xlsx/pptx and `ebook` only epub (`media-types.ts`), all ZIP, so no
  legitimate input is lost. The per-extractor `isZipContainer` checks stay
  (they serve direct extractor calls); `extractDocx` needs none because the
  bound now refuses first.
- Doc comment on `archiveInflateFailure` updated ("a non-zip buffer is
  refused").

### D1.3 Hold deleted files while their POST policy can still land

- Owner: `file.service.ts`. One helper replaces the immediate
  object-then-row delete in `deleteFile` (complete branch),
  `deleteFilesIfUnreferenced` and `discardRejectedDirectUpload`:
  - direct access on (`S3_DIRECT_ACCESS`, the only mode with POST policies)
    and `createdAt` newer than `PRESIGN_EXPIRES_SEC` → set
    `uploadState = "cancelled"` (row kept, object kept);
  - otherwise → delete object, then row (today's behaviour).
- Existing machinery does the rest: `usageBytes` counts a cancelled row for
  `CANCELLED_UPLOAD_HOLD_MS` (2 × policy lifetime) from `createdAt`;
  `sweepOrphanFiles` deletes object + row after that, so an object re-POSTed
  during the hold is removed with the row.
- Provider file references: `deleteProviderFileReferences` runs only on the
  real delete path (the sweep already calls it).
- User-visible trade-off (same as round-1 D2.5 for pending rows): deleting a
  file uploaded within the last 15 min keeps its size counted for up to
  30 min after upload. The file disappears from lists immediately (lists show
  only `complete` rows — verify during implementation).

### D1.4 Remove the unused title POST

- Delete the `POST` export from `src/app/api/topics/[id]/title/route.ts` and
  `generateTopicTitleSchema` if nothing else uses it. The runner's title task
  (`generation-runner.ts:849`) stays the only caller of
  `titleTopicFromFirstMessage`. GET (wait for the title task) is unchanged.
- Spec: `temporary-chat.md` row for `POST /api/topics/:id/title`, and any
  other spec mention, updated.

### D1.5 Catalog failure is cached and the fetch is shared

- Owner: `loadCatalog` (`src/server/ai/model-catalog.ts`).
  - In-flight sharing: concurrent callers await the same promise.
  - Failure memo: a failed fetch records `failedAt`; for
    `CATALOG_RETRY_MS` (15 min) `loadCatalog` returns `null` without
    fetching. Success still caches for 24 h.
- `hydrateUnsourcedModels` switches to `fillMetadataForModelIds` (one catalog
  load per batch, the existing batch helper) so a cold cache does not even
  start N lookups.
- Residual: the first request after each retry window can still wait up to
  `FETCH_TIMEOUT_MS` (20 s) once; accepted.

## D2 — functional bugs

### D2.1 `CLIENT_IP_HEADER` in every mode

- `src/server/auth/index.ts`: `advanced.ipAddress.ipAddressHeaders =
  [CLIENT_IP_HEADER]` whenever the variable is set (demo still requires it at
  boot via `instrumentation.ts`). Unset → Better Auth default, unchanged.
- No README / `.env.example` change (project convention: demo-mode settings
  are undocumented). `auth-guidelines.md` / `demo-mode.md` record the rule.

### D2.2 Persist `step-start`

- `persistableParts` (`generation-stream.ts`) keeps `step-start` and still
  drops `data-*`. Stored schema / `uiPartsFromJson` already accept it;
  `MessageItem` and share export already skip it. Checkpoints and the final
  write both go through this function. No backfill (decision).

### D2.3 Safe-area top at `md`+

- `AppShell.tsx`: add a top margin for the `md`+ inset layout,
  `md:peer-data-[variant=inset]:mt-[calc(env(safe-area-inset-top)+0.5rem)]`
  (0.5rem is the existing `m-2`). The `--sidebar` wrapper background then
  fills the status-bar area, matching the desktop sidebar panel that already
  pads `pt-[env(safe-area-inset-top)]`. Below `md` the border band is
  unchanged; desktop chrome keeps `mt-0!` (its inset is 0).
- Verify the compiled order (Tailwind 4 puts `mt-*` after `m-*`) and that
  `cn()` keeps both classes.

### D2.4 Release gating

- `release.yml`: move the "Verify tag matches package.json version" step into
  `quality-gate` (guarded by `github.ref_type == 'tag'`); remove it from
  `build-desktop` / `build-android`. `build-and-push.needs` becomes
  `[build-docker, build-desktop, build-android]`; its tag-only `if` stays.
  `create-release` keeps needing all three.
- `native-shell.md` release section updated.

### D2.5 Per-user desktop temp dirs

- `native/desktop/src/main.ts`: `downloadsDir` / `shareDir` move under
  `app.getPath("userData")` (`<userData>/downloads`, `<userData>/share`),
  computed inside `start()` (after `app` is usable). Startup `rmSync` and the
  per-download `mkdtempSync` keep working; the directory is per user on every
  OS, so another account cannot own or pre-create it.

## D3 — minor

### D3.1 Timer survives remount

- `ReasoningBlock.tsx`: a module-level `Map<string, number>` of phase start
  times keyed by `${messageId}:${blockIndex}` (new props from `MessageItem`,
  which already has both). The effect reads or seeds the start, and deletes
  the entry when the phase ends. Reload restarts from 0 (decision).

### D3.2 No overlapping preference saves

- `ModelPreferencesScreen.tsx`: pickers are also disabled while
  `update.isPending`, so saves never overlap and the hook's single-mutation
  rollback is always correct. No hook change.

### D3.3 Translation output cap

- `translation.service.ts` passes
  `maxOutputTokens: resolvedMaxOutputTokens(selected, actor.isGuest)`.
  `selected` comes from the model resolution `createChatModelHandle` already
  performs (return the matched `AvailableModel` on the handle rather than
  resolving twice).

### D3.4 Code-point-safe ZIP names

- `assignZipNames` (`export-zip.ts`): split the cleaned name into stem and
  extension first, then truncate the stem by code points (`Array.from`) so
  stem + extension ≤ 120 code points. `encodeURIComponent` can then never see
  a lone surrogate.

### D3.5 Purge skips topics with an active generation

- `purgeIdleTemporaryTopics` (`topic.service.ts`): both the candidate select
  and the in-transaction re-check condition add `NOT EXISTS` a
  `chat_generations` row for the topic with status `queued` / `running` /
  `stopping`. The next hourly run after the turn ends (which bumps
  `updatedAt`) re-evaluates it. Sidebar ordering is untouched.

### D3.6 Restore local mode after a failed install

- `updater.ts`: `createUpdater(t, beforeInstall, afterFailedInstall)`; an
  `installing` flag is set before `beforeInstall()`; electron-updater 6.8.11
  reports every failed install through the `error` event and only quits on
  success (`BaseUpdater.quitAndInstall` / `install`), so the `error` handler
  clears the flag and calls `afterFailedInstall()` before the existing
  failure dialog.
- `main.ts`: `afterFailedInstall` reconnects the active server when it is
  local (`connect(LOCAL_SERVER_ID)`, which restarts and signs in). The
  already-deleted temporary chat stays deleted (accepted).

### D3.7 Truncate titles before the native bridge

- Web side, at the two call sites: `ChatPoolBridge.tsx` (notify title ≤ 200)
  and `src/lib/share/delivery.ts` `shareLink` (title ≤ 500); truncate by code
  points with a trailing `…`. Hosts keep their strict validators (no APK /
  desktop release needed).

### D3.8 Docker default storage dir

- `Dockerfile`: `ENV FILE_STORAGE_DIR=/data/files` next to `DATABASE_PATH`.

## Rollback

Every item is an independent, small change in its own files; each pass is one
or more commits that revert cleanly. D1.3 changes no schema (it reuses the
existing `cancelled` state), so reverting it needs no migration.
