# Local Mode Contract

> Env-gated desktop local mode: the bundled Next standalone server on an
> embedded SQLite file, single-admin provisioning, graceful shutdown
> when stdin closes, and hidden multi-user/account UI. Landed with
> `11-16-native-desktop-local`; moved from PGlite to SQLite with
> `11-20-sqlite-migration`. The desktop's side (start, port, keys, sign-in) is in
> [Native Shell](../guides/native-shell.md).

## Scenario: touching `LOCAL_MODE`, the desktop server env/packaging, or local-mode boot/UI gating

### 1. Scope / Trigger

Any change to `LOCAL_MODE`, `LOCAL_ADMIN_PASSWORD`, boot provisioning/shutdown
in `src/instrumentation.ts`, `ensureLocalAdmin`, local-mode prop gating in
`(app)/layout.tsx` and its child navigation components,
`local.rs` or `secrets.rs` in `native/desktop/src-tauri/src/`, or
`native/desktop/scripts/build-server.mjs`.

Local mode is not a separate database path any more. Server, desktop and tests
all run the same `better-sqlite3` client, schema and migrations (see
[Database Guidelines](./database-guidelines.md)); local mode only chooses where
the file lives and switches product behaviour.

### 2. Signatures

- Env (`src/server/env.ts`):
  - `DATABASE_PATH`: required non-empty string. The desktop passes
    `<userData>/local/pika-chat.db`.
  - `LOCAL_MODE`: `booleanFlag` (`"1" | "true"` enables; `"0" | "false" | ""`
    normalizes to unset).
  - `LOCAL_ADMIN_PASSWORD`: optional non-empty string; required at boot when
    `LOCAL_MODE` is enabled.
  - `LOCAL_STDIN_SHUTDOWN`: `booleanFlag`; the server ends when its stdin does.
    Separate from `LOCAL_MODE`, because a server that somebody starts by hand can
    have an stdin that is closed from the beginning.
  - `isLocalMode(): boolean`.
- DB (`src/server/db/client.ts`): `closeDb(): void` closes the cached
  `globalThis.sqlite` handle (the last close checkpoints the WAL) and clears the
  Drizzle wrapper; only the listener for the end of stdin calls it.
- Provisioning (`src/server/services/setup.service.ts`):
  - `ensureLocalAdmin(password: string): Promise<void>` — idempotent; when
    `users` is empty, sets `app_settings.file_storage_quota_bytes = null`
    (unlimited) first, then creates `local` / `local@pika.local`
    (`role: "super_admin"`).
- UI gating:
  - `(app)/layout.tsx` passes `local={isLocalMode()}` (and `demo={isDemoMode()}`)
    to `AppShell` → `AppSidebar` → `AssistantTree` / `SettingsNav` and
    `SidebarUserMenu`. `AppShell` also provides both flags through
    `InstanceModeProvider` (`useInstanceMode()`, `src/hooks/use-instance-mode.tsx`)
    for client components deep in the chat tree (share UI).
  - `/settings/account`, `/settings/users` and `/settings/shares` redirect to
    `/settings/general` when `isLocalMode()` is true.
- Desktop (`native/desktop/src-tauri/src/local.rs`): `<userData>` is the folder
  `Pika Chat` in `%APPDATA%`, `~/.config` or `~/Library/Application Support`;
  `<userData>/local` has `pika-chat.db`, `files/`, `server.log` and
  `secrets.bin`. The child env is the `INHERITED` whitelist plus `NODE_ENV`,
  `HOSTNAME=127.0.0.1`, `PORT`, `APP_URL`, `LOCAL_MODE=1`,
  `LOCAL_STDIN_SHUTDOWN=1`, `DATABASE_PATH`, `FILE_STORAGE_DIR`, the secrets and
  `LOCAL_ADMIN_PASSWORD`; the user's `DATABASE_URL`, `S3_*`, `NODE_OPTIONS`
  etc. are never inherited, so the PostgreSQL import never runs in local mode.

### 3. Contracts

