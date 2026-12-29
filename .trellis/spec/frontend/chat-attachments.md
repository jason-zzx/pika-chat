# Chat Attachments (UI)

> Composer staging, attachment cards, and the client side of the file-part
> contract. Server side: [backend/chat-attachments.md](../backend/chat-attachments.md).

---

## Scenario: attaching files to a chat turn

### 1. Scope / Trigger

Cross-layer client contract: the composer emits `FileUIPart`s that the server
validates and persists, and the same parts are rendered back as attachment
cards. Chip state and warnings must be visible without hover (touch-only
clients exist), and a failed send must not lose the staged files.

Modules:

```
src/components/chat/use-composer-attachments.ts   staging + upload state machine
src/components/chat/AttachmentStrip.tsx           chip row + problem lines (composer and message editor)
src/components/chat/AttachmentChip.tsx            one fixed-size chip (status, actions)
src/components/chat/AttachmentIcon.tsx            category icon (shared with cards)
src/components/chat/Composer.tsx                  picker/paste + chip strip
src/components/chat/ChatView.tsx                  content-area drop zone (enter/leave counter + overlay)
src/components/chat/MessageItem.tsx               user-message attachment cards
src/lib/api/files.ts                              uploadChatFile / deleteChatFile / uploadChatFileDirect / listChatFiles / getFileLimits
src/hooks/use-file-limits.ts                      fileKeys factory + useFileLimits (shared by composer and usage card)
src/lib/files/media-types.ts                      classifyFile / SUPPORTED_FILE_ACCEPT / coarse list categories
src/lib/files/format.ts                           formatBytes
src/components/settings/files/                    management page: FilesScreen / UsageCard / CategoryFilter / FilesList / FilePreviewDialog / BatchDeleteDialog / use-files.ts
```

### 2. Signatures

```ts
useComposerAttachments(draftKey: string, imageInputMax = 0): {
  attachments: StagedAttachment[];          // bucketed in composer-store by draftKey
  addFiles(files: File[]): void;
  removeAttachment(id: string): void;
  retryAttachment(id: string): void;        // no-op for file-less (referenced) entries
  stageReference(part): void;               // stage an existing file id as ready — no upload
  clearAttachments(key: string): void;      // after a successful send
  restoreAttachments(key: string, restored: StagedAttachment[]): void;
}

stagedAttachmentSlotCount(attachments: readonly StagedAttachment[]): number

sendMessage({ text, files })   // files: FileUIPart[] = { type:"file", url, mediaType, filename, sizeBytes }
```

`StagedAttachment` (composer-store) carries `id`, `file?` (optional —
a referenced attachment staged via `stageReference` has no local `File`),
`filename`,
`mediaType`, `sizeBytes`, `status: "uploading" | "ready" | "error"`,
`error?: unknown`, `extraction?: { status, truncated }`.

### 3. Contracts

- **Upload on selection**, not on send: each accepted file immediately
  `POST /api/files`; the chip reflects `uploading → ready | error`. When
  `GET /api/files/limits` reports `directUpload: true`, the same helper instead
  runs presign → browser-to-S3 POST → complete; the chip state machine and the
  resulting message part are identical either way. Presign sends `File.size`
  (the server reserves it against the quota and signs a policy for exactly
  that size, so size/quota/guest-limit errors arrive at presign), and
  `uploadChatFileDirect` cancels its pending row with a best-effort
  `DELETE /api/files/<id>` when the storage POST or complete fails — otherwise
  the failed attempt's reservation could make the retry hit the quota.
- **The size limit is runtime config.** The composer reads
  `GET /api/files/limits` through the shared `fileKeys.limits()` query cache
  (`src/hooks/use-file-limits.ts`, same cache entry as the usage card),
  pre-checks against `maxFileBytes`, and labels
  the `file.tooLarge` error with `formatBytes(maxFileBytes)`. If that fetch
  fails it falls back to `DEFAULT_FILE_LIMITS` (20 MiB, relay) — never a
  hardcoded label.
