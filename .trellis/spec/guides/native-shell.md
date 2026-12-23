# Native Shell

> Contracts between the web app and the native shells under `native/`
> (Electron desktop, the remote-only Tauri desktop, and Android). Task context:
> `.trellis/tasks/11-16-native-apps`.

---

## Model

The shell loads the deployed server's web app as a top-level page (cookies are
first-party; no CORS or `trustedOrigins` change). A bundled `shell-ui` page
handles the server list, connection errors and settings. The web app must work
unchanged in a plain browser: **`window.pikaNative` is optional and must stay
optional.**

## `window.pikaNative` (web <-> host)

```ts
interface PikaNativeNavigation {
  setCanGoBack(canGoBack: boolean): void;
  onBack(listener: () => void): () => void;
}

interface PikaNative {
  serverName: string; // display name of the server this page belongs to
  appVersion?: string; // native shell version (optional for older shells)
  connectedSince?: number; // epoch ms the shell last switched to this server (optional for older shells)
  notify(input: { title: string; body: string; path: string }): void;
  showServerMenu(anchor: { x: number; y: number }): void; // viewport CSS px
  openServers(screen: "list" | "add"): void;
  setTemporaryTopic?(topicId: string | null): void; // active temporary chat id for shell teardown (optional for older shells)
  setGenerating?(active: boolean): void; // whether a non-temporary local stream is active (optional for older shells)
  trackGeneration?(generationId: string): void; // the shell follows this turn and notifies by itself (remote-only desktop)
  clearTrackedGenerations?(): void; // signed out or another account: forget all of them; goes with trackGeneration
  shareLink?(input: { title: string; url: string }): void; // system share sheet (Android, macOS desktop)
  shareFile?(file: PikaNativeFile): void; // system share sheet for a generated file (Android*, macOS desktop)
  saveFile?(file: PikaNativeFile): void; // "Save as" for a generated file (Android* only)
  mcpOAuth?: PikaNativeMcpOAuth; // external authorization; see MCP OAuth below
  navigation?: PikaNativeNavigation; // logical Back bridge (optional for older shells/servers)
  desktop?: PikaNativeDesktop; // desktop-only settings, storage, updates, diagnostics
}

interface PikaNativeFile { name: string; type: string; data: ArrayBuffer }
// * Android defines shareFile / saveFile only when WebView supports WEB_MESSAGE_ARRAY_BUFFER.
```

- Declared once, in `src/global.d.ts`. UI code reads it through
  `usePikaNative()` (`src/hooks/use-pika-native.ts`: `useSyncExternalStore`, `null`
  server snapshot, so hydration never mismatches); `ChatPoolBridge` also reads it
  directly to call `notify` when a reply finishes (not aborted, not
  disconnected) while the page is hidden or unfocused (reading cached
  `topicKeys.detail` first to avoid an extra network round-trip on backgrounded
  mobile devices, falling back to `getTopic` only on cache miss), and to mirror
  whether any non-temporary local stream is active
  via `setGenerating?(active)`. Sends report through the
  pooled `Chat` `onFinish`; regenerate / edit run a manual stream loop, so they
  report through `noteRegenFinished(topic, terminal, regenStreamId)` with the stream's last
  terminal chunk (`finish` / `error` notify, `abort` or none stays silent). Always handle it being
  absent (undefined in a browser). No Web Notification fallback.
- **Shells that notify by themselves** define `trackGeneration`. `ChatPoolBridge` then hands over
  the id of every non-temporary turn the page follows (own sends, regenerate, resumed turns of
  other devices) and never calls `notify`: doing both would announce a reply twice.
  `signOutAndReset()` and `AccountProvider` call `clearTrackedGenerations`, because an answer
  that is already on its way would otherwise still count after signing out.
- **MCP approval reminders:** `ChatPoolBridge` also calls `notify` for each
  newly observed pending approval ID in the account's active summary while
  hidden or unfocused. Use the app title, localized generic body and topic path,
  never tool arguments. Repeated summaries must not repeat the reminder.
  This is not offline push. See [generation lifecycle](../backend/chat-generation-lifecycle.md#client-recovery-and-account-boundary).
- **Title limits are the web's job.** Both hosts validate strictly (`notify.title ≤ 200`,
  `shareLink.title ≤ 500`; desktop zod in `main.ts`, Android `RemoteBridge.kt`) and drop the
  whole call when a title is longer, while topic titles have no length limit. The web side
  truncates at the call site with `truncateForHost(text, maxUnits)`
  (`src/lib/truncate-for-host.ts`): `ChatPoolBridge` notify title to 200, `delivery.ts`
  `shareLink` title to 500. It counts **UTF-16 units** (what zod `.max` and Kotlin
  `String.length` count), ends in `…`, and never splits a surrogate pair. Hosts keep their
  validators, so no shell release is needed; a new bridge method with a host-side length limit
  truncates the same way.
- Server switching: the sidebar brand row (`AssistantTree`), the account menu
  (`SidebarUserMenu`, "Switch server…" + shortcut) and the auth layout chip
  (`DesktopServerChip`) render only when the bridge exists. On desktop, `showServerMenu`
  opens a **shell-owned transparent overlay `WebContentsView`** (`?chrome=menu` inside
  `win.contentView`, styled with the active page's synced theme colors; saved servers
  with right-aligned checkmark, Add server…, Manage servers…), so the remote page never
  receives the list of other servers. Picking another server loads shell-ui with
  `?connect=<id>` (normal health/version flow); Add / Manage load `?add` / `?list`.
  `openServers` loads `?list` / `?add` directly.
- Desktop settings, storage & diagnostics (`pikaNative.desktop`): rendered inside
  `Settings -> General` (`DesktopSettingsSection`) and `Settings -> About` (`AboutVersionCard`)
  only when `native.desktop` is present. Covers `closeAction` (`"tray"` default / `"quit"`
  on Win/Linux), `notificationsEnabled` (`true` default; checked in `native:notify` and optional
  on older shells), global shortcut, 4-category storage breakdown (`localDataBytes`, `webCacheBytes`,
  `updaterCacheBytes`, `logsAndTempBytes`) with safe cache/log clearing, manual update checks,
  and a 5-click version trigger that activates `developerMode` (without auto-opening DevTools)
  to expose on-demand detached DevTools and `desktop.log`.
