# Design — 对话分享与导出

## 1. Boundaries

```
ChatView (selection mode) ──► buildShareMessages()  ◄── share.service (snapshot)
   │                          src/lib/share/content.ts      │
   ├─ copy / .md  ─► sharesToMarkdown()                     ├─ shares + share_file_refs tables
   ├─ .html       ─► <SharedConversation> offscreen ─► HTML ├─ file.service "referenced" = message OR share refs
   └─ create link ─► POST /api/shares ──────────────────────┘
                                                            ▲
/s/[id] (public RSC) ─► getPublicShare() ─► <SharedConversation>
/api/shares/[id]/files/[fileId] (public) ─► serves only share-referenced files
```

One pure content filter (`buildShareMessages`) is the single source of R2 for
export (client) and snapshot (server). One read-only renderer
(`SharedConversation`) is used by the public page and the HTML export.

## 2. Content filter — `src/lib/share/content.ts`

```ts
buildShareMessages(
  messages: ChatUIMessage[],          // selected-version view, topic order
  options: { includeAttachments: boolean },
): ChatUIMessage[]
```

Per message:

| Part | Rule |
|---|---|
| `text`, `data-quote`, `tool-searchWeb` | keep |
| `tool-fetchPage` | keep; when output is a success, set `output.content = ""` (URL / title / `num` stay so `[n]` citations resolve) |
| `reasoning`, `step-start` | drop |
| `file` on assistant row | keep (generated images) |
| `file` on user row | keep when `includeAttachments`; else replace with `{ type: "data-attachment-omitted", data: {} }` |

`isShareable(message)` (same module) = "`buildShareMessages` would keep this
row". It does not depend on `includeAttachments` (an omitted attachment still
leaves a placeholder), so the selection UI can compute it once per row.

Metadata is replaced by `{ modelId }` for assistant rows and `undefined` for
user rows (drops createdAt, usage, translations, version info, outcome,
errorMessage, providerConfigId, reasoning durations). A message left without
any `text` / `file` / `data-attachment-omitted` / tool part is dropped.

`ChatDataParts` gains `attachmentOmitted: Record<string, never>`; `MessageItem`
renders it as a neutral "附件未分享" chip. The stored-part schema is **not**
widened — the part only exists in share output.

`sharesToMarkdown(title, assistantName, messages, origin)` (same module) builds
the copy / `.md` text:

```
# {title}

**{You}**

> {quote text}            (when a data-quote part exists)

{text}

---

**{assistantName}** · `{modelId}`

{text with [n] markers}

![{filename}]({origin}/api/files/{id})

{Sources}:
1. [{title}]({url})
```

Role labels come from the caller (current locale). Non-image attachments
become `[{filename}]({origin}/api/files/{id})`; omitted ones become
`*{附件未分享}*`.

## 3. Data model (one additive migration via `pnpm db:generate`)

```ts
shares = sqliteTable("shares", {
  id: text("id").primaryKey(),                        // newShortId("shr"), 71-bit, is the URL token
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),                     // topic title at creation
  assistantName: text("assistant_name").notNull(),
  assistantIcon: text("assistant_icon").notNull(),
  messages: text("messages", { mode: "json" }).$type<ChatUIMessage[]>().notNull(),
  messageCount: integer("message_count").notNull(),   // list view without parsing JSON
  createdAt: timestampMsDefaultNow("created_at"),
  expiresAt: timestampMs("expires_at"),               // null = never
}, (t) => [index("shares_user_created_idx").on(t.userId, t.createdAt)]);

shareFileRefs = sqliteTable("share_file_refs", {
  shareId: text("share_id").notNull().references(() => shares.id, { onDelete: "cascade" }),
  fileId: text("file_id").notNull(),                  // no FK, same as message_file_refs
}, (t) => [primaryKey({ columns: [t.shareId, t.fileId] }), index("share_file_refs_file_idx").on(t.fileId)]);
```

- No `topicId` column: nothing in scope reads it.
- New tables do not exist in the v0.4.2 PostgreSQL source; confirm
  `import-postgres` / its test only enumerate imported tables.
- Snapshot file URLs are rewritten at creation to
  `/api/shares/{shareId}/files/{fileId}`, so reads need no transform.

## 4. File holding (file.service)

`referencedByMessageSql()` and `isFileReferenced()` become "referenced by a
message **or** a share" (`exists message_file_refs … or exists share_file_refs …`).
Everything downstream follows automatically:

- Files list "使用中" badge, `deleteFile` → 409 `file.inUse`.
- `deleteFilesIfUnreferenced` after message / topic / assistant delete keeps
  shared files.
