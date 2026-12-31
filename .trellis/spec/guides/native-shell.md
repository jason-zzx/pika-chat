# Native Shell

> Contracts between the web app and the native apps under `native/`, and everything about the two
> desktop apps (one Tauri 2 project, `native/desktop`). The Android app has its own guide,
> [Native Expo Android App](./native-expo.md). Task context of the desktop apps:
> `11-16-native-apps`, `12-23-tauri-desktop-remote` and `12-24-tauri-desktop-full`
> under `.trellis/tasks/`, or `archive/` there once finished.

---

## Model

The shell loads the deployed server's web app as a top-level page (cookies are
first-party; no CORS or `trustedOrigins` change). In the desktop apps a bundled
`shell-ui` page handles the server list and connection errors. The Android app has
native screens for these and for most other pages, and loads the web app for the chat,
the sign-in and some of the settings. The web app must work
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
  setGenerating?(active: boolean): void; // whether a non-temporary local stream is active (Android only)
  trackGeneration?(generationId: string): void; // the shell follows this turn and notifies by itself (desktop)
  clearTrackedGenerations?(): void; // signed out or another account: forget all of them; goes with trackGeneration
  shareLink?(input: { title: string; url: string }): void; // system share sheet (Android only)
  shareFile?(file: PikaNativeFile): void; // system share sheet for a generated file (Android only)
  saveFile?(file: PikaNativeFile): void; // saves a generated file (Android only)
  mcpOAuth?: PikaNativeMcpOAuth; // external authorization; see MCP OAuth below
  navigation?: PikaNativeNavigation; // logical Back bridge (optional for older shells/servers)
  desktop?: PikaNativeDesktop; // desktop-only settings, storage, updates, diagnostics
  mobile?: PikaNativeMobile; // native sheets and navigation; only the chat page of the Android app
}

interface PikaNativeFile { name: string; type: string; data: ArrayBuffer }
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
- **Shells that notify by themselves**, which the desktop apps do, define `trackGeneration`.
  `ChatPoolBridge` then hands over the id of every non-temporary turn the page follows (own sends,
  regenerate, resumed turns of other devices) and never calls `notify`: doing both would announce a
  reply twice.
  `signOutAndReset()` and `AccountProvider` call `clearTrackedGenerations`, because an answer
  that is already on its way would otherwise still count after signing out.
- **Temporary chats never notify**: a click would load the page anew and delete the chat.
- **Desktop apps up to 1.3.0** (Electron) open pages of newer servers as well. They have no
  `trackGeneration`, so the page calls `notify` for them as it does for Android, and on macOS
  they have `shareLink` and `shareFile`.
- **Android apps up to 1.3.0** open pages of newer servers, too. They have neither `mobile` nor the
  `data-embed` marker, so they show the whole web app in its mobile layout and need the logical stack
  below. On an older WebView they also lack `shareFile` and `saveFile`.
- **MCP approval reminders:** without `trackGeneration`, `ChatPoolBridge` also calls `notify` for each
  newly observed pending approval ID in the account's active summary while
  hidden or unfocused. Use the app title, localized generic body and topic path,
  never tool arguments. Repeated summaries must not repeat the reminder.
  This is not offline push. See [generation lifecycle](../backend/chat-generation-lifecycle.md#client-recovery-and-account-boundary).
- **Title limits are the web's job.** The Android app (`PikaWebView.kt`) and the Electron version validate
  strictly (`notify.title ≤ 200`, `shareLink.title ≤ 500`) and drop the whole call when a title is longer,
  while topic titles have no length limit. The web side truncates at the call site with
  `truncateForHost(text, maxUnits)` (`src/lib/truncate-for-host.ts`): `ChatPoolBridge` notify title
  to 200, `delivery.ts` `shareLink` title to 500. It counts **UTF-16 units** (what Kotlin
  `String.length` counts), ends in `…`, and never splits a surrogate pair. The host keeps its
  validators, so no shell release is needed; a new bridge method with a host-side length limit
  truncates the same way.
- Server switching: the sidebar brand row (`AssistantTree`), the account menu
  (`SidebarUserMenu`, "Switch server…" + shortcut) and the auth layout chip
  (`DesktopServerChip`) render only when the bridge exists. On desktop, `showServerMenu`
  opens the menu in the **shell's own transparent view** above the page (`?chrome=menu`, styled
  with the page's synced theme colors; saved servers with right-aligned checkmark, Add server…,
  Manage servers…), so the remote page never receives the list of other servers. Picking another
  server loads shell-ui with `?connect=<id>` (normal health/version flow); Add / Manage load
  `?add` / `?list`. `openServers` loads `?list` / `?add` directly. The Android app hides the sidebar
  and the sign-in chip (`pika_embed=mobile`) and switches servers in its own screens.
