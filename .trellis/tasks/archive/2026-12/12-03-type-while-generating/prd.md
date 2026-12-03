# Allow typing in the composer while a reply generates

## Goal

While a reply is generating, the user can already write and fully prepare the
next message in the composer (text, attachments, quote, settings) instead of
waiting for the reply to end. Sending still happens manually once the
generation is over; nothing is queued or auto-sent.

## Background (current behavior)

- `Composer.tsx` disables everything while `inFlight`: textarea (`:261`),
  attachment chips (`:236`), quote card (`:248`), click-to-focus overlay
  (`:302`), assistant/model pickers (`:312`, `:318`), paperclip (`:337`),
  search mode (`:358`), reasoning effort (`:364`), image params (`:374`).
  Enter is swallowed while in flight (`:195`); the form submit stops the
  turn (`:183`); the trailing button is Stop while in flight, Send otherwise
  (`:414`).
- `ChatView.tsx:1001` — `inFlight = status submitted|streaming || manualRegen
  || serverActive`; covers send, regenerate, edit-and-regenerate, and a
  server-side turn discovered after reload / from another tab. `canSend`
  requires `!inFlight` (`:1019`). File drag-and-drop is refused while in
  flight (`:1680`, `:1712`). Quoting a selection and "edit this image" already
  work during a turn (`:1652`, `:1658`); only the composer side is inert.
- `handleModelChange` skips saving the pick as the assistant default while in
  flight (`ChatView.tsx:1047`); the branch is unreachable today because the
  picker is disabled then. Model seeding is keyed on the URL topic / draft
  (`ChatView.tsx:868`) and does not re-run when a turn ends, so a pick made
  during generation is not overwritten.
- Search mode and reasoning effort are global store values, image params are
  per draft key; all are read only at send time (`handleSend`,
  `ChatView.tsx:1728`), so changing them cannot affect the running turn.
- A brand-new draft's composer key switches from `draft:<assistant>` to
  `topic:<id>` when `data-topic` arrives mid-stream, and the composer is keyed
  by it (`<Composer key={draftKey}>`). The assistant picker only shows while
  no topic exists (`showAssistantPicker`).

## Requirements

- R1 Composer usable during generation: while a reply generates, the
  textarea, attachments (paperclip, drag-and-drop, paste, chip remove/retry),
  quote card, and the model / search mode / reasoning effort / image params
  pickers are usable. Changes only affect the next send (decided 2026-12-03).
- R2 Model pick during generation is saved as the assistant default exactly
  like a pick made while idle (decided 2026-12-03).
- R3 No sending during generation: Send stays replaced by Stop; Enter does
  not send (unchanged); Stop behaves as today. Once the generation ends, the
  prepared draft is sent normally.
- R4 First send of a new topic: the whole composer (including the assistant
  picker) stays locked until the new topic exists (`data-topic`, usually
  within a second), so nothing typed, attached or picked lands under the
  draft key that is about to be retired. The assistant cannot be changed
  during generation (its picker is hidden once the topic exists).
- R5 Compression stays disabled during generation (unchanged).

## Acceptance Criteria

- [ ] AC1 (R1) During a streaming reply on an existing topic the textarea
      accepts input; files can be attached via paperclip / drop / paste;
      chips can be removed/retried; the quote card can be removed; the model,
      search, reasoning and image-param pickers open and change their value.
- [ ] AC2 (R2) Picking a different model during generation issues the same
      assistant-default update as an idle pick.
- [ ] AC3 (R3) During generation only Stop is shown, Enter sends nothing, and
      Stop still stops the turn; after the turn ends the prepared draft (text,
      attachments, quote, chosen settings) sends with one click / Enter.
- [ ] AC4 (R4) During the first send of a new topic the composer is fully
      locked until the topic id arrives, then unlocks (without the assistant
      picker).
- [ ] AC5 With no generation running, the composer behaves exactly as before.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` pass.

## Out of Scope

- Queuing a message or auto-sending after the reply (dropped 2026-12-03).
- Changing the assistant during generation.
- Compressing history during generation.