- `sweepOrphanFiles` never sweeps shared files.

Release paths call `deleteFilesIfUnreferenced(fileIds, { userId: owner })`
after the share row is gone: revoke and expired-share purge.

User deletion (admin `removeUser`, demo `purgeInactiveGuests`, any path that
deletes the `users` row) needs no share-specific code: `deleteUserAccount`
deletes every file of the user, then the user row, and
`shares.user_id ON DELETE CASCADE` → `share_file_refs.share_id ON DELETE
CASCADE` removes the shares with it (`foreign_keys = ON`,
`src/server/db/client.ts:27`). A guest share can therefore disappear before
its 7-day `expiresAt`; that is intended and covered by an integration test
(AC7a).

## 5. Service — `src/server/services/share.service.ts`

- `createShare(input, actor)`:
  1. `findTopicContextForActor` (ownership) → 404 `topic.notFound`; temporary → 404 as well (matches temporary-chat "invisible" rule).
  2. `listTopicMessages` (selected-version view) → keep rows whose `metadata.groupId` ∈ `input.groupIds`, topic order. Resolving by group, not row id, means a version switched or deleted elsewhere resolves to the group's *current* selected version; groups that no longer exist are ignored; nothing left after `buildShareMessages` → 400 `share.empty`.
  3. `buildShareMessages(…)`, collect file ids from remaining `file` parts, rewrite URLs.
  4. `expiresAt`: guest → now + 7d (ignores input); else `7d` / `30d` / `never`.
  5. One `immediate` transaction inserts `shares` + `share_file_refs`.
  - Needs the assistant's name / icon: extend the topic-context read or do one extra owned-assistant read (pick whichever keeps `TopicContext` consumers untouched).
- `listShares(actor)` → owner's non-expired shares, newest first: `{ id, title, messageCount, createdAt, expiresAt }`.
- `revokeShare(id, actor)` → owner-only (foreign / missing → 404 `share.notFound`); read file ids, delete row (refs cascade), release files.
- `getPublicShare(id)` → row when `expiresAt` is null or in the future, else null. No actor.
- `getSharedFile(shareId, fileId)` → file row only when the share is live **and** `(shareId, fileId)` exists in `share_file_refs`; else 404.
- `purgeExpiredShares()` → delete expired rows, release their files per owner; logs count. Called from the generation-runner purge block next to `purgeIdleTemporaryTopics`.

## 6. HTTP contracts

| Route | Auth | Contract |
|---|---|---|
| `POST /api/shares` | actor | body `createShareSchema` = `{ topicId, groupIds: string[1..2000], includeAttachments: boolean, expiresIn: "7d" \| "30d" \| "never" }` → 201 `{ share: ShareSummary }` |
| `GET /api/shares` | actor | → `{ shares: ShareSummary[] }` |
| `DELETE /api/shares/[id]` | actor (owner) | → 204 |
| `GET /api/shares/[id]` | public | → `{ share: { id, title, assistantName, assistantIcon, createdAt, expiresAt, messages } }`, 404 when not live (native-client parity with the page) |
| `GET /api/shares/[id]/files/[fileId]` | public | same response shape as `/api/files/[id]` (inline vs attachment, S3 direct 302), plus `X-Robots-Tag: noindex` |
| `GET /api/files/[id]?relay=1` | actor | new flag: always stream through the app even under S3 direct access (HTML export needs same-origin `fetch`; the bucket CORS only allows POST) |

Schemas live in `src/lib/schemas/share.ts`; client calls in `src/lib/api/share.ts`.
The public share response schema reuses the stored part shapes but accepts the
`/api/shares/{id}/files/{fileId}` URL form and the `data-attachment-omitted`
part; `chatFilePartSchema` (request-side, `/api/files/` only) stays unchanged.
The file-response helpers in `src/app/api/files/[id]/route.ts`
(`contentDisposition`, `servesInline`, header builders, presign branch) move to
`src/app/api/_lib/file-response.ts` because the share file route reuses them.

Error keys (en + zh-CN): `share.notFound`, `share.empty`.

## 7. Frontend

### Selection mode (ChatView / MessageList / MessageItem)

- `ChatView` owns `selection: Set<string> | null` (keys = version-group key
  `groupId ?? id`, the same key the list already uses) and
  `includeAttachments: boolean`. Reset on topic change. Entry hidden when
  `isTemporaryTopic`, no messages, or a turn is in flight.
- A row is selectable when `isShareable(message)` and it is not the streaming
  row. Header entry selects all selectable rows.