- Theme & frameless titlebar: Windows and Linux use `frame: false` (macOS `hiddenInset`) with
  a 34 px `titlebarView` (`?chrome=titlebar`, collapsed in fullscreen). `preload-remote.ts`
  observes `meta[name="theme-color"]`, `<html>` theme/class, `(min-width: 768px)`, and sidebar
  layout changes (`pika:chrome-sync` / navigation), sampling `--background`, `--sidebar`,
  `--popover`, `--accent`, `--border`, etc. and posting `native:theme` (origin-checked). Because
  `AppSidebar` uses `variant="inset"` across both web and desktop (with `data-chrome="desktop"`
  making the inset card sit flush beneath the 34 px titlebar), the sidebar and borderless
  `--sidebar` titlebar form one seamless frame around the inset content card (falling back to
  `--background` + border on auth pages, `shell-ui`, and narrow `< 768px` windows).
- `serverName` reaches the sandboxed preload via
  `webPreferences.additionalArguments` (`--pika-server-name=<encodeURIComponent>`).
- `connectedSince` marks where the current stay on a server began, so composer drafts
  do not survive a server switch (the web app drops drafts with an older `updatedAt`).
  It changes only when a connect targets a server other than `lastServerId`.
  Reconnecting the same server, reloading, or restarting the app keeps it. Desktop
  persists it in `config.json` (set in `attachServerView`, passed as
  `--pika-connected-since=<ms>`). Android stores it as the `connected_since` pref, written
  in `PikaHostPlugin.connect`, and embeds it as a literal in the `RemoteBridge` script.
  Removing the last server nulls `lastServerId`, so the next connect always starts a new stay.
- `path` is an app-relative path (`assistantTopicHref(...)`); it must start
  with `/`.
- Desktop main accepts `native:notify`, `native:showServerMenu`, `native:openServers`,
  `native:theme`, `native:navState`, `native:temporaryTopic`, and `native:desktop:*` only when the sender frame origin equals
  the active server origin (payloads zod-validated); clicking a notification focuses the window,
  re-attaches `remote.view` if hidden behind `shellView`, and navigates to `origin + path`.
  Temporary chats skip desktop reply notifications (clicking one would reload the page and delete the chat).
- The origin check is not enough for `native:desktop:setHotkey`: any added server's page
  passes it, and a global shortcut steals its key system-wide. Main validates with
  `hotkeySchema` (`native/desktop/src/hotkey.ts`, electron-free so `hotkey.test.ts` runs
  under the node test runner): `+`-joined, ≤ 100 chars, every part but the last one of
  `CommandOrControl` / `Control` / `Super` / `Alt` / `Shift` with at least one not `Shift`,
  last part one non-modifier key; `null` clears. That is exactly what the web recorder
  (`src/lib/desktop-hotkey.ts` `acceleratorFromKey`) emits; keep both in step. The persisted
  `config.hotkey` uses `hotkeySchema.catch(DEFAULT_HOTKEY)`, so an invalid stored value
  resets to the default on load.
- **Share & save (`shareLink` / `shareFile` / `saveFile`)** — landed in `11-30-chat-share-p2`;
  web caller is `src/lib/share/delivery.ts` (contract in [chat-share](../backend/chat-share.md)).
  Inside a native shell the web app shows a Share / Save button **only when the method exists**
  and never falls back to `navigator.share` (Electron cannot rely on it; Android WebView has
  none). `url` is always `${origin}/s/<id>` of the page's own origin.
  - **Android**: `shareLink` → `{type:"shareLink", title, url}`; native checks
    `originOf(url) == connected origin`, `title ≤ 500`, `url ≤ 2048`, then an `ACTION_SEND
    text/plain` chooser (`EXTRA_TEXT`, `EXTRA_SUBJECT`). Files use a **two-message protocol**
    on the same `pikaNativeHost` listener: a JSON header `{type:"file", action:"save"|"share",
    name, mimeType}` (validated: action enum, name 1..255, mimeType ≤ 100), immediately followed
    by the raw `ArrayBuffer` (`postMessage(f.data)`, no base64). `RemoteBridge` keeps one
    `pendingFile`; the next `TYPE_ARRAY_BUFFER` message consumes it, any string message clears it.
    **Check `message.type` before `message.data`**: androidx.webkit 1.14 `getData()` throws
    `IllegalStateException` for array-buffer messages. The name is sanitized like
    `PikaHostPlugin.open` (+ leading dots stripped); all file I/O runs off the main thread and a
    failure toasts "Save failed". `save` on Android 10+ (`MainActivity.saveToMediaStore`, no picker, no permission) inserts
    straight into MediaStore — `image/*` → `MediaStore.Images` with `RELATIVE_PATH
    Pictures/Pika Chat`, everything else → `MediaStore.Downloads` with `Download/Pika Chat` —
    using `IS_PENDING` 1 → write → 0 (row deleted on failure) and toasts the destination. The
    MIME type is derived from the file extension (`MimeTypeMap`, fallback
    `application/octet-stream`), never the web-sent type: a mismatching type makes MediaStore
    append its own extension. Android 8–9 (writing shared folders needs
    `WRITE_EXTERNAL_STORAGE`, not declared) save through `ActivityResultContracts.CreateDocument("*/*")`
    (SAF; launcher registered as an activity field) from a copy in `cacheDir/share/` (cleared in
    `onCreate`). `share` writes the same cache copy → `FileProvider` Uri (existing
    `cache-path`) + `ACTION_SEND` with `EXTRA_STREAM` and `FLAG_GRANT_READ_URI_PERMISSION`.
    `shareFile` / `saveFile` are injected only when `WEB_MESSAGE_ARRAY_BUFFER` is supported
    (boolean embedded into the script). Before this, Blob `<a download>` exports did nothing in
    the app (`DownloadListener` only accepts `/api/files/<id>`), so web exports must go
    through `saveFile`.
  - **Electron**: `preload-remote.ts` exposes `shareLink` / `shareFile` only on `darwin`;
    `main.ts` `native:shareLink` / `native:shareFile` are guarded by `fromRemote(event)` and zod (`z.url()` on the active server origin; file name without path separators / control
    characters and not `.` / `..`, `data: z.instanceof(ArrayBuffer)`). Files go to
    `<userData>/share/sh-XXXX/<name>` (cleared at startup, not on quit: a share target may
    still be reading the file; `will-download` saves likewise under
    `<userData>/downloads/dl-XXXX/`). Both directories are computed in `start()` under
    `app.getPath("userData")`, never `tmpdir()`: on multi-user Linux a shared `/tmp/pika-chat`
    owned by another account made the startup `rmSync` throw EACCES before any window existed
    (the app kept the single-instance lock and never showed), and a foreign directory created
    later was silently reused. Then
    `new ShareMenu({ urls | filePaths }).popup({ window })`. An `ArrayBuffer` crosses
    `contextBridge` + IPC intact (verified on Electron 45.5.0). No `saveFile`: Blob downloads
    already go through `will-download`. Windows / Linux have no share API, so no methods.
