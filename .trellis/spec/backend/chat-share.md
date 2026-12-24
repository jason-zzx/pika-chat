# Chat Share & Export

> Landed in `11-30-chat-share`. P0 = client-side export (copy Markdown, `.md`,
> `.html`); P1 = immutable public snapshot links `/s/<id>`. One content filter
> feeds both. Phase 2 (`11-30-chat-share-p2`): link visibility
> (`public` / `instance`), QR code, system share sheet + native save, ZIP and
> image-card exports, no link sharing in desktop local mode. Phase 3
> (`12-01-chat-share-p3`): importable ZIP (`conversation.json` v1), import into
> an assistant, fork a share link into the viewer's own topic.

---

## Scenario: Share snapshot (export + public link)

### 1. Scope / Trigger

- New DB tables (`shares`, `share_file_refs`, migration `0005`), new public
  (unauthenticated) routes, a widened "file is referenced" predicate that
  every attachment-deletion path depends on, and a cross-layer content filter
  shared by client export and server snapshot.

### 2. Signatures

**Content filter — `src/lib/share/content.ts`** (isomorphic; imported by
`share.service` and the client, so it must not import `"use client"` modules
such as `components/chat/citations.ts`). Markdown source lists reuse
`collectCitationSources` from the non-client `src/lib/citation-sources.ts`
— the same function `MessageItem` uses for citation chips:

```ts
buildShareMessages(messages: ChatUIMessage[], options: { includeAttachments: boolean }): ChatUIMessage[]
isShareable(message: ChatUIMessage): boolean          // "buildShareMessages would keep this row"
shareKeyOf(message): string                            // metadata.groupId ?? id (also the snapshot message id)
sharesToMarkdown(input: { title, assistantName, messages, origin, labels }): string
```

**Selection — `src/lib/share/selection.ts`**:

```ts
initialShareSelection(messages, key): Set<string>      // message-menu entry pairing
```

**DB — `src/server/db/schema/share.ts`**:

```ts
shares(id PK "shr_…" = URL token, user_id → users ON DELETE CASCADE, title,
       assistant_name, assistant_icon, messages JSON ChatUIMessage[],
       message_count, visibility 'public'|'instance' DEFAULT 'public' (migration 0006),
       created_at, expires_at NULL = never)
  index shares_user_created_idx(user_id, created_at)
share_file_refs(share_id → shares ON DELETE CASCADE, file_id, PK(share_id, file_id))
  index share_file_refs_file_idx(file_id)          // no FK to files, like message_file_refs
```

**Service — `src/server/services/share.service.ts`**:

```ts
createShare(input: CreateShareInput, actor): Promise<ShareSummary>
listShares(actor): Promise<ShareSummary[]>             // owner, live only, newest first
revokeShare(id, actor): Promise<void>
setShareVisibility(id, visibility, actor): Promise<ShareSummary>   // owner, live only
canViewShare(visibility, headers): Promise<boolean>   // public, or any session for instance
getPublicShare(id)                                     // sync, no actor, live only; returns visibility
getSharedFile(shareId, fileId): { file, visibility } | null        // sync, no actor, live + ref only
purgeExpiredShares(): Promise<number>                  // generation-runner purge block
```

### 3. Contracts

| Route | Auth | Request | Response |
|---|---|---|---|
| `POST /api/shares` | actor | `createShareSchema`: `{ topicId, groupIds: string[1..2000], includeAttachments: boolean, expiresIn: "7d" \| "30d" \| "never", visibility: "public" \| "instance" }` | 201 `{ share: ShareSummary }` |
| `GET /api/shares` | actor | — | `{ shares: ShareSummary[] }` |
| `PATCH /api/shares/[id]` | actor (owner) | `updateShareVisibilitySchema`: `{ visibility }` | 200 `{ share: ShareSummary }` |
| `DELETE /api/shares/[id]` | actor (owner) | — | 204 |
| `GET /api/shares/[id]` | public; `instance` → any session | — | `{ share: { id, title, assistantName, assistantIcon, messages, createdAt, expiresAt, visibility } }` + `X-Robots-Tag: noindex`, `Referrer-Policy: no-referrer` |
| `GET /api/shares/[id]/files/[fileId]` | public; `instance` → any session | — | same body/headers as `/api/files/[id]` (inline vs attachment, S3 direct → 302 to a 5 min presigned GET, redirect cached ≤ 60 s so revocation bites quickly) + `X-Robots-Tag: noindex` |
| `GET /api/files/[id]?relay=1` | actor | — | always streams through the app, even under S3 direct access (HTML export needs a same-origin `fetch`; bucket CORS allows POST only) |

