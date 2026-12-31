# Chat Attachments

> Upload → storage → extraction → model-payload routing. The cross-layer
> contract for file attachments in chat turns.

---

## Scenario: file attachments in a chat turn

### 1. Scope / Trigger

Touches a new DB table, two new Route Handlers, a storage backend (local disk,
env-wired), and a cross-layer payload rewrite (UI message parts → model
messages). The routing decision depends on the selected model's
`provider_models.input_modalities`, so the same persisted message reaches a
model differently each turn.

Modules:

```
src/server/files/storage.ts        FileStorage + LocalDiskFileStorage + getFileStorage()
src/server/files/file.service.ts   upload/get/delete/cascade/orphan sweep + presign/complete
src/server/files/limits.ts         maxFileBytes() / isS3DirectAccessEnabled()
src/server/files/provider-delete.ts  provider-side delete linkage + bounded retry queue
src/server/files/quota.ts          usageBytes / effectiveQuotaBytes / assertUploadQuota
src/server/files/extract/          extractDocument() media-type dispatcher
src/server/ai/attachments.ts       resolveAttachmentsForModel()
src/lib/files/                     isomorphic media-type table + upload limits
src/app/api/files/route.ts         POST (upload) + GET (list, paginated, category-filtered)
src/app/api/files/[id]/route.ts    GET / DELETE
src/app/api/files/limits/route.ts  GET  (maxFileBytes / maxAttachmentsPerMessage / directUpload)
src/app/api/files/presign/route.ts POST (404 when S3_DIRECT_ACCESS is off)
src/app/api/files/complete/route.ts POST (404 when S3_DIRECT_ACCESS is off)
src/app/api/admin/users/[userId]/quota/route.ts GET / PATCH (admin; per-user quota override)
```

### 2. Signatures

```ts
// storage.ts
interface FileStorage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
}
getFileStorage(): FileStorage          // singleton; S3-compatible when S3_BUCKET is set, else local disk

// extract/index.ts
extractDocument(buffer: Buffer, mediaType: string, filename?: string): Promise<ExtractionResult>
// ExtractionResult = { status: "ok" | "empty" | "failed"; text: string; truncated: boolean; error?: string }

// extract/zip.ts — how every office/ebook extractor reads its file
openZip(buffer: Buffer, maxBytes = 100 MiB): Promise<ZipArchive>
  // throws for a non-ZIP buffer, an overflow, or a corrupt archive; the extraction is then `failed`

// extract/{docx,xlsx,pptx,epub}.ts — see "Scenario: Office and EPUB streaming" below
//   queued: one Office/EPUB extraction at a time

// extract/pdf.ts — see "Scenario: PDF inflate budget" below
extractPdf(buffer: Buffer): Promise<ExtractionResult>   // queued: one PDF extraction at a time

// ai/attachments.ts
resolveAttachmentsForModel(
  messages: ChatUIMessage[],
  caps: {
    inputModalities: string[],
    apiFormat: ProviderApiFormat,      // gates audio/video serialization
    providerConfigId: string,          // namespace for provider file references
    filesApi: FilesApiProvider | null, // null for openai-compatible: always inline
  },
): Promise<ChatUIMessage[]>          // pure: returns new arrays, persisted parts untouched
                                       // assistant-role file parts (generated images) are
                                       // dropped outright — see image-generation.md

// ai/provider-files.ts
ensureProviderReference({ file, configId, apiFormat, filesApi }):
  Promise<{ kind: "reference"; reference: ProviderReference } | { kind: "fallback" }>
  // never throws; `fallback` means inline the bytes as before

// files/limits.ts
maxFileBytes(): number          // FILE_UPLOAD_MAX_MB (1..100) or 20 MiB
isS3DirectAccessEnabled(): boolean  // S3_DIRECT_ACCESS truthy; boot pairs it with S3 storage (fail-fast), so runtime need not re-check S3_BUCKET

// files/quota.ts
usageBytes(userId): Promise<number>            // coalesce(sum(size_bytes), 0) over the actor's rows
effectiveQuotaBytes(actor): Promise<number | null>
  // users.file_quota_bytes ?? app_settings.file_storage_quota_bytes ?? null (= unlimited)
assertUploadQuota(actor, incomingBytes): Promise<void>
  // throws AppError QUOTA_EXCEEDED / 413 when used + incoming > quota; equality passes
DEFAULT_FILE_STORAGE_QUOTA_BYTES = 5368709120  // 5 GiB: the DDL default on app_settings.file_storage_quota_bytes
MAX_QUOTA_MB                                   // input ceiling, floor(MAX_SAFE_INTEGER / BYTES_PER_MB)

// admin
GET   /api/admin/settings             → instance settings incl. fileStorageQuotaMb (admin)
PATCH /api/admin/settings             { fileStorageQuotaMb: number | null } (admin)
GET   /api/admin/users/[userId]/quota → { userId, quotaBytes } (admin)
PATCH /api/admin/users/[userId]/quota { quotaMb: number | null } (admin)

// storage.ts — optional; S3FileStorage only (local disk has no direct-access meaning)
createPresignedPost?(key, { sizeBytes, expiresSec }): Promise<{ url: string; fields: Record<string, string> }>
  // policy admits exactly sizeBytes: ["content-length-range", sizeBytes, sizeBytes]
createPresignedGet?(key, { expiresSec, responseContentType, responseContentDisposition }): Promise<string>

// files/file.service.ts
presignFile({ filename, mediaType, sizeBytes }, actor): Promise<{ fileId, post }>
  // type, per-file limit, quota and guest upload unit against the DECLARED size;
  // inserts a `pending` row reserving sizeBytes, signs an exact-size POST policy
completeFile({ fileId }, actor): Promise<UploadedFile>
  // pending: reads the real bytes, rejects a size mismatch (removeFileOrHold),
  //   marks `complete`, extracts, returns the POST /api/files shape
  // complete: returns the stored row as-is (idempotent: no read, no quota, no counter)
  // cancelled: 404 file.notFound

// files/provider-delete.ts
deleteProviderFileReferences(file: ProviderReferencedFile): Promise<void>  // never throws; claude-only (expiresAt === null)
processDeleteRetries(): Promise<void>                          // runs at the end of sweepOrphanFiles
```

DB (`files`, baseline migration `0000`):

| Column | Type | Notes |
|---|---|---|
| `id` | `text` PK | application UUIDv7 |
| `user_id` | `text` FK → `users.id` ON DELETE CASCADE | owner |
| `filename` / `media_type` | `text` | as uploaded (normalized media type) |
| `size_bytes` | `integer` | ≤ `maxFileBytes()` at write time |
| `storage_key` | `text` UNIQUE | `<userId>/<fileId>.<ext>` — ext from the original filename (lowercase, `[a-z0-9]`, ≤10 chars); readability only |
| `upload_state` | text enum (`pending`/`cancelled`/`complete`) NOT NULL DEFAULT `'complete'` | migration `0007`; only direct uploads ever leave `complete` — see "Upload state" below. Not in a v0.4.2 PostgreSQL source, so excluded from `IMPORT_TABLES` |
| `extracted_text` | `text` NULL | extraction cache, written at upload |
| `extraction_status` | `file_extraction_status` text enum (`none`/`ok`/`empty`/`failed`) | `none` = image, audio, video |
| `extraction_truncated` | `integer` boolean (`0` / `1`) | true when text hit `MAX_EXTRACTED_CHARS` |
| `provider_references` | `text` JSON NOT NULL DEFAULT `'{}'` | `Record<providerConfigId, { reference, uploadedAt, expiresAt }>` — regenerable cache, merged per config via `json_set` |

`provider_configs.files_api_unsupported_at` (SQLite `integer` ms timestamp, nullable) is the
negative cache for the Files API; it is cleared whenever `baseUrl`, the api key,
or `apiFormat` change.
| `created_at` / `updated_at` | `integer` epoch ms (`timestampMsDefaultNow`) | `updated_at` refreshed by the extraction write |