- **Temporary chat teardown (`setTemporaryTopic`)**: `TemporaryTopicGuard` mirrors the active temporary
  topic id (`string | null`) to `window.pikaNative?.setTemporaryTopic?.(...)`. Both shells send
  `DELETE <origin>/api/topics/<encodeURIComponent(id)>` using the page's session cookies (404 counts as
  success; the server's 24h sweep is the backstop — see [Temporary Chat](../backend/temporary-chat.md)).
  - **Desktop**: `preload-remote.ts` forwards `native:temporaryTopic` (`z.string().min(1).max(64).nullable()`)
    to `remote.temporaryTopicId`. `deleteTemporaryTopic` clears the id first and fetches with a 3 s
    timeout via `session.fromPartition(remote.partition).fetch(...)`. `closeRemote()` starts the delete
    and returns its promise so `shell:removeServer` awaits it *before* `clearStorageData()` wipes cookies;
    `before-quit` and the auto-updater's pre-install hook (`beforeQuit`) await `deleteTemporaryTopic()`
    *before* `localServer.shutdown()` so local mode answers the delete before stopping. Hiding to the tray
    does not delete.
  - **Android**: `RemoteBridge.kt` accepts `{ type: "temporaryTopic", topicId }` (`1..64` string or
    `null`) and persists `{ origin, topicId }` under `SharedPreferences` `temporary_topic` (`PikaHostPlugin`).
    `flushTemporaryTopic()` runs on the main thread (synchronously taking/removing the pref and reading
    the origin profile's cookie before sending `DELETE` on a background thread; without `MULTI_PROFILE` it
    only drops the pref, since `ProfileStore` would throw at launch for an entry an older app version left): called from `onCreate`
    (cleaning up after a swipe-away or system kill) and `destroyRemoteWebView()` (covering server switch,
    `removeServer` *before* `clearOriginData`, URL change, and activity finish). Backgrounding (`onStop`)
    never calls `destroyRemoteWebView` and keeps the temporary chat alive.
- Native navigation (`pikaNative.navigation`): `NavigationProvider` owns a logical stack
  (`src/lib/navigation-state.ts`, persisted in `sessionStorage`) and uses `router.replace`
  in native mode so Chromium's history stays flat, Home (`/`) is always the workspace root,
  and `/settings/*` is an isolated branch. Back events (`native:back` on Desktop,
  `window.__pikaDispatchBack?.()` on Android) dismiss the topmost Base UI overlay first
  (`src/lib/overlay-dismiss.ts`) before stepping the stack. Desktop hooks `app-command`
  (`browser-backward`), macOS `swipe`, and `before-input-event` (`Alt+Left` / `Cmd+[` /
  `BrowserBack`, swallowing forward shortcuts) with root Back as a no-op; `showShell` keeps
  `remote.view` alive unless `dropRemote: true` so `returnToServer()` resumes losslessly.
  Both shells gate logical Back dispatch on `webNavReady` (flipped on the first `navState`
  message) and fall back to same-origin `goBack()` when connecting to older servers.
  Desktop clears `webNavReady` on main-frame `did-navigate` (a committed cross-document
  navigation), never on `did-start-navigation`: that fires before `will-navigate` /
  `will-redirect`, so a navigation `keepOnServer` or the local auth intercept cancels would
  clear the flag while the page, which never re-sends `navState`, stays.
- Adding a method: extend the type in `src/global.d.ts`, the remote preload,
  and the main-process handler (with its origin check) together.

### MCP OAuth

