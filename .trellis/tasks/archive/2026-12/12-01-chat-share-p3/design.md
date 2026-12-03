# Design — 对话分享第三期（可导入 ZIP 与复刻）

> Requirements and decisions D1–D6 live in `prd.md`. This file is the technical
> design; `implement.md` is the execution order.

## 1. One write path, two sources

Fork (`/s/<id>` → my topic) and import (ZIP → my topic) both turn
**share-format messages** (`buildShareMessages` output) plus **file bytes** into
a new topic under one of the actor's assistants. They share one service
function; only the file byte source differs.

```
fork:   shares.messages (urls /api/shares/<sid>/files/<fid>) ── bytes: storage.get(owner row) ─┐
                                                                                                ├─► writeConversationTopic() ─► topic + messages + files (actor-owned)
import: conversation.json (urls files/<name>)  ── bytes: multipart File per name ───────────────┘
```

### `writeConversationTopic` (new, `src/server/services/conversation-import.service.ts`)

```ts
type IncomingFile = {
  key: string;            // the url the message parts use for this file
  filename: string;
  mediaType: string;
  sizeBytes: number;
  role: "user" | "assistant"; // role of the first message referencing it
  read(): Promise<Buffer>;
  extraction?: { extractedText, extractionStatus, extractionTruncated }; // fork copies the source row's cache
};

writeConversationTopic(input: {
  assistantId: string;
  title: string;
  messages: ChatUIMessage[];     // share format; file parts' url === IncomingFile.key
  files: IncomingFile[];
  enforceFileLimit: boolean;     // import: true for user-role files; fork: false
}, actor): Promise<{ topicId: string; assistantId: string }>
```

Steps (D6: all-or-nothing):

1. `requireOwnedAssistant(assistantId, actor)` → 404 `assistant.notFound`.
2. **Pre-validate everything before any write**:
   - every file: `classifyFile` accepts it, else 400 `import.fileUnsupported`
     `{ filename }`; assistant-role files must be `image/*`;
   - import, user-role files: `sizeBytes <= maxFileBytes()`, else 400
     `import.fileTooLarge` `{ filename, limit }`. Assistant-role files follow
     the generated-image rule (`skipSizeLimit`): quota only;
   - per user message ≤ `MAX_ATTACHMENTS_PER_MESSAGE` file parts (import only;
     a snapshot never exceeds it);
   - `quotaExceededError(actor, Σ sizeBytes)` once for the whole set →
     413 `file.quotaExceeded` `{ used, quota }`.
3. Put objects: new `newId()` per file, `storageKeyFor(actor.userId, id, filename)`,
   `storage.put`. Track keys written.
4. One `immediate` transaction: insert `files` rows (actor-owned, real
   `sizeBytes`; fork copies the extraction columns), insert topic
   (`insertWithShortId(newTopicId)`, `title`, `temporary: false`), insert
   messages in order through the existing writers' row shape:
   - new `newId()` per message; `groupId = id`; `createdAt = groupCreatedAt =
     base + i ms` (strictly increasing so `groupRows` keeps the order);
   - file parts → `{ type: "file", url: /api/files/<newId>, mediaType, filename, sizeBytes }`;
   - `data-quote.messageKey` → mapped through `oldId → newId`; a key with no
     mapping stays as-is (quote text still renders, jump finds nothing);
   - assistant rows: `outcome: "completed"`, `modelId` from metadata,
     `providerConfigId: null`.
   `message_file_refs` is filled by the existing triggers.
5. On any throw after step 3: delete the objects already put (best-effort,
   `removeObjectQuietly` pattern), rethrow. Rows roll back with the transaction.
6. After commit, import only: run `extractAndCache` for document files (same as
   upload; failure is recorded as `failed`, never fatal). Log `topic imported`
   / `share forked` with ids and counts only.

Demo guests: storage quota applies (D3); the daily upload counter is **not**
consumed — same as generated images (`skipSizeLimit` path). Guest storage
(20 MB default) bounds abuse.

## 2. Fork — `POST /api/shares/[id]/fork`

- Auth: `requireActor` (401 `auth.required`). Body `forkShareSchema`:
  `{ assistantId: string }`.
- `getPublicShare(id)` → null → 404 `share.notFound`. `canViewShare(visibility,
  headers)` already holds for any session, so a signed-in actor always passes;
  keep the call for one rule.
- Files: `share_file_refs` ⋈ `files` for this share (the same join as
  `getSharedFile`), keyed by the snapshot url `/api/shares/<sid>/files/<fid>`.
  `read = () => storage.get(row.storageKey)`; extraction cache copied.
- Owner forking own share still copies (uniform rule; doubles their usage).
- Not blocked by `LOCAL_MODE` (no links exist there) or `DEMO_MODE`.
- Response 201 `{ topic: { id, assistantId } }`.

## 3. Import — `POST /api/assistants/[id]/topics/import`

- Auth: `requireActor`. `multipart/form-data`:
  - `conversation`: the `conversation.json` text;
  - `files`: zero or more `File`, each `File.name` = the archive path
    (`files/<name>`).
- **The browser unzips** (`jszip`, already a dynamic dependency): the server
  never parses an archive, so a zip bomb only costs the importer's own tab, and
  the boundary receives plain JSON + plain files.
- Boundary validation: `conversationFileSchema.parse(JSON.parse(text))`
  (malformed → 400 `import.invalidFile`); every file part path must have a
  matching uploaded `File` (→ `import.invalidFile`); unreferenced uploads are
  ignored.
  `mediaType` / `filename` come from the JSON part (the uploaded `File.type` is
  ignored), then the type/size rules of §1 apply.
- Response 201 `{ topic: { id, assistantId } }`.