`ShareSummary = { id, title, messageCount, createdAt, expiresAt | null, visibility }`.
File-response helpers shared by both file routes live in
`src/app/api/_lib/file-response.ts`.

**Content rules (`buildShareMessages`)** — the single definition of PRD R2:

| Part / field | Rule |
|---|---|
| `text` (non-empty), `data-quote`, `tool-searchWeb` | kept |
| `tool-fetchPage` not yet `output-available` | kept (input URL only) |
| `tool-fetchPage` success | kept with `output.content = ""` (url / title / `num` stay so `[n]` citations resolve) |
| `tool-fetchPage` whose output fails schema parse | **dropped** (would otherwise leak page bodies) |
| `reasoning`, `step-start` | dropped |
| `tool-searchHistory`, `tool-readHistory`, `tool-changeMemory`, `tool-searchKnowledge`, `tool-readKnowledge` | dropped entirely, including source anchors and receipt IDs; no file grants; ordinary selected text is unchanged |
| `tool-loadSkill`, `tool-readSkillResource`, `tool-searchMcpTools`, `tool-mcpCall` | dropped entirely, including paths, hit counts and [private MCP previews](./mcp-client.md#business-results-and-private-cards); keep ordinary answer text |
| `data-attachment-omitted` already on a row | kept (re-share / re-export of a forked or imported topic keeps the placeholder; it is a storable part since phase 3) |
| `file` on assistant row | kept (generated images) |
| `file` on user row | kept iff `includeAttachments`, else `{ type: "data-attachment-omitted", data: {} }` (no filename/size/ref) |
| metadata | assistant → `{ modelId }`; user → `undefined` |
| row with nothing displayable left | dropped (`isShareable` false) |
| snapshot message `id` | the version-group key (`shareKeyOf`), not the row id, so `data-quote.messageKey` resolves inside the snapshot even when the quoted answer was regenerated |

**Snapshot write (`createShare`)**: owner + non-temporary topic check →
selected-version view (`listTopicMessages`) filtered by `groupIds`
(resolved to the group's **current** selected version; unknown groups
ignored) → `buildShareMessages` → file URLs rewritten to
`/api/shares/{shareId}/files/{fileId}` and `share_file_refs` inserted in the
same `immediate` transaction. Expiry: `actor.isGuest` → now + 7 d regardless
of input; else 7 d / 30 d / null. `isLocalMode()` → 403 `share.localMode`
before anything else; visibility = `isDemoMode() ? "public" : input.visibility`
(same override pattern as the guest expiry).

**Visibility gate** — one rule, `canViewShare(visibility, headers)` in
`share.service.ts`, called by each public boundary (page body and metadata,
`GET /api/shares/[id]`, shared-file route); the read functions themselves stay
actor-free. `instance` requires `resolveActor(headers) !== null`. Any signed-in session counts (no guest special case: guests exist only
in demo mode, where every share is public). Rows written before migration 0006
default to `public`, so phase-1 links keep working.

**Public page** `src/app/s/[id]/page.tsx` (outside `(app)` / `(auth)`): RSC
reads `getPublicShare`, renders `SharedConversation`; `notFound()` →
sibling `not-found.tsx`. Metadata `robots: { index: false, follow: false }`,
`referrer: "no-referrer"`. Never renders owner identity. An `instance` share
without a session renders only a sign-in prompt (no title in the page or the
metadata) linking to `/sign-in?next=/s/<id>`.

**Sign-in return** — `safeShareReturnPath(value)` (`src/lib/share/return-path.ts`)
accepts only `^/s/[A-Za-z0-9_-]+$`; `sign-in` and `two-factor` pages pass it to
their forms, the 2FA hop carries it as `/two-factor?next=…`, and
`appNav.completeAuth(next)` replaces to it (default `/`). Restricting `next` to
share paths avoids a general open-redirect parser.

### 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| body fails `createShareSchema` | 400 `VALIDATION_FAILED` |
| no session on actor routes | 401 `auth.required` |
| topic missing, foreign, or temporary | 404 `topic.notFound` |
| nothing left after group resolution + filter | 400 `share.empty` |
| revoke missing / foreign share | 404 `share.notFound` |
| create or PATCH in `LOCAL_MODE` | 403 `share.localMode` |
| PATCH in `DEMO_MODE` | 403 `share.visibilityLocked` |
| PATCH missing / foreign / expired share | 404 `share.notFound` |
| `instance` share, no session: API / shared file | 401 `share.signInRequired`, storage never touched |
| `instance` share, no session: page | sign-in prompt, no title / messages |
| public read of missing / revoked / expired share | 404 `share.notFound` (page: not-found view) |
| shared-file read where share not live **or** `(shareId, fileId)` not in refs | 404, storage never touched |
| `deleteFile` on a file held by a live share | 409 `file.inUse` |

### 5. Good / Base / Bad Cases

- **Good**: user deletes the source topic after sharing → `deleteFilesIfUnreferenced`
  sees the share ref and keeps the image; `/s/<id>` still renders it.
- **Base**: guest shares on day 6 of an idle account → `purgeInactiveGuests`
  → `deleteUserAccount` deletes the files and the user row; FK cascade removes
  the share before its 7-day `expiresAt`. Intended (dialog warns guests).
- **Bad**: serving a shared file by `fileId` alone (no share ref check) lets
  anyone holding one share link read any file id of any user.

### 6. Tests Required

- `src/lib/share/content.test.ts`: every row of the content-rules table;
  Markdown shape (title, roles, quote, sources list, omitted placeholder).
- `src/lib/share/selection.test.ts`: AC1a pairing table (orphan question,
  orphan answer, consecutive same-role rows, unshareable partner, edges).
- `share.service.integration.test.ts` (real DB): deleted group ignored,
  switched version resolved, all gone → `share.empty`; reasoning dropped;
  attachments on/off refs; snapshot + files survive topic delete and orphan
  sweep; foreign fileId → null; guest forced 7 d; expired → null + purge
  releases files; `purgeInactiveGuests` and admin `removeUser` remove shares
  + refs; revoke releases only unreferenced files; public read never returns
  `userId`; shared file `referenced: true` and `deleteFile` → 409.
- Route tests (`src/app/api/shares/**/route.test.ts`): status codes, auth,
  `noindex` header, foreign file 404 without storage access, S3 direct 302;
  `instance` share → 401 without session (file route: storage untouched), 200
  with one; PATCH owner-only.
- Phase 2 service tests: visibility stored and reported by list / public read
  / shared file; rows inserted without it read back `public`; demo forces
  `public` and PATCH → `share.visibilityLocked`; local mode refuses create and
  PATCH (`isLocalMode` / `isDemoMode` are mocked in that file because `getEnv()`
  caches the environment).
- `src/lib/share/return-path.test.ts` (`//evil`, `/s/a/b`, absolute URLs,
  `/settings`, query strings rejected); `export-zip.test.ts` (naming +
  real archive contents, emoji names never split, long names keep the
  extension, an over-long suffix truncates the whole name);
  `delivery.test.ts` (native `shareLink` title truncated to 500);
  `image-card.test.ts` (scale bounds).

### 7. Wrong vs Correct

#### Wrong — resolve the selection by row id

```ts
const kept = messages.filter((m) => input.messageIds.includes(m.id));
// a version switched/deleted in another tab silently drops the message
```

#### Correct — resolve by version group against the current view

```ts
const wanted = new Set(input.groupIds);
const kept = (await listTopicMessages({ topicId }, actor))
  .filter((m) => wanted.has(shareKeyOf(m)));
```

---

## File holding

`fileReferencedSql()` in `file.service.ts` covers messages, shares and
knowledge documents. Every consumer follows automatically: Files list
"in use" badge, `deleteFile` 409, `deleteFilesIfUnreferenced` after
message/topic/assistant delete, `sweepOrphanFiles`. Release paths
(`revokeShare`, `purgeExpiredShares`) delete the share row **first**, then call
`deleteFilesIfUnreferenced(fileIds, { userId: owner })`. Held files stay in the
owner's quota.

## Export renders and delivery (phase 2)

All client exports start from `buildShareMessages(messages, { includeAttachments })`.

| Output | Module | Notes |
|---|---|---|
| Copy / `.md` | `sharesToMarkdown({ …, fileHref })` | `fileHref = absoluteFileHref(origin)` → `${origin}/api/files/<id>` |
| `.html` | `HtmlExportHost` → `serializeExportHtml` | width 960, live components, buttons stripped |
| ZIP | `export-zip.ts` `buildShareZip` | `<title>.md` + `files/`; `assignZipNames` sanitizes, truncates and dedupes case-insensitively (`a.png`, `a (2).png`). Truncation counts **code points** (`Array.from`), never UTF-16 units: a split surrogate pair made `encodeURIComponent` throw `URIError` and failed the whole export. Names over 120 code points keep their extension (stem cut to `120 − extension`); a suffix too long to fit (≥ 120 units from the last dot) is not an extension, and the whole name is cut to 120; Markdown links `files/<encodeURIComponent(name)>` with `(`/`)` → `%28`/`%29` (`encodeURI` left `#`, and an unbalanced paren ends a Markdown link); bytes via `${url}?relay=1`; `jszip` imported dynamically |
| Image card | `ImageCardHost` → `ExportResultDialog` (with `previewUrl`) | 480 CSS px, `SharedConversation variant="card"` (no date, "Pika Chat" footer, no link / QR), `modern-screenshot` `domToCanvas` with explicit `width` / `height`, PNG encoded in `encode-png.worker.ts`; `imageCardScale(h) = min(2, √(16 777 216 / (480·h)), 32 767 / h)`, `< 1` → "too long" toast |

- **Export stage** (`ExportStage.tsx`): both hosts render inside a fixed,
  `opacity-0`, `scale-[0.01]` wrapper **inside the viewport**. Streamdown renders
  Mermaid only after an IntersectionObserver (`rootMargin: 300px`) sees the
  block, and code blocks carry `content-visibility: auto`; the old
  `-left-[10000px]` stage exported empty diagrams (HTML export included).
  The transform does not change layout, which is why the capture passes
  explicit width / height (modern-screenshot otherwise reads the shrunken
  `getBoundingClientRect`). modern-screenshot drops `position` / `margin` on
  the cloned root, so the stage's own positioning never leaks into the PNG.
- **Card capture width floors** (`ImageCardHost` `onCloneNode`):
  modern-screenshot writes every element's live box size inline, and some
  real browsers set text slightly wider inside the SVG image than on the page
  (not reproducible in headless Chromium / Firefox), so shrink-to-fit boxes —
  the user bubble, the assistant-name row — re-wrapped at their copied width.
  Every cloned HTML element's `width` becomes `min-width` (boxes may grow,
  never shrink), except inside `.katex` (glyphs are positioned with exact box
  sizes), `table`, `svg` (Mermaid labels included), `img`, `video`, `canvas`.
  Do **not** relax heights: turning `height` into `min-height` scrambled KaTeX
  (its struts / vlists rely on fixed heights) and inflated Firefox layouts.