- Follow the [MCP OAuth contract](../backend/mcp-client.md#oauth-identity-and-handoff)
  and `PikaNativeMcpOAuth` in `src/global.d.ts`. An existing shell without this
  capability needs an upgrade, not a WebView sign-in. Never export Pika cookies.
- `prepare()` precedes start and returns `{ kind: "desktop", port }` or
  `{ kind: "android" }`. The provider's registered callback is always the site
  callback, **not** the temporary listener. `open({ authorizationUrl, requestId })`
  resolves **on return**, with `{ ticket, requestId }` only for the initiating
  main frame, site/profile and request. Cancellation or timeout resolves `null`;
  `cancel()` is idempotent and also releases a prepared channel before open.
- Desktop preload exposes only the new `mcpOAuth` capability conditionally on the
  configured origin and top frame. Keep the main-process sender check. Closing to
  the tray or hiding on macOS keeps the listener alive so a valid return can restore
  the window. Release it on actual quit, site switch, document or renderer loss.
- Desktop uses the system browser and `http://127.0.0.1:<port>/mcp/oauth/return`
  with `ticket` and `requestId` in the **query**. A fragment never reaches HTTP.
  Android uses Custom Tabs and `io.github.jasonzzx.pikachat://mcp/oauth/return`
  with the same query. Reply through the original `JavaScriptReplyProxy`; never
  navigate the WebView to the intent URI or deliver to a replacement document.
- Check `mcp-oauth.test.ts` and `McpOAuthRequestTest.kt`, then exercise the
  actual shell with a logged-out external browser. Verify cancellation, late return
  after site/profile switch or process loss, and desktop listener cleanup.

## `/api/health` and compatibility

`GET /api/health` returns `{ ok: true, version }`, `version` imported from root
`package.json`. The shell compares major.minor with its own version; a
mismatch (or a missing `version` from an older server) is a non-blocking
warning before connecting. Existing callers only read `ok`.

## `window.pikaShell` (shell-ui <-> host)

Defined in `native/shell-ui/src/host.ts`, implemented by the desktop
`preload-shell.ts`, the remote-only desktop app (`native/desktop-remote/src/chrome/main.ts`)
and the Android host (`native/mobile/src/main.ts`). Desktop-only methods (`setTheme`,
`getDeveloperMode`, `setDeveloperMode`, `openDevTools`, `openDesktopLog`, `windowControls`,
`serverMenu`) live under the optional `host.desktop` group. A host that runs a local server
also has the optional `host.local` group (`openLog`, `getError`); without it shell-ui hides
the local row and welcome screen and opens the add form on first launch, and
`ServerMenuData.localName` is absent. Test `host.local` for local mode, never `host.desktop`.
`host.rendered?.()` tells the host that new content is on screen (used to reveal it without a
flash of the previous one). `main.ts` must not await `mountShellPages()` at the top level:
WebKitGTK 2.50 to 2.52 hangs when a frame is removed while its module still awaits. On both desktop and Android,
shell-ui keeps only server management (no Settings screen in the server list) and renders a
subtle footer showing the app version and a "Check for updates" action (on desktop, clicking
the version 5 times activates `developerMode` without auto-opening DevTools). When
`host.desktop` is present, shell-ui also renders `?chrome=titlebar` and `?chrome=menu`. Main
validates every IPC payload at the handler and answers
only the matching shell view. Connection logic (health check, version warning, URL
normalization) lives in shell-ui so Android can reuse it. query modes of `index.html`: none (auto-connect to the last server, `"local"` included, or show
the welcome screen when there is nothing to auto-connect to and `servers` is
empty), `?list`, `?add` (add form; Cancel/Back returns to the active server when opened standalone,
otherwise pops to the list), `?connect=<id>` (connect flow for that server
regardless of the last one, including `"local"`), `?failed=<id>` (load-error
screen, or local startup error with "Open log" when `id === "local"`),
`?chrome=titlebar` (desktop frameless top bar), and `?chrome=menu` (desktop
server switcher overlay).

Appearance: shell-ui imports the web app's `src/app/theme-tokens.css` (no hand-copied
tokens) and mirrors the **last connected server's** theme preference. Both shells' remote
theme observers read the page's `pika_theme` cookie (`mode:resolved:preset`) and forward
`mode` / `preset` as extra fields of the existing theme payload (desktop `native:theme`, whose
`themeInput` strips them from `remote.theme`; Android `pikaThemeHost`). The host validates it (mode enum, preset `^[a-z0-9-]{1,32}$`, not
enumerated so newer server presets pass) and persists it (`config.json` `appearance` /
`SharedPreferences` `appearance_mode` + `appearance_preset`, default `system` + `default`).
**The host, not shell-ui, applies it, before the shell page's first frame**: it sets
`data-theme=<preset>` (unknown or `default` match no preset block and fall back to the base
tokens) and toggles `.dark` (`system` follows `prefers-color-scheme` live). Desktop
`preload-shell.ts` reads it with `sendSync("shell:getAppearance")` (shell pages only, not
`?chrome=`) and applies it from a `MutationObserver` on `document`, because `documentElement`
is still `null` when a preload runs; Android registers a shell-origin document-start script
(`MainActivity.installShellAppearance`, re-registered whenever the stored appearance changes,
since shell-ui reloads on every `showShell`). Do not move this back into an async shell-ui
call: the launch auto-connect detaches/hides the shell while its last frame (and Android's
`DOMContentLoaded` theme sample) would still follow the OS scheme, and the first `showShell`
flashes that stale frame. The shell `index.html` files deliberately have no
`<meta name="color-scheme">`: it would make Android's pre-CSS canvas follow the OS instead of
the WebView background the host set. shell-ui only reads the `.dark` class when reporting its sampled
colors. Showing the shell from a server page must not reveal the shell view's previous document either
(painted with the appearance it had then): desktop `showShell` replaces the detached `shellView`
with a fresh `WebContentsView` (background = the server's palette, which the shell mirrors);
Android keeps `remoteWebView` on screen with the shell WebView `INVISIBLE` (background =
`remoteTheme`) and reveals it in the bridge listener's `onPageCommitVisible`, after which
WebView never draws the previous document. The hosts also pick the pre-paint window / bar default from the stored mode.
Connecting to a remote server whose origin has no `pika_theme` cookie yet seeds one
(`mode:resolved:preset` from the stored appearance, `Path=/`, 1 year, `SameSite=Lax`) so its
sign-in page matches the shell; after sign-in the account's DB preference rewrites it. A mode
change that toggles no class (`system` → `dark` on a dark OS) is still caught because
`persistTheme` always rewrites `meta[name=theme-color]`; the observers run in a later
microtask, after it has also written the cookie. `listServers()` includes `activeServerId` when a kept-alive server
can be resumed via `returnToServer()`; `shell-ui` tracks an internal sub-screen stack
(`native/shell-ui/src/nav-stack.ts`), handles `onBack` / `Escape` (confirm `<dialog>` first),
and reports `setCanGoBack`. Removing the active server or changing its normalized URL origin
immediately drops the kept-alive server; editing only its name keeps it returnable. An unknown id
falls back to the list; only an empty query auto-connects or shows the welcome screen.

## Android shell (`native/mobile`, remote mode only)

- Capacitor 9 (minSdk 26, target/compileSdk 37, JDK 21, AGP 9 built-in Kotlin). The app
  depends directly on `androidx.core:core` at the shared `androidxCoreVersion` for
  `WindowCompat.enableEdgeToEdge(window)`; Capacitor's implementation dependency is not
  on the app's compile classpath. Capacitor provides the
  shell-ui bridge, the WebView file chooser / camera permissions and build tooling;
  everything the remote page needs is hand-written Kotlin, because remote pages never
  get the Capacitor bridge. Package `io.github.jasonzzx.pikachat`; `versionName` is the
  root `package.json` version and `versionCode` = `major*10000 + minor*100 + patch`.
- **Server list** lives in `SharedPreferences("pika")` (`PikaHostPlugin`); `saveServer`
  re-normalizes the URL natively. Health checks use `CapacitorHttp` (no CORS). `connect`
  requires androidx.webkit `WEB_MESSAGE_LISTENER` and `DOCUMENT_START_SCRIPT`, otherwise it
  rejects with an "update Android System WebView" error; there is no `addJavascriptInterface`
  fallback. The same two features gate `onCreate`'s shell installs (`RemoteBridge.installTheme`
  on `bridge.webView` and `installShellAppearance`): both throw on an older WebView, which
  crashed the app at launch before the user could see that error; without them the shell
  keeps the default theme. `connect` additionally requires `MULTI_PROFILE` (same rejection); the
  shell installs do not, so the shell keeps its theme on a WebView that only lacks profiles.
