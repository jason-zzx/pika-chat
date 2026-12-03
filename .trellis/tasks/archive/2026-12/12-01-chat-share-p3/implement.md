# Implement — 对话分享第三期

Order matters: shared contracts first, then the service, then routes, then UI.
Branch: `feat/chat-share`. Design: `design.md`.

## Checklist

1. **Content contracts** (`src/lib/schemas/chat.ts`, `src/lib/share/content.ts`, `src/server/ai/model-messages.ts`)
   - [ ] `data-attachment-omitted` added to `chatStoredPartSchema`; `ChatDataParts` comment updated.
   - [ ] `buildShareMessages`: snapshot `id = shareKeyOf(message)`; keep stored omitted parts.
   - [ ] `replayModelMessages`: omitted part → fixed English text note.
   - [ ] Tests: `content.test.ts` (group-key id for a multi-version group, quote key resolves, stored omitted part kept); model replay unit case.
2. **Conversation file schema** (`src/lib/schemas/conversation-file.ts`)
   - [ ] `conversationFileSchema` v1 per design §3; reuses the stored text / quote / tool part schemas (export them from `chat.ts` if needed).
   - [ ] Unit test: valid file, unknown version, file part with non-`files/` url, reasoning part rejected, empty messages.
3. **Write service** (`src/server/services/conversation-import.service.ts`)
   - [ ] `writeConversationTopic` per design §1 (pre-validate → put → one immediate tx → cleanup on throw → post-commit extraction for import).
   - [ ] `forkShare(shareId, assistantId, actor, headers)` and `importConversation(assistantId, conversation, files, actor)` thin wrappers.
   - [ ] Integration tests (real DB + local storage): fork copies files under the forker (new ids, forker quota, `message_file_refs` present), source share revoke / topic delete does not affect the fork; order kept; quote key remapped; omitted part persisted and listed; quota exceeded → nothing written (no topic, no file rows, no objects); unsupported / too-large user file named in error; assistant image over the per-file limit accepted within quota; foreign assistant → 404; expired share → 404; guest upload counter untouched; owner can fork own share.
4. **Routes**
   - [ ] `POST /api/shares/[id]/fork` (`forkShareSchema` in `src/lib/schemas/share.ts`).
   - [ ] `POST /api/assistants/[id]/topics/import` (multipart; JSON parse + schema at the boundary).
   - [ ] Route tests: 401 without session, 201 shape, 400 `import.invalidFile` for bad JSON / missing file / extra file.
5. **Export** (`src/components/share/export-zip.ts`)
   - [ ] Add `conversation.json` (same names map, `files/<name>` paths).
   - [ ] `export-zip.test.ts`: archive contains `conversation.json`, parses with `conversationFileSchema`, paths match `files/` entries.
6. **Import client** (`src/components/share/import-zip.ts` + entry in `src/components/assistant/AssistantTree.tsx`)
   - [ ] `readConversationZip(file)` → `{ conversation: string, files: File[] }` or "not importable".
   - [ ] Entry "导入对话" in the assistant view; pending state; success → invalidate topic list queries + navigate; errors → toast via the existing error-message mapping.
   - [ ] Test: round trip `buildShareZip` → `readConversationZip` (no mocks; jszip in node).
7. **Fork UI** (`src/app/s/[id]/page.tsx`, `src/components/share/ForkShareButton.tsx`, `src/components/auth/DemoEntry.tsx`, sign-in page)
   - [ ] Signed in: dialog with assistant select (default same name, else first) → fork → navigate.
   - [ ] Signed out: link to `/sign-in?next=/s/<id>`; `DemoEntry` honours `next`.
   - [ ] `DemoEntry.test.tsx`: returns to `next` when given.
8. **i18n** — en + zh-CN for every new string and error key (`import.invalidFile`, `import.fileUnsupported`, `import.fileTooLarge`), menu label change.
9. **Spec** — `.trellis/spec/backend/chat-share.md`: content-rules table (omitted part stored + kept, snapshot id = group key), fork / import contracts + error matrix, `conversation.json` v1, Tests Required; `frontend/component-guidelines.md` if the share-selection section mentions the ZIP contents.

## Validation

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

Manual (dev server):
- Export ZIP from a topic with a generated image, a user attachment (switch on and off), a quote of a regenerated answer, a search with citations → import into another assistant → topic renders the same as the share page; continue chatting works; the quote jumps.
- Fork a public share signed out → sign in → returns → fork into a chosen assistant → continue chatting; revoke the share → forked topic still shows its images.
- Demo mode: guest entry from a share page returns to the share; fork over 20 MB → quota error, nothing created.
- Import a phase-2 ZIP (no `conversation.json`) → "not importable" toast.

## Risky files / rollback points

- `src/lib/share/content.ts` + `chat.ts` stored schema: cross-layer (export, snapshot, history read). Land step 1 with its tests before the rest.
- `writeConversationTopic` object cleanup: verify with a forced failure test that no object remains.
- No migration; rollback = revert the commits.