- Message-menu entry uses `initialShareSelection(messages, key)`
  (`src/lib/share/selection.ts`, unit-tested against AC1a): the row itself,
  plus the adjacent partner only when roles complement and the partner is
  selectable — user → next row if assistant; assistant → previous row if
  user. No partner otherwise.
- The effective selection is always `selection ∩ current selectable keys`, so
  rows deleted elsewhere (history refetch) drop out of the count without extra
  state syncing; the POST sends that intersection as `groupIds`. A
  `share.empty` response shows a toast and keeps selection mode open.
- `MessageList` / `MessageItem` take `selectable`, `selected`, `onToggleSelect`;
  when selectable, render a leading checkbox, make the row tap-toggle, and pass
  no interaction callbacks (actions row hidden).
- `MessageActions` gets an `onShare` menu entry.
- `ShareSelectionBar` replaces `Composer` while selecting: count, attachments
  switch, Copy, Export ▾ (Markdown / HTML), Create link, Cancel.

### Create-link dialog

Expiry select (7 天 / 30 天 / 永久, default 永久; guest shows fixed "7 天" text
plus the note that the link ends early if guest data is purged)
→ create → shows `${location.origin}/s/${id}` with Copy / Open and the
"snapshot" note. Uses existing `Dialog`, `Select`, toast.

### `SharedConversation` (`src/components/share/SharedConversation.tsx`)

Read-only list: header (title, assistant icon + name, date) + `MessageItem`
per message with only `message`, `assistantName`, `assistantIcon`. No scroll
machinery from `MessageList`.

### Public page `src/app/s/[id]/page.tsx`

Outside `(app)` and `(auth)`, rendered by the root layout (theme + locale
already handled). RSC calls `getPublicShare`; `notFound()` when null with a
sibling `not-found.tsx` ("链接不存在或已失效"). `generateMetadata`: title =
share title, `robots: { index: false, follow: false }`, `referrer:
"no-referrer"`. Footer links to `/`.

### HTML export (`src/components/share/export-html.ts` + hidden renderer)

1. Filter with `buildShareMessages`.
2. For each image `file` part: `fetch(url + "?relay=1")` → data URI; replace
   `part.url`. Non-image attachments keep an absolute instance URL.
3. Mount `<SharedConversation>` in a hidden off-screen portal inside the app
   tree (providers available), wait for `document.fonts.ready` and a quiet
   DOM (no mutations for 300 ms, cap 3 s) so Shiki / Mermaid finish.
4. Serialize: `<!doctype html>` + `<html class/data-theme copied from the
   live document>` + `<style>` built from same-origin `document.styleSheets`
   rules (rewrite root-relative `url(/…)` to absolute origin so fonts resolve
   when the instance is reachable; cross-origin sheets are skipped) + the
   rendered markup with buttons / action rows removed.
5. Download via Blob + `<a download>`.

Known limitation: offline, web fonts (incl. KaTeX fonts) fall back to system
fonts; layout and content stay intact.

### 「我的分享」 `src/app/(app)/settings/shares/page.tsx`

New `SettingsNav` tab (visible to members, guests and local mode). TanStack
Query list; row actions Copy link / Open / Revoke (`AlertDialog`). Revoke
invalidates the list.

## 8. Compatibility & rollback

- Additive migration only; rolling back the code leaves two unused tables.
- Widening "referenced" only ever keeps more files alive; it never deletes.
- No change to the persisted message schema or the stream protocol.

## 9. Trade-offs

- **Snapshot vs live**: snapshot chosen — later edits must not leak, and the
  page needs no access to the owner's topic.
- **Ref table vs file copy**: refs chosen — no storage duplication; quota
  stays with the owner; reuses the existing referenced-file machinery.
- **Snapshot ids kept as-is** (user decision, 2026-11-30): message ids and
  file ids are UUIDv7, so the snapshot payload / public API carry their
  creation times in encoded form. Accepted — R2 drops timestamps for page
  readability, not secrecy; nothing on the page displays them.
- **Selection rows keep a stable element tree**: every message is always
  wrapped in the same row element (checkbox slot empty outside selection
  mode), so entering / leaving selection mode re-renders instead of
  remounting `MessageItem`. A remount would drop Streamdown plugins for a
  frame (`useStreamdownPlugins` loads after mount → raw LaTeX / unhighlighted
  code / mermaid source flash and height jumps), reset expanded
  reasoning / tool blocks, and re-run every highlight and diagram render.
- **HTML via live components** rather than a separate Markdown→HTML pipeline:
  zero new dependencies and pixel parity with the app, at the cost of the
  settle wait and offline font fallback.