- **LAN health checks** (add/edit, manual and automatic connect): `checkServer(url, isCurrent)`
  asks `PikaHost.needsLanPermission({ host })` for `{ required: boolean }` before `CapacitorHttp`.
  Below API 37 or with `ACCESS_LOCAL_NETWORK` granted, skip DNS and permission prompts.
  Otherwise `.local` needs permission before resolution; for other hosts, resolve off the
  Capacitor handler and check for site-local, link-local or IPv6 ULA addresses (including
  split DNS). Public and loopback addresses do not prompt. Inconclusive DNS leaves the
  decision to HTTP (e.g. proxy resolution). If the screen or submitted URL changed during
  resolution, return `null` instead of opening a stale permission dialog.
  `requestPermissions({ permissions: ["lan"] })` returning a non-granted `lan` produces
  `lan-denied`, not `unreachable` or a save-anyway warning. Retry must recheck permission;
  `openAppSettings()` opens the app details page for **Permissions → Nearby devices**.
  Verify twice-denied → settings → grant → retry → cold launch, and a public connection
  while permission is denied. Electron does not request or return this permission state.
- **One WebView `Profile` per server origin**: the default `CookieManager` is process-wide and
  cookies are host- not port-scoped, so two servers on one host but different ports would share
  (and overwrite) one session. `createRemoteWebView` calls `WebViewCompat.setProfile(wv, server.url)`
  before anything else touches the view (it throws once the WebView has been used), and every
  native cookie read or write — theme seed, third-party-cookie flag, `onPause` flush, temporary-chat
  `DELETE`, `open` / `download` — goes through `PikaHostPlugin.cookiesFor(origin)`
  (`ProfileStore.getOrCreateProfile(origin).cookieManager`, UI thread only, so `open` / `download`
  read the cookie before starting their thread). Removing a server empties its profile
  (`removeAllCookies` + `webStorage.deleteAllData()`) instead of deleting it:
  `ProfileStore.deleteProfile` throws for a profile loaded in this process. Keyed by origin, so a
  URL edit leaves the old origin's profile behind, and two entries with one origin share a session.
  Sessions from app versions before profiles stay in the default profile, so upgrading signs every
  server out once.
- **Native HTTP cookies**: `plugins.CapacitorCookies.disabled: true` in `capacitor.config.ts`
  prevents Capacitor from installing its process-wide `CookieHandler`. Disabling only the JS patch
  (`enabled: false`) still lets `HttpURLConnection` replay `Set-Cookie` across ports, even with
  `openConnection(target, "GET", null)`. Health checks use no session; attachment requests and
  temporary-topic DELETE explicitly pass the origin profile's cookie, never to redirect targets.
- **Dual WebViews & `pikaNative` injection**: Capacitor's `bridge.webView` stays exclusively
  on `https://localhost` (`shell-ui`) so `PikaHostPlugin` and `CapacitorHttp` never lose the
  bridge. Each `connect` destroys any previous `remoteWebView` (guaranteeing empty history and
  avoiding WebView 133 crashes from removing a `WebMessageListener` without re-adding one) and
  creates a fresh `remoteWebView` inside the root `CoordinatorLayout`, reusing a single
  `BridgeWebChromeClient(bridge)` created in `onCreate` before `STARTED`. Each `remoteWebView`
  installs a per-view `RemoteBridge` (`addWebMessageListener("pikaNativeHost", {origin})` +
  document-start script defining frozen `window.pikaNative` with `navigation`, main frame only,
  `serverName` embedded as a literal). The handler checks `sourceOrigin == origin`, `isMainFrame`,
  and `isCurrentRemoteBridge(this)`, validating payloads with the desktop limits. Opening
  `shell-ui` (`showShell(query, dropRemote = false)`) hides `remoteWebView` (`View.INVISIBLE`)
  without destroying it so `returnToServer()` restores it losslessly; removing the active server
  or editing its URL origin destroys `remoteWebView` immediately.
- **Navigation**: `PikaHostPlugin.shouldOverrideLoad` handles `bridge.webView` (`shell-ui` only),
  while `shouldOverrideRemoteLoad` handles `remoteWebView`: connected origin stays in the WebView;
  `https://localhost` (shell-ui) is always blocked from `remoteWebView`; same-origin `/api/files/<id>` is **opened**
  (`openAttachment`: GET with the session cookie, no redirects; on 3xx GET `Location` without the cookie; saved to
  `cacheDir/open` (cleared on start), then an `ACTION_VIEW` "Open with" chooser on a FileProvider Uri;
  `<queries>` for `VIEW content:*/*` is needed or `resolveActivity` is null; no `REQUEST_INSTALL_PACKAGES`),
  while the `download` message and the `DownloadListener` **download** through `PikaHostPlugin.download` (below),
  other http(s) goes to `ACTION_VIEW`. A click on `a[download]` to `/api/files/<id>` never reaches
  that hook (WebView follows the 302 straight to the storage host), so the injected `pikaNative` script captures it
  and posts `{type:"download", url}`; native re-checks with `PikaHostPlugin.downloadAttachment`. The
  `DownloadListener` also downloads only connected-origin URLs. Main-frame load errors on the connected
  origin (except `net::ERR_ABORTED`) load shell-ui `?failed=<id>` with `dropRemote = true` (or silently
  drop `remoteWebView` if `shell-ui` is already foregrounded); a lost foreground renderer calls `recreate()`.
