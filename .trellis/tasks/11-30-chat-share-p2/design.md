# Design — 对话分享第二期（分发形态与可见范围）

Builds on phase 1 (`.trellis/spec/backend/chat-share.md`). Nothing here changes
`buildShareMessages`' rules; every new output (ZIP, image card) feeds from it.

## 1. Boundaries

```
ShareSelectionBar ─ Export ▾ ─┬─ Markdown / HTML (phase 1) ──┐
                              ├─ ZIP  ─► export-zip.ts ──────┤
                              └─ Image ─► ImageCardHost ─► ImageCardDialog
                                                             │
                                  src/lib/share/delivery.ts ◄┘  saveBlob / shareLink / shareFile
                                    ├─ browser: <a download>, navigator.share
                                    └─ window.pikaNative.{saveFile, shareLink, shareFile}
                                          ├─ Android RemoteBridge (Kotlin)
                                          └─ Electron preload → main (macOS ShareMenu)

CreateShareLinkDialog / SharesScreen ─► visibility, QR (ShareQrCode), shareLink
POST/PATCH /api/shares ─► share.service (LOCAL_MODE refuse, DEMO_MODE force public)
/s/[id], GET /api/shares/[id], /api/shares/[id]/files/[fileId] ─► visibility gate
/sign-in?next=/s/<id> ─► completeAuth(next)
```

## 2. Data model — migration `0006` (via `pnpm db:generate`)

```ts
// shares
visibility: text("visibility", { enum: ["public", "instance"] }).notNull().default("public"),
```

- Existing rows become `public` → phase-1 links unchanged (epic cross-phase AC).
- `SHARE_VISIBILITY = ["public", "instance"] as const` in `src/lib/schemas/share.ts`.
- `share_file_refs` untouched; file holding semantics unchanged.
- PostgreSQL import: `shares` is already excluded (`import-postgres.ts`); adding a
  column needs no change there.

## 3. Server

### Service (`share.service.ts`)

| Function | Change |
|---|---|
| `createShare(input, actor)` | First line: `isLocalMode()` → `AppError("FORBIDDEN", 403, "share.localMode")`. Visibility stored as `isDemoMode() ? "public" : input.visibility` (same pattern as the guest 7-day override). |
| `setShareVisibility(id, visibility, actor)` *(new)* | `isLocalMode()` → 403 `share.localMode`; `isDemoMode()` → 403 `share.visibilityLocked`; owner + live row else 404 `share.notFound`; update; return `ShareSummary`. |
| `listShares` | Summary gains `visibility`. |
| `getPublicShare(id)` | Also selects `visibility`. Stays actor-free; callers apply the gate. |
| `getSharedFile(shareId, fileId)` | Returns `{ file, visibility }` (or null). |

Visibility gate (applied at each public boundary, not in the service):
`share.visibility === "instance"` requires `resolveActor(headers) !== null`.
Any signed-in session counts (D4); no guest special case.

### Routes

| Route | Change |
|---|---|
| `POST /api/shares` | `createShareSchema` gains `visibility: z.enum(SHARE_VISIBILITY)` (required; phase 1 is unreleased, no old clients). |
| `PATCH /api/shares/[id]` *(new)* | actor; body `{ visibility }` → 200 `{ share: ShareSummary }`. |
| `GET /api/shares/[id]` | instance share + no session → 401 `share.signInRequired`. Response adds `visibility`. |
| `GET /api/shares/[id]/files/[fileId]` | instance share + no session → 401 `share.signInRequired`, storage never touched. |

New error keys (en + zh-CN `Errors`): `share.localMode`, `share.visibilityLocked`,
`share.signInRequired`.

### Public page `/s/[id]`

- RSC reads `getPublicShare`; instance share without a session renders a
  sign-in-required view (title "此分享仅本实例用户可见", button →
  `/sign-in?next=/s/<id>`). It never renders title / messages in that state;
  `generateMetadata` drops the title too (generic "Pika Chat").
- noindex / no-referrer unchanged.

### Sign-in return (`next`)

- `sign-in/page.tsx` reads `next`; accepted only when it matches
  `^/s/[A-Za-z0-9_-]+$` (the only consumer; avoids open-redirect parsing).
  Passed to `SignInForm`.
- `SignInForm`: 2FA path → `openAuthPage("/two-factor?next=…")`;
  success → `appNav.completeAuth(next)`.
- `two-factor/page.tsx` validates `next` the same way and passes it to
  `TwoFactorForm` → `completeAuth(next)`.
- `AppNavigation.completeAuth(path?: string)`: both the provider and the
  router fallback `router.replace(path ?? "/")`. In native mode the logical
  stack is still reset to home first; `/s/<id>` lives outside `(app)`, so it
  is not pushed onto the logical stack (verify Back returns to home).
- One validator `safeShareReturnPath(value): string | undefined` in
  `src/lib/share/` used by both pages.