- **Slots**: `MAX_ATTACHMENTS_PER_MESSAGE` (5) counts only entries that are not
  `status: "error"` — one shared helper drives both `addFiles` and the attach
  button's `disabled` state.
- **Send**: ready chips become `FileUIPart`s; text may be empty when at least
  one ready attachment exists. Sending is blocked while any chip is
  `uploading` or `error` (no silent dropping), and while the chips exceed the
  current cap (`attachmentLimitFor(imageInputMax)`): the cap is only checked
  when a chip is staged, so chips restored after a failed send can join ones
  added meanwhile, and a switch to a lower-cap image model keeps every chip.
  The server would reject that send with `file.tooMany`, so the composer
  holds it and explains with a `role="alert"` line under the chips. A send that fails before the
  server accepts the turn (no `data-topic`) restores the chips for retry; once
  `data-topic` arrives the persisted message owns them and a later turn failure
  restores nothing.
- **Remove**: deletes the uploaded object via `DELETE /api/files/[id]` when the
  file is not yet referenced; a `409` means it is already on a message, so the
  chip is dropped without surfacing an error.
- **Chip row** (`AttachmentStrip`): chips have a fixed size on every viewport
  (56px square thumbnail for images, 120×56px name + size card for the rest and
  for any failed upload), so a row stays even whatever the filenames are. Below
  `md` the row never wraps: it scrolls sideways and moves to the end when a chip
  is added. From `md` up it wraps. Problem text (upload error, empty / failed /
  truncated extraction) does not fit in a chip: it renders in full below the row
  next to the filename, one line per distinct problem listing every file it
  applies to, and the chip carries the alert icon and destructive border.
- **Render**: user messages render files before text, always in part order —
  people refer to attachments by position ("the second file"), and the model
  gets the same order. Never group them by type. `UserAttachments` tiles two or
  more into one grid: squares (cropped images, file cards with icon, name and
  size) as soon as an image is among them, two columns for 2 or 4 and else
  three; two columns of name cards when there is no image. A single attachment
  keeps its natural size, and assistant images are never tiled: they are the
  answer itself. Images render as `<img src={url}>` thumbnails, everything else
  as an icon + filename + `formatBytes(sizeBytes)` card. Audio and video are
  such cards too, without an in-message player: the link plays them in the
  browser tab, the system player (desktop app) or the chosen app (Android).
  `sizeBytes` is optional — old rows render without a size. The image frame (rounded border) is drawn on the
  `<img>` itself, never on a wrapper: a shrink-wrapped container cannot track
  a replaced element capped by both `max-w` and `max-h` (its fit-content uses
  the intrinsic width), so a bordered wrapper always leaves a blank gap
  beside the rendered image.
- **Composer image chips** render the thumbnail from the uploaded
  `/api/files/<id>` URL once `status === "ready"` (spinner while uploading).
  Never create a local object URL in the chip: a `useMemo` +
  revoke-on-unmount pair tears under StrictMode's double-effect (the URL is
  revoked right after mount and the preview renders broken).
- **Links open `/api/files/<id>` in a new tab**, authenticated by the session
  cookie. Do not use `next/image` (it would proxy and resize).
- **The composer stays usable while a turn streams**: text, attachments,
  quote and settings pickers can prepare the next message during a reply;
  only sending waits (`inFlight` keeps Stop and blocks Enter/submit). The one
  exception is a new topic's first send before `data-topic`
  (`composerLocked = inFlight && activeTopicId === undefined`): the draft key
  retires when the topic id arrives, so everything keyed by it — paperclip,
  textarea, chips, pickers, and the drop handler — stays locked and the
  overlay must not appear either; never invite a drop that would be silently
  ignored. The message list's quote and edit-this-image entries also write
  under `draftKey`, so ChatView withholds them for the same window. The overlay is decorative and `aria-hidden`; the labelled attach
  button is the accessible path.

### 4. Validation & Error Matrix