| Concern | Rule |
|---|---|
| Boot order | `register()`: env checks (`S3_DIRECT_ACCESS`, `DEMO_MODE`) → `getFileStorage()` → listen for the end of stdin (`LOCAL_STDIN_SHUTDOWN`) → `migrate()` (every mode) → `maybeImportPostgres()` (no-op without a `DATABASE_URL` / `POSTGRES_*` connection) → if local: require `LOCAL_ADMIN_PASSWORD`, `ensureLocalAdmin()` → `startGenerationRunner()`. The listener comes before everything that can fail: Next.js only logs an error of `register()` and keeps running, and that server has to end with the app too |
| Shutdown | The desktop holds the server's stdin open and closes it to end the server, which calls `closeDb()` then `process.exit(0)`. The system closes it as well when the app crashes or is killed, so no server is left behind. Killing the server on Windows would give SQLite no chance to close cleanly |
| Data location | `<userData>/local/pika-chat.db` (+ `-wal` / `-shm`), created with its parent on first boot. The rc.1 PGlite directory `<userData>/local/db/` is neither read, migrated nor deleted, so a downgrade to rc.1 still finds its data |
| Storage quota | Global `app_settings.file_storage_quota_bytes` is cleared to `null` at provisioning; the local user has unlimited storage |
| Hidden UI | `showUsers` is `false`, `SettingsNav` omits `Account`, `Users` and `Shared links` (`remoteOnly`), `SidebarUserMenu` omits sign-out and shows `native.serverName` without `host:port`, the share selection bar omits "Create link" (exports stay) |
| No API blocks | Account/user endpoints are not blocked server-side in local mode because the server binds `127.0.0.1` and only the local user has the session |
| Share links refused | Exception to the above: `createShare` / `setShareVisibility` throw 403 `share.localMode` — a `127.0.0.1` link is useless to anyone else, and the server is the source of truth, not the hidden button. Exports (copy, `.md`, `.html`, ZIP, image) are unaffected. Only `LOCAL_MODE` is checked; no host / domain detection |
| Native module | Nothing is compiled. better-sqlite3 13 is an N-API addon whose package ships prebuilds (`prebuilds/<linux\|linuxmusl\|darwin\|win32>-<x64\|arm64>.node`), and its loader uses them whenever no `build/Release` binary exists. `pnpm-workspace.yaml` sets `allowBuilds: better-sqlite3: false`, so installs never run its `node-gyp` script (the Docker image needs no compiler). `build-server.mjs` bundles the Node that runs it and lets that copy require every bundled `better-sqlite3` (top-level and `.next/node_modules/better-sqlite3-<hash>` alias), open `:memory:` and query `sqlite_version()`; any failure fails the build |

The smoke check is the packaging guarantee and must never be skipped: it is
what catches a better-sqlite3 upgrade that drops N-API or a prebuild target.

### 4. Validation & Error Matrix

| Condition | Result |
|---|---|
| `DATABASE_PATH` unset or empty | `getEnv()` throws `Invalid environment` |
| `LOCAL_MODE=1` without `LOCAL_ADMIN_PASSWORD` | `register()` boot error |
| Non-`nodejs` `NEXT_RUNTIME` | `register()` skips Node-only boot checks, migration and runner |
| `/settings/account`, `/settings/users` or `/settings/shares` in `LOCAL_MODE=1` | Server redirect to `/settings/general` |
| `POST /api/shares` or `PATCH /api/shares/[id]` in `LOCAL_MODE=1` | 403 `share.localMode` |
| Bundled `better-sqlite3` fails to load in the bundled Node | `build-server.mjs` exits non-zero before packaging |

### 5. Good/Base/Bad Cases

- Good: first local boot creates `<userData>/local/pika-chat.db`, migrates it,
  creates the `local` super admin and clears the global quota to `null`;
  later boots leave existing users and data untouched.
- Base: `LOCAL_MODE` unset — the same client and migrations run against the
  server's `DATABASE_PATH`, and `isLocalMode()` is `false`.
- Bad: forwarding the user's shell env to the child. A `DATABASE_URL` there
  would trigger a PostgreSQL import into the local database on first boot.

### 6. Tests Required

- `src/server/env.test.ts`: `DATABASE_PATH` required, `DATABASE_URL` optional;
  `register()` rejects `LOCAL_MODE` without `LOCAL_ADMIN_PASSWORD`.
- `src/server/services/local-setup.service.integration.test.ts`:
  `ensureLocalAdmin()` creates the super admin once, sets the global quota to
  `null`, is idempotent, and allows username sign-in with unlimited effective
  quota.
- `src/components/layout/SettingsNav.test.tsx` & `SidebarUserMenu.test.tsx`:
  the `local` prop hides Account/Users tabs, hides Sign out, and renders plain
  `serverName`.
- Packaging: the built-in smoke check in `build-server.mjs` runs in every
  release build. `desktop.yml` packages the full app on all four desktop targets
  and lets `native/desktop/scripts/smoke-local.mjs` start, kill and restart it, and
  quit it except on Linux; a manual run of `ci.yml` does the same without publishing.

### 7. Wrong vs Correct

#### Wrong

```rust
// Inheriting the whole shell env: DATABASE_URL, S3_* or DEMO_MODE from the
// user's terminal reconfigure the local server.
Command::new(node).arg(script).env("LOCAL_MODE", "1").spawn()?;
```

#### Correct

```rust
// Whitelist what the platform needs, then set every server variable explicitly.
Command::new(node)
    .arg(script)
    .env_clear()
    .envs(INHERITED.iter().filter_map(|name| Some((name, env::var_os(name)?))))
    .env("LOCAL_MODE", "1")
    .env("LOCAL_STDIN_SHUTDOWN", "1")
    .env("DATABASE_PATH", folder.join("pika-chat.db"))
```