### Local / demo flags to the client

`(app)/layout.tsx` already passes `local={isLocalMode()}` to `AppShell`; add
`demo={isDemoMode()}` and widen the existing `IsGuestProvider` pattern with a
sibling `InstanceModeProvider value={{ local, demo }}` +
`useInstanceMode()` (`src/hooks/use-instance-mode.tsx`). Consumers:
`ShareSelectionBar` (hide Create link when `local`), `CreateShareLinkDialog`
(hide visibility when `demo`), `SharesScreen` (hide visibility toggle when
`demo`). `SettingsNav` marks Shares `remoteOnly: true`; `settings/shares/page.tsx`
redirects to `/settings/general` when `isLocalMode()` (same as account / users,
`.trellis/spec/backend/local-mode.md`).

## 4. Delivery layer — `src/lib/share/delivery.ts` (client)

```ts
type NativeFile = { name: string; type: string; data: ArrayBuffer };

saveBlob(name: string, blob: Blob): Promise<void>
  // pikaNative.saveFile ? native : <a download> (moved from export-html.ts downloadFile)
canShareLink(): boolean
  // pikaNative ? !!pikaNative.shareLink : typeof navigator.share === "function"
shareLink(input: { title: string; url: string }): Promise<void>
canShareFile(file: File): boolean
  // pikaNative ? !!pikaNative.shareFile : navigator.canShare?.({ files: [file] }) === true
shareFile(file: File): Promise<void>
```

- Inside any native shell only the bridge counts: Electron cannot rely on
  `navigator.share` (D1), Android WebView has none.
- `AbortError` from `navigator.share` (user dismissed) is not an error.
- `navigator.share` needs a fresh user activation, so file sharing always
  happens from a button in a dialog shown **after** generation (ZIP result
  dialog, image preview dialog), never directly from the menu click that
  started a multi-second job.
- Phase-1 `.md` / `.html` downloads switch to `saveBlob` → fixes the Android
  app (blob URLs never reached `DownloadListener`).

### `window.pikaNative` additions (`src/global.d.ts`, all optional)

```ts
shareLink?(input: { title: string; url: string }): void;
shareFile?(file: NativeFile): void;
saveFile?(file: NativeFile): void;
```

| Shell | shareLink | shareFile | saveFile |
|---|---|---|---|
| Android (new) | ✓ `ACTION_SEND text/plain` | ✓ when `WEB_MESSAGE_ARRAY_BUFFER` supported | ✓ same condition |
| Electron macOS | ✓ `ShareMenu { urls }` | ✓ `ShareMenu { filePaths }` | — (blob download already works) |
| Electron Win / Linux | — | — | — |
| Older shells | — | — | — |

### Android (`native/mobile`)

- Transport: bytes go as an `ArrayBuffer` web message (androidx.webkit 1.14.0,
  `WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER`), not base64 JSON. The injected
  script posts a JSON header `{ type: "file", action: "save" | "share", name, mimeType }`
  immediately followed by the `ArrayBuffer`; `RemoteBridge` keeps one pending
  header and pairs it with the next array-buffer message (same listener, ordered).
  `shareFile` / `saveFile` are only defined in the injected script when the
  feature is supported (native embeds the boolean, like `connectedSince`).
- `shareLink` → `{ type: "shareLink", title, url }`; native checks `url`
  origin == connected server origin, then `ACTION_SEND` chooser with
  `EXTRA_TEXT = url`, `EXTRA_SUBJECT = title`.
- File: write to `cacheDir/share/<sanitized name>` (cleared on start like
  `cacheDir/open`); `save` → `ActivityResultContracts.CreateDocument` (SAF, no
  storage permission) then copy and toast "已保存 <name>"; `share` →
  `FileProvider` Uri (existing `cache-path` covers it) → `ACTION_SEND` with
  `EXTRA_STREAM` + `FLAG_GRANT_READ_URI_PERMISSION`.
- Update `.trellis/spec/guides/native-shell.md` (`pikaNative` table + Android
  message list).

### Electron (`native/desktop`)

- `preload-remote.ts`: expose `shareLink` / `shareFile` only when
  `process.platform === "darwin"`; `ipcRenderer.send("native:shareLink" | "native:shareFile", …)`.
- `main.ts`: handlers guarded by the existing active-remote origin check
  (`main.ts:817`), zod-validated; link URL must be on the active server origin;
  file written to `app.getPath("temp")/pika-share/<random>/<name>`; `new
  ShareMenu(item).popup({ window })`. Temp dir removed on quit.
- Untestable by the user for now (D2): acceptance = desktop `typecheck` +
  `build` pass; manual macOS check is a deferred item.

## 5. QR — `src/components/share/ShareQrCode.tsx`