| Condition | Client behaviour |
|---|---|
| `file.size > limits.maxFileBytes` (runtime limit from `GET /api/files/limits`, 20 MiB fallback) | error chip, `file.tooLarge` with `{limit}` — does not consume a slot |
| `classifyFile()` returns null | error chip, `file.unsupportedType` — does not consume a slot |
| accepted uploads already at 5 | error chip, `file.tooMany` with `{max}` |
| upload request fails | error chip with a retry action; sending stays disabled |
| upload rejected with `QUOTA_EXCEEDED` / 413 | error chip: `AttachmentStrip` resolves the envelope's `messageKey` through `apiErrorMessage`, so it renders `file.quotaExceeded` with `{used}`/`{quota}` — does not consume a slot |
| `extraction.status === "empty"` | flagged chip, visible "no extractable text" line below the row |
| `extraction.status === "failed"` | flagged chip, visible "cannot read file" line below the row |
| `extraction.truncated === true` | flagged chip, visible "content will be truncated" line below the row |
| send request fails before `data-topic` | chips restored to the composer; error localized via `apiErrorMessageFromUnknown` |
| more chips than the current cap (restored next to ones added meanwhile, or kept across a switch to a lower-cap image model) | send held; alert line under the chips, `file.tooMany` with `{max}` |
| turn fails after `data-topic` | chips stay on the persisted user message; nothing is restored into the draft |

### 5. Good / Base / Bad Cases

- **Good**: pick 3 files → chips upload in parallel → send with an empty text
  box → cards render on the message.
- **Base**: pick an oversized file → error chip with a retry/remove control and
  the attach button still enabled.
- **Bad**: hiding chip warnings behind a `title`/tooltip, or disabling the
  attach button because rejected chips filled the list. Touch clients never see
  hover, and the user is stuck until they clear chips that will never upload.

### 6. Tests Required

- `use-composer-attachments.test.tsx`: upload state transitions, rejected files
  not consuming slots, `409` on remove is swallowed, restore after failure.
- `Composer.test.tsx`: chip name + size, upload spinner, visible failure with
  retry, empty/truncated warnings, attach control enabled with rejected chips
  and disabled at five uploadable ones, paste path.
- `ChatView.test.tsx`: the content-area drop zone — overlay on file
  dragenter, enter/leave counter across children, drop routes files to
  `addFiles`, non-file drags ignored.
- `MessageItem.test.tsx`: file card with size, image thumbnail, card without
  `sizeBytes`.

### 7. Wrong vs Correct

#### Wrong

```tsx
// Only staged entries that upload may occupy a slot.
const capReached = attachments.length >= MAX_ATTACHMENTS_PER_MESSAGE;
```

#### Correct

```tsx
const capReached =
  stagedAttachmentSlotCount(attachments) >= MAX_ATTACHMENTS_PER_MESSAGE;
```

---

### Common Mistakes

- Reading `useChat().error?.message` directly: for a non-2xx `/api/chat`
  response the AI SDK throws `new Error(await response.text())`, so the message
  is the raw `{ error: { code, messageKey } }` body. Resolve it through
  `apiErrorMessageFromUnknown(error, tErrors, "actions.sendMessage")`.
- Clearing the draft bucket before the request succeeds, which loses the
  attachments on a failed send.
- Showing chip status only through color: pair it with text or an icon that is
  present on screen.

---

## Scenario: attachment management page (`/settings/files`)

### 1. Scope / Trigger

A user-facing surface over the whole attachment lifecycle (list → preview →
delete) that reuses the composer's classification and the same authenticated
`/api/files/[id]` transport. It is a settings page, so it inherits the settings
layout guard and the `src/components/settings/` primitives, and it must stay
usable on touch-only clients.

### 2. Signatures

```ts
// src/lib/api/files.ts
listChatFiles({ offset, limit, category }): Promise<FileListResponse>  // GET /api/files
getFileLimits(): Promise<FileLimits>   // usedBytes / quotaBytes drive the usage card

// src/hooks/use-file-limits.ts
fileKeys = { all, list, limits }                  // query-key factory; category is part of the list key
useFileLimits(): UseQueryResult                 // the usage card's and composer's only limits source

// src/components/settings/files/use-files.ts
useFileList(category): UseInfiniteQueryResult   // offset "load more" pages
```

