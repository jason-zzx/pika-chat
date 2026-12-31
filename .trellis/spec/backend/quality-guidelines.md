# Quality Guidelines

> Standards backend code is held to, and the patterns that get changes sent
> back.

---

## Commands

```bash
pnpm lint         # eslint
pnpm typecheck    # tsc --noEmit
pnpm test         # vitest
```

All three must pass before a task is reported complete. "It runs" is not the
bar.

---

## TypeScript

`strict: true`, and additionally `noUncheckedIndexedAccess`. Array and record
access lies about safety without it, and this codebase indexes into
provider/model maps constantly.

Forbidden:

- `any` — use `unknown` and narrow.
- Non-null assertion `!` — if it cannot be null, the type is wrong; if it can,
  handle it.
- `as` casts to silence the compiler. Casting is allowed only to narrow a
  genuinely opaque `unknown` immediately after a runtime check.
- `@ts-ignore`. `@ts-expect-error` with a one-line reason is acceptable when a
  dependency's types are wrong.

---

## Testing

Vitest. The service layer is the primary target — that is where the business
rules live, and the signature rule from
[Directory Structure](./directory-structure.md) makes services testable with no
HTTP mocking.

Tests are required for:

- Authorization decisions. Every rule in
  [Database Guidelines](./database-guidelines.md) that says "enforced
  server-side" needs a test proving a non-admin cannot do the admin thing.
  Specifically: a regular user POSTing `visibility: "shared"` must end up with
  `private`.
- Ownership isolation. User A must not be able to read user B's topic.
- Model resolution. The union of shared and own configs, including the case
  where both offer the same model id.
- Anything fixed after a bug. The regression test is part of the fix, not a
  follow-up.

Not required: thin Route Handlers that only parse-delegate-respond, Drizzle
schema definitions, generated code.

Do not mock the thing under test. Mock the network boundary — the LLM provider
call — and let the database be real in integration tests.

**Integration tests must never reach real object storage.** The database is
isolated per worker (`DATABASE_PATH=":memory:"`), but `getFileStorage()` reads the same
`S3_*` env as production — unmocked, an integration test writes fixture objects
into the operator's real bucket (this actually happened: hundreds of leftover
objects in a user's rustfs bucket, 2026-09-14). The integration project's
setup (`vitest.integration.storage.ts`) replaces `getFileStorage()` with a
shared in-memory `InMemoryFileStorage` (`src/test-utils/in-memory-file-storage.ts`)
and asserts after every test that the fake is empty — a leaked object fails the
suite, not the deployment. A file-level `vi.mock` overrides the setup mock
where a test genuinely needs a hybrid stub (the direct-upload tests do this
for presign URLs); that override is the documented escape hatch, not a
precedent for skipping the fake.

**The developer's `.env` must not switch integration tests into another
mode.** `vitest.integration.env.ts` loads `.env`, then pins
`DATABASE_PATH=":memory:"` and deletes `DATABASE_URL`, the `POSTGRES_*`
variables and `S3_DIRECT_ACCESS`. A dev `.env` with `S3_DIRECT_ACCESS=1`
otherwise ran every relay-path delete test through the direct-mode hold. A
test that needs a mode mocks its switch per file instead
(`file.service.direct.integration.test.ts` hoists a `vi.fn` for
`isS3DirectAccessEnabled` in its `./limits` mock). Add any new env switch that
changes a code path to that delete list.

**Check security headers over HTTP, not just on the Route Handler's `Response`.**
Next.js 16's Node `sendResponse` skips single-value headers already set by
`next.config.ts` → `headers()` (multi-value headers such as `Set-Cookie` and
`Vary` are exceptions). A handler cannot override the global `nosniff`,
`X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` or camera/microphone/
geolocation restrictions. Narrow the config matcher if a route needs an exception.