`await import("qrcode")` → `QRCode.toString(url, { type: "svg", margin: 1 })`
→ `<img src="data:image/svg+xml;utf8,…">` sized ~192 px, white quiet zone in
both themes (scanners need contrast). Used in `CreateShareLinkDialog` success
state and a `SharesScreen` row-action dialog. No server route.

## 6. ZIP — `src/components/share/export-zip.ts`

1. `buildShareMessages(messages, { includeAttachments })`.
2. Collect `file` parts; fetch `${url}?relay=1` (same-origin, works under S3
   direct access, phase-1 contract); name = sanitized `filename` (fallback
   `file`), de-duplicated case-insensitively: `a.png`, `a (2).png`.
3. Markdown: `sharesToMarkdown` gets `fileHref: (part) => string` instead of
   `origin` (copy / `.md`: absolute `/api/files/<id>` URL as today; ZIP:
   `files/<encodeURI(name)>`).
4. `const JSZip = (await import("jszip")).default` → `<title>.md` + `files/*`
   → `generateAsync({ type: "blob" })`.
5. No share capability → `saveBlob` directly. Otherwise a small result dialog
   with Save / Share (fresh activation for `navigator.share`).

## 7. Image card

### Render — `ImageCardHost.tsx`

- Same pattern as `HtmlExportHost`: off-screen portal, `PlainLinksContext`,
  messages passed through `inlineImages` first (data URIs keep the canvas
  untainted and work under S3 direct access).
- Fixed width 480 CSS px; `SharedConversation` gets a `variant="card"` prop:
  header = title + assistant icon and name (no date, D5), footer line
  "Pika Chat"; actions hidden as in the export.
- Card CSS scoped to the wrapper (Tailwind arbitrary descendants):
  `pre` / code → `white-space: pre-wrap; overflow: visible; word-break: break-word`;
  tables → `table-layout: fixed; width: 100%; overflow-wrap: anywhere`;
  Mermaid / images `max-width: 100%`; KaTeX display blocks `overflow: visible`
  with `max-width: 100%` scaling where needed.
- Wait: `document.fonts.ready` + the existing `settle()` (export from
  `export-html.ts` rather than duplicating).

### Capture

- Dependency: `modern-screenshot@4.7.0` (maintained successor of
  html-to-image; foreignObject + font embedding), dynamically imported.
- `scale = min(2, sqrt(16_777_216 / (480 * h)), 32_767 / h)`; `scale < 1` →
  toast "内容太长，请减少选择的消息" and stop. (16.7 M px = iOS Safari canvas
  area; 32,767 px = Chrome / Firefox max dimension.)
- `domToBlob(node, { scale, backgroundColor: <resolved --background>, type: "image/png" })`.

### Preview — `ImageCardDialog.tsx`

Scrollable preview of the PNG (object URL, revoked on close). Actions:
Save (`saveBlob`, `<title>.png`), Copy (`navigator.clipboard.write` with
`ClipboardItem`, same as `ImagePreviewDialog.tsx:404`; hidden when
`ClipboardItem` is missing), Share (`canShareFile`).

### Fidelity gate (implement step, before UI polish)

Render a fixture conversation containing KaTeX inline + display, a Mermaid
diagram, a long Shiki code block, a wide table, a generated image, a quote
card and citations, in light and dark; check the PNG. If KaTeX fonts or
Mermaid fail under `modern-screenshot`, stop and report before continuing —
the library choice is the only swap point.

## 8. Entry points (`ShareSelectionBar`)

- Export ▾: Markdown · HTML · ZIP · Image. One `exporting` flag covers all
  async jobs (existing pattern).
- Create link hidden when `local`.
- `CreateShareLinkDialog`: visibility `Select` (public default) above expiry,
  hidden when `demo`; success state: link input, QR, Copy / Share (when
  `canShareLink`) / Open.
- `SharesScreen` row: visibility badge for instance shares; actions Copy ·
  Share (when available) · QR · Open · visibility toggle (not in demo) · Revoke.

## 9. Compatibility & rollback

- Additive column with default; rolling back code leaves an unused column.
- Phase-1 links stay public and keep working.
- All `pikaNative` additions are optional; older shells hide the buttons.
- `sharesToMarkdown` signature change is internal (two call sites).

## 10. Trade-offs

- **Gate at the route / page, not in the service** — the service stays
  actor-free for public reads (phase-1 contract); three call sites apply one
  boolean check.
- **`next` restricted to `/s/<id>`** — no general redirect parser to secure;
  widen later if another page needs it.
- **ArrayBuffer web messages over base64 JSON** — no 33 % inflation and no
  giant Java strings for large ZIPs; costs a two-message protocol and requires
  a WebView with `WEB_MESSAGE_ARRAY_BUFFER` (auto-updated WebView has it).
- **Client-side capture over server rendering** — reuses the live components
  (same reason as the HTML export); fidelity depends on the capture library,
  hence the gate.
