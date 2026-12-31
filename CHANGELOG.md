# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.4.0] - 2026-12-30

### Highlights

- **Rebuilt Android App**: Assistants, topics, search, memory, knowledge bases, and most settings are now native Material 3 screens with a consistent look across chats and settings, and you can swipe between the topic list and a chat that stays loaded. Install it over the old app to keep your servers, appearance, and sign-ins. **Update your servers first**: the new app does not connect to servers of version 1.3.0 or older.
- **Smaller Desktop App**: Pika Chat for Windows, macOS, and Linux was rebuilt without its own copy of a browser, cutting the download from 104–154 MB to 40–80 MB (the AppImage stays at about 165 MB). Local chats, attachments, API keys, the server list, and settings carry over; remote servers need you to sign in again.
- **Pika Chat Remote**: A second desktop app of only 2–3 MB (AppImage about 95 MB) for people who just connect to existing servers. It keeps its own data and can be installed next to Pika Chat.
- **HTML & SVG Preview**: Finished HTML and SVG code blocks now include a **Preview** button that opens them in an isolated panel beside the chat (or over it on narrow screens), with a resizable split and controls to run again, copy, or download.

### Feats

- **Built-in `skill-creator` & Save Skills from Chat**: Pick `skill-creator` from the `/` menu to turn a conversation or request into a reusable skill draft, and use the **Save as skill** button on completed `skill` code blocks to create a new skill or update an existing one while keeping its files and assistant bindings.
- **Collapsed Sidebar Topic List**: When the sidebar is collapsed on an assistant page, click or hover the topics icon in the rail to browse favorites, topics, and actions without expanding the sidebar.
- **Cleaner Attachment Layout & Composer Toolbar**: Multiple attachments in the composer, message editor, and sent messages now use a uniform card and grid layout (horizontally scrollable on phones), with audio and video shown as file cards that play when opened. Composer toolbar icons now highlight only when an option is active, and the Skills row shows how many skills are enabled.
- **Android Chat Menus & Image Preview**: Choosing models, reasoning effort, tools, image options, and translation languages, as well as the chat map, now opens native bottom sheets. Tap an image to zoom, copy, edit, save, or share it.
- **Android Topic List & Search**: Topics show whether they are waiting for approval, generating, or hold a draft, and search results open at the matching message. Reopening the app within 30 minutes returns to your last topic.
- **Android Theme Colors & Visual Polish**: The default theme follows your wallpaper colors on Android 12 or later (updating automatically without a restart), with calmer theme surfaces, smooth screen transitions, and consistent styling across native screens and chats.
- **Two Android Downloads**: Almost every phone needs the `arm64-v8a` APK; `armeabi-v7a` is for old 32-bit phones.
- **Lower Server Memory Usage**: Reduced Docker server memory usage at startup, while idle, and during concurrent uploads, making self-hosting smoother on 512 MB hosts (see the README for small-memory settings).

### Fixes

- **Office & EPUB File Extraction**: Fixed an issue where small DOCX, XLSX, PPTX, or EPUB files could exhaust server memory or stall text extraction; a damaged worksheet also no longer prevents other sheets from being read.
- **Diagrams While Streaming**: Finished diagrams are no longer redrawn with every piece of a streaming reply, keeping long replies smooth.
- **Canceling Local Mode**: Canceling **Use on this computer** in the desktop app now really stops it, instead of the local server taking over the window a few seconds later.

### Dev

- **Native Projects**: The Android app is now an Expo project and the desktop apps are Tauri projects. Building the desktop apps needs Rust; see the README.

### Chore

- **Desktop Requirements**: The desktop apps need macOS 14 or later, and the deb packages need Ubuntu 22.04, Debian 12, or later. There is no portable ZIP for Windows anymore, and proxies set by an automatic configuration (PAC) script or SOCKS proxies are not supported on Windows and macOS.

## [1.3.0] - 2026-12-22

### Highlights

- **Assistant Skills**: Create reusable skills in **Settings → Skills & MCP** to capture workflows and templates, import or update them from ZIP packages with supporting files, edit and export them as ZIPs, and assign them to assistants for automatic on-demand use.
- **Remote MCP Servers**: Connect remote MCP servers in **Settings → Skills & MCP**—including OAuth sign-in with automatic token refresh across Web, Desktop, and Android—grant selected tools to each assistant, and run them on demand during chats.
- **MCP Tool Approvals**: Tools marked read-only by a server run automatically, while write and unmarked tools require your approval each time with full arguments shown first. Topics wait until you allow or reject (or time out without running), and native apps notify you when approval is needed.

### Feats

- **Slash Commands**: Type `/` at the start of a message to quickly start a new topic (`/new`), compress context (`/compact`), or pick a skill for the current turn—even if automatic use is off. Skill selections are remembered per message version.
- **Unified Tools Menu & Settings**: Combined web search, skills, MCP tools, and knowledge base controls into one **Tools** menu in the composer, and merged skills and MCP management under **Settings → Skills & MCP**.
- **Sidebar Assistant Switcher**: Click the assistant name at the top of the sidebar to switch quickly between assistants.
- **Android Local Network Support**: Upgraded the Android app (now requiring Android 8.0 or later) and added Android 17 local network support—allow **Nearby devices** when connecting to a local network server, while public servers do not need this permission. Attachment downloads on local networks are also more reliable.
- **Clearer Tool Diagnostics**: Tool cards now present clearer outcomes and failure details, and warn you to double-check unconfirmed write actions before retrying.

### Fixes

- **Android Topic Long-Press Menu**: Fixed an issue where long-pressing a topic in the Android app failed to open its menu.
- **Math Formulas in Pages & Exports**: Wide math formulas now scroll or fit cleanly inside chat pages and exported image cards, and math symbols render properly in exported HTML files and image cards.
- **Shared Links Cleanup**: Removed the QR code action from **Shared links** and restored the border on the open button.
- **Editor Dialog Safe Areas**: MCP and skill editor dialogs now stay clear of device status and navigation bars.
- **MCP Tool Configuration**: Fixed custom header parameters not being applied properly for some saved MCP tools.

### Chore

- **Runtime, Security & Dependencies**: Updated local development and container builds to Node.js 24, strengthened baseline security defaults, and upgraded web and native dependencies.

## [1.2.2] - 2026-12-20

### Fixes

- **Memory Provider Compatibility**: Fixed an issue where some AI model providers rejected chat requests when assistant memory was enabled.
- **Fullscreen Previews & Dialog Safe Areas**: Fullscreen table and diagram previews and assistant dialogs now stay clear of device status and navigation bars, and pressing Back on mobile properly closes fullscreen previews.

## [1.2.1] - 2026-12-18

### Feats

- **Smarter Memory Learning**: Assistants now condense what you share into short, standalone memories in your own language, keeping unrelated facts separate and updating only the entry that changed. Lasting preferences can be picked up however and in whatever language you phrase them, while sensitive details and links, emails, or numbers that don't appear in your own message are still never saved. Chats with memory enabled also make more consistent use of prompt caching.
- **Memory Usage Indicator**: **Manage memories** now shows how much of the assistant's memory space is in use and prompts you to shorten or delete entries when it is full. Memories also take up less space, so each assistant can keep more of them.

### Fixes

- **System Theme Sync**: When following the system theme, the app now switches to the correct light or dark mode as soon as you return to it after the system appearance changed in the background.
- **Mobile Share Button**: The chat header's share button now shows only its icon on mobile to save space.