Row deletion is dialog-first through a single `BatchDeleteDialog` (base-ui
Dialog); the single-row action is the N=1 case of the batch flow.

### 3. Contracts

- **Route registration**: `/settings/files` is a `SETTINGS_TABS` entry visible to
  every signed-in user (not `staffOnly`); `SettingsTabLabelKey` gains the
  matching key, and the settings layout supplies the sign-in redirect. Page
  width is the page's own choice (`max-w-3xl`), not the layout's.
- **Usage card reads the limits endpoint only** — never the list response's
  `totalBytes`. It renders `used / quota (N%)`, degrades to `used` alone when
  `quotaBytes === null` (unlimited), and treats `quotaBytes === 0` as a real
  quota (0%), not as unlimited. `??`/`=== null` checks only — a falsy check
  silently turns a 0-byte quota into "unlimited".
- **Row actions are always visible.** Preview / download / delete are inline
  buttons, never hover-revealed (touch has no hover); narrow screens may shrink
  labels to icons but not hide them. This is the same rule as the composer
  chips.
- **Preview by category**: images open in a dialog with
  `<img src={/api/files/<id>}>` (the authenticated same-origin GET; no object
  URL, no `next/image` — the optimizer would not carry the session cookie and
  is silenced per line with a reason), everything else is a plain `<a
  target="_blank">` and lets the server's `Content-Disposition` decide inline
  vs download.
- **Delete** is dialog-confirmed; `referenced: true` rows disable the action and
  state why in visible text plus `aria-describedby` (a disabled button cannot
  take focus and `title` is hover-only). The 409 is still handled: the mock-free
  truth is the server, so a stale `referenced: false` surfaces the localized
  `file.inUse` message inline. On success the mutation invalidates the whole
  `fileKeys` domain, so the list *and* the usage card refresh together.
- **Pending rows** (an unfinished direct upload) are listed with their
  declared size, which already counts toward usage; deleting one cancels it
  server-side; its quota is released about 30 minutes later, once the presign
  policy can no longer land an object. Their image thumbnail / preview 404s until
  complete (only completed uploads are served). Cancelled rows are never
  listed. A genuinely empty file renders as `0 B` — never as an error or a
  spinner-less void. Do not infer "unfinished upload" from the size: 0 is
  sendable.
- **Batch selection**: a row checkbox plus a header select-all that covers
  only the loaded, unreferenced rows (indeterminate state included);
  `referenced` rows render a dashed lock box (aria-hidden) in place of the
  checkbox — visually distinct from selectable rows, since a merely-dimmed
  disabled checkbox reads as "unavailable" rather than "locked". The in-use
  badge carries the meaning, and the row's disabled delete button keeps its
  `aria-describedby` pointing at that badge. A toolbar shows when
  the selection is non-empty; confirming deletes with
  `Promise.allSettled(ids.map(deleteChatFile))` — deliberately **no server
  bulk endpoint**, so the per-file semantics (ownership, 409, provider-side
  cleanup) stay exactly the DELETE contract — then one `fileKeys.all`
  invalidation and a summary "Deleted X · skipped Y (in use)" (the skip is
  the 409 race: a file referenced between list load and delete). The
  selection clears on category switch, dialog close, or cancel, and never
  silently adopts rows fetched by "load more".
- Pagination is offset-based "load more": `hasMore = files.length <
  totalCount` where `totalCount` is the **filtered** count; switching category
  resets to the first page by way of the query key.

### 4. Validation & Error Matrix