- **Card PNG encoding off the main thread**: never encode the card with a
  main-thread `canvas.toBlob` / `OffscreenCanvas.convertToBlob` (PNG or JPEG;
  `domToBlob` uses `toBlob`). Chromium encodes those only in main-thread idle
  periods, which Android WebView barely grants a static page, so the app waited
  for Chromium's forced fallback (Android: 4 s start + 9 s completion timeouts)
  while mobile Chrome was instant; scrolling sped it up. `ImageCardHost`
  transfers an `ImageBitmap` of the `domToCanvas` result to
  `encode-png.worker.ts`, whose `convertToBlob` encodes on the worker thread
  immediately. (Main-thread WebP goes to a worker pool, but stays PNG for
  sharing compatibility.) The worker's `onmessage` stays non-async and hands
  `convertToBlob` rejections to `reportError`: a rejected async handler never
  fires the page's `worker.onerror`, so the export would hang on "Exporting".
- **`settle(container)`** (`export-html.ts`): resolves after 300 ms without
  mutations **and** when every `[data-streamdown='mermaid-block']` contains
  `svg[id^='mermaid-']`; cap 10 s (a broken diagram waits for the cap).
- **Under `PlainLinksContext`** (`Markdown.tsx`), Streamdown gets plain links
  and `controls={false}`: no copy / download / fullscreen buttons in either
  export.