## [1.2.0] - 2026-12-17

### Highlights

- **Assistant Long-Term Memory**: Each assistant can now remember your stable preferences and long-term facts from everyday chat or on request, and look up your past conversations with it when relevant. Every memory change is shown inline and can be undone, edited, or forgotten from the sidebar.
- **Assistant Knowledge Bases**: Attach text documents to an assistant once and it can search them in any topic, citing the matching passage along with its page, slide, sheet, or heading.

### Feats

- **Per-Assistant Memory & Knowledge Toggles**: Turn memory and the knowledge base on or off per assistant from the composer's **Tools** menu.
- **Unified Reasoning & Tool Timeline**: Reasoning steps and tool calls now appear together in one lightweight, collapsible timeline, and search cards show the queries that were used.
- **Chat Text Size**: Choose from four chat text sizes in General settings, saved separately for each device.
- **Better Claude Prompt Caching**: Conversations with Claude models now make use of prompt caching, reducing cost and latency on longer chats.

### Fixes

- **Web Search Reliability**: Search now falls back correctly when a provider returns a malformed response or empty page content, and collapsed tool cards clearly show failures, quota limits, empty results, and partial page reads.
- **Generation Speed Accuracy**: Fixed inaccurate tokens-per-second figures for models that reason without showing their thinking.

### Chore

- **README & Screenshots Refresh**: Documented assistant memory and knowledge bases and refreshed screenshots.

## [1.1.4] - 2026-12-14

### Feats

- **Long-Conversation Performance**: Dramatically improved opening, scrolling, streaming, and typing responsiveness in long conversations by incrementally loading older messages on demand and optimizing list rendering.
- **Faster Full-Text Message Search**: Upgraded message search to a SQLite FTS5 full-text index with CJK support, making searches across large conversation histories much faster.
- **Per-Assistant Generation Settings**: Added optional **Temperature**, **Top P**, and **Context messages** settings in the assistant editor. Setting a context message limit restricts each reply to the latest `N` messages and pauses history summary compression while active (without discarding existing summaries).

### Fixes

- **Keyboard & Find-in-Page Scrolling**: Scrolling up with `PageUp`, arrow keys, `Home`, or find-in-page now stays where you scrolled instead of snapping back to the bottom or leaving extra blank space below a reply.
- **Android Per-Server Session Isolation**: Isolated sessions and storage per server origin on Android so multiple servers on the same host (different ports) no longer interfere with each other, and removing a server cleanly clears its local data. Existing Android sessions will need to sign in once after upgrading.
- **Composer Attachment Limit**: Disabled sending and displayed an inline warning when staged attachments exceed the current model's per-message limit (such as after switching to a model with a lower limit or restoring attachments from a failed send).

### Dev

- **Automatic Startup Migrations**: Removed the standalone `pnpm db:migrate` script; SQLite migrations now run automatically at startup.

## [1.1.3] - 2026-12-12

### Feats

- **Model Max Output Tokens & Shorthand Token Inputs**: Added a **Max output tokens** field to the model editor dialog (synced with **Reset from catalog**), and updated both **Context tokens** and **Max output tokens** to accept thousands separators and decimal `k`/`m` suffixes (such as `128,000`, `1 048 576`, `128k`, or `1.5M`, dropping `inputMode="numeric"` so mobile keyboards can enter suffixes).
- **Live Reasoning Timer & Thinking Shimmer**: Kept the shimmer sweep on active reasoning headers and added a live elapsed timer (`0.1s` precision) that persists phase start times across topic switches and remounts before switching to the server duration once reasoning ends.
- **Locale-Consistent `k` Usage Formatting**: Inline message usage counts (input/output tokens and TPS) now display exact values below `1,000` and one-decimal lowercase `k` from `1,000` upward (e.g. `12.3k`) across all locales instead of switching to locale compact units (`万` in `zh-CN` / uppercase `K` in English), while keeping exact grouped numbers in the detail card.
- **Expanded Theme Accents**: Carried `--primary` onto the composer **Stop** button (matching **Send**), the selected row in the model picker, the thinking shimmer highlight, and the **Quote** selection button hover surface.

### Fixes

- **PDF Decompression Bomb & Office Archive Hardening**: Patched `unpdf@1.9.1` (`patches/unpdf@1.9.1.patch`, bundled into the Docker deps stage) to debit every decoded stream byte against a 100 MiB process-global budget and serialized page-by-page PDF extraction with early termination at `MAX_EXTRACTED_CHARS`; Office/EPUB extraction now also rejects buffers lacking a valid ZIP signature so prepended bytes cannot bypass the zip-bomb check into `mammoth`.
- **S3 Direct-Upload Policy Hold**: In `S3_DIRECT_ACCESS` mode, deleting a file or rejecting it at completion while its presigned POST policy is still live now marks the row `cancelled` instead of removing it immediately, keeping its bytes counted toward quota until the orphan sweep cleans up both object and row after the hold window.
- **Docker Default Attachment Storage**: Set `FILE_STORAGE_DIR=/data/files` in `Dockerfile` so standalone `docker run` deployments without Compose store attachments on the persistent data volume instead of the ephemeral container layer.
- **Reverse-Proxy `CLIENT_IP_HEADER` Rate Limiting & Unused Title Endpoint Removal**: Applied Better Auth `CLIENT_IP_HEADER` rate-limit keying whenever the header is configured, and removed the unused `POST /api/topics/[id]/title` endpoint.
- **Multi-Step Tool Order, Catalog Caching & Translation Output Cap**: Saved assistant messages now preserve `step-start` boundaries so multi-step tool answers replay in chronological order (`assistant` → `tool` → `assistant`); `models.dev` catalog fetches deduplicate in-flight requests, cache failures for 15 minutes, and load once per hydration batch so an unreachable catalog no longer stalls every model resolution by 20 s; and message translation now applies the model's `maxOutputTokens` limit.
- **Concurrent Search Citation Ordering & Badges**: Ordered citation numbering across concurrent `searchWeb` and `fetchPage` calls by invocation order while still running requests in parallel (releasing slots cleanly on failed/aborted calls), sorted collected citation sources by number, and displayed assigned citation numbers directly on search result badges.
- **Chat Cache Reseed, Duplicate Reconnects & Long-Message Scroll**: Returning to a topic whose regeneration finished while away now completes reseeding once the in-flight history fetch settles instead of showing a blank or stale version until a second visit; active sends no longer open a duplicate SDK reconnect stream before `data-topic` arrives, and reconnect replays omit `data-topic` so resuming does not leave an extra empty assistant row; and `MessageList` now syncs its tracked container height when sizing the send reserve so composer shrink does not push a long sent message's top above the viewport.
- **Temporary Chat Active-Turn Purge Guard**: Excluded temporary topics with a running generation from the 24-hour idle purge so long turns started near the cutoff are not aborted and deleted mid-answer.
- **Tablet/Landscape Safe Area & Serialized Model Preference Saves**: Preserved the top safe-area inset at `md` and wider viewports in `AppShell` so landscape phones and tablets no longer tuck headers under edge-to-edge status bars, and kept model preference pickers disabled while a save is in flight so overlapping failed saves cannot roll back onto an unsaved choice.
- **Code-Point-Safe ZIP Names & Native Title Limits**: Truncated ZIP export entry names by Unicode code point while preserving extensions so long emoji filenames do not split surrogate pairs and fail the export, and truncated notification and share-link titles to native host limits (200 and 500 UTF-16 units) so the native shells do not drop them.
- **Desktop Multi-User Temp Dirs & Failed-Update Local Recovery**: Moved Desktop download and share temp directories from the shared system `tmpdir` into per-user `userData` (`downloads` and `share`) so other accounts on multi-user Linux machines cannot own the directory or block startup, and reconnected local mode through the shell if an auto-update install fails after stopping the local server.