| Condition | Client behaviour |
|---|---|
| list request fails | error state with retry; the page keeps its chrome |
| limits request fails | usage card shows an error/placeholder, the list still works |
| `quotaBytes === null` | `used` only, no percentage |
| `quotaBytes === 0` | `used / 0 B (…%)` — a real cap, not unlimited |
| row `referenced: true` | delete disabled + visible "in use" badge, `aria-describedby` |
| delete returns 409 `file.inUse` | localized `file.inUse` message inline; row refreshed to `referenced: true` |
| delete succeeds | row removed, list + usage refetched |
| category with no rows | empty state that names the active filter |

### 5. Good / Base / Bad Cases

- **Good**: filter to "document", load a second page, preview an image in the
  dialog, delete an unused file → it disappears and the usage number drops.
- **Base**: no attachments at all → friendly empty state, usage shows
  `0 B / 5 GiB (0%)`.
- **Bad**: deriving the badge from the list response's `sizeBytes` or the
  filter from `mediaType` alone — the server's category predicate mirrors
  `classifyFile`, extension fallback included, so the client must never
  re-implement a second classification for display.

### 6. Tests Required

- `FilesList.test.tsx`: renders filename/size/time/badge; `sizeBytes === 0`
  renders `0 B`; actions are always visible (no `opacity-0` / `group-hover`
  ancestor); disabled delete carries `aria-describedby` at the in-use badge.
- `UsageCard.test.tsx`: `quotaBytes === 0` (0 B denominator, and 100% when
  used > 0) and `quotaBytes === null` (no percentage).
- `FilesScreen.test.tsx`: empty state per category; "load more" within an
  active category advances the offset and stops at the last page; delete
  confirm → success removes the row and invalidates both queries; 409 keeps the
  dialog open with the localized message.
- `SettingsNav.test.tsx`: `/settings/files` is listed for non-staff users.
- `FilesScreen.test.tsx` batch cases: select-all covers loaded unreferenced
  rows only; mixed 409s yield the "Deleted X · skipped Y" summary; the
  selection clears on dialog close and category switch.
- Backend side (see [backend/chat-attachments.md](../backend/chat-attachments.md))
  owns the filter/badge equivalence table.

### 7. Wrong vs Correct

#### Wrong

```tsx
// A falsy check turns an explicit 0-byte quota into "unlimited".
const unlimited = !limits.quotaBytes;
```

#### Correct

```tsx
const unlimited = limits.quotaBytes === null;
```

#### Wrong

```tsx
// Hover-revealed row actions: unreachable on a touch-only client.
<div className="opacity-0 group-hover/row:opacity-100">…</div>
```

#### Correct

```tsx
// Always mounted, always visible; only the label shrinks on narrow screens.
<Button type="button" variant="ghost" size="icon-sm" aria-label={t("preview")} …>
```

---

## Scenario: composer image-generation mode

### 1. Scope / Trigger

When the picked model is image-only (`outputModalities` contains `image` and
not `text`), the composer switches to image mode: a prompt plus generation parameters instead of a chat
turn. Server side: [backend/image-generation.md](../backend/image-generation.md).

Modules:

```
src/components/chat/ImageParamsPicker.tsx   parameter popover (size / count / quality / resolution)
src/components/chat/image-params.ts         imageRequestParams() — pre-send sanitize
capability source: imageCapabilityFor()     src/lib/image-capabilities.ts (shared with the server)
src/stores/composer-store.ts                imageParams per draftKey (ComposerImageParams)
src/components/chat/Composer.tsx            imageMode wiring; hides attachment/search/reasoning controls
src/components/chat/ChatView.tsx            imageMode send path; request body `image` field
src/components/chat/ModelPicker.tsx         ImageIcon badge on image-only models
src/components/chat/MessageItem.tsx         assistant images render in part order through the same attachment card
```

### 2. Contracts

- **`imageMode` is derived, never stored**: `isImageGenerationModel(selected.outputModalities)`
  (`src/lib/image-capabilities.ts`, image && !text) in both `Composer`
  (controls) and `ChatView` (send path) — the same predicate the server routes
  on, so client and server cannot disagree. A text+image model (e.g.
  `openrouter/auto`) is a chat model: attachments, search and reasoning stay.
