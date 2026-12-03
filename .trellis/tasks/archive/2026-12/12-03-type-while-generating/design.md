# Design — allow typing in the composer while a reply generates

Client-only change in `ChatView.tsx` and `Composer.tsx`. No store, API,
schema, or i18n change.

## Two flags instead of one

`ChatView` derives, next to `inFlight` (`ChatView.tsx:1001`):

```ts
// The first send of a new topic: its draft key retires on `data-topic`.
const composerLocked = inFlight && activeTopicId === undefined;
```

- `inFlight` keeps its existing roles: Stop instead of Send, Enter swallowed,
  form submit stops the turn, `canSend` false, compression disabled.
- `composerLocked` replaces `inFlight` everywhere the composer is merely made
  inert: textarea, click-to-focus overlay, chips, quote card, assistant /
  model / search / reasoning / image-param pickers, paperclip, `addFiles`,
  and the content-area drop zone (`handleDragEnter` / `handleFileDrop`).

`Composer` gets a new `locked` prop for the second role; its `inFlight` prop
keeps only the first role. Composer tests that pass `inFlight: true` keep
working by also passing `locked` where they assert inert controls.

The assistant picker needs no special case: it renders only while no topic
exists, which during a turn is exactly the `composerLocked` window.

## Model default write-back

Drop `inFlight` from the early return in `handleModelChange`
(`ChatView.tsx:1047`) so a pick during generation PATCHes the assistant
default like an idle pick (R2). Seeding (`ChatView.tsx:868`) is keyed on the
URL topic / draft and does not re-run at turn end, so the pick survives the
turn. The running turn already carries its model in the request body.

## Why the lock before `data-topic`

Draft text, attachments (including uploads still in progress, which write
back by key), quote and image params are stored under `draftKey`. For a new
topic that key changes from `draft:<assistant>` to `topic:<id>` mid-stream and
`<Composer key={draftKey}>` remounts, so anything entered before `data-topic`
would vanish from view and resurface in the next new-topic draft. Locking
that short window is simpler and safer than migrating keyed state.

## Accepted side effects

- The header subtitle follows `pickedModel`, so after a mid-turn model change
  it shows the newly picked model while the old one is still answering. The
  streaming message itself is unaffected.
- The "composer is inert while a turn streams" comment in `handleDragEnter`
  is updated to describe the new-topic lock.

## Rollback

Revert the commit; no persisted data changes.