Only baseline CSP is in place: non-API responses set `frame-ancestors 'none';
base-uri 'none'; object-src 'none'; frame-src 'none'`. Strict script and resource
policies remain out of scope. `frame-src 'none'` belongs to the
[artifact preview](../frontend/artifact-preview.md): its `srcdoc` iframe is exempt,
but whatever the code in it navigates to is blocked. Without it, a preview in the
macOS and Linux desktop apps opens the system browser without a click. A feature
that needs a real iframe has to allow that one origin, not drop the directive.

Do not apply this CSP to `/:path*`: it would replace the MCP OAuth
callback's nonce policy. Verify a page gets the baseline, `/api/health` does
not, and the Android handoff HTML at `/api/mcp-servers/oauth/callback` retains
`default-src 'none'` and a `script-src` nonce matching its script.

E2E is deferred past phase 1. Do not add a Playwright suite without deciding
that as a scoped piece of work.

---

## Server memory

Next.js loads the server code of every page and route when it starts
(`experimental.preloadEntriesOnStart`, left on so that first visits stay fast).
A static import therefore costs memory in every deployment, even if nobody uses
the route. These libraries are loaded on first use with `import()`; elsewhere
only `import type` is allowed:

| Library | Loaded in |
|---|---|
| `unpdf` | `extract/pdf.ts`, which `extract/index.ts` imports per file |
| `mammoth`, `jszip`, `node-html-markdown`, `saxes`, `xlsx`, `@xmldom/xmldom` | `extract/{docx,xlsx,pptx,epub}.ts`, imported per format by `extract/office.ts` and `extract/index.ts`; `jszip` also in `exportSkillArchive` (`skill-archive.ts`) |
| `@aws-sdk/*` | `S3FileStorage` (`storage.ts`), on the first call |
| `sharp` | `GET /api/files/[id]?thumb=1`, followed by `sharp.cache(false)` (libvips would keep up to 50 MB) and `sharp.concurrency(1)` (on Alpine it would use a thread per CPU core) |
| `undici` | `fetchFn` in `mcp-oauth-fetch.ts` |

To check, start the server with `--inspect` and look at `Debugger.scriptParsed`
after boot, a chat and a text upload.

**`NODE_OPTIONS` in the image is `--max-semi-space-size=4` and nothing else.**
Without a container limit V8 lets its young generation grow to 64 MB; the flag
caps it at 8. In a 512 MB container V8's own choice is 2 MB, so there the README
tells operators to empty the variable. Do not add `--max-old-space-size`: V8
already derives it from the container limit (about 259 MB at 512 MB), and a fixed
value would crash large hosts on input that works today. The desktop app does not
inherit `NODE_OPTIONS`.

**Dead buffers count too.** V8 frees them late, and later still when the live heap
is small, so a change that lowers idle memory can raise the peak. Avoid copies of
whole files (`formData()` on a large body makes about six), and measure large
images and five parallel uploads in a 448–512 MB container, not only boot and
idle. `memory-bench.mjs` in the research of task `12-30-docker-memory-optimization`
does that.

---

## Forbidden patterns

| Pattern | Why |
|---|---|
| `console.log` in `src/server/**` | Bypasses levels and redaction. Use the pino logger. |
| Business logic in a Route Handler | Untestable without HTTP, unreachable from a second transport. |
| `db` access outside `src/server/db` consumers | Breaks the layer boundary. |
| Authorization only in the UI or only in the handler | The next caller skips it. |
| Server Action as the sole path to a capability | Closes the mobile door — see [index.md](./index.md). |
| Catch-and-swallow (`catch {}`) | Turns a bug into a mystery. Log it or rethrow it. |
| Secrets in error messages or logs | See [Logging Guidelines](./logging-guidelines.md). |
| Editing an applied migration | Diverges deployed databases from the repo. |

---

## Review focus

When reviewing backend changes, read in this order — it front-loads the things
that are expensive to fix later:

1. Authorization and ownership filters.
2. Layer boundaries: did logic leak into the handler, did HTTP leak into a
   service?
3. Migration correctness from an empty database.
4. Secret and message-content handling in logs and error responses.
5. Then style and naming.