- **Image mode gates the attachment picker on the capability table.**
  `imageCapabilityFor(modelId).imageInput?.max > 0` → the picker, chip list,
  paste path, and drop zone all follow one `attachmentsEnabled` /
  `sendsAttachments` predicate; a `max`-less image model (dall-e, qwen, wan)
  keeps every attachment control hidden and inert exactly as before. In
  image-editing mode the input is `accept="image/*"`, non-image picks land an
  error chip (`file.unsupportedType`), the count caps at
  `min(MAX_ATTACHMENTS_PER_MESSAGE, imageInput.max)`, and the draft text
  stays required (all three transports require a prompt — attachment-only
  sends are disabled). The server re-checks the same table
  (`image.attachmentUnsupported` / `image.tooManyReferences` /
  `image.referenceNotImage`). Search-mode and reasoning controls stay hidden
  in image mode regardless.
- **`imageParams` is per-draft session state.** Keyed by the same `draftKey`
  as draft text (`topic:<id>` / `draft:<assistantId>`), kept in
  composer-store but excluded from `partialize` — session-only, like drafts
  and staged attachments. All fields optional; absent means provider default.
- **Sanitize before send.** The per-draft params outlive a model switch, so
  `imageRequestParams(params, modelId)` filters them against the newly
  selected model's capability table: a size outside a non-freeform table is
  dropped (freeform keeps any `WxH`), undeclared quality/imageSize tiers are
  dropped, `n` clamps to `[1, nMax]`. Returns `undefined` when nothing valid
  remains so the `image` key is omitted from the body entirely. The server
  re-validates (`assertImageGenerationSupported`) as the backstop — the
  client sanitize exists to avoid a silent 400 from stale picks, not to
  replace server validation.
- **Image mode also suppresses** `reasoningEffort` and `searchMode` in the
  request body, and blocks sending while `inFlight` exactly like chat mode.
- **Image-only assistant messages hide copy and translate actions.** Copy
  and translate both target text, so an assistant message with file parts and
  **no non-empty text** (`hasGeneratedImages = !isUser && fileParts.length > 0
  && !hasAnswer` in `MessageItem`) passes `hideCopy` (drops the icon button and
  the more-menu copy item) and no `onTranslate`. A chat answer that also
  carries images — or an image-bypass result with a caption — keeps both,
  acting on the text only (`11-28-chat-image-output`). Version switching,
  regenerate, and delete stay.
- **Custom-size rules live behind an info-icon Tooltip**, not as persistent
  text: `freeformRules(capability.freeform)` (lib, `image-capabilities.ts`)
  turns the family's constraints into structured rules, and the picker
  renders a labelled info button **next to the "custom size" section label**
  (via `ParamSection`'s `hint` slot) + base-ui Tooltip (hover/focus; inside
  the params Popover, so portal + `positionMethod="fixed"` matter) whose
  content is the translated rules joined by `" · "` (`imageRules.{divisible,ratio,minSide,maxSide,
  pixels,hint}`; ratio bounds via `formatRatioBound` → `1:3` / `3:1`, pixel
  counts `toLocaleString`ed). The icon renders only when the family actually
  has constraints — the unconstrained DEFAULT fallback shows none. This is a
  rule *explanation*, not the error: the inline `imageCustomSizeInvalid`
  style still carries rejection, so the "no errors hidden in tooltips" rule
  is untouched.
- **Regenerate inherits the composer's current image params**, mirroring the
  existing chat rule that regeneration uses the composer's current
  model/effort/searchMode: the regenerate body carries `image:
  imageRequestParams(imageParams[draftKey], pick.modelId)` when the picked
  model is image-output, omitted when the sanitize comes back empty. Session
  store means a full reload falls back to provider defaults — the same
  lifecycle as draft text. Do not replay the original message's params (that
  would need per-message metadata and conflicts with the current-composer
  rule).