- **Attachment downloads**: probe with `HEAD` (profile cookie, redirects disabled). On 2xx use the
  original URL, cookie and `Content-Disposition`; on 3xx resolve `Location`, use its
  `response-content-disposition` and never forward the cookie, even for a redirect back to the same URL.
  - On API 37+ classify the **final target** with `isLanHost`, not `needsLanPermission`: the latter
    short-circuits when the app has permission, but the system download provider does not inherit it.
    On API 37.2 its LAN `GET` timed out even after a successful in-app `HEAD`.
  - For LAN targets on API 37+, `downloadLan` uses `openConnection(url, "GET", cookie)` with
    redirects disabled and `Accept-Encoding: identity` so the streamed byte count can be compared
    with `Content-Length` without mixing decoded and compressed sizes.
    Require a full HTTP 200 before inserting into `MediaStore.Downloads` at `Download/` (images too,
    unlike `saveFile`). Infer MIME from the sanitized filename extension, falling back to
    `application/octet-stream`. Set `IS_PENDING=1`, stream and check any declared length, then publish
    with `IS_PENDING=0`; delete the row on copy or publication failure.
  - All other targets use `DownloadManager` with its system notification and `ACTION_DOWNLOAD_COMPLETE`
    receiver. Both paths use `download_done` / `download_failed` toasts.
  - Verify saved bytes on API 36 and 37 with stock provider permissions and a gzip-capable server.
    Set probe cookies on health and on attachment redirects (HEAD for download, GET for open). Check
    that neither cross-port target receives any Cookie, direct requests retain the profile session only,
    public redirects use system download, and failed or interrupted GETs leave no file or pending row.
- **Back & predictive back**: `AndroidManifest.xml` enables `android:enableOnBackInvokedCallback="true"`.
  `MainActivity.updateBackEnabled()` dynamically toggles a single `OnBackPressedCallback` from
  `(serverMenuDialog?.isShowing -> false; isShellVisible -> shellCanGoBack; remoteWebView != null -> if (webNavReady) webCanGoBack else canGoBack())`.
  At root with no open overlays the callback is disabled so Android 14+ OS drives the predictive
  back gesture directly to the launcher. `@capacitor/app` is deliberately not installed.
- **System bars & themed server menu**: edge-to-edge via `WindowCompat.enableEdgeToEdge` after `super.onCreate`,
  `isNavigationBarContrastEnforced = false`. Separate `shellTheme` and `remoteTheme` palettes are
  tracked via `RemoteBridge.installTheme` (`pikaThemeHost` scoped to each WebView's single origin),
  so background theme events never flicker the system bars. The script reads `meta[name=theme-color]` (falling back to `--background` / body
  background; WebView 133 serializes oklch tokens as `lab()`) plus dialog tokens (`--popover`,
  `--popover-foreground`/`--foreground`, `--muted-foreground`, `--accent`, `--primary`, `--border`),
  normalizes via a canvas (`#rrggbb` / `#aarrggbb`), and observes the meta, `<html>` `class`/`data-theme`/`style`
  and `prefers-color-scheme`. `MainActivity.applyBarColor` paints the decor view, picks
  light/dark bar icons by luminance, and `activeTheme` styles the native `AlertDialog`
  server menu (`ServerMenuDialog.kt`). The bar colour is re-applied after `onConfigurationChanged` because Capacitor's SystemBars
  resets the decor background there; theme payloads are sent on `DOMContentLoaded` and `load` (shell-ui's CSS arrives
  late). SystemBars runs with `insetsHandling: "native"` so Capacitor never writes
  `--safe-area-inset-*` onto remote pages (it caused a dev hydration mismatch on `<html>`). Because
  `remoteWebView` is added to the same `CoordinatorLayout` parent inside the decor view and calls
  `requestApplyInsets()`, both WebViews inherit the same safe-area / IME resize behavior.
- **Notifications & background keep-alive**: channel `replies` (`IMPORTANCE_DEFAULT`)
  for completion alerts and channel `streaming` (`IMPORTANCE_LOW`, silent, no badge) for
  background keep-alive; `POST_NOTIFICATIONS` requested once after the first successful
  remote page load; the tap intent carries `serverId` + `path` and `onNewIntent` loads
  `origin + path` only when that server is still connected. While `isGenerating` is true
  (driven by `pikaNative.setGenerating`), leaving the activity (`onPause`, guarded against
  `IllegalStateException` / `ForegroundServiceStartNotAllowedException`) starts
  `GenerationKeepAliveService` (`FOREGROUND_SERVICE_TYPE_SHORT_SERVICE` on API 34+, 3-minute
  OS window, `onTimeout` and `onTaskRemoved` call `stopSelf()`). Returning (`onResume`),
  completion (`setGenerating(false)`), full navigation (`onPageStarted`), server teardown
  (`destroyRemoteWebView`), or `onDestroy` stops the service immediately.
- **Updates**: `Updates.kt` queries the GitHub latest release on manual check from the
  shell-ui footer (no automatic check at launch).
- **Dev testing**: the Next dev server 403s chunk requests from an unlisted host such as
  `10.0.2.2`, so the page never hydrates; `adb reverse tcp:3000 tcp:3000` and a
  `http://localhost:3000` server avoid it (see `native/mobile/README.md`).
- **Release**: `release.yml` `build-android` signs with `ANDROID_KEYSTORE_BASE64` (decoded to a
  PKCS12 file) and `ANDROID_KEYSTORE_PASSWORD` (key password = store password, alias
  `pika-chat`), uploads `Pika-Chat-<version>.apk`; `create-release` needs and attaches it.
  `ci.yml` `android` builds a debug-signed APK.

## Local mode (`LOCAL_MODE=1`, desktop only)

- Electron main (`native/desktop/src/local-server.ts`) forks the bundled Next
  standalone server (`resources/server/server.js`, outside `asar`) via
  `utilityProcess.fork` on `127.0.0.1` only. The child gets an env **allowlist**
  (`PATH`, `HOME`, `USERPROFILE`, temp vars, `SystemRoot`, `LANG`, `TZ`) plus the
  explicit local-mode vars; never spread `process.env`, or a user's `S3_*` /
  `DEMO_MODE` / `NODE_OPTIONS` would reconfigure or break the local server.
- Port selection: the first launch probes `127.0.0.1:0`, saves `localPort` in
  `config.json`, and reuses it on later starts unless it is already taken, so
  origin-scoped `localStorage` (drafts, composer settings, sidebar state)
  survives restarts.
- Secrets and storage: `<userData>/local/` holds `pika-chat.db` (+ `-wal` /
  `-shm`), `files/`, `server.log`, and `secrets.bin` (`BETTER_AUTH_SECRET`, `CREDENTIAL_ENCRYPTION_SECRET`,
  `LOCAL_ADMIN_PASSWORD` encrypted with Electron `safeStorage`). Decryption
  failure surfaces as a shell error and never silently regenerates secrets.
  On Linux without a keyring (`basic_text` backend) `isEncryptionAvailable()` is false and
  `encryptString` / `decryptString` throw, so `loadOrCreateSecrets` first calls
  `safeStorage.setUsePlainTextEncryption(true)` there (`process.platform === "linux"` only).
  The blob is then obfuscated with Chromium's fixed key — effectively plain text guarded by
  file permissions, accepted for local mode — and stays decryptable if a keyring appears
  later. The reverse (keyring blob, keyring later gone) is unrecoverable by design.
- Session and lifecycle: `connect("local")` waits for `/api/health`, signs into
  partition `persist:local` via `/api/auth/sign-in/username` as `local`, and
  intercepts any main-frame `/sign-in` or `/setup` navigation back to silent
  sign-in. All three events are needed: server `redirect()` arrives as
  `will-redirect`, client router pushes as `did-navigate-in-page`, and
  `location.replace()` as `will-navigate`. Switching
  to a remote server or closing to tray leaves the local server running so
  background generations finish; `before-quit` posts `"shutdown"` over
  `parentPort`, waiting up to 5 s for the server to close SQLite before
  killing. An update
  install shuts the local server down **before** `quitAndInstall()`: the NSIS
  installer starts inside that call and force-kills every `Pika Chat.exe`
  (utility processes included) within ~2.6 s, and the server's open files would
  block the overwrite.
- Failed install: electron-updater (6.8.11) quits only when the install
  succeeds; a failed one (cancelled pkexec, missing dpkg/apt, an AppImage
  without `APPIMAGE`) reports through the `error` event and leaves the app
  running against the server `beforeInstall` already stopped.
  `createUpdater(t, beforeInstall, afterFailedInstall)` sets `installing`
  before awaiting `beforeInstall()`; the `error` handler clears it and calls
  `afterFailedInstall()` before the failure dialog. `main.ts` passes a callback
  that, when the active remote is local, reconnects through the shell like a
  server switch: `showShell("?connect=local", { dropRemote: true })` — the
  restart may pick another port, `connect()` signs in and attaches a fresh view
  only while the shell is shown, and a restart failure lands on the shell's
  error view. The temporary chat `beforeQuit` deleted stays deleted
  (accepted).
- Packaging: `native/desktop/scripts/build-server.mjs` copies `.next/standalone`,
  `.next/static`, `public`, and `src/server/db/migrations`, flattening pnpm's
  `.pnpm` store into a plain `node_modules` (conflicting versions nested under
  their dependant) and resolving every symlink by hand, because `fs.cpSync`'s
  `dereference` does not follow symlinks nested in a copied directory and
  `extraResources` / Windows installers cannot keep them. It skips `.env*`:
  Next copies the developer's `.env` into standalone, which would ship
  `DATABASE_URL`, secrets and S3 keys inside a locally built installer. Only
  packages something links to are hoisted: a package nothing links to (e.g.
  `better-sqlite3`) is loaded only through its Turbopack alias
  (`.next/node_modules/<pkg>-<hash>`), which is already a full copy, so hoisting
  it as well would ship it twice. Nothing is recompiled: `better-sqlite3` is
  an N-API addon whose bundled prebuild for the host OS/arch loads in Electron
  as-is. The script fails the build unless an `ELECTRON_RUN_AS_NODE=1` smoke
  check can load every bundled copy and query `:memory:` — see
  [Local Mode](../backend/local-mode.md). `pnpm -C native install` must run
  before it. Mac release builds split
  into `macos-15-intel` (`--x64`) and `macos-latest` (`--arm64`) because `sharp`
  native binaries are arch-specific.

## Remote-only desktop app (`native/desktop-remote`, Tauri 2)

"Pika Chat Remote" only connects to servers and uses the system's engine (WebView2, WKWebView,
WebKitGTK 2.42+). It has its own identifier `io.github.jasonzzx.pikachat.remote`, data, update
feed and packages, and runs beside the full app. It implements the same `pikaNative` and
`pikaShell`, so a change to either has to be made in three hosts.
Its icons are the full app's with `#274C7F` for `#35564A`: replace the color in `src/app/icon.svg` and
run `pnpm tauri icon` on a 1024 px picture of it.

