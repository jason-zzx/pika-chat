# Chat Share & Export

> Landed in `11-30-chat-share`. P0 = client-side export (copy Markdown, `.md`,
> `.html`); P1 = immutable public snapshot links `/s/<id>`. One content filter
> feeds both.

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
sharesToMarkdown(input: { title, assistantName, messages, origin, labels }): string
```

**Selection — `src/lib/share/selection.ts`**:

```ts
shareKeyOf(message): string                            // metadata.groupId ?? id
initialShareSelection(messages, key): Set<string>      // message-menu entry pairing
```

**DB — `src/server/db/schema/share.ts`**:

```ts
shares(id PK "shr_…" = URL token, user_id → users ON DELETE CASCADE, title,
       assistant_name, assistant_icon, messages JSON ChatUIMessage[],
       message_count, created_at, expires_at NULL = never)
  index shares_user_created_idx(user_id, created_at)
share_file_refs(share_id → shares ON DELETE CASCADE, file_id, PK(share_id, file_id))
  index share_file_refs_file_idx(file_id)          // no FK to files, like message_file_refs
```

**Service — `src/server/services/share.service.ts`**:

```ts
createShare(input: CreateShareInput, actor): Promise<ShareSummary>
listShares(actor): Promise<ShareSummary[]>             // owner, live only, newest first
revokeShare(id, actor): Promise<void>
getPublicShare(id)                                     // sync, no actor, live only
getSharedFile(shareId, fileId)                         // sync, no actor, live + ref only
purgeExpiredShares(): Promise<number>                  // generation-runner purge block
```

### 3. Contracts

| Route | Auth | Request | Response |
|---|---|---|---|
| `POST /api/shares` | actor | `createShareSchema`: `{ topicId, groupIds: string[1..2000], includeAttachments: boolean, expiresIn: "7d" \| "30d" \| "never" }` | 201 `{ share: ShareSummary }` |
| `GET /api/shares` | actor | — | `{ shares: ShareSummary[] }` |
| `DELETE /api/shares/[id]` | actor (owner) | — | 204 |
| `GET /api/shares/[id]` | public | — | `{ share: { id, title, assistantName, assistantIcon, messages, createdAt, expiresAt } }` + `X-Robots-Tag: noindex`, `Referrer-Policy: no-referrer` |
| `GET /api/shares/[id]/files/[fileId]` | public | — | same body/headers as `/api/files/[id]` (inline vs attachment, S3 direct → 302) + `X-Robots-Tag: noindex` |
| `GET /api/files/[id]?relay=1` | actor | — | always streams through the app, even under S3 direct access (HTML export needs a same-origin `fetch`; bucket CORS allows POST only) |

`ShareSummary = { id, title, messageCount, createdAt, expiresAt | null }`.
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
| `file` on assistant row | kept (generated images) |
| `file` on user row | kept iff `includeAttachments`, else `{ type: "data-attachment-omitted", data: {} }` (no filename/size/ref) |
| metadata | assistant → `{ modelId }`; user → `undefined` |
| row with nothing displayable left | dropped (`isShareable` false) |

**Snapshot write (`createShare`)**: owner + non-temporary topic check →
selected-version view (`listTopicMessages`) filtered by `groupIds`
(resolved to the group's **current** selected version; unknown groups
ignored) → `buildShareMessages` → file URLs rewritten to
`/api/shares/{shareId}/files/{fileId}` and `share_file_refs` inserted in the
same `immediate` transaction. Expiry: `actor.isGuest` → now + 7 d regardless
of input; else 7 d / 30 d / null.

**Public page** `src/app/s/[id]/page.tsx` (outside `(app)` / `(auth)`): RSC
reads `getPublicShare`, renders `SharedConversation`; `notFound()` →
sibling `not-found.tsx`. Metadata `robots: { index: false, follow: false }`,
`referrer: "no-referrer"`. Never renders owner identity.

### 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| body fails `createShareSchema` | 400 `VALIDATION_FAILED` |
| no session on actor routes | 401 `auth.required` |
| topic missing, foreign, or temporary | 404 `topic.notFound` |
| nothing left after group resolution + filter | 400 `share.empty` |
| revoke missing / foreign share | 404 `share.notFound` |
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
  `noindex` header, foreign file 404 without storage access, S3 direct 302.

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

`referencedByMessageSql()` / `isFileReferenced()` in `file.service.ts` mean
"referenced by a message **or** a share" (`message_file_refs` OR
`share_file_refs`). Every consumer follows automatically: Files list
"in use" badge, `deleteFile` 409, `deleteFilesIfUnreferenced` after
message/topic/assistant delete, `sweepOrphanFiles`. Release paths
(`revokeShare`, `purgeExpiredShares`) delete the share row **first**, then call
`deleteFilesIfUnreferenced(fileIds, { userId: owner })`. Held files stay in the
owner's quota.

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