- Desktop settings, storage & diagnostics (`pikaNative.desktop`): rendered inside
  `Settings -> General` (`DesktopSettingsSection`) and `Settings -> About` (`AboutVersionCard`)
  only when `native.desktop` is present. Covers `closeAction` (`"tray"` default / `"quit"`
  on Win/Linux), `notificationsEnabled` (`true` default; optional on older shells), global
  shortcut, storage breakdown (`localDataBytes`, `webCacheBytes`, `logsAndTempBytes`) with safe
  cache/log clearing, manual update checks, and a 5-click version trigger that activates
  `developerMode` (without auto-opening DevTools) to expose DevTools and `desktop.log`. The
  remote-only app has neither `localDataBytes` nor `openLocalDataFolder`; the page then hides the row.
- Theme & title bar: the shell view draws a 34 px title bar (none in full screen); macOS keeps the
  system's buttons over it. `native/shell-ui/src/page-theme.ts` runs in the server page, observes
  `meta[name="theme-color"]`, `<html>` theme/class, `(min-width: 768px)`, and sidebar
  layout changes (`pika:chrome-sync` / navigation), samples `--background`, `--sidebar`,
  `--popover`, `--accent`, `--border`, etc. and reports them (`page_theme`). Because
  `AppSidebar` uses `variant="inset"` across both web and desktop (with `data-chrome="desktop"`
  making the inset card sit flush beneath the title bar), the sidebar and borderless
  `--sidebar` title bar form one seamless frame around the inset content card (falling back to
  `--background` + border on auth pages, `shell-ui`, and narrow `< 768px` windows).
- `connectedSince` marks where the current stay on a server began, so composer drafts
  do not survive a server switch (the web app drops drafts with an older `updatedAt`).
  It changes only when a connect targets a server other than `lastServerId`.
  Reconnecting the same server, reloading, or restarting the app keeps it. Desktop
  persists it in `config.json` once the page has arrived, and embeds it with `serverName` in the
  injected script (`page.rs`). Android keeps it in the `connected_since` pref, written by
  `connectToServer`, and passes it to `buildBridgeScript`.
  Removing the last server nulls `lastServerId`, so the next connect always starts a new stay.
- `path` is an app-relative path (`assistantTopicHref(...)`); it must start
  with `/`.
- The origin check is not enough for `setHotkey`: any added server's page
  passes it, and a global shortcut steals its key system-wide. `Hotkey` (`hotkey.rs`) accepts
  ≤ 100 chars with one key and at least one modifier that is not `Shift`; `null` clears. The web
  recorder (`src/lib/desktop-hotkey.ts` `acceleratorFromKey`) writes Electron's accelerator format,
  which `to_shortcut` and, for Wayland, `to_trigger` translate; keep both sides in step (a test in
  `hotkey.rs` lists every key of the recorder). An invalid stored value resets to the default on load.