- **"Edit this image" has two entry points, one handler.** A floating button
  on the top-right of every image thumbnail (hover-revealed on pointer
  devices, always visible under `@media (hover: none)` — never hover-only)
  and an always-visible button in `ImagePreviewDialog` (`onEdit?`, omitted by
  FilesScreen) both call the same handler: `stageReference` the part into the
  current draftKey's composer store (`status: "ready"`, metadata copied from
  the part, **no re-upload** — the file id is reused), close the dialog,
  focus the composer. No model gating: with a vision chat model the staged
  image is an ordinary attachment; with a text-to-image-only model the server
  400 is the backstop.
- **ModelPicker** marks image-output models with an `ImageIcon` badge
  (`t("imageGeneration")`); display only, the data already rides the model list.
- **Assistant file parts render through the same attachment card** as user
  attachments (`AttachmentCard`, image branch): `<img src={url}>` against the
  authenticated `/api/files/<id>`, no object URLs, no `next/image`. Do not
  fork an assistant-only renderer.
- **Assistant images are content blocks in part order.** `buildContentBlocks`
  folds each run of adjacent file parts into one `{ kind: "files" }` block
  (one flex-wrap row, like adjacent reasoning parts collapse into one block),
  rendered between the text / reasoning / tool blocks around it — a chat
  model's "text, image, text" answer reads in order. There is no separate
  image area above the body: image-bypass messages store `[file…, text?]`, so
  they still show the images first. User messages are unchanged.
- i18n: new `image.*` error keys plus the composer labels (`imageParams`,
  `imageSize`, `imageCustomSize`, `imageCount`, `imageQuality`,
  `imageResolution`, …) land in `en.json` and `zh-CN.json` together — see
  [i18n.md](./i18n.md).

### 3. Validation & Error Matrix

| Condition | Client behaviour |
|---|---|
| stale param from a previous image family | dropped/clamped by `imageRequestParams`; no request field sent |
| custom size not matching `WxH` | picker shows `imageCustomSizeInvalid` inline; value never sent |
| custom size valid format but violates family constraints | same inline error; the rules themselves sit behind an info-icon Tooltip next to the section label — see below |
| server rejects params (backstop) | composer banner via `apiErrorMessageFromUnknown`, `image.invalidParams` |
| send fails | draft text and params stay put (session store is untouched on failure) |

### 4. Tests Required

- `image-params.test.ts`: per-sizeMode sanitize matrix, `n` clamping
  boundaries (0, negative, > nMax, fractional), undefined-when-empty.
- `Composer.test.tsx`: image mode hides attach/search/reasoning and shows the
  params picker for a capability-less image model; an `imageInput.max > 0`
  model shows the attach button with `accept="image/*"` and the capped slot
  count; chat mode is unchanged.
- `use-composer-attachments.test.tsx`: image-editing mode rejects non-image
  files, caps at `min(5, imageInputMax)`; `stageReference` stages ready
  without uploading, dedupes by file url, and `retryAttachment` is a no-op
  for file-less entries.
- `MessageItem.test.tsx` / `ImagePreviewDialog.test.tsx`: the edit button
  renders on thumbnails (hover + touch classes) and in the dialog, both wired
  to the same handler; absent handler → no button.
- `ModelPicker.test.tsx`: image badge renders iff `outputModalities` includes
  `image`.
- `MessageItem.test.tsx`: assistant message with an image file part renders
  the attachment card thumbnail; `[text, file, text]` renders in that DOM
  order with copy and translate present; an image-only assistant message hides
  both; an image-bypass `[file, text]` message still renders image first.

### 5. Wrong vs Correct

#### Wrong

```ts
// Per-draft params outlive a model switch: sending them verbatim hits the
// server's capability gate as a 400 the user cannot explain.
...(imageMode ? { image: imageParams } : {}),
```

#### Correct

```ts
// Sanitize against the *currently* selected model first; undefined omits the
// key so a fully-stale pick degrades to provider defaults instead of an error.
const image = imageMode
  ? imageRequestParams(imageParams, pickedModel.modelId)
  : undefined;
...(image ? { image } : {}),
```
