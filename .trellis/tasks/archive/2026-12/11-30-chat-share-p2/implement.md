# Implement — 对话分享第二期

Order is chosen so each step is testable on its own and the riskiest piece
(image capture fidelity) is gated before UI work is spent on it.

## Checklist

### 1. Visibility, local / demo rules (server)  — AC4, AC5, AC6, AC7
- [ ] `src/server/db/schema/share.ts`: `visibility` column (§2); `pnpm db:generate` → `0006_*.sql`; verify it applies on an empty DB.
- [ ] `src/lib/schemas/share.ts`: `SHARE_VISIBILITY`, `visibility` on `createShareSchema` and `shareSummarySchema`, `updateShareVisibilitySchema`.
- [ ] `share.service.ts`: local-mode refusal, demo force-public, `setShareVisibility`, `visibility` on list / public read / shared file.
- [ ] Routes: `POST` body, new `PATCH /api/shares/[id]`, 401 gate on `GET /api/shares/[id]` and the shared-file route.
- [ ] Error keys `share.localMode`, `share.visibilityLocked`, `share.signInRequired` (en + zh-CN).
- [ ] Tests: extend `share.service.integration.test.ts` (visibility stored; demo forces public; local mode refuses create + PATCH; PATCH owner-only / 404 foreign; phase-1-style rows default public) and route tests (instance share: no session → 401, session → 200; file route 401 without touching storage).

### 2. Public page gate + sign-in return  — AC5
- [ ] `src/lib/share/return-path.ts` `safeShareReturnPath` + unit test (accepts `/s/shr_x`, rejects `//evil`, `/s/a/b`, `https://…`, `/settings`).
- [ ] `/s/[id]/page.tsx` sign-in-required view + metadata without title.
- [ ] `sign-in` / `two-factor` pages read `next`; `SignInForm` / `TwoFactorForm` pass it; `completeAuth(path?)` in `NavigationProvider` + router fallback.

### 3. Client flags + link UI  — AC4, AC6, AC7, AC1
- [ ] `use-instance-mode.tsx` provider; `(app)/layout.tsx` + `AppShell` pass `demo`.
- [ ] `SettingsNav` Shares `remoteOnly`; `settings/shares/page.tsx` local redirect.
- [ ] `ShareSelectionBar`: hide Create link when `local`.
- [ ] `CreateShareLinkDialog`: visibility select (hidden in demo), success state QR + Share.
- [ ] `SharesScreen`: badge, visibility toggle (not in demo), Share, QR dialog.
- [ ] `ShareQrCode.tsx` (dynamic `qrcode`).
- [ ] `src/lib/api/share.ts`: `updateShareVisibility`.

### 4. Delivery layer  — AC2, AC3
- [ ] `src/lib/share/delivery.ts` (`saveBlob`, `canShareLink`, `shareLink`, `canShareFile`, `shareFile`); move `downloadFile` logic into `saveBlob`, switch `.md` / `.html` callers.
- [ ] `src/global.d.ts`: optional `shareLink`, `shareFile`, `saveFile`.

### 5. ZIP  — AC8
- [ ] `sharesToMarkdown` `fileHref` option (update copy / `.md` caller + `content.test.ts`).
- [ ] `export-zip.ts` + unit test for file naming (sanitize, case-insensitive dedupe, relative links in the Markdown).
- [ ] Export menu item + result dialog (Save / Share) when file share is available.

### 6. Image card  — AC9, AC10
- [ ] `pnpm add modern-screenshot@4.7.0`.
- [ ] **Fidelity gate**: render the fixture conversation (design §7) light + dark, inspect the PNGs. KaTeX / Mermaid / Shiki / wide table / image all correct → continue; otherwise stop and report to the user.
- [ ] `SharedConversation` `variant="card"`, `ImageCardHost`, scale / too-long rule (unit test the scale function: 2 for short, reduced for mid, `null` past the floor), `ImageCardDialog` (Save / Copy / Share).
- [ ] Export menu item "Image".

### 7. Native shells  — AC2, AC3, AC11
- [ ] Android: `RemoteBridge.kt` injected methods + `shareLink` / `file` header + ArrayBuffer pairing; `MainActivity` SAF `CreateDocument` launcher; share chooser; `cacheDir/share` cleanup on start.
- [ ] Electron: `preload-remote.ts` darwin-only methods; `main.ts` handlers (origin check, zod, temp files, `ShareMenu`), temp cleanup on quit.

### 8. Spec + docs (Phase 3.3)
- [ ] `.trellis/spec/backend/chat-share.md`: visibility contract, PATCH route, 401 gate, local / demo rules, ZIP + image card, delivery layer.
- [ ] `.trellis/spec/guides/native-shell.md`: new `pikaNative` methods, Android messages, Electron handlers.
- [ ] `.trellis/spec/backend/local-mode.md`: shares hidden / refused.
- [ ] `.trellis/spec/frontend/component-guidelines.md`: post-generation dialog rule for `navigator.share` activation.

## Validation

```bash
pnpm lint && pnpm typecheck && pnpm test
pnpm build
pnpm -C native/desktop typecheck && pnpm -C native/desktop build
pnpm -C native/mobile typecheck
cd native/mobile/android && ./gradlew :app:compileDebugKotlin   # if JDK 21 / Android SDK present; otherwise report as not run
```

Manual (user, browser / Android device): AC1–AC10 walk-through; macOS desktop
share is the deferred item (D2).

## Review gates

- After step 1: migration SQL reviewed (single `ALTER TABLE … ADD visibility … DEFAULT 'public' NOT NULL`).
- After step 6 fidelity gate: report PNG results before building the dialog.
- Before commit: `trellis-check` full-scope pass.

## Rollback points

- Steps 1–3 are one coherent server + UI slice; revertable together.
- Steps 4–6 are client-only.
- Step 7 is isolated to `native/`; web features degrade to hidden buttons without it.
