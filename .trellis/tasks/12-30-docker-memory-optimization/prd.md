# Optimize Docker Runtime Memory Usage

## Goal

Lower the memory `pika-chat` holds in Docker, at boot and when idle above all, so a **512 MB container** keeps more room for attachments. User-facing features and API contracts do not change.

256 MB is not a target: the image idled at 224–230 MB before this task.

## Baseline Facts

Measured on `dev-v1.4` (`12d0e69`), after [12-30-office-extraction-streaming](../archive/2026-12/12-30-office-extraction-streaming/prd.md). Numbers and method: [research/memory-profile.md](./research/memory-profile.md).

- **512 MB already carries the whole workload**, but with little room: five 5 MB images in one message or five parallel 10.7 MB spreadsheets bring it to 465–505 MB.
- **`--max-semi-space-size=4` only helps without a memory limit**, which is how both compose files run: the overall peak falls from 699 to 560 MB. In a 512 MB container V8 chooses a smaller young generation itself, and the flag costs 1–26 MB. Extraction does not become slower with it.
- **A fixed `--max-old-space-size`** would raise V8's own limit in small containers (259 MB up to 512 MB), and crash large hosts on input that works today.
- **The `models.dev` catalog** (10,888 models) retains 13.9 MB of heap; 7.1 MB without unknown fields, 1.9 MB with repeated arrays shared as well.
- **Large images**: five 20 MB images sent inline took 526 MB in a standalone script, before counting the app itself.

## Requirements

### R1 · Compact `models.dev` cache (`src/lib/ai/model-catalog.ts`)
- Keep only the fields that matching and `ModelMetadataFields` need, and share repeated modality and reasoning arrays.
- `hitToMetadata` returns copies of the shared arrays, so a caller cannot change the cache.
- Preserve the `matchModel` scoring and tie-breaking (including iteration order), entries skipped when they fail validation, the 24 h success cache (`CACHE_TTL_MS`), the 15 min failure memo (`CATALOG_RETRY_MS`), shared in-flight requests, `resetModelCatalogCache()`, and browser use from `src/lib/demo/providers.ts`.

### R2 · V8 default (`Dockerfile`)
- Set `ENV NODE_OPTIONS="--max-semi-space-size=4"` and nothing else. Do not set `--max-old-space-size`.
- Operators can still replace `NODE_OPTIONS` through the container environment. An empty value restores V8's defaults.

### R3 · Lazy loading
Next.js loads the server code of every page and API route at start, so a static import costs memory even if the route is never used. A dynamic `import()` is left out of that.
- **Document parsers**: load each format's parser when the first file of that format is read. `extract/index.ts` imports `./pdf` and `./epub` in their branches, and `extract/office.ts` imports `./docx`, `./xlsx` and `./pptx` in its table. The rest of `extract/` loads no parser, so its callers stay as they are.
- **S3 SDK (`src/server/files/storage.ts`)**: load `@aws-sdk/*` on first use of `S3FileStorage`. Local-disk deployments never load it. `getFileStorage()` stays synchronous, and a missing credential still fails at boot.
- **Thumbnails (`src/app/api/files/[id]/route.ts`)**: import `sharp` only for `?thumb=1`, then set `sharp.cache(false)` and `sharp.concurrency(1)`. On Alpine sharp otherwise uses one thread per CPU core.
- **`undici` (`src/server/services/mcp-oauth-fetch.ts`)**: import it inside `fetchFn` and create `publicAgent` there on first use.

### R4 · SQLite page cache (`src/server/db/client.ts`)
- Set `cache_size = -4000` in `openSqlite()`. 4 MB instead of 16 MB, so it saves at most 12 MB, and only with a large database. It also applies to the desktop app.

### R5 · Low-memory guidance (`README.md`, `README.zh-CN.md`)
- Add a short note for small hosts: set a container memory limit together with an empty `NODE_OPTIONS`, because V8 then sizes itself to the limit, and lower `FILE_UPLOAD_MAX_MB`, because large inline images can exceed 512 MB on their own.