- **Card-only CSS** (classes on the card node, `!` where Streamdown sets inline
  styles): code body `max-height: none` + visible overflow + `pre-wrap` +
  `overflow-wrap: anywhere`, line-number `::before` hidden, code block
  `content-visibility: visible`, table container `max-height: none`, table
  `table-fixed` with wrapping headers (`th` is `whitespace-nowrap` upstream),
  Mermaid `svg` `max-width: 100%`. The HTML export keeps Streamdown's default
  heights.
- **Wide math**: `.chat-markdown .katex-display` (`globals.css`) scrolls on its
  own in the chat, the share page and the HTML export; keep its
  `padding-block`, or `overflow-y: hidden` cuts glyphs that overhang the line.
  The card cannot scroll: display math wraps at its operators, and math that
  cannot wrap (matrix, long fraction, inline included) gets a smaller
  `font-size` **before** the capture. Math wider than the card also stretches
  the message's text past the edge through the width floors above. That rule
  and KaTeX's own CSS are unlayered, so card overrides need `!`.
- **Fonts are embedded, never linked.** A page opened from disk has a `null`
  origin, so CORS blocks the app's font files even online. Text falls back,
  but KaTeX draws `≠` as `=` plus a private-use glyph: without its fonts it
  reads `=`. The HTML export embeds the KaTeX faces (~350 KB) when the
  transcript has math. The card passes `font.cssText` from `collectFontCss`:
  modern-screenshot's own lookup resolves relative font URLs through a
  temporary `<base>`, which the `base-uri 'none'` CSP blocks (it then requests
  `/assistant/media/…` and silently renders fallback fonts). After changing
  either export or the CSP, check that `\neq` still shows its slash.
