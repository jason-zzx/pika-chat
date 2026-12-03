# Implement — allow typing in the composer while a reply generates

Read `prd.md` and `design.md` first.

## Checklist (in order)

1. `src/components/chat/Composer.tsx`
   - add a `locked: boolean` prop;
   - switch every "make inert" use of `inFlight` to `locked`: textarea,
     chips, quote card, click-to-focus overlay, assistant / model pickers,
     paperclip, `addFiles`, search mode, reasoning effort, image params;
   - keep `inFlight` for `handleSubmit` (stop), `handleKeyDown` (no send),
     and the Stop/Send swap.
2. `src/components/chat/ChatView.tsx`
   - `composerLocked = inFlight && activeTopicId === undefined`;
   - drop zone (`handleDragEnter`, `handleFileDrop`) uses `composerLocked`;
     update the stale comment;
   - `handleModelChange`: remove `inFlight` from the early return;
   - pass `locked={composerLocked}` to `Composer`.
3. Tests
   - `Composer.test.tsx`: with `inFlight` and not `locked`, textarea and
     pickers/paperclip are enabled, only Stop is shown, Enter does not call
     `onSend`; with `locked`, everything is disabled; adjust existing
     in-flight tests to pass `locked` where they assert disabled controls.
   - `ChatView.test.tsx`: the existing "does not invite a drop while a turn
     is in flight" case splits into an existing-topic turn (drop accepted)
     and a new-topic first send before `data-topic` (drop refused). Add a
     case that a model pick during an in-flight turn calls the assistant
     default update, if the file's harness makes that cheap.

## Validation

```bash
pnpm lint
pnpm typecheck
pnpm test
```

Manual (`pnpm dev`): AC1–AC4 on an existing topic and on a new topic's first
send, desktop and a coarse-pointer viewport.

## Risky spots

- `Composer.test.tsx` "matches the composer shell fill while a turn is in
  flight" asserts disabled-textarea styling; keep it meaningful by rendering
  it `locked`.
- No send-path code changes; AC5 is guarded by the existing send tests.

## After implementation (Phase 3)

- Spec update: `frontend/chat-attachments.md` — attachments can be staged
  while a turn generates, except during a new topic's first send before
  `data-topic`.