- **Share & save (`shareLink` / `shareFile` / `saveFile`)** — landed in `11-30-chat-share-p2`;
  web caller is `src/lib/share/delivery.ts` (contract in [chat-share](../backend/chat-share.md)).
  Inside a native shell the web app shows a Share / Save button **only when the method exists**
  and never falls back to `navigator.share` (the desktop engines cannot be relied on for it; Android
  WebView has none). `url` is always `${origin}/s/<id>` of the page's own origin.
  - **Android** has all three in chat and settings pages. For its message protocol, limits and folders see
    [Files](./native-expo.md#files).
  - **Desktop** has none of the three: the engines download blobs, which `files::on_download`
    stores in the app's cache folder before asking the user where to keep the file.
- **Temporary chat teardown (`setTemporaryTopic`)**: `TemporaryTopicGuard` mirrors the active temporary
  topic id (`string | null`) to `window.pikaNative?.setTemporaryTopic?.(...)`. Both shells send
  `DELETE <origin>/api/topics/<encodeURIComponent(id)>` using the page's session cookies (404 counts as
  success; the server's 24h sweep is the backstop — see [Temporary Chat](../backend/temporary-chat.md)).
  - **Desktop**: `Remote::temporary_topic` keeps the id (`1..64`). `connection::delete_temporary_topic`
    reads the cookies while the view is still open, then sends the request with a 3 s limit.
    `connection::leave` calls it when a server is switched, removed or given a new URL, *before* the
    profile is deleted; `window::shut_down` when the app quits or installs an update, *before* it
    stops the local server, which has to answer. Hiding to the tray does not delete. Quitting
    from the Dock of macOS ends the app at once and leaves it to the sweep.
  - **Android**: `PikaTemporaryTopic` keeps the id in a preference; for what triggers the request see
    [Temporary chats](./native-expo.md#temporary-chats).
- Native navigation (`pikaNative.navigation`): `NavigationProvider` owns a logical stack
  (`src/lib/navigation-state.ts`, persisted in `sessionStorage`) and uses `router.replace`
  in native mode so the engine's history stays flat, Home (`/`) is always the workspace root,
  and `/settings/*` is an isolated branch. Back events (`onBack` listeners) dismiss the topmost Base UI
  overlay first
  (`src/lib/overlay-dismiss.ts`) before stepping the stack. On desktop,
  `native/desktop/src/shortcuts.ts` turns `Alt+Left`, `BrowserBack` and the mouse's back button
  into them, and swallows the forward keys;
  on macOS the menu bar has the shortcuts (`Cmd+[`) and sends `pika-shortcut` events. Without a
  listener (older servers) it falls back to `history.back()`. The Android app replaces the workspace
  stack with native screens and sends Back to a page only while that page reports
  `setCanGoBack(true)`; what counts for each kind of page is in
  [Server & Web Embed Contracts](./native-expo.md#server--web-embed-contracts).
- Adding a method: extend the type in `src/global.d.ts` together with each host that gets it. On desktop
  that is `native/desktop/src/remote-bridge.ts` with a `page_*` command (see "Permissions" below). On
  Android it is `native/mobile/src/lib/bridge-script.ts` and `ManagedWebPage.handleWebMessage` in
  `PikaWebView.kt`, which also decides which pages may send the message.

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
- On desktop, the prepared port belongs to the current page (`Remote::sign_in`): it closes on
  cancellation, quit, site switch, and as soon as the page loads anew (`on_page_load`). Closing to
  the tray or hiding on macOS keeps the listener alive so a valid return can restore the window.
- Desktop uses the system browser and `http://127.0.0.1:<port>/mcp/oauth/return`
  with `ticket` and `requestId` in the **query**. A fragment never reaches HTTP. Any page or
  program can reach the port, so `oauth.rs` accepts only `GET` with exactly this host, path and
  these two parameters.
  Android uses Custom Tabs and `io.github.jasonzzx.pikachat://mcp/oauth/return`
  with the same query. Reply through the original `JavaScriptReplyProxy`; never
  navigate the WebView to the intent URI or deliver to a replacement document
  (see [MCP OAuth on Android](./native-expo.md#mcp-oauth)).
- Check the tests in `oauth.rs` and `McpOAuthRequestTest.kt`, then exercise the
  actual shell with a logged-out external browser. Verify cancellation, late return
  after site/profile switch or process loss, and desktop listener cleanup.

## `/api/health` and compatibility

`GET /api/health` returns `{ ok: true, version, mobileApi: 1, demo }`, `version` imported from root
`package.json` and `mobileApi` exported as `MOBILE_API_VERSION` in `health.service.ts`.
The desktop apps, and Android apps up to 1.3.0, compare major.minor with their own version and only warn.
The Android app requires `mobileApi >= 1` instead (see
[Server & Web Embed Contracts](./native-expo.md#server--web-embed-contracts)). Other callers
only read `ok`.

## `window.pikaShell` (shell-ui <-> host)

Defined in `native/shell-ui/src/host.ts` and implemented by the desktop apps, the only users of shell-ui
(`native/desktop/src/chrome/main.ts`; `shell-frame.ts` hands it to the shell-ui frames). The
`host.desktop` group holds what concerns the window and diagnostics (`setTheme`,
`getDeveloperMode`, `setDeveloperMode`, `openDevTools`, `openDesktopLog`, `windowControls`,
`serverMenu`). A host that runs a local server (the
full desktop app) also has the optional `host.local` group (`openLog`, `getError`); without it
shell-ui hides the local row and welcome screen and opens the add form on first launch, and
`ServerMenuData.localName` is absent. Test `host.local` for local mode; both apps have `host.desktop`.
`host.rendered?.()` tells the host that new content is on screen (used to reveal it without a
flash of the previous one). `main.ts` must not await `mountShellPages()` at the top level:
WebKitGTK 2.50 to 2.52 hangs when a frame is removed while its module still awaits.
shell-ui keeps only server management (no Settings screen in the server list) and renders a
subtle footer showing the app version and a "Check for updates" action (clicking
the version 5 times activates `developerMode` without auto-opening DevTools). The desktop
apps show the title bar with `mountTitlebar()` in the top page of the shell view, and shell-ui
pages in frames below it. Connection logic (judging the health response, version warning, URL
normalization) lives in shell-ui. Every way back out of a connection attempt
goes through `listServers()` or `returnToServer()`, where the desktop apps cancel it.
Query modes of `index.html`: none (auto-connect to the last server, `"local"` included, or show
the welcome screen when there is nothing to auto-connect to and `servers` is
empty), `?list`, `?add` (add form; Cancel/Back returns to the active server when opened standalone,
otherwise pops to the list), `?connect=<id>` (connect flow for that server
regardless of the last one, including `"local"`), `?failed=<id>` (load-error
screen, or local startup error with "Open log" when `id === "local"`), and
`?chrome=menu` (desktop server switcher overlay).

Appearance: shell-ui imports the web app's `src/app/theme-tokens.css` (no hand-copied
tokens) and mirrors the **last connected server's** theme preference. `page-theme.ts`
reads the page's `pika_theme` cookie (`mode:resolved:preset`) and forwards
`mode` / `preset` as extra fields of `page_theme`. The host validates them (mode enum, preset
`^[a-z0-9-]{1,32}$`, not enumerated so newer server presets pass) and persists them (`config.json`
`appearance`, default `system` + `default`).
**The host, not shell-ui, applies it, before the shell page's first frame**: it sets
`data-theme=<preset>` (unknown or `default` match no preset block and fall back to the base
tokens) and toggles `.dark` (`system` follows `prefers-color-scheme` live). It is
sent with every scene, and `shell-frame.ts` applies it (`applyAppearance`) in a document-start
script of the frame, which waits for `documentElement` because WebView2 runs those scripts before
`<html>` exists. Do not move this into an async shell-ui call: the page could show in the OS
scheme first. shell-ui only reads the `.dark` class when reporting its sampled
colors. Showing the shell from a server page must not reveal the shell view's previous document either
(painted with the appearance it had then): every shell page loads in a new, invisible
frame, and the shell view gets the window only after `rendered()`.
The host also picks the window's colors before the first paint from the stored mode.
Connecting to a remote server whose origin has no `pika_theme` cookie yet seeds one
(`mode:resolved:preset` from the stored appearance, `Path=/`, 1 year, `SameSite=Lax`) so its
sign-in page matches the shell; after sign-in the account's DB preference rewrites it. A mode
change that toggles no class (`system` → `dark` on a dark OS) is still caught because
`persistTheme` always rewrites `meta[name=theme-color]`; the observers run in a later
microtask, after it has also written the cookie. `listServers()` includes `activeServerId` when a kept-alive server
can be resumed via `returnToServer()`; `shell-ui` tracks an internal sub-screen stack
(`native/shell-ui/src/nav-stack.ts`) and handles `onBack` / `Escape` (confirm `<dialog>` first).
Removing the active server or changing its normalized URL origin
immediately drops the kept-alive server; editing only its name keeps it returnable. An unknown id
falls back to the list; only an empty query auto-connects or shows the welcome screen.

## Android (`native/mobile`)

An Expo app with its own guide: [Native Expo Android App](./native-expo.md). It shares `window.pikaNative`, the
MCP OAuth handoff and `/api/health` with the desktop apps, but neither shell-ui nor `window.pikaShell`, and it
has no local mode.

## Desktop apps (`native/desktop`, Tauri 2)

One project builds two apps, which can be installed and run side by side. They use the system's
engine (WebView2, WKWebView of macOS 14+, WebKitGTK 2.42+); only an AppImage brings its own.

| | Pika Chat (the full app) | Pika Chat Remote (remote-only) |
|---|---|---|
| Scripts in `package.json` | `start`, `dist` | `start:remote`, `dist:remote` |
| Tauri settings | `tauri.conf.json` + `tauri.local.conf.json` | `tauri.conf.json` |
| Identifier | `io.github.jasonzzx.pikachat` | `io.github.jasonzzx.pikachat.remote` |
| Program and packages | `pika-chat` | `pika-chat-remote` |
| Folder of `config.json` | `Pika Chat`, taken over from the Electron version (up to 1.3.0) | named after the identifier |
| Update manifest | `latest-desktop.json` | `latest-remote.json` |

- **Telling them apart**: `tauri.local.conf.json` turns on the Cargo feature `local`. Rust asks
  `shell::LOCAL` in ordinary `if`s, so that both builds check all code, and tells the pages:
  `pikaIsLocal` in the shell view, `isFullApp` / `isLocal` in `remote-bridge.ts`. Run clippy and the
  tests with and without `--features local`.
- **Merging settings**: objects merge, arrays are replaced, `null` removes a value. Whatever
  `tauri.local.conf.json` leaves out stays as in the remote-only app, so everything that names the app
  has to be in it, above all the link protocol (or a click on a notification opens the other app) and
  the `.desktop` files (or both packages own the same file and exclude each other).
- **Data**: site data, logs and downloads are in Tauri's folders for the identifier, never in a
  shared `/tmp`, where a folder of another account would be in the way. Debug builds of the full app
  use `Pika Chat Dev` for its folder and its key in the keyring, away from real data. A field of
  `config.json` that is not valid falls back alone (`Config::parse`): the next save would
  otherwise lose the list of servers.
- **"This computer"** has the fixed UUID `THIS_COMPUTER`; only `config.json` and the shell pages call it
  `local` (`ServerId`). `Config::server` finds it, but it is not in `config.servers`: code that goes
  through that list (tray, zoom, storage) has to add it.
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
  host or port does not get them. Make a new client for each use: reqwest reads the proxy of
  Windows and macOS once per client, and the app runs for days.
- **Notifications** (`watcher.rs`): a round every 10 s with 8 s for its requests asks
  `GET /api/chat/generations/[id]` for each tracked turn, then the topic for title and path.
  `completed`, `failed` / `interrupted` and new approvals notify once, `stopped` never;
  401/403/404/410 forget the turn, anything else is tried again. Ended turns are remembered, since
  the page may hand them over again. Nothing is posted while the window is in front and shows the
  server's page.
- **Notification clicks on Windows** start the app through its link protocol. Any web page can do
  the same, so only `/assistant/` paths of the current server open; other links just show the window.
- **A hidden window goes on working**: `BROWSER_ARGS` and `background_throttling` keep the timers of
  its page at full speed. WebView2 wants the same arguments for all views.
- **Platform code** lives in `views/<platform>.rs`. Windows focus events also fire when the keyboard
  moves between the two views, and a hidden window can stay the foreground window: ask
  `views::is_active`. Tao keeps its own idea of "minimized", so on Windows and macOS `views::present`
  always calls `unminimize`. On Wayland a window only comes to the front by being shown anew.
- **Shortcuts on Wayland** go through a portal, which wants a file `<identifier>.desktop` and
  refuses identifiers with a hyphen before their last part. An AppImage installs no such
  file, so it has no global shortcut there.
- **WebKitGTK does not pass on files dropped from other programs** (CVE-2025-13947);
  `dropped-files.ts` and `views/linux.rs` make up for it, and only for drags of other programs.
- **Updates** (`updates.rs`, `tauri-plugin-updater`): the package stays in memory and only comes back from
  the plugin if its signature fits `plugins.updater.pubkey`; `requireSignedVersion` also refuses an
  old package offered as a new version. Never remove either. The app installs rpm files itself, since
  Fedora refuses packages without a signature of their own unless told otherwise (`--nosignature`).
  Only `window::quit` gives up the single instance: an app started during an installation would
  delete the package or go on as the old version. The installation comes after `window::shut_down`,
  so even one that fails has to end in a restart. A lost signing key, or another one, cuts off every
  installed app; `release-assets.mjs` fails if the packages and the apps disagree about it.
- **Tests:** `scripts/smoke-windows.ps1` operates the installed remote-only app with real input on
  the Windows runner against `scripts/smoke-server.mjs`; on the other systems CI only starts it.
  `scripts/smoke-local.mjs` checks on every system that the local server of the full app starts, ends when
  the app is killed, leaves an intact database, and finds its port again; on Windows and macOS also that it
  ends when the app quits, and that the sign-in stays. It replaces the real settings, so it refuses to run
  outside CI. Extend them with new behaviour that depends on the platform. Upgrade Tauri on its own and
  repeat these checks: views in one window are an `unstable` feature.
- The icons of the remote-only app are the full app's with `#274C7F` for `#35564A`: replace the color
  in `src/app/icon.svg` and run `pnpm tauri icon` on a 1024 px picture of it.

### Packages

- `scripts/dist.mjs` compiles first (`tauri build --no-bundle`) and packages in a second step (`tauri bundle`).
- **Disk images**: `scripts/dist.mjs` makes them with `hdiutil makehybrid`, not Tauri, which mounts the image
  while making it. On GitHub's Intel Macs, unmounting that of the full app often took longer than the two minutes
  `hdiutil` waits (`detach: timeout for DiskArbitration expired`), even three times in a row. Never mount one
  while packaging.
- **AppImage**: `scripts/dist.mjs` packs the same program once more with `tauri.appimage.conf.json`.
  The server lies in `usr/share` there, because the packing tool rewrites programs in `usr/lib` and
  fails on those for musl. `bundleMediaFramework` stays on: without the GStreamer plugins, a page that
  plays a sound crashes. The tool takes the plugins and the input methods that are installed on the
  build machine, so `ibus-gtk3` and `fcitx5-frontend-gtk3` have to be there and `gstreamer1.0-libav`
  must not: its codecs are under the GPL. Hence no mp4 and m4a inside the app. On Fedora, where the tool
  does not find the plugins, this step fails; the deb and rpm are ready by then.
- **Programs started from an AppImage** inherit variables that lead to the libraries in it, and then do
  not even start. Open links, files and folders only with `files::open`, which removes them. Ask
  `bundle_type()` whether this is an AppImage, never `APPIMAGE`: it can come from another one.
- **Replacing the Electron version**: deb and rpm name its package `pika-chat-desktop` (`replaces`,
  `obsoletes`), and `windows/hooks.nsh` stays in its folder, unless that is one for all users, and runs its
  uninstaller. The hooks also end the app and delete `pika-chat-server` before every installation and
  removal: Tauri's template leaves the files of other versions behind, and Next.js names them anew in
  every build.
  Only a removal with the box ticked, never an update, deletes `%APPDATA%\Pika Chat`.
- **Local server**: `scripts/build-server.mjs` fills `src-tauri/pika-chat-server` from
  `.next/standalone`, `.next/static`, `public`, and `src/server/db/migrations`, and adds the Node that
  runs it. That has to be an official one: those of Linux distributions can need further libraries.
  It flattens pnpm's `.pnpm` store into a plain `node_modules` (conflicting versions nested under
  their dependant) and resolves every symlink by hand, because `fs.cpSync`'s
  `dereference` does not follow symlinks nested in a copied directory and
  Tauri's resources and Windows installers cannot keep them. It skips `.env*`:
  Next copies the developer's `.env` into standalone, which would ship
  `DATABASE_URL`, secrets and S3 keys inside a locally built installer. Only
  packages something links to are hoisted: a package nothing links to (e.g.
  `better-sqlite3`) is loaded only through its Turbopack alias
  (`.next/node_modules/<pkg>-<hash>`), which is already a full copy, so hoisting
  it as well would ship it twice. Nothing is compiled, but every package has to be built on its own
  system and architecture, since Node, `sharp` and `better-sqlite3` are native. For the check of
  `better-sqlite3` see [Local Mode](../backend/local-mode.md).

## Local mode (`LOCAL_MODE=1`, only in the full desktop app)

What the server does with `LOCAL_MODE` is in [Local Mode](../backend/local-mode.md). The host's part
is `local.rs` and `secrets.rs`; `connect("local")` starts the server, opens the view, signs it in, and
goes on as for any other server.

- **Start**: the bundled Node runs `server.js` on `127.0.0.1` only. It gets the variables in `INHERITED`
  and explicit ones, never the whole environment, or a user's `S3_*` / `DATABASE_URL` / `NODE_OPTIONS`
  would reconfigure or break it. Its log is emptied first, so that "Open log" has a file whatever
  fails, and opened with `append`, so that clearing it leaves no gap. A server that is still running is
  used as it is.
- **Ready or failed**: `/api/health` has 60 s to succeed, but any other answer is final: Next.js runs
  `register()` only once, and after an error it stays and answers everything with 500. A server that
  failed must be killed, since Rust does not end its children.
- **Port**: `localPort` in `config.json` is used again, because `localStorage` (drafts, composer settings,
  sidebar state) belongs to the origin. If the port is taken, the app waits 10 s before choosing another:
  after quitting and starting again at once, the last server may still have up to 5 s to end.
- **Keys**: `local/secrets.bin` has `BETTER_AUTH_SECRET`, `CREDENTIAL_ENCRYPTION_SECRET` and
  `LOCAL_ADMIN_PASSWORD`. New keys for old data would make every saved API key unreadable, hence
  three rules:
  1. The file exists: it has to be read, or the start fails and the file stays as it is.
  2. The file is missing but `pika-chat.db` exists: the start fails.
  3. Both are missing: make new keys, and rename the finished file into place (mode 0600 on Linux and macOS).
- **Format of the keys**: that of Chromium, which the Electron version used. Its files are read and never
  converted, so that code has to stay, on Windows including the key in `Local State`.

  | | Prefix | Protected by |
  |---|---|---|
  | Linux | `v11` | keyring item with `application=Pika Chat` |
  | Linux without a keyring | `v10` | a well-known password, so only by the file's permissions |
  | macOS | `v10` | keychain item `Pika Chat Safe Storage` |
  | Windows, from Electron | `v10` | key in `Local State`, which DPAPI protects |
  | Windows, new files | none | DPAPI |

  Unlock the keyring before searching it: while locked, some find nothing, which looks like a missing
  item. The tests on Linux leave the keyring alone. macOS asks the user before a program reads an item
  that another one has made. Without a developer certificate, the app is another program after every
  update, and so is every test program: in CI, only one of them may use the keychain, or it waits forever.
- **Sign-in**: `local::sign_in` asks `get-session` with the view's cookies and signs in as `local` only
  if there is no session. Store the cookies of either answer: `get-session` extends a session that is a
  day old, and without its new cookie even daily use would end after seven days.
- **Signed out**: the page must not get to `/sign-in` or `/setup`, where nobody knows a password.
  `on_navigation` stops real navigations and redirects. The router's do not get there, so
  `remote-bridge.ts` turns `pushState` / `replaceState` to these paths into real ones. A connected page then
  connects once more, but an attempt that is still under way fails, so that a sign-in that never holds ends
  on the error page instead of in a loop.
- **Errors**: the error page asks `getError()`, not what `connect` returned. So every failure goes
  through `connection::lose`, which keeps the first reason of an attempt.
- **Stop**: `window::shut_down` closes the server's stdin after deleting the temporary chat, and kills the
  server after 5 s. Quitting and installing an update both go through it; on Windows a running
  `node.exe` cannot be replaced. After a crash, or from the Dock of macOS, stdin closes by itself.
  Switching to a remote server or closing to the tray leaves the server running, so that replies finish.
- **Proxies**: `http::client(target)` goes to `127.0.0.1` directly. Outside of GNOME, WebKitGTK would send
  the page's requests there to the system's proxy, so `views::spare_proxies` makes an exception for every
  new view. Ask for the proxy off the main thread: it may first have to download a PAC script.
- **Awaiting `local.rs` elsewhere**: its functions return boxed futures. Behind a plain `if LOCAL`, an
  `await` would still make the server's code a part of the remote-only app.

## Navigation rule: no in-app browser windows

The desktop apps never open a second window. `window.open` /
`target="_blank"` is always denied (`on_new_window` in `views/mod.rs`): same-origin
`/api/files/<id>` is downloaded with the server session and opened with the system's program — only
for the document/media extensions in `OPENABLE` (`files.rs`); any other type (the server accepts
scripts like `.bat`/`.js`/`.ps1`/`.py`/`.sh`) is only shown in the file manager, because
opening would execute it on Windows. Keep that allowlist in step with `src/lib/files/media-types.ts`
when adding openable types. Other same-origin
URLs are ignored; other origins go to the system browser (http, https and mailto only). A
navigation **or redirect** of the page to another origin is refused and opened there as well
(`on_navigation`), or a foreign page would load inside the app window. Permission requests are
denied, except for several downloads in a row.

On macOS and Linux, `on_navigation` is also called for navigations of iframes and cannot tell them
from the page's own, so an iframe could open the system browser without a click. The web app's
`frame-src 'none'` stops these before the handler is called; it is what makes the
[artifact preview](../frontend/artifact-preview.md) safe there.

## Workspace isolation

`native/` is its own pnpm workspace (own `pnpm-workspace.yaml` and
`pnpm-lock.yaml`) with `shell-ui` and `desktop` as its packages. `native/mobile` is not one of them: it has a
workspace and a lockfile of its own. The root `tsconfig.json` and `.dockerignore`
exclude `native/`, so root lint/typecheck/test and the Docker image are unaffected.
Run commands for the desktop apps with `pnpm -C native ...`, for Android with `pnpm -C native/mobile ...`.
`Cargo.lock` is committed. The Rust code embeds `native/desktop/dist`: run `pnpm -C native/desktop build` before `cargo`.

## Versioning and release

- Single source of truth: root `package.json` `version`. `tauri.conf.json` points at it,
  `scripts/build.mjs` puts it into the pages, and `native/mobile/app.config.ts` reads it.
  The tag check ("Verify tag matches package.json version", `github.ref_type == 'tag'` only)
  runs once, in `quality-gate`, so a mismatched tag builds nothing past it.
- `release.yml`: `build-docker`, `build-desktop` (the reusable `desktop.yml`, which `ci.yml` calls too) and
  `build-android` each need `quality-gate`. `release-assets` waits for the client builds and merges their
  files with `native/desktop/scripts/release-assets.mjs`, which fails on duplicate or missing names and
  writes the update manifests. `build-and-push` (the multi-arch manifest and the `X.Y.Z` / `vX.Y.Z` / `X.Y`
  tags, plus `latest` unless the tag is a prerelease) needs `[build-docker, release-assets]`, and
  `create-release` needs `build-and-push`: one tag yields the Docker image and one GitHub Release with all
  clients, or nothing. A flaky native runner holds the image until it is run again, and so does a job that
  GitHub cancels because no Mac was free for 15 minutes: `gh run rerun <run> --failed` repeats only these.
  The per-arch `docker-digest-*` artifacts are kept 7 days for that. Tags containing `-` are prereleases.
  `workflow_dispatch` on a branch builds and merges everything but publishes nothing: images are pushed, and
  `build-and-push` runs, only for `github.ref_type == 'tag'`; otherwise a branch run would publish `:latest`
  and a "Latest" release that both desktop apps install.
- `desktop.yml` has one job for each of the four systems, which packages both apps one after the other: the
  second only compiles its own code, and a release needs two Macs instead of four. After each app,
  `release-assets.mjs collect` moves its packages to `target/packages`, because Tauri empties the folder of the
  AppImages before it makes the next. Pull requests and pushes to `main` set `quick`, which packages only
  Pika Chat Remote and only on Linux. They do not compile the code for Windows and macOS: after changes to it,
  run `ci.yml` by hand on the branch. Every job except the one on the Intel Mac lints and tests the code of both. Linux builds in an `ubuntu:22.04` container, the oldest supported system,
  which also decides what an AppImage contains. Keep `--init`: without it, programs that outlive the
  app stay in the process list after they have ended.
- Artifacts named `desktop-*` and `android-apk` end up in the release. Download them without
  `merge-multiple`, which overwrites files of the same name silently, and give anything else
  (screenshots) another prefix. How the APKs are built and signed is in
  [Build & Release](./native-expo.md#build--release) of the Android app.
- `latest.yml` and `latest-linux.yml` serve the updater of the Electron version. They, and the part of
  `hooks.nsh` that removes it, can go after v1.5.
- Desktop builds are unsigned. On macOS, `signingIdentity: "-"` signs ad hoc; without any signature the arm64
  build would not start.