### R6 · Uploads with few copies (`src/app/api/files/route.ts`)
Added after R1–R5 were measured: a smaller live heap makes V8 collect later, so five parallel uploads needed more memory than before (research, "Why R6 Was Needed"). `request.formData()` and `file.arrayBuffer()` allocate about 6 copies of every upload.
- Read the body into one buffer of `Content-Length` bytes and cut the file out of it as a view. Let the platform's `formData()` parse only what is left, the part header and the closing boundary, so that no header or filename parsing is written by hand. It must find the file empty; otherwise the cut was wrong and the upload is refused.
- `file` must be the first part. Web, desktop and mobile send only this one. A body with another field before it is now refused with 400 `file.unsupportedType`; fields after it are ignored as before, up to 64 KiB, which is what the `Content-Length` check already allows around the file.
- The search string is at most 72 characters (`--` and a boundary of 70, RFC 2046). A client controls it, and a long one could block the server.
- Accepted: a part sent with `Content-Transfer-Encoding: base64` is stored undecoded. RFC 7578 deprecates the header, and no client of ours sends it.
- Everything else stays: the size check before the body is read, 400 `file.unsupportedType` for a malformed, cut-off or non-multipart body, and the name, media type and bytes that `uploadFile` receives.
- `POST /api/assistants/[id]/topics/import` keeps `formData()`.

## Constraints

HTTP routes, auth, SSE streaming, S3 direct and relay uploads, document extraction limits, MCP OAuth SSRF checks, the browser demo mode and the `LOCAL_MODE` desktop server must behave as before.

## Out of Scope

- **Next.js `experimental.preloadEntriesOnStart`** stays on (decided with the user). Turning it off saved about 19 MB at boot and 5 MB when idle, but slows down the first visit to every page.
- **`serverExternalPackages`**: with the parsers and `undici` loaded lazily, mainly `better-auth` and `drizzle-orm` remain duplicated. That is worth a few MB, and externalizing `better-auth` is risky because its Next.js integration imports `next/headers`.
- **`cacheMaxMemorySize: 0`**: the 50 MB default is a cap, not actual use, and the app has no ISR or `use cache`.
- **Images as bytes instead of data URLs**: measured, saves about 10 MB in a plain turn and costs up to 50 MB in a turn with tool calls (research).
- **`ssf` instead of `xlsx`**: in the bundle, the first xlsx adds only 0.8 MB of heap, and `ssf` was last published in 2020.
- A `restart` policy in the compose files. Neither has one, so a crashed container stays down. This is a separate decision.
- Another base image or runtime, and browser-side memory.

## Acceptance Criteria

- [x] `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. In `storage.test.ts` the three assertions that expect the S3 client right after `getFileStorage()` (lines 385, 400, 411) and the construction of `S3FileStorage` (line 139) may be adapted to lazy creation; no other assertion is loosened.
- [x] `DOCKER_BUILD=1 pnpm build` succeeds, and `node native/desktop/scripts/build-server.mjs` completes including its SQLite check.
- [x] After boot, sign-in, SSR pages, a plain chat and the upload of a text file on local storage, the scripts Node has loaded (listed through the inspector) contain none of `@aws-sdk/*`, `mammoth`, `jszip`, `node-html-markdown`, `xlsx`, `saxes`, `@xmldom/xmldom`, `unpdf`, `sharp` or `undici`. After a docx upload they still contain no `xlsx` and no `unpdf`.
- [x] The loaded catalog retains at most `4 MB` of heap.
- [x] `sharp.cache()` reports caching disabled and `sharp.concurrency()` reports 1 after a thumbnail; `PRAGMA cache_size` reports `-4000`.
- [x] `research/memory-bench.mjs` passes on the new image, 3 runs each and none failed: without a limit and with the image's own `NODE_OPTIONS`, which the script must report as `--max-semi-space-size=4`, and at 512 MB with empty `NODE_OPTIONS`. Compared with the baseline column of the same settings, the boot and idle `rss` medians are below the lowest baseline run, and no other stage's median, `rss` or `peak`, is more than 20 MB above the highest one.
- [x] Old and new image side by side at 448 MB, 8 runs each: the new one is not killed more often than the old one, and its "5 uploads" peak is not higher.
- [x] Tests of `POST /api/files` cover the bytes, name and type that reach `uploadFile`, including file content that looks like a boundary and a name that needs escaping, an empty file, a cut-off body and a field before the file.
- [x] `.trellis/spec/` records the upload parsing, the lazy-loading boundaries, the `sharp` settings, the SQLite cache size, the catalog cache shape and why no old-space limit is set.