- **Delivery** (`src/lib/share/delivery.ts`): `saveBlob(name, blob)` (native
  `saveFile` when present, else `<a download>`), `canShareLink` / `shareLink`,
  `canShareFile` / `shareFile`. Inside a native shell only `pikaNative` methods
  count (see `guides/native-shell.md`); `shareLink` passes the title through
  `truncateForHost(title, 500)` first, because the shells that have it reject a
  longer title and drop the whole share (topic titles have no length limit). In browsers `navigator.share` /
  `navigator.canShare({ files })`. `AbortError` (sheet dismissed) is swallowed.
  `navigator.share` needs a fresh user activation, so file sharing is offered
  only from a dialog shown **after** generation (`ExportResultDialog`: image
  card with preview + copy, ZIP with the file name); when file sharing is
  unavailable the ZIP downloads directly.
- **QR** (`ShareQrCode.tsx`): `import("qrcode")` → SVG data URI, always dark on
  white (scanners need contrast in dark mode), no server route.

## Fork and import (phase 3)

Both turn share-format messages plus file bytes into a new topic under one of
the actor's assistants through one function,
`writeConversationTopic` (`conversation-import.service.ts`); only the byte
source differs (fork: storage via `share_file_refs`; import: uploaded `File`s).

| Route | Auth | Request | Response |
|---|---|---|---|
| `POST /api/shares/[id]/fork` | actor; share must pass `canViewShare` | `forkShareSchema`: `{ assistantId }` | 201 `{ topic: { id, assistantId } }` |
| `POST /api/assistants/[id]/topics/import` | member (guests 403 `auth.guestForbidden`); missing `Content-Length` → 400 `import.invalidFile`, a body that cannot fit the remaining storage quota (minus 64 MiB for the JSON) → 413 `file.quotaExceeded`, both before the body is read | multipart: `conversation` (text of `conversation.json`) + `files` (each `File.name` = archive path `files/<name>`) | 201 `{ topic: { id, assistantId } }` |

