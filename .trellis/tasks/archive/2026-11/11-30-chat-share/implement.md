# Implement — 对话分享与导出

Order follows the two deliverables: P0 export lands first (no public surface),
then P1 links build on the same filter and renderer. Each milestone ends green
on `pnpm lint && pnpm typecheck && pnpm test`.

## Milestone A — shared core + P0 export

- [x] A1 `src/lib/share/content.ts`: `buildShareMessages`, `isShareable`, `sharesToMarkdown`; add `attachmentOmitted` to `ChatDataParts` (`src/lib/schemas/chat.ts`). Unit tests over real part fixtures: reasoning / step-start dropped, fetchPage content emptied with `num` kept, user files vs omitted placeholder, assistant images kept, metadata reduced to `modelId`, empty-after-filter rows dropped (and `isShareable` false for them), Markdown shape.
- [x] A1b `src/lib/share/selection.ts`: `initialShareSelection(messages, key)` adjacency pairing. Unit tests = AC1a table (orphan question, orphan answer, consecutive questions / answers, unshareable partner, first / last row).
- [x] A2 `MessageItem`: render `data-attachment-omitted` chip; accept `selectable` / `selected` / `onToggleSelect` (checkbox, tap-toggle, actions hidden). `MessageActions`: `onShare` menu entry.
- [x] A3 `MessageList` passes selection props through; `ChatView` owns selection state (group keys), header「分享」button, entry gating (temporary / empty / in flight), selectable predicate (`isShareable` and not streaming), pairing via `initialShareSelection`, effective selection = `selection ∩ current selectable keys`, reset on topic change.
- [x] A4 `ShareSelectionBar` replacing `Composer` in selection mode: count, attachments switch, Copy (Markdown via `copyTextToClipboard`), Export ▾ (.md / .html), Create link (disabled placeholder until B), Cancel. Mobile layout at phone width.
- [x] A5 `SharedConversation` read-only renderer (`src/components/share/`).
- [x] A6 `GET /api/files/[id]?relay=1` (skip the S3 presign redirect); move file-response helpers to `src/app/api/_lib/file-response.ts`.
- [x] A7 HTML export: image → data URI via relay fetch, hidden portal render, settle wait, stylesheet inlining with absolute `url()`, Blob download.
- [x] A8 i18n keys (en + zh-CN) for everything above.
- [ ] Gate A: lint / typecheck / test green; manual: copy + .md + .html on a topic with math, code, mermaid, search citations, generated image, and an uploaded image (switch on / off); `.html` opened offline.

## Milestone B — P1 public links

- [x] B1 Schema `shares` + `share_file_refs` in `src/server/db/schema/` (export from `index.ts`), `pnpm db:generate`, verify it applies on an empty DB; check `import-postgres` + `finalSchemaColumns` test are unaffected.
- [x] B2 `file.service`: `referencedByMessageSql` / `isFileReferenced` also consider `share_file_refs`. Integration test: shared file survives topic delete, orphan sweep, and shows `referenced: true`; `deleteFile` → 409.
- [x] B3 `share.service`: `createShare` (ownership, temporary → 404, resolve `groupIds` to current selected versions, filter + URL rewrite + refs in one `immediate` tx, guest forced 7d, `share.empty`), `listShares`, `revokeShare` (release files), `getPublicShare`, `getSharedFile`, `purgeExpiredShares`. Integration tests per AC1b (deleted group ignored, switched version resolved, all gone → `share.empty`), AC2/3/5/6/7/8, and AC7a (guest with an unexpired share purged by `purgeInactiveGuests` → share + refs gone, public read null; same for admin `removeUser`).
- [x] B4 Wire `purgeExpiredShares` into the generation-runner purge block.
- [x] B5 Schemas `src/lib/schemas/share.ts`, routes `POST/GET /api/shares`, `GET/DELETE /api/shares/[id]`, `GET /api/shares/[id]/files/[fileId]` (reuses `_lib/file-response.ts`, adds `X-Robots-Tag: noindex`), client `src/lib/api/share.ts`. Error keys `share.notFound`, `share.empty`.
- [x] B6 Create-link dialog (expiry select / guest fixed 7d + early-purge note → link + Copy / Open + snapshot note); `share.empty` → toast, stay in selection mode; enable the bar button.
- [x] B7 Public page `src/app/s/[id]/page.tsx` + `not-found.tsx`, metadata (`robots` noindex, `referrer: no-referrer`, title).
- [x] B8 `/settings/shares` page + `SettingsNav` tab (members, guests, local): list, Copy link, Open, Revoke with confirm.
- [x] B9 i18n keys (en + zh-CN).
- [ ] Gate B: lint / typecheck / test green; manual in a logged-out browser: open link, verify images, edit / delete source then reload, swap fileId → 404, revoke → not-found page; demo guest link `expiresAt` = +7d.

## Validation commands

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm db:generate   # B1 only; commit the generated SQL + snapshot
pnpm check:themes  # if new tokens / colors are touched
```

## Risky files / rollback points

- `src/server/files/file.service.ts` — the "referenced" predicate gates every file deletion path; covered by B2 tests before anything depends on it.
- `src/components/chat/ChatView.tsx` (~2k lines) — keep selection state local and additive; do not refactor surrounding code.
- `src/app/api/files/[id]/route.ts` — helper extraction must keep existing route tests green unchanged.
- Migration — additive only; rollback = revert code, tables stay unused.

## Before `task.py start`

- [ ] `implement.jsonl` / `check.jsonl` curated with real spec entries.
- [ ] User approved the final planning summary.

## Phase 3 follow-ups

- New spec `.trellis/spec/backend/chat-share.md` (tables, filter contract, file holding, public routes, expiry purge); update `backend/chat-attachments.md` ("referenced" now includes shares) and `backend/index.md`; frontend note for selection mode / `SharedConversation` reuse.
- Changelog entries are written at release time, not in this task.