### Dev

- **Atomic Release Pipeline & Test Isolation**: Consolidated the tag-vs-`package.json` version check into `quality-gate`, made multi-arch Docker manifest publishing (`build-and-push`) wait for the Desktop and Android builds so the image and GitHub Release publish together or not at all (keeping Docker digest artifacts for 7 days for retries), and cleared `S3_DIRECT_ACCESS` in `vitest.integration.env.ts` so integration tests do not inherit a local `.env` setting.

### Chore

- **README & Screenshots Refresh**: Updated `README.md` and `README.zh-CN.md` with chat sharing/export, mid-generation editing, and 8 theme presets, and refreshed UI screenshots.

## [1.1.2] - 2026-12-08

### Feats

- **Distinct Theme Presets & Teal Preset**: Added the **Teal** color theme (light and dark), raised hue chroma across large surfaces (`--sidebar`, `--background`, `--sidebar-accent`, `--sidebar-border`, and a new `--bubble` token for user message bubbles) so presets stand clearly apart, retuned `graphite`, `forest`, `rose`, and `violet` primaries, and tinted Markdown blockquote borders with `--primary`.
- **Theme-Tinted Chrome Icons & Unified Toggle States**: Added derived `text-icon` tinting (`color-mix` of `--primary` and `--foreground`) for persistent sidebar, chat header, composer utility, and **Scroll to latest** icons (the scroll button also adopts the `--bubble` fill); unified active toggle styling (primary border, soft primary wash, and primary icon) across composer web search, explicit reasoning effort, and **Temporary** chat; filled favorited topic stars with `--primary`; and aligned header action hover states with `--sidebar-accent`.
- **Themed Mobile Header Band & Status Bar Sync**: Below `md`, `InsetHeader` now sits on `--sidebar` and `--sidebar-border` (with `AppShell` rendering the top safe-area inset as a `--sidebar` border so the band extends seamlessly under edge-to-edge status bars), and `<meta name="theme-color">` now mirrors `--sidebar` instead of `body` background so PWA status bars and native shell window chrome match the top band across all modes and presets.

### Fixes

- **Brand Mark Light-Surface Contrast**: Rendered `PikaMark` with the app icon's `#35564A` rounded-square field (removing the outer wrapper box in **Settings → About**) so its cream fur remains legible on light surfaces.
- **Inset Header Action Spacing**: Tightened the horizontal gap between `InsetHeader` action controls (`gap-2` to `gap-1`).

## [1.1.1] - 2026-12-07

### Fixes

- **Off-Main-Thread Image Card PNG Encoding**: Switched share image card capture from `domToBlob` (whose main-thread PNG `toBlob` waits for idle periods and stalled 4–13 s in Android WebView) to `domToCanvas` plus a dedicated Web Worker (`encode-png.worker.ts`) that encodes the transferred `ImageBitmap` via `OffscreenCanvas.convertToBlob` immediately off the main thread; the non-async worker handler routes encoding failures through `reportError` to `worker.onerror` so failed exports do not hang.

## [1.1.0] - 2026-12-06

### Highlights

- **Chat Sharing & Export**: Select messages in the chat view (header or per-message entry) to export them as Markdown (copy or `.md` download), a self-contained `.html` page, a ZIP (Markdown with relative `files/` links plus the shared files, and an importable `conversation.json`), or a 480 px image card in the current theme, or to publish an immutable public snapshot link at `/s/[id]` (read-only, `noindex`, `no-referrer`; 7-day / 30-day / never expiry, guests forced to 7 days). Reasoning, fetched page bodies, timestamps, usage, and errors are always excluded, and user attachments are included only behind a default-off switch. Links can be limited to signed-in users of the instance, get a QR code, and are managed (copied, opened, revoked, visibility-switched) in **Settings → Shared links**; shared files stay held through message/topic deletes and the orphan sweep.
- **Keep Composing While a Reply Generates**: Text, attachments (paperclip, drop, paste), the quote card, and the model / search / reasoning / image-param pickers stay usable during a turn (only sending waits; **Stop** stays available), a model picked mid-turn is saved as the assistant default while the running turn keeps its own model, and you can now delete messages and switch versions while a reply streams.

### Feats

- **Conversation Import & Share Fork**: Added `POST /api/assistants/[id]/topics/import` to import an exported ZIP (unzipped in the browser) into a new topic, and `POST /api/shares/[id]/fork` to copy a viewable share into your own assistant, both through one all-or-nothing write path (files copied under the actor, quota checked once, objects cleaned up on failure); omitted attachments are now stored as a part and replayed to the model as a note.
- **System Share Sheet & Direct Save (Android & macOS)**: Links and generated files go through the OS share sheet (Web Share in browsers, `pikaNative.shareLink` / `shareFile` / `saveFile` in the shells). Android saves straight to MediaStore on Android 10+ (images to `Pictures/Pika Chat`, other files to `Download/Pika Chat`, no permission needed) and uses the system picker on Android 7–9; macOS desktop opens the native ShareMenu through origin-checked IPC. Desktop local mode hides link sharing.
- **Mid-Generation Message Actions**: Version selection no longer waits for the topic to go idle (a finished version of the group being generated stays unselected), and deletion is refused only for the version being generated or before the turn has sent its context (new `409` keys `generation.messageGenerating` / `generation.contextPending`).
- **Admin User List Paging & Guest Toggle**: The user list pages 50 at a time, newest first, and in demo mode hides guests behind a **Show guests** toggle.

### Fixes

