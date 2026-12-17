# Model Preferences (User-Level Default Models)

> Per-user default models for chat, title generation, context compression,
> and translation — landed with `09-20-default-model-preferences`. An
> explicitly set preference wins unconditionally; a stale preference
> (provider/model deleted) silently falls back to the pre-existing behavior.

## Scenario: resolving a user's default model for one of four purposes

### 1. Scope / Trigger

Any change to the four preference slots, the
`/api/account/model-preferences` endpoints, or the consumers (title,
translation, compression, composer model seeding, assistant creation
prefill).

### 2. Signatures

```ts
// src/lib/schemas/model-preferences.ts (isomorphic)
modelPairSchema: { providerConfigId, modelId }
modelPreferencesSchema: { chat?, title?, compression?, translation? }  // each nullish
parseModelPreferences(raw: unknown): ModelPreferences   // dirty JSON → {}

// src/server/services/model-preferences.service.ts
getModelPreferences(userId): Promise<ModelPreferences>
updateModelPreferences(input, actor): Promise<ModelPreferences>
resolveModelPreference(actor, purpose): Promise<ModelPair | null>  // never throws
```

DB: `users.model_preferences` (`text` JSON) nullable — one column for all four
slots, `null` = no preferences. The value domain is guarded by zod on
read/write (same style as the theme columns), so manually edited or
future-shaped data degrades to empty preferences instead of breaking reads.

Endpoints: `GET` / `PATCH /api/account/model-preferences`. PATCH replaces
the whole set; a `null` slot clears it.

### 3. Contracts

- **Availability is enforced only at save time.** PATCH validates every set
  pair that **differs from the stored pair of that slot** against
  `resolveAvailableModels(actor)` and rejects the whole write with
  `VALIDATION_FAILED` 400 `model.notAvailable`. A preference that later goes
  stale is a normal lifecycle event (providers can be deleted), so use-time
  resolution never errors.
- **An unchanged stale slot is kept, not re-validated.** The settings screen
  re-sends all four slots on every change; validating unchanged pairs made one
  stale slot block every save. Moving a stale pair into a *different* slot is
  a change and is still rejected
  (`model-preferences.service.integration.test.ts`).
- **`resolveModelPreference` is the single use-time gate**: returns the pair
  only when it is still in the caller's available-models list, else `null` —
  and the caller takes its own fallback path. Never re-inline this check.
- **Preferences are user-level only.** Every read/write filters by the
  current actor; there is deliberately no instance-level default. Exception:
  guests store four defaults in IndexedDB. Only automatic auxiliary calls
  for shared chats use the operator's slots, validated against shared models.
  Direct chats follow their current model unless overridden locally (see [Demo Mode](./demo-mode.md)).

### 4. Fallback matrix (what "silent fallback" means per consumer)

| Scenario | Preference usable | Preference unset/stale |
|---|---|---|
| Title generation (`title.service.ts`, runner task only) | preference pair | the turn's pair passed by the runner → truncated-text title |
| Translation (`translation.service.ts`) | preference pair | request-body pair → 400 `model.notAvailable` |
| Manual compression (`/api/topics/[id]/compress`) | preference pair | request-body pair → 400 `model.notAvailable` |
| Auto-compression (`/api/chat` route) | preference pair (threshold still uses the SESSION model's `contextTokens`) | session model handle |
| Composer model pick (`resolve-composer-model.ts`) | third chain level | two-level chain (topic last assistant pair → assistant default) |
| New-assistant prefill (`AssistantEditorDialog`, create mode) | `chat` slot prefills the default-model field | no prefill |

The two route schemas that carry a client pair
(`translateMessageRequestSchema`, `compressTopicSchema`) declare the pair
fields **optional**; the clients keep sending them as the fallback. Site title
generation has no invocation route; guest browser titles use a save-only PATCH.

### 5. Good / Base / Bad Cases

- Good: set `title` preference → new topics are named by the preferred
  model; clear it → the first message's model is used again.
- Base: fresh user → `model_preferences` is NULL → every consumer behaves
  exactly as before the feature.
- Bad: throwing when a preferred model was deleted — that would block
  unrelated operations (sending a chat, translating) with an error the user
  cannot act on. Fall back silently; only PATCH surfaces
  `model.notAvailable`.

### 6. Tests Required

- `model-preferences.service.integration.test.ts`: store/read-back,
  whole-set replacement with slot clearing, 400 on unavailable or foreign
  pairs, dirty-JSON degradation, `resolveModelPreference` null on
  unset/stale (stored value left untouched).
- `api/account/model-preferences/route.test.ts`: GET ownership, PATCH
  replace/clear, zod 400, service 400 mapping, 401.
- Consumer coverage: title service (preference wins, client-pair fallback,
  no-pair truncated title), translation integration (preference wins,
  no-pair 400), chat route (auto-compression uses the preference handle,
  threshold unchanged), `resolve-composer-model.test.ts` (third chain
  level), `AssistantEditorDialog.test.tsx` (create-mode prefill, stale
  preference not prefilled), `ModelPreferencesScreen.test.tsx` (four rows,
  save-on-change, per-slot clear, reset-all, zh-CN, every picker disabled
  while a save is in flight).

## Settings UI (`/settings/models`)

Independent settings page (not part of General): four `SettingsRow`s with
`ModelPicker` (`allowClear` = per-slot reset), save-on-change via the
optimistic `useUpdateModelPreferences` mutation (cache snaps, rolls back on
error, failure toast `Errors.actions.saveDefaultModel`). Every picker is
disabled while the query is pending **or a save is in flight**
(`preferences.isPending || update.isPending`): each save is built from the
cache and the rollback restores that one mutation's `previous`, so two
overlapping failed saves left the first one's unsaved optimistic value on
screen. With saves serialized, any sequence of failures ends on the server's
stored preferences. There is also a "Reset all"
button clearing all four slots. `SettingsNav` gains a `settingsNav.models`
tab after General; copy lives in `Settings.Models.*` (en + zh-CN).