- **One window, two views.** The transparent shell view `chrome` lies above the server view
  `remote-<uuid>`, covers only the title bar (`Screen::Strip`) and grows to the whole window for
  shell pages and the server menu. The server page is covered, never hidden or reloaded. Only
  Rust knows the screen; it waits for `rendered()` before growing the view.
- **Permissions.** Server pages get a capability per origin with `page_*` commands only, and every
  such command goes through `shell::from_page`, which checks view and origin. Write
  `.webview("remote-*")`, never `.window(...)`: Tauri treats the two as alternatives, and both
  views share a window. A new command must be listed in `build.rs` and in `capabilities/shell.json`
  or `page.rs`. Parameter types validate, because Tauri parses them before the command runs.
- **Never hold the `Shell` mutex** across an `await`, `cookies()`, or anything else that lets the
  main loop run: on Linux those calls spin it, and the next event locks again.
- **A profile per server**, by UUID. Changing the origin assigns a new UUID, since cookies do not
  separate ports. Removed profiles are deleted again at the next start (`removedServers`).
  WebKitGTK keeps its cache next to the cookies: clear it through `storage.rs`, never by folder.
  WebView2 goes on saving cookies after a view has closed, and a view opened meanwhile finds none:
  always wait for `views::profile_released` before opening a server.
- **Connected means** the first theme message of the current attempt has arrived. Load events also
  fire for `about:blank` and for errors.
- **The app's own requests** all use `http.rs`: system proxy, system certificates, a limit for each
  kind, and the profile's cookies as a header of that one request, so that a redirect to another
  host or port does not get them.
- **Notifications** (`watcher.rs`): a round every 10 s with 8 s for its requests asks
  `GET /api/chat/generations/[id]` for each tracked turn, then the topic for title and path.
  `completed`, `failed` / `interrupted` and new approvals notify once, `stopped` never;
  401/403/404/410 forget the turn, anything else is tried again. Ended turns are remembered, since
  the page may hand them over again. Nothing is posted while the window is in front.
- **Platform code** lives in `views/<platform>.rs`. Windows focus events also fire when the keyboard
  moves between the two views, and a hidden window can stay the foreground window: ask
  `views::is_active`. Tao keeps its own idea of "minimized", so `views::present` always calls
  `unminimize`. On Wayland a window only comes to the front by being shown anew.