`app_settings.file_storage_quota_bytes` (`integer`, nullable, DDL default
`5368709120` = 5 GiB) is the instance-wide default quota; `users.file_quota_bytes`
(`integer`, nullable) is the per-user override. A `null` override follows the
global; both `null` = unlimited. The DDL default is what an existing deployment
inherits on migration — the out-of-box posture is a 5 GiB cap, not unlimited.

`provider_file_delete_retries` (baseline migration `0000`) is the transient queue for
provider-side deletes that failed with a retryable status: `id` PK,
`provider_config_id`, `provider_file_id`, `attempts`, `next_retry_at`,
`last_status`, `created_at`. Deliberately **no FK** to `provider_configs` — a
deleted config must not cascade the queue away; the retry then reports "config
gone" and abandons the entry.

### 3. Contracts

**`POST /api/files`** — `multipart/form-data`, field `file`, which must be the
first part. Before the body
is read, a missing `Content-Length` (chunked) or one above `maxFileBytes()` +
64 KiB answers 400 `file.tooLarge`: `uploadFile`'s own size check only sees
bytes already in memory, and Node never delivers more than the declared
length. JSON routes have no such gate; their body limit is the reverse proxy's
(`client_max_body_size`). Do not move this into `proxy.ts`: Next 16 buffers a
proxied body and truncates it at `proxyClientMaxBodySize` (10 MB).

The route does not call `formData()` on the whole body: with `file.arrayBuffer()`
that made about six copies of the upload, and five parallel ones could get a
448 MB container killed. It reads the body into one zero-filled buffer, cuts the
file out as a view and lets `formData()` parse the rest, where the file must turn
up empty: the platform finds the boundary on its own, so a wrong cut is refused.
The client controls every byte, so both limits have to stay: a search string of
at most 72 characters, and at most 64 KiB (`MAX_FORM_BYTES`) for the rest. Without
them one request can block the event loop. A `Content-Transfer-Encoding` is not
decoded. `uploadFile` gets a `Buffer` that is a view: never use its `.buffer`
without `byteOffset` and `byteLength`.