`writeConversationTopic` (all-or-nothing): owned assistant (404
`assistant.notFound`) -> pre-validate every file (`classifyFile` accepts it;
assistant-role files must be images; import only: user-role files <=
`maxFileBytes()`, <= `MAX_ATTACHMENTS_PER_MESSAGE` file parts per user
message; every file part resolves to exactly one incoming file) -> message
rows built -> `assertUploadQuota` once for the total -> `storage.put` each
file under a new id owned by the actor -> one `immediate` transaction (files
rows, topic via `insertWithShortId`, messages) -> on any throw delete the
objects already put. Document extraction for imported files runs after
commit (`extractAndCache`), **outside** the cleanup scope: once the rows are
durable nothing may delete their objects. Fork copies the source row's
extraction columns.

- Every message gets a new id and is a single-version group (`groupId = id`);
  `createdAt = groupCreatedAt = now - count + index` ms keeps the order and
  ends at now, so the next message sent in the topic sorts last.
  `data-quote.messageKey` is remapped through snapshot-id -> new id (unmapped
  keys stay as-is: the quote text renders, the jump finds nothing).
- Assistant rows: `outcome = completed`, `modelId` from metadata,
  `providerConfigId = null`.
- Fork copies the sharer's files even when the forker is the sharer; the
  forked topic is independent of the share (revoke / expiry / source delete).
- No upload counter is consumed (same as generated images); guests are bound
  by their storage quota. Not blocked by `LOCAL_MODE` or `DEMO_MODE`.
- A fork of an `instance` share without a session is 401 `share.signInRequired`
  (a session is required anyway: 401 `auth.required`).
- `data-attachment-omitted` is a stored part: persisted as written, rendered by
  `MessageItem`, replayed to the model as the text
  `[An attachment from the original conversation is not included.]`, and
  written as `[Attachment not included]` in the compression transcript.

| Condition | Result |
|---|---|
| no session | 401 `auth.required` |
| assistant missing / foreign | 404 `assistant.notFound` |
| share missing / revoked / expired | 404 `share.notFound` |
| import: bad JSON, schema fail, unknown format / version, duplicate message ids, a file part without a matching upload, > 5 attachments on a user message | 400 `import.invalidFile` (unreferenced uploads are ignored) |
| file type not allowed / assistant-role file not an image | 400 `import.fileUnsupported` `{ filename }` |
| import: user file over `maxFileBytes()` | 400 `import.fileTooLarge` `{ filename, limit }` |
| total over quota | 413 `file.quotaExceeded` `{ used, quota }` |

Nothing is written in any error row.

### `conversation.json` v1 (`src/lib/schemas/conversation-file.ts`)

ZIP root, next to `<title>.md` and `files/`. Written by `buildShareZip` from the
same `buildShareMessages` output and name map as the Markdown, validated through
`conversationFileSchema` on export and at the import route. The browser
(`readConversationZip`) only finds `conversation.json` and sends it with every
`files/*` entry; it does not validate.

```ts
{ format: "pika-chat.conversation", version: 1, title: string /*trimmed, non-empty; no cap, like topic titles*/,
  messages: [{ id, role: "user" | "assistant",
               parts: (text | data-quote | data-attachment-omitted |
                       tool-searchWeb | tool-fetchPage |
                       { type: "file", url: "files/<name>", mediaType, filename? })[],
               metadata?: { modelId? } }] /*1..2000, unique ids*/ }
```