- **Notification clicks on Windows** start the app through its link protocol. Any web page can do
  the same, so only `/assistant/` paths of the current server open; other links just show the window.
- **Updates** (`updates.rs`, `tauri-plugin-updater`): the package stays in memory and only comes back from
  the plugin if its signature fits `plugins.updater.pubkey`; `requireSignedVersion` also refuses an
  old package offered as a new version. Never remove either. The app installs rpm files itself, since
  Fedora refuses packages without a signature of their own unless told otherwise (`--nosignature`).
  Only `window::quit` gives up the single instance: an app started during an installation would
  delete the package or go on as the old version. A lost signing key, or another one, cuts off every
  installed app; `release-assets.mjs` fails if the packages and the app disagree about it.
- **Make a new HTTP client for each use.** reqwest reads the proxy of Windows and macOS once per client,
  and the app runs for days.
- **WebKitGTK does not pass on files dropped from other programs** (CVE-2025-13947);
  `dropped-files.ts` and `views/linux.rs` make up for it, and only for drags of other programs.
- **Tests:** `scripts/smoke-windows.ps1` operates the installed app with real input on the Windows
  runner against `scripts/smoke-server.mjs`; macOS only starts it. Extend it with new behaviour
  that depends on the platform. Upgrade Tauri on its own and repeat these checks: views in one
  window are an `unstable` feature.

## Navigation rule: no in-app browser windows

The desktop app never opens a second in-app window. `window.open` /
`target="_blank"` is always denied: same-origin `/api/files/<id>` is downloaded
with the server session and opened in the OS default app — only for the
document/media extensions in `OPENABLE_EXTENSIONS` (`native/desktop/src/main.ts`);
any other type (the server accepts scripts like `.bat`/`.js`/`.ps1`/`.py`/`.sh`)
is only revealed with `shell.showItemInFolder`, because `openPath` would execute
it on Windows. Keep that allowlist in step with `src/lib/files/media-types.ts`
when adding openable types. Other same-origin
URLs are ignored; other origins go to the system browser. A main-frame
`will-navigate` **or `will-redirect`** to another origin is prevented and opened in
the system browser (`guardRemote`'s `keepOnServer`); without the redirect guard a
server 302 to a foreign origin loaded that page inside the app window. The local
view's sign-in intercept runs beside it (same-origin, so unaffected). Permissions: only
`clipboard-sanitized-write` is granted.

Focus is part of the notify contract: the remote view uses
`backgroundThrottling: false`, so its `visibilityState` stays `visible` while the
window is hidden or minimized; main must keep the attached view's webContents
focused whenever the window is (on attach and on window `focus`), otherwise
`document.hasFocus()` is false while the user is looking at the app and
notifications fire spuriously.

macOS builds use `mac.identity: "-"` (ad-hoc) with `hardenedRuntime: false`;
`identity: null` skips signing and the arm64 build would not launch.

## Workspace isolation

`native/` is its own pnpm workspace (own `pnpm-workspace.yaml` and
`pnpm-lock.yaml`). The root `tsconfig.json`, `.dockerignore`, and `.gitignore`
exclude it, so root lint/typecheck/test and the Docker image are unaffected.
Run native commands with `pnpm -C native ...`. electron 45 has no postinstall
script (the binary downloads lazily on first run; electron-builder fetches its
own), so `allowBuilds` needs only `esbuild`.

## Versioning and release

- Single source of truth: root `package.json` `version`. The desktop build
  injects it (esbuild `define`, electron-builder `extraMetadata.version`).
  The tag check ("Verify tag matches package.json version", `github.ref_type == 'tag'` only)
  runs once, in `quality-gate`, so a mismatched tag builds nothing past it.
- `release.yml`: `build-docker`, `build-desktop` (ubuntu/windows/macos matrix), `build-android` and
  `build-desktop-remote` (the reusable `desktop-remote.yml`, which `ci.yml` calls too) each need
  `quality-gate`. `release-assets` waits for the three client builds and merges their files with
  `native/desktop-remote/scripts/release-assets.mjs`, which fails on duplicate or missing names and
  writes `latest-remote.json`, the update manifest of the remote-only app. `build-and-push` (the
  multi-arch manifest and the `X.Y.Z` / `vX.Y.Z` / `X.Y` tags, plus `latest` unless the tag is a
  prerelease) needs `[build-docker, release-assets]`, and `create-release` needs `build-and-push`:
  one tag yields the Docker image and one GitHub Release with all clients, or nothing. A flaky
  native runner holds the image until it is run again; the per-arch `docker-digest-*` artifacts are
  kept 7 days for that. Tags containing `-` are prereleases. `workflow_dispatch` on a branch builds
  and merges everything but publishes nothing: images are pushed, and `build-and-push` runs, only
  for `github.ref_type == 'tag'`; otherwise a branch run would publish `:latest` and a "Latest"
  release that both desktop apps install.
- Artifacts named `desktop-*` and `android-apk` end up in the release. Download them without
  `merge-multiple`, which overwrites files of the same name silently, and give anything else
  (screenshots) another prefix.
- Updates: electron-updater (GitHub provider) on Windows NSIS (`oneClick: false`,
  `allowToChangeInstallationDirectory: true`, `installer.nsh` cleaning updater cache and
  optional `%AppData%` wipe checkbox on real uninstall) and Linux AppImage/deb/rpm
  (deb/rpm elevate via pkexec); Windows portable `.zip` (shares `%AppData%` `userData`)
  and macOS prompt with the release link (`supportsAutoInstall()` checks both
  `app-update.yml` and `Uninstall Pika Chat.exe` on `win32`). Windows CI runs
  `--win zip --x64` before `--win nsis --x64` so `PublishManager` does not write
  `app-update.yml` into the portable `.zip`. Builds are unsigned (macOS ad-hoc).
- Linux icons: `linux.icon: "icons"` points at `native/desktop/assets/icons/`
  (`16x16`–`512x512` PNGs) so `FpmTarget` installs standard `hicolor` sizes indexed by
  `/usr/share/icons/hicolor/index.theme` (a single `1024x1024` PNG bypassed icon-set
  generation and missed `hicolor` lookup). Keep the Linux target order AppImage, deb, rpm:
  electron-builder writes `resources/package-type` into the shared `linux-unpacked` dir
  for deb/rpm, so AppImage must be packed first or it would pick the wrong updater.