**Archive extraction bound.** Every docx/xlsx/pptx/epub is read through
`openZip` (`extract/zip.ts`), which adds up the sizes the central directory
declares and throws above its 100 MiB default. Nothing is inflated for the
check: yauzl fails a later read whose length differs from the declared size. The
bound **fails closed**: a buffer without the `PK\x03\x04` signature throws ("not
a ZIP container") before any parser sees it. `office` and `ebook` are only
docx/xlsx/pptx/epub, all ZIP, so nothing legitimate is lost. This is the only
place that checks the archive; `extractOffice` and `extractEpub` turn what it
throws into `failed`. The bound alone does not protect the process, because parsing
multiplies the size — see "Scenario: Office and EPUB streaming" below. PDFs have
their own bound — see "Scenario: PDF inflate budget".

```json
{ "id": "…", "url": "/api/files/<id>", "filename": "report.pdf",
  "mediaType": "application/pdf", "sizeBytes": 12345,
  "extraction": { "status": "ok", "truncated": false } }
```

**`GET /api/files`** — the actor's own attachments, newest first (`createdAt
desc, id desc`), offset-paginated. Query: `offset` (default 0, clamped ≥ 0),
`limit` (default 50, clamped 1..100), `category` (`image` / `document` /
`audio` / `video`; anything else is a 400).

```json
{ "files": [{ "id": "…", "filename": "report.pdf",
              "mediaType": "application/pdf", "sizeBytes": 12345,
              "extractionStatus": "ok", "createdAt": "2026-09-13T…Z",
              "referenced": true }],
  "totalCount": 12, "totalBytes": 8388608 }
```

`totalCount` follows the category filter ("N in this category"); `totalBytes`
is the actor's whole usage (`usageBytes(actor.userId)`, the same value the
limits endpoint reports) and **does not** change with the filter. `cancelled`
rows are never listed (they only wait for the sweep, though their declared size
stays in `totalBytes` during the hold below); `pending` rows are — they hold
their declared size, and deleting one from the list cancels it. `referenced` comes from an `EXISTS` predicate over the trigger-maintained
`message_file_refs` table (`WITHOUT ROWID`), the same table the orphan sweep
and `deleteFile` use, so "in use" means exactly "the sweep would spare it".
`deleteTopic` and `deleteAssistant` select released attachment ids from
`message_file_refs` inside the deletion transaction (never scanning
`chat_messages.parts`). Malformed `offset`/`limit` fall back
to defaults (`catch`), an unknown `category` 400s — pagination knobs are
cosmetic, a bad category is a client bug.

**Attachment references live in `message_file_refs`, maintained by
triggers.** `message_file_refs(message_id → chat_messages.id ON DELETE
CASCADE, file_id, PK(message_id, file_id)) WITHOUT ROWID` plus
`message_file_refs_file_idx` on `file_id`; no FK to `files` (a reference is a
URL in `parts`). The `chat_messages_file_refs_ai` (`AFTER INSERT`) and
`chat_messages_file_refs_au` (`AFTER UPDATE OF parts`) triggers in custom
migration `0001_message_file_refs_triggers.sql` are the **single definition**
of "a message references a file": every top-level object part whose `url` is a
JSON string matching `GLOB '/api/files/?*'` (case-sensitive) contributes
`substr(url, 12)`; the update trigger deletes the message's refs first. Message
writers stay unchanged — never insert into the table by hand. Message,
topic, and assistant deletes cascade the refs away.

- `fileReferencedSql()` checks `message_file_refs`, `share_file_refs` and
  `assistant_knowledge_documents` by `file_id` for the list badge, orphan
  sweep and deletion. `deleteFile` uses `isFileReferenced` for its 409;
  `deleteFilesIfUnreferenced` relies on the conditional update in
  `removeFileOrHold` instead of checking twice. A [share](./chat-share.md#file-holding)
  or knowledge document keeps the file alive independently of its message.
- Message deletion reads `message_file_refs`, never `parts`: `deleteMessage`
  looks up the PK by `message_id`; bulk deletes use
  `fileIdsForTopics(tx, topicIds)`, which `deleteTopic` / `deleteAssistant`
  call **inside** their delete transaction (refs join `chat_messages` on
  `topic_id`) before the cascade removes the rows. After commit they hand the
  ids to `deleteFilesIfUnreferenced`.
- drizzle-kit does not model triggers. Changing the URL prefix
  (`FILE_URL_PREFIX`) or the match rule needs a new custom migration
  (`drizzle-kit generate --custom`) that drops and recreates both triggers and
  backfills the table.
- The PostgreSQL boot import does not copy this table: the insert trigger
  fills it as `chat_messages` rows land.

**The category filter calls `fileListCategoryOf` directly via a SQLite UDF.**
The badge on a row and the filter that hides it are two renderings of one
classification: a real `deck.pptx` or `notes.txt` often arrives as
`application/octet-stream`, and `script.py` as `application/x-python`, so a
`mediaType IN (…)`-only predicate drops rows that display a "document" badge.
`client.ts` registers deterministic `file_category(media_type, filename)`
wrapping `fileListCategoryOf`, and `listFilesForActor` filters with
`file_category(files.media_type, files.filename) = category`, so filter
membership and row badges share one implementation by construction. The
equivalence is locked by a table-driven test that compares the filter result
against per-row `fileListCategoryOf` for every category — see Tests Required.

**`GET /api/files/limits`** — authenticated; the client's only source of truth
for pre-upload checks (the limit is runtime config, not a compile-time
constant).

```json
{ "maxFileBytes": 20971520, "maxAttachmentsPerMessage": 5, "directUpload": false,
  "usedBytes": 1048576, "quotaBytes": 5368709120 }
```

`quotaBytes` is `null` only when both the per-user override and the instance
default are cleared; `usedBytes` counts every one of the actor's rows
(referenced or not — it answers "how much of my storage is in use"),
including the declared size of `pending` direct uploads; a `cancelled` row
keeps counting its declared size for `CANCELLED_UPLOAD_HOLD_MS` (2 × the 900 s
policy lifetime, `limits.ts`) and nothing after that.

**Quota is a total, not a per-file cap.** Both write paths call
`assertUploadQuota(actor, incomingBytes)` before bytes become durable: the relay
path before `storage.put` (a rejection leaves neither object nor row), the
direct path in `presignFile` against the **declared** size, before the row is
inserted or anything is signed. The pending row then reserves that size (it is
part of `usageBytes`) and the policy admits exactly that many bytes, so
`completeFile` **never** re-checks the quota — a second check would count the
file's own bytes twice. The comparison is `used + incoming > quota`, so
equality passes.

**`POST /api/files/presign`** / **`POST /api/files/complete`** — the direct
upload pair, present only when `S3_DIRECT_ACCESS` is on (404 otherwise).
presign body `{ filename, mediaType, sizeBytes }` (`sizeBytes` = the browser's
`File.size`, positive integer) → `{ fileId, post: { url, fields } }`;
complete body `{ fileId }` → the same `UploadedFile` shape as `POST /api/files`.
Direct-mode clients call complete, so **complete (and presign) must run
`sweepOrphanFiles(actor)` best-effort** — in direct mode they are the only
uploads, and the sweep is what reclaims stale pending rows *and* drains the
provider-delete retry queue. Guests spend their daily `upload` unit at
**presign** (429 `demo.uploadLimit`), never at complete.

**Upload state (`files.upload_state`).** Every write path except presign
inserts `complete` (the column default). Direct uploads move
`pending → complete` (complete) or `pending → cancelled` (delete, or a
size-mismatched complete while the policy lives); with direct access on, a
`complete` row younger than the policy also moves to `cancelled` when it is
deleted (the hold below). Only
`complete` rows are readable: `getFilesForActor` / `getFileForActor` filter on
it, so `GET /api/files/[id]` and `resolveOwnedFileParts` (send, edit,
image-reference) answer `file.notFound` for unverified bytes — and a cancelled
row, whose policy may still land an object, can never become referenced and
escape the sweep. `completeFile` and `deleteFile` read the owned row in any
state.

| State | `size_bytes` | Listed | complete | DELETE |
|---|---|---|---|---|
| `pending` | declared size (reserved) | yes | finalizes (real size must equal declared) | → `cancelled`, size kept, row **and object** kept for the sweep; 204 |
| `complete` | real size | yes | returns the stored row; no read, quota, counter, or deletion | 409 if referenced; else `removeFileOrHold`: direct on and `createdAt` within `PRESIGN_EXPIRES_SEC` → `cancelled` (held), otherwise object → row → provider copies |
| `cancelled` | declared size, counted only during the hold | no | 404 `file.notFound` | 204 no-op |

**Why a cancelled row keeps its bytes:** the S3 policy cannot be revoked, so
until it expires the owner can still land an object of the declared size behind
the row. Releasing the quota at cancel time let presign → DELETE → POST store
any number of uncounted objects. The hold covers the policy lifetime plus the
same again for an upload already in flight at expiry; after it `usageBytes`
drops the row and the sweep may delete object + row.

**Removing a file that a live policy created holds it too.** The policy's
conditions are only bucket, key and exact size, so presign → POST → complete →
DELETE → POST with the same policy used to land an object with no row: never
counted by `usageBytes`, never found by the sweep, repeatable without bound.
`removeFileOrHold(file)` (`file.service.ts`) handles completed-file deletion,
cascade cleanup, the orphan sweep and size-mismatch rejection. Before storage
I/O, atomically set `upload_state = 'cancelled'` only if the previous state
still matches and no references exist. This blocks an in-flight knowledge
import from publishing the file. If the claim fails, return `false`.
With direct access on and `now − createdAt < PRESIGN_EXPIRES_SEC`, keep the
cancelled row and object and return `false`. Otherwise delete the object,
then the row, and return `true`. If storage deletion fails, restore the prior
upload state and rethrow: a completed file must remain listed, counted and
retryable. Callers run `deleteProviderFileReferences` only on `true` — a
held file's provider copies go with the sweep. Accepted
trade-off: a file deleted within 15 min of its upload leaves the list at once
but its size stays counted until 30 min after the upload. Relay mode (no POST
policy exists) and older files are removed immediately.

The orphan sweep takes unreferenced rows older than the 24 h TTL in every
state, plus `cancelled` rows past the hold, deleting the object first (a late
object behind a cancelled row included). The client cancels its own pending row
(best-effort `DELETE`) when the storage POST or complete fails, so the failed
attempt's reservation is released after the hold rather than the 24 h TTL.

> **Accepted residual risk** (S3 policies cannot be revoked):
> - Within the 900 s policy lifetime the owner can overwrite a completed
>   object with another file of the **identical** size. It is their own file
>   and the size accounting stays exact.

**`GET /api/files/[id]`** — with `S3_DIRECT_ACCESS` on, the ownership check
runs first (a foreign id still 404s and never earns a signed URL), then the
handler signs a 1 h presigned GET whose `ResponseContentType` /
`ResponseContentDisposition` overrides mirror the relay semantics below, and
answers **302** with `Cache-Control: private, max-age=300` (the redirect cache
must be far shorter than the signature lifetime). The share file route passes
`presignedDownloadResponse(file, { expiresSec: 300, cacheMaxAgeSec: 60 })`:
revoking a share cannot recall a URL already signed, so a revoked share's files
stay reachable for at most 5 min. With the flag off — bytes;
`Content-Type` from the row; `inline` only for the exact classified types
(`IMAGE_MEDIA_TYPES`, `AUDIO_MEDIA_TYPES`, `VIDEO_MEDIA_TYPES`,
`PDF_MEDIA_TYPE` — the tab an attachment card opens plays or shows them), `attachment` for
everything else; `Cache-Control: private, max-age=3600`;
`X-Content-Type-Options: nosniff`.

> **Gotcha:** the stored `media_type` is client-declared and is **not** a
> whitelist — `classifyFile` still accepts a file by extension (e.g.
> `image/svg+xml` + `x.txt` → text). Never decide `inline` by prefix
> (`image/*`): that served an uploaded SVG as a scriptable document on the app
> origin through public share links. `servesInline` in
> `src/app/api/_lib/file-response.ts` is the single gate for relay and
> presigned GET alike.

**`DELETE /api/files/[id]`** — 204 when unreferenced; `409 file.inUse` when a
message, share or knowledge document references it.

**Persisted file part** (`chatFilePartSchema`, shared by the request union and
`chatStoredPartSchema`):

```ts
{ type: "file", url: "/api/files/<id>", mediaType: string,
  filename?: string, sizeBytes?: number }
```

**Environment**: storage backend is selected by env. With no `S3_*`
variables, `FILE_STORAGE_DIR` (optional, default `.data/files`) selects local
disk and the production compose file must mount a persistent volume there.
The Docker image sets `FILE_STORAGE_DIR=/data/files` beside
`DATABASE_PATH=/data/files/pika-chat.db`, both on the volume mountpoint it
prepares; without it a plain `docker run` (the compose files set it) wrote
attachments to `/app/.data/files` in the container layer.
Setting `S3_BUCKET` switches to S3-compatible object storage (`S3_ENDPOINT`, `S3_REGION` default `us-east-1`, `S3_ACCESS_KEY_ID` /
`S3_SECRET_ACCESS_KEY`); a custom `S3_ENDPOINT` automatically switches
requests to path-style URLs, which is what MinIO/RustFS-style endpoints on a
container network require. The SDK is loaded, the client created and the bucket
checked on first use, so `S3FileStorage` takes the client configuration, not a
client. `getFileStorage()` stays synchronous: a bucket without credentials
fails at server boot via `src/instrumentation.ts`, not on the first upload.
`docker-compose.prod.rustfs.yml` is an override that adds a rustfs service
and wires the app's `S3_*` vars to it; its credentials come from the same
`S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` the app reads.

Upload limits are env-wired too: `FILE_UPLOAD_MAX_MB` (integer 1–100, unset →
20 MiB; an out-of-range value fails at boot via the env schema) and
`S3_DIRECT_ACCESS` (`1`/`true`, unset → server-side relay for both upload and
download). Setting
`S3_DIRECT_ACCESS` without `S3_BUCKET` fails at boot — local disk has no
direct-access path, and silently falling back would make one env mean two
different things depending on the deployment. When on, clients talk to S3
directly in both directions: presigned POST for upload (needs bucket CORS
allowing browser POSTs) and a 302 to a presigned GET for download/preview
(no CORS needed — redirects and media elements are not CORS-gated).

**Model payload rewrite** (`resolveAttachmentsForModel`):

| Category | Model advertises | Payload |
|---|---|---|
| image | `image` | file part kept, bytes read from storage as `data:<mediaType>;base64,…` |
| image | — | `file.imageRequiresVision` |
| pdf | `pdf` | native data URL (as above) |
| pdf | — | cached text wrapped as a text part |
| office (docx/xlsx/pptx) | — (always) | cached text wrapped as a text part |
| ebook (epub) | — (always) | cached text wrapped as a text part |
| text (txt/md/csv/code) | — (always) | cached text wrapped as a text part |
| audio / video | the modality **and** the api format can serialize that media type | file part kept; a provider Files API reference when one resolves (google/claude), else `data:…;base64,…` |
| audio / video | either gate fails | `file.mediaUnsupported` |

Wrapped text is `<attachment filename="…" truncated="true|false">\n…\n</attachment>`.

**Assistant-role file parts never re-enter the payload.** Only user messages
are scanned; a file part on an assistant message (a generated image — model
output, not input) is dropped outright, and an assistant message left with no
parts at all is removed from the payload too. The no-attachment fast path
checks for assistant file parts as well, so they are dropped even when no user
attachment needs routing. Routing them would kill every later turn of a
mixed-model topic: a text-only model 400s with `file.imageRequiresVision`, the
google adapter throws on an assistant-role image it cannot serialize, and an
empty assistant turn is rejected by the provider. See
[image-generation.md](./image-generation.md). User-role behavior is unchanged.

Native parts on a reference keep `url: /api/files/<id>` (the UI card still
renders) and add `providerReference`; the SDK prefers the reference over the
url. `openai-compatible` has no Files API, so it always inlines. Never extracted
for audio/video: there is no transcription path, so an unsupported media file is
a hard error, not a degraded text part.

### 4. Validation & Error Matrix

| Condition | code | status | messageKey |
|---|---|---|---|
| file > `maxFileBytes()` (`FILE_UPLOAD_MAX_MB`, default 20 MiB) | `VALIDATION_FAILED` | 400 | `file.tooLarge` (`{limit}`) |
| usage + new file > effective quota (5 GiB default) | `QUOTA_EXCEEDED` | 413 | `file.quotaExceeded` (`{used}`, `{quota}`, formatBytes strings) |
| direct upload off + presign/complete called | `NOT_FOUND` | 404 | `file.notFound` |
| presign: declared `sizeBytes` > `maxFileBytes()` | `VALIDATION_FAILED` | 400 | `file.tooLarge` (`{limit}`), no row, nothing signed |
| presign: missing / non-positive / non-integer `sizeBytes` | `VALIDATION_FAILED` | 400 | `validation.failed` |
| presign: guest over `DEMO_DAILY_UPLOADS` | `RATE_LIMITED` | 429 | `demo.uploadLimit`, no row |
| direct upload never landed (object missing at complete) | `NOT_FOUND` | 404 | `file.uploadFailed` |
| direct upload landed with a size other than the declared one (policy bypassed; presign already held the declared size to the limit) | `VALIDATION_FAILED` | 400 | `file.uploadFailed`; row held as `cancelled` while the policy lives, else object **and** row removed |
| complete on a `cancelled` row | `NOT_FOUND` | 404 | `file.notFound` |
| `GET /api/files/[id]` or a message part naming a `pending` / `cancelled` row | `NOT_FOUND` | 404 | `file.notFound` |
| unsupported media type / no file field | `VALIDATION_FAILED` | 400 | `file.unsupportedType` |
| > `MAX_ATTACHMENTS_PER_MESSAGE` (5) | `VALIDATION_FAILED` | 400 | `file.tooMany` (`{max}`) |
| foreign or missing file id | `NOT_FOUND` | 404 | `file.notFound` |
| unknown `category` on `GET /api/files` | `VALIDATION_FAILED` | 400 | `validation.failed` |
| unauthenticated `GET /api/files` | `UNAUTHENTICATED` | 401 | `auth.unauthenticated` |
| scanned PDF + model cannot consume pdf | `VALIDATION_FAILED` | 400 | `file.noTextLayer` |
| corrupt / encrypted file | `VALIDATION_FAILED` | 400 | `file.unreadable` |
| image + model without `image` modality | `VALIDATION_FAILED` | 400 | `file.imageRequiresVision` |
| audio/video the model does not declare, or the api format cannot serialize | `VALIDATION_FAILED` | 400 | `file.mediaUnsupported` |
| delete of a referenced file | `CONFLICT` | 409 | `file.inUse` |

### 5. Good / Base / Bad Cases

- **Good**: text-layer PDF + model advertising `pdf` → single native file part,
  no extraction work reaches the prompt.
- **Base**: docx + text-only model → cached extraction injected as one wrapped
  text part; the same message replayed to a vision/PDF-capable model next turn
  routes natively instead.
- **Bad**: `appendUserMessage` before `resolveAttachmentsForModel`. The turn
  fails with `file.noTextLayer` *after* the message is stored, so every later
  send replays the unusable attachment and 400s the topic. Resolve first,
  persist second.

### 6. Tests Required

- `extract/*` unit + fixtures: text-layer PDF, scanned PDF (`empty`), encrypted
  PDF (`failed`), docx with a table (assert a GFM `| --- |` row), xlsx (CSV per
  sheet), text truncation flag; `zip.test.ts` / `index.test.ts`: a buffer
  without the ZIP signature (`"\0" + docx`, a plain-text "epub") is `failed`
  "not a ZIP container" before any parser runs. Large and hostile documents:
  see the Office and EPUB streaming and the PDF inflate budget scenarios.
- `attachments.test.ts`: four categories × advertised/not-advertised matrix;
  assert the input messages are not mutated; `empty` only raises
  `file.noTextLayer` for pdf/office (an empty `.txt` passes through).
- `file.service.integration.test.ts` (real DB): byte round-trip, foreign id →
  `NOT_FOUND`, referenced delete → `CONFLICT`, cascade on message/topic delete,
  24 h orphan sweep preserving referenced files.
- `api/chat/route.test.ts`: attachment resolution failure leaves neither a user
  message nor a new topic.
- `message-file-refs.integration.test.ts` (real DB): the triggers on insert and
  on an update that adds or removes a file part, non-`/api/files` and
  malformed parts ignored, cascade on message/topic/assistant delete,
  delete-topic / delete-assistant / orphan sweep still reclaiming their files,
  and `EXPLAIN QUERY PLAN` for the badge, `isFileReferenced`, the sweep, and
  the delete-path query using `message_file_refs` indexes with no
  `SCAN chat_messages`.
- `quota.integration.test.ts` (real DB): usage sum, precedence matrix
  (override / global / both null), the `used + incoming == quota` boundary, and
  a rejected relay upload leaving no object and no row.
- `file.service.integration.test.ts` → `listFilesForActor`: owner isolation,
  offset/limit clamp, `totalCount` following the filter while `totalBytes` does
  not, `referenced` true across multiple parts **and** multiple messages, and
  the **category-equivalence table**: 40+ `(mediaType, filename)` rows
  (octet-stream pptx/epub/txt, `application/x-python` + `.py`, `video/mp2t` +
  `.ts`, `text/plain` + `.mp4`, `application/json` + `.mp4`, extensionless
  names, `Makefile`) asserted set-for-set against `fileListCategoryOf` for each
  of image/document/audio/video.
- `api/files/route.test.ts`: list endpoint 401, unknown category 400, and the
  clamped page shape.
- `user-quota.service.integration.test.ts`: admin → user allowed, admin →
  admin / super_admin 403, super_admin → admin allowed, non-admin 403, and a
  rejected path writing no override.
- `MessageItem.test.tsx`: card renders filename + size; missing `sizeBytes`
  renders without a size (old rows).

### 7. Wrong vs Correct

#### Wrong

```ts
// Handing the provider our own authenticated URL: it cannot reach the
// instance, and a server-side self-fetch still needs the session cookie.
const parts = messages.flatMap((m) => m.parts); // url: "/api/files/<id>"
```

#### Correct

```ts
// Read bytes through the storage abstraction and inline them as a data URL.
const row = await getFileForActor(fileId, actor);
const dataUrl = `data:${row.mediaType};base64,${(await getFileStorage().get(row.storageKey)).toString("base64")}`;
```

#### Wrong

```ts
// Persisting raw extractor output: pdf.js emits NUL bytes for some embedded
// fonts (math glyphs). SQLite stores 0x00 inside `text`, but its string
// functions (`like`, `length`, `substr`) stop at the first NUL, and the text
// is replayed into model prompts.
await db.update(files).set({ extractedText: result.text });
```

#### Correct

```ts
// The dispatcher strips NUL, the other C0 controls (except \t \n \r) and DEL
// from every extractor's output, so the service only ever sees storable text.
return { ...result, text: sanitizeExtractedText(result.text) };
```

---

## Scenario: Office and EPUB streaming

### 1. Scope / Trigger

Any change to `src/server/files/extract/{zip,xml-stream,markdown,docx,xlsx,pptx,epub,office,index}.ts`,
a version bump of `mammoth`, `node-html-markdown`, `saxes` or `yauzl`, or
`patches/mammoth@1.13.1.patch`. Parsing whole parts killed or froze the process
with tiny valid files: mammoth takes ~70× the XML size in memory, SheetJS ~240
bytes per cell, and the time of `node-html-markdown` grows with the square of its
input (5 MiB: 108 s, synchronous). An 18 KB docx crashed a 512 MB container.
Reachable by members and demo guests. Evidence, prototypes and hostile cases:
task `12-30-office-extraction-streaming`, `research/`.

### 2. Signatures

```ts
// zip.ts — yauzl; entries are read as text, one inflated chunk at a time
openZip(buffer: Buffer, maxBytes?): Promise<ZipArchive>   // has / size / names / partName / text(name) / read(name)
// xml-stream.ts
splitXml(chunks, { cutAfter, keepWhole, size, maxSize, weigh?, html? }): AsyncGenerator<XmlPiece>
scanXml(chunks, { open?, text?, close? }, done?): Promise<void>
isMostlyMarkup(markup: number, text: number): boolean   // > 16 MiB + 256 per character of text
// truncate.ts
readingLimit(knowledge?): number   // KNOWLEDGE_CHAR_LIMIT or MAX_EXTRACTED_CHARS
```

### 3. Contracts

- **Never build a tree of a whole part.** docx and epub are cut into small
  well-formed pieces for mammoth and `node-html-markdown`; xlsx and pptx are
  read with `scanXml`. Only index parts (relationships, workbook, OPF …) are
  read whole, through `read()`, which refuses more than 1 MiB.
- **Read past the limit, then stop.** Stopping at the limit would lose
  `truncated` and `tooLong`. A text that was cut must not be trimmed below it.
- **`splitXml`** cuts only after `cutAfter` elements and not inside `keepWhole`
  ones (docx `p`, `tr`; epub `p`, `tr`, `pre`), unless one such element holds
  most of the document. `size` / `maxSize` are 128 / 640 KiB for docx and
  64 / 576 KiB for epub. They measure **cost**, not length: `weigh` adds what an
  element costs to convert. It ignores XML errors, the parser behind it judges.
- **`scanXml`** reports errors, also for an empty or cut-off part. It refuses
  1 MiB without a tag, because saxes holds a text until it ends.
- **docx pieces** carry only the parts mammoth reads for text: content types,
  relationships, styles, numbering (512 KiB together, what does not fit is left
  out) and the notes the piece refers to. Notes count towards the cost of their
  piece. A reference without its note gets an empty one: mammoth throws otherwise.
- **Values that the output repeats are bounded**, since a file stores them once:
  link targets 256 KiB per piece, attributes in styles and content types 8 KiB,
  aligned tables 256K characters per conversion.
- **xlsx** reads the rows of all sheets first, then the shared strings once,
  keeping only strings that can still be printed. SheetJS only formats values
  (`SSF`). Every comma and every repeated string counts towards the limit.
- **Damaged units are skipped**, not fatal: a sheet (its rows so far are kept),
  a slide, a chapter. Knowledge gets `coverage = "missingSections"`; the result
  is `failed` only when nothing was readable.
- **Knowledge units**: the pieces of a docx, or of one chapter, are joined
  before a single `KnowledgeText.add`; a heading's range would end with its
  piece otherwise. xlsx adds per sheet, without the `## name` line.
- **ZIP compatibility**: names are decoded as UTF-8 even without the flag, and
  bytes after the archive are cut off. yauzl alone reads CP437 or refuses.
- **Case of Office part names** does not count: look up a derived path, such as
  a `.rels` part, through `zip.partName`. SheetJS did, and a workbook with
  `Workbook.xml.rels` would otherwise read as `empty`.
- **`<dimension>` only sets the first CSV column** when it names one. A range of
  whole rows (`1:10`) does not, and would shift every row by a comma.
- **Queue.** `extractDocument` runs one Office/EPUB extraction at a time; a
  failed one does not hold up the next.
- **Parsers are loaded per format, on first use**: what `extract/index.ts` and
  `extract/office.ts` import statically must stay free of them (see "Server
  memory" in the [Quality Guidelines](./quality-guidelines.md)).
- **mammoth patch.** `lib/results.js` compared every warning with all others, so
  a 132 KB docx with thousands of unknown tags blocked for over 45 s. The patch
  looks them up in a `Map`. The version is exact and keyed in
  `patchedDependencies`; on an upgrade re-apply it with `pnpm patch`, or drop it
  if upstream no longer compares pairwise.

### 4. Validation & Error Matrix

| Input | Result |
|---|---|
| text past the limit | `ok`, `truncated: true`; knowledge `tooLong`; the rest is never read |
| one paragraph whose cost exceeds `maxSize` | `failed`, "XML block too large" (epub: the chapter is skipped) |
| over 16 MiB + 256 B per character of markup | `failed`, "too little text for its markup" |
| over 1,000 nested elements, or 64 KiB of open tags | `failed`, "XML nesting too large" (epub: the chapter is skipped) |
| an entry longer than it declares | `failed` with yauzl's message |
| one broken sheet, slide or chapter | `ok`, the others are read |
| more than 100,000 characters' worth of blank cells | `failed`, "too many blank cells" |

### 5. Good / Base / Bad Cases

- Good: a docx inflating to 95 MiB extracts in 0.4 s in a 512 MB container.
- Base: a docx under 128 KiB of XML is one piece, with the output of an uncut
  conversion plus `<sup>` / `<sub>`.
- Bad: raising a bound because one document fails. Measure memory and the
  longest block first; the bounds are per conversion and the heap of a 512 MB
  container is about 259 MB.

### 6. Tests Required

- `office.test.ts`: every docx format in one document; a docx in several pieces
  that keeps all notes and text boxes; an oversized paragraph is `failed`; xlsx
  dates, percentages, gaps, shared strings, phonetic text and `_x000D_`, with a
  `<dimension>` of whole rows and a `.rels` part in another case.
- `epub.test.ts`: a long chapter with unclosed `<br>`.
- `zip.test.ts`: an unflagged UTF-8 name plus trailing bytes that hold an end
  signature.
- `knowledge.test.ts`: a damaged sheet keeps its rows and the other sheets; the
  link and table bounds hold.
- Before changing a bound or a parser version, upload the files that
  `gen-files.cjs` and `edge-cases.cjs` in the task's `research/` write, with
  `upload-bench.mjs` against a 512 MB container.

### 7. Wrong vs Correct

#### Wrong

```ts
const { value } = await mammoth.convertToHtml({ buffer });   // the whole document, truncated afterwards
```

#### Correct

```ts
for await (const { head, body, tail } of splitXml(zip.text(main), options)) {
  piece.file(main, head + body + tail);
  // … convert this piece, append its Markdown
  if (text.length > limit) break;
}
```

---

## Scenario: PDF inflate budget (vendor patch on unpdf)

### 1. Scope / Trigger

Any change to `src/server/files/extract/pdf.ts`, an `unpdf` version bump,
`patches/unpdf@3.1.0.patch`, the `patchedDependencies` entry in
`pnpm-workspace.yaml`, or the Dockerfile `deps` stage. pdf.js (bundled in
`unpdf/dist/pdfjs.mjs`) decodes every stream whole with no size cap and has no
option or hook to add one: a 1.5 MB one-page PDF inflated 1.5 GB (4.8 GB RSS,
event loop blocked 5.2 s), and a bomb at the 20 MiB upload limit OOM-kills the
process. Reachable by members and demo guests through `POST /api/files`,
`completeFile` and conversation import (`extractAndCache`). Evidence and
rejected options: task `12-11-review-round-2-fixes`, `research/pdf-bomb.md`.

### 2. Signatures

```ts
// pnpm-workspace.yaml
patchedDependencies:
  unpdf@3.1.0: patches/unpdf@3.1.0.patch

// extract/pdf.ts
declare global { var __pikaPdfInflateBudget: number | undefined }  // remaining decoded bytes
const PDF_INFLATE_BUDGET_BYTES = 100 * 1024 * 1024;               // same as the archive bound
extractPdf(buffer: Buffer): Promise<ExtractionResult>              // chained on a module-level queue
```

### 3. Contracts

- **Two debit points in the patch** (`dist/pdfjs.mjs`), each throwing
  `Error("PDF inflates beyond the extraction limit")` once
  `(globalThis.__pikaPdfInflateBudget -= n) < 0`:
  - native Flate/Brotli path, `asyncGetBytesFromDecompressionStream`: every
    `DecompressionStream` chunk debits `e.byteLength` after `await s.read()`
    and before it is pushed. On exhaustion, cancel the reader before throwing
    (the explicit reader no longer has `for await` cleanup). pdf.js collects the
    whole stream there (and decodes a `/Contents` array's streams in parallel),
    never passing through `ensureBuffer`;
  - sync pure-JS path, `DecodeStream.ensureBuffer`: debits the growth
    `n - t.byteLength` before `new Uint8Array(n)`. LZW, RunLength,
    ASCIIHex/85, predictors, decryption and the native path's fallback all
    land here.

  Every decoded byte — any filter, after decryption — debits one budget.
- **Global contract.** Only `extractPdf` writes
  `globalThis.__pikaPdfInflateBudget`: 100 MiB before `getDocumentProxy` (xref
  and object streams count too), `undefined` again once the outcome is read.
  Unset, `undefined - n` is `NaN` and `NaN < 0` is false, so any other pdf.js
  use in the process is unaffected.
- **Serialized.** The budget is process-global, so `extractPdf` chains each
  call on a module-level promise; concurrent PDF extractions queue (a bomb must
  not exhaust its neighbour's budget). This is the only cost: extractions no
  longer overlap.
- **Sequential pages, early stop.** Pages are read one at a time
  (`pdf.getPage(n)` → `getTextContent()`, items joined with `hasEOL` newlines,
  pages trimmed, empty pages skipped, joined with a blank line) instead of
  unpdf's `extractText`, which loads every page with `Promise.all`. The loop
  stops once the joined length passes `MAX_EXTRACTED_CHARS` (100 000; the text
  is truncated there anyway) or the budget is already negative.
  `pdf.loadingTask.destroy()` runs in `finally`. Sequential reading measured as
  fast as the old parallel read (300 pages: 209 vs 203 ms) and the early stop
  makes long PDFs faster.
- **The post-check decides, not the throw.** After the loop a negative budget
  returns `extractionFailure("PDF inflates beyond the extraction limit")`
  whatever pdf.js returned: pdf.js catches the native-path throw (falling back
  to the sync path) and `ignoreErrors` may swallow the sync throw as a
  truncated page. Any other error → `failed` with its message; no text →
  `empty`. Measured on the prototype: every bomb variant refused at ≤ 247 MB
  RSS, ≤ 0.7 s, ≤ 232 ms event-loop lag.
- **Docker.** The `deps` stage copies `patches/` with `package.json`,
  `pnpm-lock.yaml` and `pnpm-workspace.yaml` before
  `pnpm install --frozen-lockfile`; without it the install cannot apply the
  patch.
- **Upgrading unpdf.** The patch is keyed to the exact version and matches
  minified text, so pnpm refuses to install once unpdf changes (unused or
  non-applying patch). Install the new version in a temporary project, run
  `pnpm patch unpdf@<new>`, re-apply both debit points in `dist/pdfjs.mjs`
  (find the reader loop in
  `asyncGetBytesFromDecompressionStream` and `ensureBuffer`'s
  `new Uint8Array(n)`), then run `pnpm patch-commit`. Replace the patch, update
  the exact dependency, `patchedDependencies` and the budget comment, then run
  `pdf-bomb.test.ts` and a Docker build. Never drop the patch to get an upgrade
  through: the budget would then never move, the post-check would pass, and
  extraction would be unbounded again.

### 4. Validation & Error Matrix

| Input | `extractPdf` result |
|---|---|
| one stream decoding past 100 MiB | `failed`, "PDF inflates beyond the extraction limit" |
| many pages whose streams add up past 100 MiB | same; no page is read after the budget runs out |
| one page whose `/Contents` array adds up past 100 MiB | same |
| ordinary PDF | `ok`, the same per-page text as before |
| text past `MAX_EXTRACTED_CHARS` | `ok`, `truncated: true`, later pages never decoded |
| no text layer (scanned) | `empty` |
| encrypted / corrupt | `failed` with the parser's message |
| a bomb queued between ordinary PDFs | the neighbours extract normally |

A refused PDF still uploads: the row stores `extraction_status = 'failed'`, a
pdf-capable model still gets the native file, and a text-only model gets
`file.unreadable`.

### 5. Good / Base / Bad Cases

- Good: a 300-page text PDF stops after its first 100 000 characters (~30 ms,
  against ~209 ms for reading every page).
- Base: a three-page text PDF extracts exactly as before.
- Bad: raising the budget or adding a bypass "for big documents" — legitimate
  text needs far less than 100 MiB decoded before `MAX_EXTRACTED_CHARS` stops
  the loop.

### 6. Tests Required

- `extract/pdf-bomb.test.ts`: bombs generated in-process (zlib-deflated
  spaces, exact xref offsets so pdf.js stays on its strict parser, each under
  1 MB on disk and just over the budget so the suite's memory stays low):
  a single 105 MiB stream, three pages × 40 MiB, a `/Contents` array of
  3 × 40 MiB — each `failed` with the exact message; an ordinary multi-page PDF
  still extracts and leaves `__pikaPdfInflateBudget` `undefined`;
  `Promise.all([ok, bomb, ok])` extracts both neighbours (serialization).
- The existing PDF fixtures (text layer, scanned `empty`, encrypted `failed`)
  prove ordinary behaviour unchanged.

### 7. Wrong vs Correct

#### Wrong

```ts
// unpdf's extractText decodes every page at once and pdf.js inflates each
// stream whole: no bound at all. A per-stream cap (patching ensureBuffer
// alone) did nothing either: Flate goes through the native
// DecompressionStream path, and a /Contents array is many streams.
const pdf = await getDocumentProxy(new Uint8Array(buffer));
const { text } = await extractText(pdf, { mergePages: false });
```

#### Correct

```ts
// One budget debited by both patched decode paths, one extraction at a time,
// pages in order, outcome decided after the loop.
globalThis.__pikaPdfInflateBudget = PDF_INFLATE_BUDGET_BYTES;
const pdf = await getDocumentProxy(new Uint8Array(buffer));
try {
  for (let n = 1; n <= pdf.numPages; n++) {
    if ((globalThis.__pikaPdfInflateBudget ?? 0) < 0) break;
    const content = await (await pdf.getPage(n)).getTextContent();
    // … append the page, break once past MAX_EXTRACTED_CHARS
  }
} finally {
  await pdf.loadingTask.destroy();
}
if ((globalThis.__pikaPdfInflateBudget ?? 0) < 0) {
  return extractionFailure("PDF inflates beyond the extraction limit");
}
```

---

## Scenario: S3 direct access and provider-side file cleanup

### 1. Scope / Trigger

Two cross-layer contracts added on top of the relay upload path: an env-wired
size limit plus optional S3 presigned direct upload, and automatic deletion of
provider-side (Anthropic Files API) copies when the local attachment goes away.
Both change request/response contracts and infrastructure wiring, so they carry
full code-spec depth.

### 2. Signatures

See the `limits.ts` / `storage.ts` / `provider-delete.ts` entries in section 2
above. The direct pair is `presignFile` + `completeFile` behind
`POST /api/files/presign` and `POST /api/files/complete`.

### 3. Contracts

- **Two size gates, one exact size.** presign rejects a declared size above
  `maxFileBytes()`; the presigned POST policy carries
  `["content-length-range", sizeBytes, sizeBytes]` (S3 rejects any other
  body size), and `completeFile` re-checks the **actual** bytes read through
  `storage.get` against both the limit and the declared size before the row
  is finalized. The declared size is a reservation, never evidence.
- **Downloads redirect, they don't proxy.** With the flag on, `GET /api/files/[id]`
  verifies ownership (404 for foreign ids, before any signing), then 302s to a
  1 h presigned GET whose `ResponseContentType`/`ResponseContentDisposition`
  overrides reproduce the relay headers exactly. The redirect itself is cached
  for 5 min at most so a stale redirect never outlives its signature. Share
  file links use a 5 min signature and a 60 s redirect cache (revocation).
- **Pending rows.** presign inserts the row up front (`upload_state =
  'pending'`, `sizeBytes` = declared, `extractionStatus = "none"`) so an
  unfinished direct upload both counts toward the quota and is reclaimable by
  the existing 24 h orphan sweep — no S3 list-and-diff mechanism. Delete
  cancels instead of removing (see "Upload state" above): removing the row
  would let the still-valid policy land an object no sweep can find. The same
  holds for a completed file younger than the policy (`removeFileOrHold`).
- **Cleanup on a rejected complete.** A size mismatch goes through
  `removeFileOrHold`: while the policy lives the row becomes `cancelled`
  (declared size still counted, object left for the sweep); after it the
  object goes first, then the row, so a failed object delete leaves the row for
  the sweep to retry. Only a `pending` row is ever rejected this way — a
  `complete` row is returned unchanged, never re-checked or deleted.
- **Provider delete linkage.** `deleteFile`, `deleteFilesIfUnreferenced` and
  `sweepOrphanFiles` call `deleteProviderFileReferences` after the local delete
  (for a held file, that is the sweep's delete).
  Only references with `expiresAt === null` (Anthropic; Gemini expires in 48 h
  on its own) are deleted, via
  `DELETE {baseUrl}/files/{id}` (`baseUrl` already ends in `/v1`; appending
  `/v1` again yields `/v1/v1/files`).
- **Bounded retry.** 2xx/404 resolve, 401/403 or a missing/format-changed
  config abandon, 429/5xx/network enqueue. The queue is drained only by the
  sweep, with backoff 1 h → 4 h → 12 h → 24 h → 48 h and hard stop after 5
  attempts.
- **Never reconcile the whole account.** No `GET /v1/files` diff-festival: the
  system only deletes ids it recorded itself. This is also why a shared API key
  cannot take out another application's files.
- **Zero-call invariant.** No provider reference → no API call; empty retry
  queue → no API call.

### 4. Validation & Error Matrix

| Condition | Behaviour |
|---|---|
| `FILE_UPLOAD_MAX_MB` > 100 / < 1 / non-integer | boot fails (env schema) |
| `S3_DIRECT_ACCESS` set without `S3_BUCKET` | boot fails in `instrumentation.register()` |
| presign/complete with direct off | 404 `file.notFound` |
| presign, declared size > limit | 400 `file.tooLarge`, no row, nothing signed |
| presign, declared size over the storage quota | 413 `file.quotaExceeded`, no row, nothing signed |
| presign, guest over the daily upload limit | 429 `demo.uploadLimit` (the unit is spent at presign, never at complete) |
| complete, object missing | 404 `file.uploadFailed` (pending row stays for the sweep) |
| complete, real size ≠ declared | 400 `file.uploadFailed`; within `PRESIGN_EXPIRES_SEC` of presign the row → `cancelled` (held, swept with its object after the hold), later object + row removed |
| complete, row already `complete` | 200, the stored `UploadedFile` (idempotent) |
| complete, row `cancelled` | 404 `file.notFound` |
| delete, row `pending` | 204, row → `cancelled`, declared size still counted for `CANCELLED_UPLOAD_HOLD_MS`; sweep removes object + row after the hold |
| delete (or `deleteFilesIfUnreferenced`), row `complete`, unreferenced, `createdAt` within `PRESIGN_EXPIRES_SEC` | 204, row → `cancelled`: unlisted and unreadable at once, size counted until the hold ends, then the sweep removes object (a re-POSTed one included), row and provider copies |
| same, older than `PRESIGN_EXPIRES_SEC`, or direct access off | object → row → provider copies, immediately |
| immediate object deletion fails | restore the original upload state; manual DELETE reports failure, cleanup can retry later |
| provider delete: 2xx/404 | resolved, queue entry dropped |
| provider delete: 401/403 | abandoned + warn (retrying cannot help) |
| provider delete: 429/5xx/network | queued, retried on the next sweep, 5 attempts max |
| provider delete: config deleted or format changed | abandoned + warn |
| upload would exceed the storage quota | 413 `file.quotaExceeded` (`{used}`, `{quota}`) — relay before `storage.put`, direct at presign |
| `fileStorageQuotaMb` / `quotaMb` above `MAX_QUOTA_MB`, negative, or non-integer | 400 (`VALIDATION_FAILED`) at the boundary, not a bigint-overflow 500 |

### 5. Good / Base / Bad Cases

- **Good**: `S3_DIRECT_ACCESS=1` + S3 → composer presigns with `File.size`
  (size, quota and guest unit checked, bytes reserved), the browser POSTs
  the file straight to the bucket, complete verifies the real size and returns
  the cached extraction, preview/download is a 302 the browser follows to S3,
  and a delete once the 900 s policy has expired removes the local object plus
  the Anthropic copy in one turn (an earlier one is held for the sweep).
- **Base**: env defaults → relay upload, 20 MiB limit, no presign endpoints, no
  provider deletes for Gemini references.
- **Bad**: hooking the orphan sweep only into the relay route. With direct
  upload on, that route is never called, so pending rows accumulate forever and
  the retry queue never drains.
- **Bad**: a pending row with `sizeBytes = 0` and a `1..max` policy. N presigns
  with N max-size POSTs that are never completed store N × max bytes no quota
  sees, and the policy can overwrite a completed object with a different size.

### 6. Tests Required

- `env.test.ts` / `limits.test.ts`: boundaries 1/100/101/0/non-numeric, default
  20 MiB, direct-on requires S3.
- `file.service.direct.integration.test.ts`: presign → direct POST → complete
  round-trip, exact-size policy passed to storage, pending row reserving the
  declared bytes, presign over the size limit / over the quota (pending
  reservations counted) / guest over the upload limit, a size mismatch held as
  `cancelled` (still counted) within the policy lifetime and swept with its
  object after the hold, a size mismatch past the policy lifetime removed at
  once (object **and** row), deleting a fresh completed file through
  `deleteFile` or `deleteFilesIfUnreferenced` holding it (cancelled, counted,
  unlisted; an object re-landed behind it swept with the row after the hold),
  one older than the policy or with direct access off (`isS3DirectAccessEnabled`
  mocked false) removed immediately, missing object 404, complete
  idempotent on a completed + referenced file at an exactly-full quota (no
  deletion, no guest unit), delete of a pending row cancelling it and freeing
  the quota (not listed, complete → 404, a late object swept with the row),
  pending rows unreadable through `getFileForActor` / `resolveOwnedFileParts`,
  stale pending row reclaimed by a completion-triggered sweep while a fresh
  pending row survives.
- `knowledge.service.integration.test.ts`: pause object deletion and reject
  concurrent admission, then fail deletion. A completed file older than the
  hold must still appear in the list and usage until a successful retry.
- `presign/route.test.ts` / `complete/route.test.ts`: 404 when direct is off,
  `sweepOrphanFiles(actor)` called on success and not on failure paths, a
  missing / zero / fractional `sizeBytes` 400s.
- `storage.test.ts`: the policy's `content-length-range` is
  `[sizeBytes, sizeBytes]`.
- `lib/api/files.test.ts`: presign sends `File.size`; a failed storage POST
  cancels the pending row with `DELETE /api/files/<id>`.
- `provider-delete.test.ts`: category matrix (gemini skipped, 2xx/404 resolve,
  401/403 abandon, 429/5xx queue), backoff sequence, 5-attempt ceiling, missing
  config, and the empty-queue zero-call case.
- `provider-delete.integration.test.ts`: each of the three local delete paths
  triggers exactly one provider DELETE; a due queue entry is drained.

### 7. Wrong vs Correct

#### Wrong

```ts
// Only the relay route sweeps, so direct-mode uploads never reclaim anything.
// src/app/api/files/route.ts (relay POST) — the sole sweepOrphanFiles caller
await sweepOrphanFiles(actor);
```

#### Correct

```ts
// complete/presign are the direct-mode uploads; they must sweep too.
// src/app/api/files/complete/route.ts
const file = await completeFile({ fileId }, actor);
await sweepOrphanFiles(actor);   // best-effort: reclaims stale pending rows + drains retries
return Response.json(file, { status: 201 });
```

#### Wrong

```ts
// Trusting the client's declared size on a direct upload, or re-running the
// quota at complete (the pending row already counts these bytes).
await db.update(files).set({ sizeBytes: input.sizeBytes, uploadState: "complete" });
await assertUploadQuota(actor, data.byteLength);
```

#### Correct

```ts
const data = await getFileStorage().get(file.storageKey);   // actual bytes
if (data.byteLength !== file.sizeBytes) {                   // declared ≤ limit
  // cancelled while the policy can still land an object, else object → row
  await removeFileOrHold(file);
  throw new AppError("VALIDATION_FAILED", 400, "file.uploadFailed");
}
await db.update(files).set({ uploadState: "complete" })
  .where(and(eq(files.id, file.id), eq(files.uploadState, "pending")));
```

---

### Common Mistakes

- **Extracting images.** Images never enter the extractor; they are transmitted
  natively or rejected. `extractDocument` throws on an image by design.
- **Trusting the client's file part.** Canonicalize `url`/`mediaType`/`filename`
  from the `files` row; the client declaration is not evidence.
- **Trusting the row's owner for a batch read.** `getFilesByIds` does not filter
  by owner; only feed it ids that an actor-scoped query already authorized.
- **Deleting a file row before its storage object.** A failed object delete
  must leave the row so the delete can be retried; a row pointing at missing
  bytes is the worse failure.
- **Counted rejected chips.** Only staged entries that will upload occupy one of
  the five slots — share one slot-count helper between the picker's disabled
  state and `addFiles`.
- **Assuming only `POST /api/files` uploads.** With `S3_DIRECT_ACCESS` on, the
  composer never calls it — presign/complete are the upload path, and the sweep
  (pending-row reclamation + provider-delete retries) rides on them.
- **Treating `sizeBytes` as a readiness flag.** A legitimately empty file (a
  0-byte `.txt` via relay) is sendable — the spec allows an `empty` extraction
  to pass through — while a `pending` direct upload already carries its
  declared size. Readiness is `upload_state = 'complete'`, which
  `getFilesForActor` enforces.
- **Appending `/v1` to a provider `baseUrl`.** It already ends in the version
  segment (`.../v1`); `{baseUrl}/files/{id}` is correct, `{baseUrl}/v1/files/{id}`
  is not.
- **Reaching for `createPresignedPost` in `@aws-sdk/s3-request-presigner`.**
  That package only exports `getSignedUrl`; the POST-policy helper lives in
  `@aws-sdk/s3-presigned-post`.
- **Using `.positive()` for `quotaBytes`.** Zero is a legitimate quota (an admin
  may cap a user at 0 bytes); `.positive()` makes the client reject a valid
  limits payload and silently fall back to "unlimited".
- **Moving the quota check back to `completeFile`.** presign is the gate (it
  checks the declared size and the pending row reserves it); a check at
  complete counts the file's own bytes twice, and a rejection there used to
  delete an already-completed, referenced file. Likewise the guest upload unit
  is spent at presign only — a repeated complete must cost nothing.
- **Deleting a row its policy can still write behind.** The policy stays valid
  for 900 s, so an object could land after the row is gone and no sweep would
  ever find it — a pending row on DELETE, and in direct mode a completed one
  younger than the policy (delete, message cleanup, size-mismatched complete).
  Cancel it (declared `size_bytes` kept, row kept; `deleteFile`'s pending
  branch, `removeFileOrHold` for the rest) and let the sweep remove both.
- **Filtering the file list by `mediaType` alone.** Browsers report
  `application/octet-stream` for pptx/epub/txt often enough that
  `classifyFile` falls back to the extension; a type-only predicate then hides
  rows whose badge says "document". Keep filtering through the `file_category`
  SQLite UDF wrapping `fileListCategoryOf` so filter and badge stay identical.

### Design Decisions

**Extract at upload, not at send.** Extraction errors and the truncation flag
surface on the composer chip before the turn is sent, and the send path becomes
a cache read. The cost is one wasted parse for a PDF that only ever goes to a
native-pdf model.

**Runtime upload limit, env-wired.** The 20 MiB ceiling is now
`FILE_UPLOAD_MAX_MB` (1–100, default 20). It is server config, so the client
learns it from `GET /api/files/limits` instead of a compile-time constant, and
falls back to 20 MiB if that call fails. Tightening it never invalidates
already-stored files.

**Direct access is opt-in, S3-only, and bidirectional.** `S3_DIRECT_ACCESS`
defaults off; the relay path stays the default because it works with local disk
and needs no bucket CORS. One flag covers both presigned-POST upload and the
302 presigned-GET download: they are the same "clients exchange bytes with S3
directly" semantic, and splitting them would create a 2×2 matrix where half
the combinations are pointless. The download redirect keeps the ownership
check on the request path — a foreign id never earns a signed URL — while the
bearer-URL window is bounded by a 1 h signature and a 5 min redirect cache.

**Presign inserts the row, so orphan mechanics stay unchanged.** Writing the
pending row at presign time lets the existing 24 h sweep own unfinished
uploads, avoiding a second reclamation mechanism (S3 list-and-diff). The row
carries the declared size, so the reservation and the exact-size policy keep
usage honest even for uploads that are never completed; `upload_state`, not
the size, says whether the bytes were verified.

**Quota is a hard total, default 5 GiB, and race-tolerant on purpose.**
`app_settings.file_storage_quota_bytes` ships a DDL default of 5 GiB so a fresh
install and an upgraded install reach the same posture with no seed step; an
admin clears it (and any override) to mean unlimited. The check runs at the last
moment before bytes become durable (presign, for direct uploads, whose pending
row then reserves the declared size), but there is deliberately **no lock**:
the worst case is a small overshoot bounded by the per-file limit, and the
operator contract is "expected growth", not an exact ledger.
Quota input is MB at every boundary (UI + admin schemas) and bytes in the DB;
`parseQuotaMb` and `MAX_QUOTA_MB` are the shared conversion and ceiling, so a
silly number is a 400, not a DB integer-overflow error.

**Provider cleanup is event-driven, never a reconciliation UI.** Deletes are
recorded per reference and retried in a bounded loop; there is no admin
"reconcile with Anthropic" screen. It costs an operator nothing and cannot
mis-delete files under a shared API key — the only ids touched are ones this
app uploaded and recorded.

**Local disk with an interface seam.** `FileStorage` keeps the S3 implementation
a drop-in swap. `Buffer` at a 20 MiB ceiling keeps the local implementation
small; streaming belongs to the S3 work.

**Native `data:` URLs instead of provider file APIs.** The provider cannot reach
`/api/files/<id>`, and a self-fetch would need the request's credentials. The
Files API (`uploadFile` + `providerReference`) is the planned second-phase
optimization for re-transmission cost, not a correctness requirement.
