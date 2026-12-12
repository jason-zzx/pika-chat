# Implement — review round 2 fixes

## Branch

`fix/review-round-2`, cut from `feat/reasoning-live-timer` @ 40dc47f (D3.1
fixes code that exists only on that branch).

## Pass structure

All decisions are settled, so one pass: four implement agents (Sonnet 5.5, per the user) in parallel,
split by file area so no two agents touch the same file; then one check agent
over the whole diff; then commits per area.

| Agent | Items | Files (main) |
|---|---|---|
| A — files/extraction/Docker | D1.1, D1.2, D1.3, D3.8 | `src/server/files/extract/{zip,pdf}.ts`, `src/server/files/file.service.ts`, `patches/unpdf@1.9.1.patch`, `pnpm-workspace.yaml`, `Dockerfile` |
| B — server AI/services/auth | D1.4, D1.5, D2.1, D2.2, D3.3, D3.5 | `src/app/api/topics/[id]/title/route.ts`, `src/lib/schemas/topic.ts`, `src/server/ai/{model-catalog,model-fill,generation-stream,chat-model}.ts`, `src/server/auth/index.ts`, `src/server/services/{translation,topic}.service.ts` |
| C — web UI | D2.3, D3.1, D3.2, D3.4, D3.7 | `src/components/layout/AppShell.tsx`, `src/components/chat/{ReasoningBlock,MessageItem}.tsx`, `src/components/settings/models/ModelPreferencesScreen.tsx`, `src/components/share/export-zip.ts`, `src/components/providers/ChatPoolBridge.tsx`, `src/lib/share/delivery.ts` |
| D — native/CI | D2.4, D2.5, D3.6 | `.github/workflows/release.yml`, `native/desktop/src/{main,updater}.ts` |

## Checklist

- [ ] A: D1.2 fail-closed bound + regression test (`"\0" + docx` refused,
      real docx/xlsx/pptx/epub fixtures still extract).
- [ ] A: D1.1 `pnpm patch unpdf@1.9.1` (two hunks per `research/pdf-bomb.md`),
      `pdf.ts` serialized sequential loop + budget + post-check, Dockerfile
      `deps` stage copies `patches/`; tests with small in-process bombs
      (single stream, many pages, `/Contents` array) and an ordinary
      multi-page PDF. Never generate or decode more than a few hundred MiB
      in tests or ad-hoc scripts; put scratch files on disk (`/var/tmp`),
      not `/tmp` (tmpfs), and cap ad-hoc runs with
      `systemd-run --user --scope -p MemoryMax=1500M -p MemorySwapMax=0`.
- [ ] A: D1.3 helper used by the three delete paths + tests (direct mode:
      fresh delete → `cancelled`, counted, swept after hold; old delete and
      relay mode → removed immediately).
- [ ] B: D1.4 remove POST + schema; update/remove POST tests.
- [ ] B: D1.5 in-flight sharing + failure memo + batch hydrate; test that N
      `default` models and concurrent callers cause one fetch while failing.
- [ ] B: D2.1 + test that the configured header is used with demo off.
- [ ] B: D2.2 keep `step-start` + test that a tool-mode answer persists it and
      `replayModelMessages` yields assistant → tool → assistant.
- [ ] B: D3.3 handle returns the selected model; translation passes the cap;
      test the guest cap reaches `generateText`.
- [ ] B: D3.5 purge `NOT EXISTS` active generation + integration test.
- [ ] C: D2.3 margin + verify compiled CSS order.
- [ ] C: D3.1 module-level start map + test (unmount/remount keeps elapsed).
- [ ] C: D3.2 disable pickers while saving + test.
- [ ] C: D3.4 code-point truncation keeping the extension + test with
      `"a".repeat(119) + "😀.png"` and a 200-char `.pdf` name.
- [ ] C: D3.7 truncation at both call sites + tests.
- [ ] D: D2.4 workflow edits (no CI run; review the `needs:` graph).
- [ ] D: D2.5 userData dirs; D3.6 `afterFailedInstall`; desktop typecheck.
- [ ] A: D3.8 Dockerfile `ENV FILE_STORAGE_DIR=/data/files`.
- [ ] Check agent: full-diff review against `prd.md` / `design.md` / specs;
      fix findings.
- [ ] Specs: `chat-attachments.md` (D1.1–D1.3), `provider-configs.md`
      (D1.5), `temporary-chat.md` (D1.4, D3.5), `demo-mode.md` /
      `auth-guidelines.md` (D1.4, D2.1), `chat-generation-lifecycle.md`
      (D2.2), `theming.md` / `component-guidelines.md` (D2.3),
      `native-shell.md` (D2.4, D2.5, D3.6), `chat-message-translation.md`
      (D3.3), `chat-share.md` (D3.4).

## Validation

```bash
pnpm typecheck && pnpm lint && pnpm test
pnpm --dir native/desktop typecheck
```

D2.4 (workflow), D2.5 / D3.6 (Electron runtime) and D2.3 (device layout) have
no automated runtime test; verify by reading the diff and, for D2.3, the
compiled CSS.

## Commits (after the check)

One commit per area/kind, e.g. `fix(files): …` / `fix(docker): …` (A),
`fix(ai)/fix(auth)/…` (B), `fix(ui)/fix(chat)` (C), `fix(native)`,
`ci(release)` (D), then `docs(spec): …`.

## Rollback points

Each commit reverts independently; no schema migration in this task.