- **Inline SVG Script Execution Closed**: Only the exact image, audio, video, and PDF types recognized by classification are served inline; everything else (including a client-declared `image/svg+xml` stored under a `.txt` name) is served as an attachment on both the relay and presigned-GET paths, so a public share link can no longer run script on the app origin.
- **Role-Hierarchy Bypass via Non-String `userId`**: The Better Auth hook now rejects any present non-string `userId` (e.g. `["<id>"]`) with `FORBIDDEN`, closing a path where an admin could reset the Super Admin's password, ban them, or promote themselves.
- **Upload & Extraction Hardening**: Streaming-inflates office/EPUB archives and fails extraction past 100 MiB (corrupt archives are reported as failed instead of thrown) to stop zip bombs; `POST /api/files` refuses a missing `Content-Length` or an oversized body before reading it; and direct S3 uploads now check size, storage quota, and guest upload units at presign and reserve the declared size through `files.upload_state` (`pending` / `cancelled` / `complete`), with idempotent completion, cancelling on client failure, and a sweep for abandoned reservations.
- **Share Link Revocation Window**: Share files now sign for 5 minutes with a 60 s redirect cache (own files keep 1 h), so a revoked share stops downloading quickly under S3 direct access; ZIP export file links now encode `#` and parentheses correctly.
- **Demo Guest Quota Gaps**: Guest translation (cache miss) and manual compression now consume the daily model quota and global ceiling, conversation import is member-only, forking a share consumes one upload unit (refunded on failure), and anonymous sign-in is refused until setup has run so a guest can no longer lock the operator out of `/setup`; the hourly guest purge now runs batches to completion and skips repeatedly failing deletions.
- **Generation Lifecycle Robustness**: A guest retrying the same request ID on a new topic is admitted instead of hitting `demo.busy` (a reused client message ID maps to `409 message.idConflict`), a DB error after the queued-to-running claim closes the turn as failed instead of leaving the topic busy, deleting a user stops their live turns, and failed or stopped image batches are no longer cleaned up twice.
- **AI Tool Errors, Placeholder IDs & Reasoning Effort**: Invalid tool input or a throwing tool no longer fails the whole turn when the model still answers, a regenerated answer no longer renders over an older one after deleting a lone user message, and reasoning effort is validated before admission (so a bad value no longer spends guest quota) and mapped natively for Claude and Gemini.
- **Stop & Regeneration State**: Stopping before the topic ID arrives now stops the server turn instead of leaving an orphan topic or re-attached answer, regeneration state is scoped to its own topic (a fresh draft's composer is no longer locked), concurrent regenerations are counted so a failed POST cannot release a running one, a failed reconnect marks the live answer rather than the tail answer, and a resuming entry is no longer evicted under a live stream.
- **Chat View Sync**: A regenerated answer shows on the first return to its topic, a mid-stream history resync cancels an in-flight fetch so deleted messages do not reappear, and quote / **Edit this image** entries are hidden while a new topic's first send is in flight so they no longer resurface in the next draft.
- **Non-ASCII Global Search**: Global search folds case through a deterministic `casefold()` SQL function, so queries such as `é` or Cyrillic words match their case variants.
- **Malformed Request Bodies**: Non-JSON bodies and non-multipart uploads/imports now return `400` instead of `500`.
- **Settings & Input Details**: One shared theme-preference store serializes writes (latest wins, reverts only to the last confirmed value), reordering search providers uses the PATCH response instead of a stale order, context-token fields accept only positive integers (`128k` no longer saves as `128`), the search-provider dialog starts fresh on every open, a stale unchanged model preference no longer blocks saving, TOTP codes with inner spaces (`123 456`) are accepted, the sidebar shows translated role labels, and IME confirmation (`Escape` in the message editor, Safari `Enter` with keyCode 229) no longer closes the editor or sends the message.
- **Native Shell Resilience**: Android no longer crashes on old system WebViews (theme listener and appearance script need the same features as connect), desktop local mode starts on Linux without a keyring (plain-text `secrets.bin` fallback), global hotkeys accept only the modifier combinations the recorder produces, cross-origin server redirects are blocked like navigations, and the desktop back state is cleared only on a committed navigation.

### Dev

- **Release Workflow Safety**: A manual dispatch on a branch never tags `latest` or creates a GitHub Release (the manifest job requires a version tag); branch dispatches still build every artifact for testing.
- **Hook Test Collection**: Vitest now collects `.tsx` hook tests under `src/hooks`.

## [1.0.1] - 2026-11-29

### Feats

- **Chat-Turn Image Output (`text` + `image` Models)**: Text-and-image models on the chat path now request image output (`responseModalities: ["TEXT", "IMAGE"]` for Google and `modalities: ["image", "text"]` for OpenAI-compatible/OpenRouter endpoints via streaming `choices[].delta.images`) without affecting text-only models or auxiliary calls (titles, compression, and translation). Emitted images are validated and stored as regular `/api/files/<id>` attachments (subject to storage quotas, while discarding `reasoning-file` chunks) so they survive reloads, checkpoints, stops, and work with **Edit this image**; replies render images interleaved in part order with text, reasoning, and tool blocks while keeping **Copy** and **Translate** whenever text is present, and abort the upstream request cleanly with a failed status if storing an image fails.
- **Admin Hard User Deletion & Super-Admin Self-Quota**: Added permanent user deletion (`DELETE /api/admin/users/[userId]`) in **Settings → Users** with role-hierarchy checks and a typed-username confirmation dialog; attachment objects and provider file references are removed before deleting the user row (keeping the account for retry if any file deletion fails). Super Admins can now also configure a **Storage quota** override for their own account.
- **Model Output Modality Controls**: Added **Output modalities** (`text` / `image`) toggle chips to the model editor dialog (synced with **Reset from catalog**) and an image-output capability icon in Settings model lists.

### Fixes

- **Image-Only Model Routing & Family Matching**: Switched the dedicated image-generation bypass from matching any `image` output to image-only models (`image` without `text`), keeping `text` + `image` models such as `openrouter/auto` on the chat path with automatic topic titling enabled; normalized known image-only families (`gpt-image`, `dall-e`, `nano-banana` / `nanobanana`, `gemini-*-image`, `seedream`, `qwen-image`, `wan2.*` / `wanx`) to `["image"]` during catalog fill, startup backfill, and PostgreSQL import, and fixed `nano-banana`, `nano-banana-pro`, `nano-banana-2`, and `gpt-image-2-5` capability matching.
- **Image Generation Hardening & Download Validation**: Validated downloaded image URLs via magic-byte sniffing (`PNG`, `JPEG`, `WebP`, `GIF`) and a 50 MiB cap before storage, added pre-flight empty-prompt and exhausted-quota (`413`) checks prior to database writes, passed quoted passage text into image prompts, handled Gemini text-only answers, blocked-prompt reasons, and partial multi-image (`n > 1`) successes, and raised the image generation timeout from 120s to 290s.
- **Unguarded Admin Endpoints Closed**: Disabled 7 unused Better Auth admin routes (`/admin/remove-user`, `/admin/impersonate-user`, `/admin/stop-impersonating`, `/admin/list-user-sessions`, `/admin/revoke-user-session`, `/admin/revoke-user-sessions`, and `/admin/update-user`) prior to session reads (returning `404`), closing role-hierarchy bypasses.
- **Clean Draft on "New Topic" Mid-Send**: Opening a fresh draft (clicking **New topic**, navigating Home, or switching assistants) before an in-flight draft send receives its topic ID (`data-topic`) now detaches that send under its own pool key so the new draft starts clean and unlocked while the previous send finishes in the background; failed sends restore staged attachments to the draft only when the server has not yet accepted the turn.
- **Soft Keyboard & Container Resize Scroll Follow**: `MessageList` now observes scroll-container height changes alongside content growth so pinned views stay anchored at the bottom when a mobile soft keyboard opens or the composer expands, while leaving history-reading scroll positions untouched and preventing keyboard-close clamp scrolls from draining the send reserve.
- **Light Theme Sidebar Accent Contrast**: Slightly darkened `--sidebar-accent` (`oklch(0.95 0 0)`) in the default light theme to improve contrast on active and hovered sidebar items.

## [1.0.0] - 2026-11-25

### Highlights

- **Cross-Platform Desktop App (Windows, macOS & Linux)**: Native Electron client supporting both zero-config standalone local mode ("This computer") and multi-server remote connections with isolated sessions. Includes a theme-synced frameless titlebar (`hiddenInset` on macOS) and inset sidebar, custom themed server switcher popover, system tray, global show/hide hotkey, OS reply notifications, in-app updates (Windows/Linux; release prompt on macOS), interactive Windows NSIS installer and portable `.zip`, plus Linux `.AppImage`, `.deb`, and `.rpm` packages.
- **Android App (APK)**: Native Capacitor 8 client for connecting to deployed Pika Chat servers, featuring origin-scoped native bridge security, live theme-colored system bars and server switcher dialog, keyboard-aware layout, predictive back navigation, attachment upload/download, and a `shortService` foreground keep-alive so reply notifications arrive reliably when backgrounded during streaming.
- **Single Embedded SQLite Database (`better-sqlite3`) & Automatic PostgreSQL Import**: Replaced PostgreSQL (Docker) and PGlite with embedded SQLite configured via `DATABASE_PATH` (defaulting to `/data/files/pika-chat.db` in Docker and `<userData>/local/pika-chat.db` on Desktop), eliminating the separate database container. Existing `v0.4.0`–`v0.4.2` PostgreSQL instances automatically import into SQLite in a verified read-only snapshot on first boot when keeping their previous Compose configuration.
- **Temporary Chat**: Start ephemeral conversations from the chat header (**Temporary**) with full multi-turn replies, stop/resume, versions, attachments, and context compression while staying URL-less and excluded from sidebar history, favorites, topic counts, search, and auto-titling—automatically deleted on navigation, reset, page unload, sign-out, native exit/server close, or after 24 hours idle.
- **Message Text Quoting & Jump-to-Source**: Select text in any user or assistant message body to attach a removable **Quote** card to the composer (passed to the model as `<quote>` context while keeping your message intact), and click any quote card to center and flash-highlight the exact source passage.
- **Paginated Sidebar Topics & Persistent Composer Drafts**: Assistant topic lists now load favorites in full and regular topics in 20-item infinite-scroll pages with compact relative timestamps, hover-overlay actions, and touch long-press menus; unsent composer text is saved per topic and assistant draft in `localStorage` (showing a **Draft** indicator) and expires after 14 days, auth resets, or server switches.
- **Native-Like App Navigation & Installable PWA**: Added logical stack navigation with overlay-first Back dismissal across Web, Desktop (mouse/trackpad/keyboard Back and lossless return-to-server switching), and Android (dual-WebView shell), paired with an installable Web App Manifest, safe-area support, dynamic `theme-color` tracking, touch pinch-zoom and double-tap image preview, and mobile Enter-to-newline input ergonomics.

### Feats

- **Desktop Storage Manager, Preferences & Diagnostics**: Added desktop controls in **Settings → General** (close-to-tray vs. quit on Windows/Linux, global shortcut recorder, and reply notification toggle), a 4-category client **Storage** manager with safe cache and log cleanup (preserving login sessions and local SQLite data), and a 5-click version trigger for on-demand `developerMode` diagnostics (detached DevTools and desktop logs).
- **Pre-First-Paint Shell Theme Sync & Unified Update Entry**: Extracted shared CSS color tokens (`theme-tokens.css`) so `shell-ui` mirrors the last connected server's light/dark mode and preset before first paint, disabled automatic update checks at launch, and consolidated manual **Check for updates** into a unified `shell-ui` footer (also available in **Settings → About** on desktop).
- **Settings → About & Client Version**: Added `/settings/about` displaying version info, Local/Demo mode badges, one-click **Copy version**, project links, and MIT License details, alongside `window.pikaNative.appVersion` reporting for connected Desktop and Android clients.
- **Batch Upstream Model Sync**: Upgraded provider model discovery ("Fetch from upstream") into a two-tab comparison dialog (**Available** and **Not returned**) with **Keep all** / **Uncheck all** batch controls, empty-upstream warnings, and atomic server sync.
- **Mobile Typography & Header Quick Action**: Increased mobile Markdown prose sizing (`16px`) and touch-friendly list spacing across sidebars, menus, and sheets, and added a mobile-only **New topic** icon button in the chat header on regular existing topics.
- **Consistent Dialogs & Confirmations**: Standardized external link prompts (including search result links), admin password resets, search provider deletions, manual context compression confirmations, and `shell-ui` server removal onto themed `Dialog` / `AlertDialog` flows.
- **Server Health Version Check**: Extended `GET /api/health` to report the server version for native client compatibility checks.

### Fixes

- **Chat Reconnect & Native Reply Notifications**: Allowed discovery refreshes to retry failed reconnects after clearing transcript errors, and ensured native reply notifications fire on regenerations and user message edits (staying silent on manual aborts and broken streams) while checking cached topic metadata first.
- **Windows Minimize/Restore Rendering & Crash Recovery**: Prevented white screens after minimizing/restoring from the Windows taskbar, added renderer and GPU crash auto-recovery, and added rotated `desktop.log` logging with append-mode `local/server.log` truncation.
- **Desktop & Linux Packaging**: Added multi-size PNG icons (`16x16`–`512x512`) so Linux `.rpm`, `.deb`, and `.AppImage` packages install standard `hicolor` icon sizes, and fixed Windows standalone symlink unwrapping and retry handling.
- **Mobile Composer Toolbar**: Kept the composer bottom toolbar on a single horizontally scrollable row on mobile, moved the expand toggle to the textarea corner, and hid **Chat map** and **Compress context** buttons on empty topics.
- **Overlays, Sidebar & Search UI**: Fixed `DropdownMenuContent` portal z-index stacking and nested dialog backdrops (`forceRender`), fixed touch long-press topic menu title clamping, aligned collapsed sidebar icons across chat and settings, unified tooltip styling and hover highlights, synced `SearchDialog` hover/keyboard selection with an inline clear button, prevented `FilesList` checkbox layout jumps, and avoided RSC redirect errors on `/settings`.
- **Update SemVer Comparison**: Fixed SemVer pre-release comparison in Android and macOS update checks.

### Dev

- **SQLite Test Suite & Simplified CI**: Switched Vitest integration tests to per-worker `:memory:` SQLite, removed PostgreSQL/PGlite CI services and Dockerfile C++ build tools, and split multi-arch Docker release builds onto native `amd64` and `arm64` runners merged via `imagetools`.
- **Native Workspace & Release Pipeline**: Added the isolated `native/` pnpm workspace (`@pika/shell-ui`, `pika-chat-desktop`, `@pika/mobile`) with unit and type checks, automated multi-OS Electron builds (plus a manual `desktop-smoke` workflow) and signed Android APK builds, and kept prerelease tags off Docker `latest`.
- **API & TypeScript Cleanup**: Replaced deprecated framework and schema APIs and resolved TypeScript warnings across the codebase.

### Chore

- **Compose File Consolidation**: Renamed `docker-compose.standalone.yml` to `docker-compose.yml` and `docker-compose.full.yml` to `docker-compose.rustfs.yml` (removing the PostgreSQL service and `docker-compose.dev.yml`).
- **Brand Standardization & Documentation**: Standardized the product spelling to **Pika Chat** across localizations, icons, and auth settings, and updated `README.md` / `README.zh-CN.md` with SQLite migration, Desktop, and Android documentation.
- **Dependency Upgrades**: Updated root and native workspace dependencies (including Next.js 16.4, React 19.3, Better Auth 1.7.28, Electron 45.5, AI SDK, Streamdown, and Vitest 5).

## [0.4.2] - 2026-11-16

### Fixes

- **Markdown Controls & External Link Dialog**: Localized Streamdown's code block, table, image, and Mermaid controls, and routed message-body link prompts through the app's animated, localized `ExternalLinkDialog`.
- **Dialog Footers & Action Buttons**: Flattened `AlertDialogFooter` to match standard dialogs and moved inline form submit buttons (user creation, provider setup, and search provider keys) into `DialogFooter` at a consistent size.
- **Drag-Selected Message Copy**: Drag-selecting past the end of a message no longer appends trailing blank lines when copying.

## [0.4.1] - 2026-11-16

### Fixes

- **Topic Titles**: New topics are now named in parallel with the first reply, and the sidebar picks up the generated title as soon as it is ready instead of showing the default title until you navigate away.
- **Title & Translation Prompts**: Title generation and message translation no longer answer the message itself on models that weaken or ignore system prompts. Reasoning models get a larger output budget and longer timeout for titles, so they stop falling back to the truncated message.

### Chore

- **Shared Provider Labels**: Shared provider groups in the model picker are now labeled "(shared)" without the sharer's name.

## [0.4.0] - 2026-11-15

### Highlights

- **Server-Managed Generation**: Once the server accepts a send, regenerate, or edit, the reply no longer depends on the browser staying open. Switching topics, refreshing, closing the tab, or signing out keeps the generation running on the server; coming back resumes the same reply with its live status and Stop button instead of calling the model again. Explicit Stop or deleting the topic/assistant still cancels it.
- **Per-Message Token Stats**: Each assistant reply now shows input/output tokens and output speed; hover or tap for cache-hit tokens, hit rate, time to first token, and total duration.

### Feats

- **Background Generation & Recovery**:
  - Text and image turns run as server-side tasks that survive client disconnects; closing the tab no longer severs the upstream provider (this replaces the 0.3.3 disconnect-on-cancel behavior).
  - Returning to a topic shows the final result if finished, or restores accumulated text, reasoning, tool state, citations, and live streaming if still running. Topic titles are generated even with no browser attached.
  - Duplicate submits and reconnects never re-run the same generation; a lost submit acknowledgement can be recovered by request ID. One active turn per topic is enforced server-side, while different topics generate in parallel.
  - Partial output is checkpointed periodically. After a server restart, running tasks are marked interrupted with their saved content (never silently re-run), stopping tasks finish as stopped, and queued tasks continue.
  - Subscribe, query, and stop all verify account ownership; signing out ends client subscriptions and clears account-local state, and signing back in resumes the task.
  - No new deployment components: works on the existing Node + PostgreSQL setup with no extra configuration.
- **Message Usage Stats**:
  - Usage is captured per model call, so TPS excludes TTFT and client-side tool execution; mobile shows TPS only in the inline row.
  - OpenAI-compatible cache hits are read from raw usage (`cached_tokens`, `prompt_cache_hit_tokens`); providers that don't report cache hide the cache rows instead of showing 0.

### Fixes

- **Model Vendor Icons**: Models hosted by another lab's catalog provider (e.g. Claude on Azure or Vertex, DeepSeek on Alibaba) now get their own vendor icon instead of the host's; existing catalog rows are backfilled.
- **Reconnect Loop**: The chat no longer keeps retrying reconnects the server has refused.

### Dev

- Upgraded `ai` to 7.0.170 and `@ai-sdk/react` to 4.0.174 for mid-stream resume support.
- Pruned redundant generation tests and added a shared integration harness.

## [0.3.3] - 2026-10-21

### Highlights

- **Replies Keep Streaming While You Browse Away**: Switching topics mid-reply no longer shows an empty view that suddenly fills in later — the stream keeps running in the background, and returning to the topic resubscribes to the still-accumulating reply with its live streaming indicator. Topics streaming in the background are marked with a spinner in the sidebar.

### Feats

- **Background Stream Resume**:
  - A session-level chat pool keeps one live connection per topic: navigating away no longer abandons the in-flight reply, and navigating back shows the accumulated text and live status instantly instead of waiting for a history refetch.
  - Streams that finish in the background are persisted and pre-fetched, so the finished turn is already there on your next visit — no flash of a stale or empty conversation.
  - The sidebar shows a spinning indicator on any topic with an active background stream (send or regenerate).
- **Provider Disconnect on Client Cancel**: Refreshing the page or closing the tab now immediately severs the upstream provider connection instead of letting the server finish (and bill) a stream nobody can read. Partial replies are still persisted before disconnect, exactly as before.
- **Streaming Render Performance**: High-frequency stream chunks are coalesced into ~20fps updates and message rows are memoized, so chatty providers can no longer force a full message-list re-render (and markdown re-parse) per chunk.

## [0.3.2] - 2026-10-20

### Highlights

- **Edit User Messages In Place & Regenerate**: Sent user messages can now be edited directly in the message list — text and attachments included. Sending the edit creates a new switchable version of the user message and automatically regenerates the assistant reply below it as another switchable version.

### Feats

- **User Message Editing**:
  - User messages gain a pencil icon action and an "Edit" dropdown menu item (tap-reveal path on mobile, no hover dependency); assistant messages are unaffected.
  - In-place editor prefills the current version's text, shows the current version's attachment chips (removable, with new uploads reusing the composer's upload/validation/quota pipeline), and offers Cancel/Send; Cancel exits with zero server writes.
  - Sending an edit never mutates the original: the edited content is written as a **new version in the same version group** (transactional `is_selected` switch), and the version switcher now appears on user messages too.
  - The edit then auto-triggers a regeneration using the composer's **currently selected** model/assistant/search mode/reasoning effort (identical to the regenerate button); the new assistant reply joins the existing reply's version group (or opens a new slot), with immediate thinking-shimmer feedback. Later messages are never truncated.
  - Server side: the existing regenerate endpoint accepts an optional `edit` payload; edited attachments pass `resolveOwnedFileParts` ownership validation before the new version is persisted, so failed streams keep the user edit and record a failed assistant version (same semantics as regenerate).
  - Compressed-region messages cannot be edited, and editing is disabled while any stream is in flight; content-free sends (no text and no attachments) are blocked exactly like the composer.
- **Per-Route Document Titles**: Settings, auth, and assistant pages now set distinct browser tab titles via route metadata, and the chat view keeps the tab title in sync with the active topic title.

### Fixes

- **Message Group Position Stability**: Group display order is now anchored by a new immutable `group_created_at` column instead of a version's own `created_at` — deleting a group's earliest version no longer shifts the group in the list, and regenerating an emptied slot lands back at its original position instead of jumping to the topic's end.
- **Group Row Remount on Version Delete**: Deleting a non-final version no longer unmounts and remounts the message group row, preserving active UI state.
- **Scrollbar Drag vs. Scroll Follow**: Pressing the scrollbar (drag or track click) now releases the streaming scroll-follow pin, so the view is no longer yanked back to the bottom mid-drag by async content growth.

## [0.3.1] - 2026-10-11

### Fixes

- **Environment Variable Tolerance**: Optional env vars (`S3_BUCKET`, `S3_ENDPOINT`, `FILE_STORAGE_DIR`, `FILE_UPLOAD_MAX_MB`, etc.) now treat an empty assignment (`VAR=`) as unset instead of crashing boot-time validation, and `S3_DIRECT_ACCESS` accepts `0`/`false` as explicit off alongside unset. Misspelled values still fail fast at startup.

## [0.3.0] - 2026-10-07

### Highlights

- **In-Chat Image Generation & Editing**: Select an image-output model and generate images directly in chat — OpenAI-compatible `/images/generations` & `/images/edits`, Gemini native `generateContent`, and Seedream multi-reference fusion are all adapted. Attach reference images for img2img editing via the one-tap "Edit this image" shortcut.
- **Global Search Command Palette**: Press `Ctrl+K` / `Cmd+K` anywhere to search topic titles and full message text in a centered modal with full keyboard navigation, highlighted matches, scroll-to-message deep links, and in-topic next/previous hit navigation.
- **User-Level Default Models**: New `/settings/models` page pins dedicated default models for chat, title generation, context compression, and translation, with silent fallback when a preferred model becomes unavailable.

### Feats

- **In-Chat Image Generation**:
  - Models whose `outputModalities` include `image` (catalog-populated or manually overridden) are treated as image models and carry a recognizable badge in model pickers.
  - Dedicated non-streaming generation bypass: `openai-compatible` → `POST /images/generations`; `google` → `generateContent` with `responseModalities`; `claude` is rejected with an explicit error.
  - Static per-family capability table drives size/resolution tiers, image count, and quality options; vendor 400 errors are surfaced verbatim to the user.
  - Generated images persist as regular file attachments (reusing storage, quota, and ownership pipelines) and render inline as assistant message file parts.
  - Supports regenerate (new version via the version-group mechanism) and mid-generation abort with stopped-state marking.
  - Generated images are named with the model and timestamp; copy and translate actions are hidden on generated-image messages.
- **Image Editing (img2img)**:
  - Attach reference images in image mode, or use the "Edit this image" shortcut on generated-image thumbnails and in the preview dialog to load the image as a referenced attachment without re-uploading.
  - Adapters: Gemini prepends `inlineData` parts; OpenAI-compatible routes by family capability to multipart `/images/edits` or the Seedream-style `image` parameter on `/images/generations`.
  - Server-side graded validation runs before topic creation: `image.attachmentUnsupported`, `image.tooManyReferences`, and `image.referenceNotImage`.
- **In-Page Image Preview**: Shared preview dialog with zoom, pan, and previous/next navigation across message images.
- **User-Level Default Model Preferences**:
  - New `/settings/models` settings page with four slots — chat, title, compression, translation — backed by `users.model_preferences` (JSONB) and `GET/PATCH /api/account/model-preferences` with availability validation on save.
  - Chat model resolution chain: topic's last-message model → assistant default → user chat default; preferred models that are deleted or disabled silently fall back to existing behavior.
  - Title generation, translation, and both manual and automatic compression honor their respective preference slots.
- **Global Search**:
  - Sidebar full-text search over topic titles and message text (Postgres `ILIKE` over extracted text parts, selected versions only, ownership-scoped, match-window snippets).
  - Command palette modal via `Ctrl+K` / `Cmd+K` or the sidebar search entry: grouped results, ↑/↓ + Enter keyboard navigation, and `<mark>` match highlighting themed by the active preset's `--primary`.
  - Message-hit deep links (`?m=<groupId>`) scroll to and flash-highlight the target message before stripping the parameter; a floating `k / n` control navigates between same-topic hits without reopening the palette.
- **Attachment Thumbnails**: Server-generated thumbnails for image rows in the file management list.

### Fixes

- **Message Ordering Under Clock Skew**: Unified all `chat_messages.created_at` timestamps onto the Node application clock (`appendUserMessage` now accepts an explicit `createdAt` captured early in the request), eliminating inverted user/assistant ordering when the Postgres container clock drifts from the app clock.

### Dev

- **Database Migration**: Committed migration `0023_petite_liz_osborn.sql` (`users.model_preferences`).

### Chore

- Refreshed README feature descriptions and added UI screenshots.

## [0.2.0] - 2026-09-17

### Highlights

- **Context History Compression**: Automatically compress long chat dialogues into rolling summaries when exceeding 80% of the model context budget, with manual compression in Composer, collapsible summary views, and compressed-zone safety locks.
- **On-Demand Message Translation**: One-shot AI translation for any question or answer into 8 target languages with per-version persistent JSONB caching, native language labels, and preserved citation source mapping.
- **Curated Theme Presets & Preference Persistence**: 6 new theme presets (Paper, Graphite, Ocean, Forest, Rose, Violet) with light and dark palettes, SSR `<html data-theme>` injection to eliminate hydration flash, and database-backed persistence in user account preferences.
- **Provider Enable/Disable & Model Search**: Instant toggle to enable or disable provider configurations across the instance, along with real-time substring search and selection locks in the model discovery dialog.
- **Compact URL Identifiers**: Replaced 36-character UUIDv7 strings with compact `agt_` / `tpc_` Base62 IDs for cleaner address bar navigation while preserving backward compatibility.

### Feats

- **Chat History Compression**:
  - Auto-triggering: Automatically summarizes early selected-version history and injects it into system instructions when estimated tokens exceed 80% of the model's context window.
  - Manual trigger: Added a "Compress context" icon button (`ListCollapseIcon`) in the Composer with in-flight shimmering progress status in the message list.
  - Collapsible summary marker: Rendered an interactive boundary divider in the message list that smoothly expands to reveal the persisted Markdown summary body (collapsed by default).
  - Version-group boundary tracking: Anchored compression boundaries to version groups (`summary_up_to_group_id`), ensuring branch version switching never duplicates history or drops the marker.
  - Compressed region safety lock: Protected summarized turns by hiding delete and regenerate actions, backed by server-side 409 Conflict (`message.compressedLocked`) enforcement.
  - Regenerate alignment: Reuses the persisted summary on non-tail message regenerations without triggering redundant summarization calls.
- **On-Demand Message Translation**:
  - 8 target languages: Native support for Simplified Chinese, English, Japanese, Korean, French, German, Spanish, and Russian.
  - Per-version persistent caching: Stored translations in `chat_messages.translations` (JSONB, per-language key merge) for instant reload and zero redundant model calls.
  - Collapsible translation cards: Rendered collapsible translation blocks beneath messages, forwarding citation source maps so `[n]` references resolve to interactive source chips.
  - Responsive state feedback: Added thinking-shimmer placeholder feedback while translation is in flight.
- **Preset Themes & Appearance Persistence**:
  - Added 6 curated preset themes with dedicated light/dark CSS token blocks (`data-theme`).
  - Polished default neutral theme with enhanced border warmth and smoothed dark surface gradients.
  - Persisted user theme mode and preset in `users.theme_mode` and `users.theme_preset`, server-rendered on each request.
  - Added visual swatch-card preset picker to `/settings/general` and updated sidebar quick toggle.
  - Enforced full token coverage via `scripts/check-theme-tokens.mjs` (`pnpm check:themes`).
- **Provider & Model Governance**:
  - Added `provider_configs.enabled` toggle; disabled providers are automatically hidden from model pickers and blocked at service authorization boundaries.
  - Added instant substring filtering and selection locking for already-configured models in `DiscoverModelsDialog`.
- **Prefixed Short IDs**:
  - Minted assistants as `agt_` and topics as `tpc_` followed by 12 Base62 characters (~71 bits) using `insertWithShortId` with unique-collision retry protection.
- **Search Freshness & Date Anchoring**:
  - Passed provider-reported publication dates (`publishedDate` from Exa/Tavily) into model context and displayed them on search tool cards.

### Fixes

- **Multi-Source Citation Grouping**: Corrected remark parsing and renderer logic so grouped citations (e.g. `[3, 5]`, `[1、2]`, `[2，4]`) render as discrete clickable chips rather than unparsed literal brackets.
- **Date-Anchored Model Instructions**: Injected client IANA timezone and current calendar date into system instructions via `buildChatInstructions`, eliminating knowledge cutoff drift on time-sensitive queries.
- **Composer Accessibility**: Uniformly equipped all Composer action icon buttons with aligned `aria-label` and `title` attributes.

### Dev

- **Shared UI Primitives**: Extracted `CollapseBlock` for reusable accessible accordion containers and `shimmer.ts` for unified text shimmer gradient animations.
- **Centralized Model Availability Gate**: Replaced duplicated resolution checks with `requireModelForActor` across chat, regenerate, and compression routes.
- **Database Migrations**: Committed migrations `0021_good_luke_cage.sql` (`chat_messages.translations`) and `0022_aberrant_mercury.sql` (`topics.summary_text`, `topics.summary_up_to_message_id`).

### Chore

- Added official MIT license (`LICENSE`).

## [0.1.1] - 2026-09-15

### Highlights

- **Reverse Proxy & Multi-Origin Deployment Readiness**: Replaced internal `BETTER_AUTH_URL` with standard `APP_URL`, added `APP_TRUSTED_ORIGINS` for multi-address access, and enabled reverse proxy header trust, resolving 403 `INVALID_ORIGIN` issues on 2FA enrollment.
- **Flexible Docker Compose Deployment**: Restructured Compose stacks into standalone, full, and dev modes with discrete PostgreSQL variables support and parameterized configuration.

### Feats

- **Standardized Application URL & Multi-Origin Trust**:
  - Replaced `BETTER_AUTH_URL` with `APP_URL` across environment schemas, compose templates, and documentation.
  - Added `APP_TRUSTED_ORIGINS` to support comma-separated trusted origins for LAN, reverse proxy, and multi-domain setups.
  - Enabled `advanced.trustedProxyHeaders: true` in Better Auth to correctly infer protocol and host behind reverse proxies (Nginx, Caddy, Traefik).
  - Removed hardcoded local LAN IP from Better Auth trusted origins.
- **Discrete PostgreSQL Configuration**: Supported discrete connection variables (`POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`) with automatic URL encoding alongside `DATABASE_URL`.

### Fixes

- **Resolved 403 `INVALID_ORIGIN` on Two-Factor Authentication**: Eliminated origin mismatches when enrolling or managing 2FA behind reverse proxies or on remote/LAN IP deployments.
- **Compose Parameterization**: Added project namespaces and parameterized Compose variables to prevent container name collisions.
- **Flaky Seed Message Timestamps**: Fixed clock skew test flake in seed turns by leveraging PostgreSQL `defaultNow()`.

### Dev

- **CI & Release Workflows**: Added automated GitHub Actions test and release workflows with multi-arch Docker image builds.
- **Node 24 Upgrade**: Upgraded CI runners and build actions to Node 24 and fixed Dockerfile buildx warnings.

## [0.1.0] - 2026-09-14

### Highlights

- **Initial Release of Pika Chat**: A self-hosted, privacy-first multimodal AI chat workspace with zero-maintenance defaults.
- **Universal Multi-Provider Support**: Connect OpenAI, Anthropic (Claude), Google Gemini, Ollama, OpenRouter, DeepSeek, or any OpenAI-compatible API endpoint with authenticated AES-256-GCM credential encryption at rest.
- **Full Multimodal Attachment Pipeline**: Upload images, documents (PDF, Word, Excel, PowerPoint, EPUB, Text, Markdown), audio, and video with instant text extraction and dynamic model conversion.
- **Real-Time Web Search with Citations**: Tool-based function calling web search with multi-provider fallbacks (Brave, Tavily, Exa, Firecrawl), deep page scraping, and request-scoped citations.
- **Pluggable Zero-Config Storage**: Local disk storage by default, automatic S3 bucket creation on first use, optional direct client-to-S3 byte transfer (`S3_DIRECT_ACCESS`), and bundled RustFS Compose stack.
- **Enterprise-Grade Auth & Governance**: Better Auth authentication, TOTP Two-Factor Authentication (2FA), role-based permissions (Super Admin, Admin, Member), storage quotas, and first-run `/setup` wizard.
- **Complete Bilingual i18n**: Full localization for English and Simplified Chinese (简体中文).

### Feats

- **Advanced Chat Interface**:
  - Non-tail assistant message regeneration with branching message versions (`group_id` / server-persisted `is_selected`).
  - Smooth streaming scroll follow with tail message reserve space to eliminate viewport jump jitter.
  - Rich Markdown parsing via Streamdown: KaTeX math formulas, interactive Mermaid diagrams, syntax-highlighted code blocks with one-click copy, and CJK-friendly typography.
  - Mobile-first touch optimization: tap-to-reveal action menus and non-modal selects.
  - Assistants and topics organization: customize system instructions, pin favorite topics, and export dialogues.
- **AI Model Orchestration**:
  - Automatic model capability discovery via `/v1/models` endpoint.
  - Per-model configurable context tokens, reasoning effort (thinking), input modalities, and custom vendor icons.
  - Private user credentials alongside instance-wide shared provider configurations.
- **Attachment & Document Engine**:
  - Upload-time text extraction for PDF, DOCX, XLSX, PPTX, EPUB, TXT, and Markdown with control character sanitization.
  - Dynamic model replay: native multimodal payloads for vision/audio models; cached text extraction fallback for text-only models.
  - Official Gemini and Anthropic Files API integrations with expiration tracking and lazy re-upload handling.
- **Storage & Quota Management**:
  - Automatic bucket bootstrapping on S3-compatible object stores (AWS S3, MinIO, Cloudflare R2, RustFS).
  - Direct S3 access with presigned POST upload policies and 302 presigned GET redirects.
  - Global default storage quota (5 GiB) and customizable per-user quotas with automatic orphan file sweeps.
- **Security & Administration**:
  - AES-256-GCM authenticated credential encryption for stored provider API keys.
  - Guided setup wizard at `/setup` for safe initial Super Admin creation.
  - Instance governance controls: toggle open/closed registration, manage users, and enforce role hierarchy.

### Fixes

- Filtered leaked `<tool_call>` markup in streaming holding transforms.
- Ensured CJK punctuation compatibility for Markdown emphasis delimiters via `remark-cjk-friendly`.
- Resolved attachment validation before creating user messages to prevent orphaned, topic-wedging messages on upload failure.
- Sanitized NUL bytes (`0x00`) from PDF text extraction to avoid PostgreSQL UTF-8 text column errors.

### Dev

- Comprehensive test suite with Vitest and PostgreSQL integration tests across 130 test files and 1,000+ test cases.
- Production Docker container with Next.js standalone output and automated database migration on container boot.
- Production Docker Compose configurations: all-in-one stack (`docker-compose.full.yml`), standalone app (`docker-compose.standalone.yml`), and local dev (`docker-compose.dev.yml`).
- GitHub Actions CI for continuous linting, typechecking, integration tests, and Docker build smoke testing.
- Multi-architecture container build workflow (`linux/amd64` and `linux/arm64`) with automated GitHub Releases.