### `conversation.json` v1 (`src/lib/schemas/conversation-file.ts`, shared by export + import)

```ts
{
  format: "pika-chat.conversation",
  version: 1,
  title: string,                 // 1..200, trimmed
  messages: Array<{              // 1..2000
    id: string,                  // source key; data-quote.messageKey points here
    role: "user" | "assistant",
    parts: ConversationPart[],   // ≥ 1, at least one non-quote part
    metadata?: { modelId?: string },
  }>,
}
ConversationPart =
  | text | data-quote | data-attachment-omitted
  | tool-searchWeb | tool-fetchPage           // existing stored schemas
  | { type: "file", url: `files/${string}`, mediaType, filename? }
```

No `reasoning` / `step-start` / timestamps / usage: the file is share format
(epic cross-phase rule). Unknown `format` / `version` → `import.invalidFile`
(no migration layer until a v2 exists).

## 4. Export — ZIP gains `conversation.json`

`buildShareZip` (`src/components/share/export-zip.ts`) adds
`conversation.json` at the archive root, built from the same
`buildShareMessages` output and the same `assignZipNames` map, file urls →
`files/<name>` (not URI-encoded; it is a path inside the archive, not a link).
Markdown and `files/` are unchanged. Menu label becomes "ZIP（Markdown + 附件，可导入）"
/ "ZIP (Markdown + files, importable)".

## 5. Content-rule changes (`src/lib/share/content.ts`, `src/lib/schemas/chat.ts`)

- **Snapshot id = version-group key**: `filterMessage` emits
  `id: shareKeyOf(message)` instead of the row id. `data-quote.messageKey` is a
  group key, so quotes inside any snapshot / export now resolve to a message in
  the same snapshot even when the quoted answer was regenerated. Safe: phase 1/2
  are unreleased (only on `feat/chat-share`), keys are unique per selected view,
  and selection already works on keys.
- **`data-attachment-omitted` becomes storable (D4)**: added to
  `chatStoredPartSchema` (`{ type, data: {} }`); `ChatDataParts` comment
  updated. `buildShareMessages` keeps an existing omitted part (re-share /
  re-export of a forked topic keeps the placeholder). `MessageItem` already
  renders it.
- **Model replay**: `replayModelMessages` `convertDataPart` maps it to
  `{ type: "text", text: "[An attachment from the original conversation is not included.]" }`.
- Edit-and-regenerate of a user message that holds the placeholder: the edit
  composer only rebuilds text / file / quote parts, so the new version drops it.
  Accepted (the user rewrote the message).

## 6. UI

- **Share page** (`src/app/s/[id]/page.tsx`): RSC resolves `resolveActor`;
  renders `ForkShareButton` (client) in the header area for every viewable
  share.
  - Signed in → dialog: assistant `Select` (from `GET /api/assistants`),
    default = assistant whose name equals `share.assistantName`, else the first;
    confirm → `POST /api/shares/<id>/fork` → navigate to
    `/assistant/<aid>/<topicId>`; errors toast with the mapped message.
  - Signed out → link `/sign-in?next=/s/<id>` (existing return path).
  - `DemoEntry` gains the same `next` prop as `SignInForm` and calls
    `appNav.completeAuth(next)`, so a demo visitor returns to the share.
- **Import entry**: assistant view in `AssistantTree.tsx`, next to "新话题":
  "导入对话" → hidden `<input type="file" accept=".zip,application/zip">` →
  client `readConversationZip(file)` (jszip: find `conversation.json`, else
  toast "不是可导入的文件"; collect referenced `files/*` entries as `File`s) →
  POST multipart → invalidate the assistant's topic queries → navigate to the
  new topic. Pending state on the entry while uploading.
- **Export menu**: label change only (§4).
- New i18n keys (en + zh-CN): fork button / dialog / errors, import entry /
  errors (`import.invalidFile`), menu label.

## 7. Errors

| Condition | Result |
|---|---|
| no session (fork / import) | 401 `auth.required` |
| assistant missing / foreign | 404 `assistant.notFound` |
| share missing / revoked / expired | 404 `share.notFound` |
| JSON unparsable / schema fails / referenced file not uploaded / unknown format or version | 400 `import.invalidFile` |
| file type not allowed / assistant file not an image | 400 `import.fileUnsupported` `{ filename }` (new key; `file.unsupportedType` has no filename slot) |
| user-role import file over `maxFileBytes()` | 400 `import.fileTooLarge` `{ filename, limit }` (new key) |
| total over quota | 413 `file.quotaExceeded` `{ used, quota }` (existing) |
| > `MAX_ATTACHMENTS_PER_MESSAGE` on one user message | 400 `import.invalidFile` (an exported conversation never has more) |

Nothing is written in any error row (D6).

## 8. Compatibility / rollout

- No DB migration: new part type lives in the existing JSON `parts` column;
  `message_file_refs` triggers already match `/api/files/<id>` urls.
- Old clients reading a topic with `data-attachment-omitted` parts: the part
  passes the stored schema after this change; before it, `uiPartsFromJson`
  would silently drop it (no crash).
- PostgreSQL boot import: no new tables.
- Rollback: revert the commit; topics already forked/imported stay valid
  (omitted parts would be dropped on read by the old schema).

## 9. Trade-offs considered

- **Server-side unzip** — rejected: zip-bomb exposure on the server for no
  user gain; the browser already ships jszip.
- **Client uploads each file via `/api/files` then posts messages** — rejected:
  cannot be all-or-nothing (D6), consumes the guest upload counter, and the
  per-file limit would reject large generated images.
- **Fork referencing the sharer's files (LibreChat style)** — rejected in
  phase planning: forked topics would break when the share ends, and history
  replay / image reuse require actor-owned files.