No `reasoning`, `step-start`, timestamps or usage (share format). The export
parses through the schema too (it is also the allowlist that strips live-stream
fields such as `providerMetadata`), so a ZIP of more than 2000 messages fails
like a link of more than 2000 groups. The browser
unzips (`jszip`); the server never parses an archive, so a zip bomb only costs
the importer's own tab. Unknown `format` / `version` is `import.invalidFile`
(no migration layer until a v2 exists).

Tests: `conversation-import.service.integration.test.ts` (fork copy + survival
after revoke / source delete, owner fork, placeholder kept, quote remap, quota /
unsupported / too-large writing nothing, generated image over the per-file limit
accepted, imported document extracted, object cleanup after a post-put
failure, guest counter untouched),
route tests for both routes, `conversation-file.test.ts` (incl. duplicate ids),
`import-zip.test.ts` (export -> import round trip), `DemoEntry.test.tsx`
(`next`), `compression.service.test.ts` (omitted marker).

UI: on `/s/[id]`, signed-in viewers get `ForkShareButton` (assistant dialog,
default same name else first; it is the only thing that loads
`GET /api/assistants` there); signed-out viewers get a server-rendered link to
`/sign-in?next=/s/<id>`, which `SignInForm` and `DemoEntry` honour. The button
row sits outside `SharedConversation`, which also renders the card / HTML
exports. `ImportTopicItem` in the assistant view of `AssistantTree`
(invalidates `assistantKeys.all`: the tree carries `topicCount`).

## Design decisions

- **Snapshot, not live view** — later edits/regenerations/deletes must not
  leak into a published link, and the public page needs no access to the
  owner's topic.
- **Ref table, not file copy** — no storage duplication; reuses the
  referenced-file machinery.
- **Snapshot ids kept as-is** — message and file ids are UUIDv7 and encode
  creation time; accepted (timestamps are dropped for readability, not
  secrecy).
- **No feature flag / no local-mode detection** — always on; links use the
  current origin, even `127.0.0.1` in desktop local mode.
- **Owner deletion cascades** — no share-specific code in
  `deleteUserAccount`; `shares.user_id ON DELETE CASCADE` relies on
  `foreign_keys = ON` (`src/server/db/client.ts`).

## Common Mistakes

- Rendering an export off-screen (`left: -10000px`) or waiting only for a quiet
  DOM: Streamdown's lazy Mermaid never renders or is captured mid-render, and
  the export silently contains an empty diagram box. Use `ExportStage` +
  `settle`.
- Overriding Streamdown block heights with plain utility classes: `max-height`
  (code 400 px, table 300 px) and `content-visibility` are inline styles, so
  the override needs `!important`.
- Calling `navigator.share` at the end of an async job started by a menu click:
  the activation has expired (`NotAllowedError`). Show a dialog and share from
  its button.

- Adding a new part type or metadata field without deciding its share rule.
  `buildShareMessages` is an **allowlist**: unknown part types and every
  metadata field except `modelId` are dropped, so a new user-visible part
  silently disappears from exports and links until it gets a row in the
  content-rules table (and a test). Never switch it to a denylist — that
  would publish new fields by default.
- Importing `components/chat/citations.ts` (client module) into
  `content.ts` — breaks the server import from `share.service`. Shared pure
  helpers belong in `src/lib/` (e.g. `src/lib/citation-sources.ts`), never
  re-implemented next to the share code.
- Resolving URLs through `element.href` / `.src` inside a document from
  `document.implementation.createHTMLDocument` (the HTML export). Its base
  URL is `about:blank`, so root-relative URLs come back unchanged; resolve
  with `new URL(value, window.location.origin)` (covered by
  `export-html.test.tsx`).
- Forgetting the PostgreSQL import exclusion for tables that postdate the
  v0.4.2 source (`shares`, `share_file_refs` are excluded in
  `import-postgres.ts` and its test).
