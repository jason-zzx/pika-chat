# Provider Configs

Contracts for `src/server/services/provider.service.ts` and
`src/lib/schemas/provider.ts`.

## Enable / disable (`enabled`)

A provider config can be switched off without deleting it.

### Storage

`provider_configs.enabled` is an `integer` boolean, `NOT NULL DEFAULT true`
(baseline migration `0000`); the default makes every new or imported row
without an explicit value enabled.

### Contracts

- `ownProviderConfigSchema` carries `enabled`;
  `updateProviderConfigSchema` accepts `enabled: z.boolean().optional()`.
  `sharedProviderConfigSchema` does not expose it (read-only view).
- **Availability gates solely through `resolveAvailableModels()`**, which
  filters `eq(providerConfigs.enabled, true)` alongside the own/shared
  visibility `or`. Model pickers, `POST /api/chat`, regenerate, and assistant
  default-model resolution all consume that list (`createChatModelHandle`
  rejects a disabled pair with `model.notAvailable`), so one filter covers
  every path. Do not add per-route enabled checks.
- Disabling an owner-disabled **shared** config hides it from shared viewers
  too — "off" means off for the whole instance.
- `listProviderConfigs` deliberately keeps returning disabled configs **with
  their models** so the settings UI can re-enable them; only model
  availability is gated.

### Tests

`provider.service.integration.test.ts` covers the round trip: disable →
settings list still shows the config with `enabled: false` and its models,
`resolveAvailableModels` empty for both owner and a shared viewer →
re-enable → model resolvable again.

## API format (`api_format`)

Landed with `09-12-provider-api-format-ext`. A provider config speaks exactly
one endpoint format, chosen at create/edit time.

| value | endpoint | default base URL | API key |
|---|---|---|---|
| `openai-compatible` | OpenAI Chat Completions (and compatible relays) | `https://api.openai.com/v1` | optional |
| `claude` | Anthropic Messages | `https://api.anthropic.com/v1` | required |
| `google` | Gemini `generateContent` | `https://generativelanguage.googleapis.com/v1beta` | required |

### Storage

`provider_configs.api_format` is a `text("api_format", { enum: providerApiFormats })`,
`NOT NULL DEFAULT 'openai-compatible'`. The
default means pre-existing rows need no backfill and behave exactly as before.

### Single source of truth

`src/lib/provider-format.ts` owns `PROVIDER_API_FORMATS`,
`DEFAULT_PROVIDER_API_FORMAT`, `PROVIDER_FORMAT_DEFAULTS`
(`defaultBaseUrl` + `apiKeyRequired`), `isProviderApiFormat()` and
`requiresApiKey()`. It is client-safe (no `server-only`) because the form needs
the same defaults the server validates against.

**Adding a format** = one entry there + one `FORMAT_*` arm each in
`provider-factory.ts`, `builtin-search.ts` and `discovery.ts`. The
`Record<ProviderApiFormat, …>` maps make every one of those a compile error
until handled.

### Contracts

- `ownProviderConfigSchema` carries `apiFormat`; `createProviderConfigSchema`
  defaults it; `updateProviderConfigSchema` leaves it optional (an update that
  omits it keeps the stored value). `sharedProviderConfigSchema` deliberately
  does **not** expose it — shared configs publish models, not endpoint details.
- **API key requirement.** A format with `apiKeyRequired` must end up with a
  key. Enforced in the service, for create and update alike, by
  `assertApiKeyAvailable(format, hasKey)`, which throws
  `VALIDATION_FAILED` / `provider.apiKeyRequired` **before** any write:
  - create: `hasKey = apiKey !== null`.
  - update: `hasKey` is computed **after** the patch — an explicit
    `apiKey: null` clears the key (so it counts as absent), an omitted field
    keeps the stored one, a new value replaces it:

    ```ts
    const hasKey =
      input.apiKey === null
        ? false
        : (typeof input.apiKey === "string" && input.apiKey.length > 0) ||
          existing.encryptedApiKey !== null;
    ```

    `requireOwnedConfig` has already loaded the row, so this costs no extra
    query.
  - The rule lives in the service rather than in Zod because update has to read
    the stored row to answer it; keeping both paths together also keeps the
    error key identical. Zod still owns shape.
- **Provider construction** is `createLanguageModel(endpoint, modelId, options)`
  in `src/server/ai/provider-factory.ts`, a
  `Record<ProviderApiFormat, (context) => LanguageModel>`. Only
  `openai-compatible` has `.chatModel`; the anthropic and google providers are
  callable — `provider(modelId)`.

  | format | construction |
  |---|---|
  | `openai-compatible` | `createOpenAICompatible({ name, baseURL, apiKey: apiKey \|\| undefined, includeUsage: true })` |
  | `claude` | `createAnthropic({ baseURL, apiKey })` |
  | `google` | `createGoogle({ baseURL, apiKey })` |

- **Model discovery** is `fetchServedModelIds({ apiFormat, baseUrl, apiKey })`
  in `src/server/ai/discovery.ts`; all three hit `{baseUrl}/models` but differ
  in auth and response shape:

  | format | auth | response |
  |---|---|---|
  | `openai-compatible` | `Authorization: Bearer` (omitted when keyless) | `{ data: [{ id }] }` |
  | `claude` | `x-api-key` + `anthropic-version: 2023-06-01` | `{ data: [{ id }] }` |
  | `google` | `x-goog-api-key` | `{ models: [{ name, supportedGenerationMethods? }] }`, `models/` prefix stripped, entries without `generateContent` dropped (a missing or `null` `supportedGenerationMethods` keeps the model) |

  **Nullability is load-bearing here.** Gemini-compatible gateways answer with
  explicit `null`s for everything the upstream left unset
  (`baseModelId`, `inputTokenLimit`, `supportedGenerationMethods`, …). A schema
  of `z.array(z.string()).optional()` accepts `undefined` but **rejects
  `null`**, which failed the entire listing with `provider.unexpectedResponse`
  even though the endpoint answered HTTP 200 — observed on a self-hosted
  gateway at `/v1beta/models`. Use `.nullish()` for optional numeric/array
  fields in provider response schemas.

  Timeout / status / parse-failure mapping is unchanged: `PROVIDER_ERROR` with
  the existing `provider.*` message keys, upstream bodies never echoed.

### Wrong vs Correct

```ts
// Wrong — a patch that explicitly clears the key still counts as "has a key",
// so a claude config could be saved keyless.
assertApiKeyAvailable(apiFormat, incomingKey || existing.encryptedApiKey !== null);
```

```ts
// Correct — model the state *after* the patch: an explicit null clears, an
// omitted field keeps the stored key.
const hasKey =
  input.apiKey === null
    ? false
    : (typeof input.apiKey === "string" && input.apiKey.length > 0) ||
      existing.encryptedApiKey !== null;
assertApiKeyAvailable(apiFormat, hasKey);
```

```ts
// Wrong — gateways send an explicit `null`, and `.optional()` only permits
// `undefined`, so HTTP 200 responses get rejected as unexpected.
supportedGenerationMethods: z.array(z.string()).optional(),
```

```ts
// Correct
supportedGenerationMethods: z.array(z.string()).nullish(),
```

### Tests

`provider.service.integration.test.ts` covers: explicit format persisted and
read back; keyless claude create rejected with nothing persisted; keyless
openai-compatible create accepted; format switch reusing the stored key;
format switch with no stored key rejected with the row left on its old format;
clearing a claude key rejected; clearing an openai-compatible key allowed.

## addProviderModel metadata overrides

`addProviderModelSchema` is `{ modelId }` merged with
`updateProviderModelSchema.omit({ resetFromCatalog: true })` — every
metadata field (`contextTokens`, `outputTokens`, `inputModalities`,
`outputModalities`, `reasoning`, `reasoningOptions`, `vendorKey`) is
optional on add.

### Contract

- The add dialog only sends fields the user touched (client-side dirty-field
  tracking in `ModelEditorDialog`). Untouched fields stay `undefined` and
  defer to the catalog fill (`fillMetadataForModelId`).
- Any present field overrides the catalog value, and the row is then marked
  `metadataSource: "user"`.
- `vendorKey: null` is an explicit clear, distinct from `undefined`
  (untouched) — the merge must not treat them the same.

### Server merge

```ts
const { modelId, ...overrides } = input;
const fill = await fillMetadataForModelId(modelId);
const hasOverrides = Object.values(overrides).some((v) => v !== undefined);
```

When `hasOverrides`, build metadata field-by-field (`input.x ?? fill.x`,
except `vendorKey` where `null` clears), set `metadataSource: "user"`, and
seed `reasoningOptions` with `SEEDED_REASONING_OPTIONS` if reasoning was
turned on with an empty list. Without overrides the row stays
`metadataSource: "catalog"` with the pure catalog fill.

### Tests

`provider.service.integration.test.ts` asserts both branches: an override
wins over the catalog and marks `metadataSource: "user"`; untouched fields
keep catalog values and the untouched row keeps its non-user source.

## models.dev catalog fetch (`loadCatalog`)

Every catalog fill goes through `loadCatalog` (`src/server/ai/model-catalog.ts`,
`GET https://models.dev/api.json`, `FETCH_TIMEOUT_MS` 20 s). That includes
`hydrateUnsourcedModels`, which `resolveAvailableModels` and the provider
list run on every call. Models the catalog never knows (ollama, vLLM,
llama.cpp…) stay `metadataSource: "default"` and are re-hydrated each time, so
the fetch is on the hot path of sends (resolved twice before admission),
`/api/models`, `/api/providers`, title, translation, assistant and preference
saves.

### Contract

- Success is cached for `CACHE_TTL_MS` (24 h).
- The cache holds what a match returns, not the downloaded JSON: about 11,000
  models take 1.8 MB instead of 13.8. Defaults are applied while loading, unknown
  fields are dropped, and models share equal modality and reasoning arrays.
  `hitToMetadata` therefore returns copies; never hand out a cached array.
  Entries that fail validation are skipped. The module also runs in the browser
  (`src/lib/demo/providers.ts`), so no Node APIs.
- A failure (network, timeout, non-2xx, unparseable body) is memoized in the
  same `cache` as `{ fetchedAt, catalog: null }`, whose TTL is
  `CATALOG_RETRY_MS` (15 min) instead of 24 h: `loadCatalog` returns `null`
  without fetching until then. A `null` catalog means every lookup misses —
  the same fill as an unknown model.
- Concurrent callers share one in-flight fetch (`inflight`, cleared in
  `finally`).
- `hydrateUnsourcedModels` fills all its targets with one
  `fillMetadataForModelIds(ids)` call (one catalog load per batch), never one
  `fillMetadataForModelId` per row.
- `resetModelCatalogCache()` clears the cache (success or failure) and the
  in-flight promise (tests).
- Why: before this, only success was cached and each `default` model awaited
  its own fetch in sequence; with models.dev unreachable, three such models
  added ~60 s to every resolution and ~120 s before a send was admitted.
  Residual (accepted): the first request after each retry window can still wait
  one `FETCH_TIMEOUT_MS`.

### Tests

`model-catalog.test.ts` "catalog failure memo": one failing fetch shared by
concurrent batch and single lookups, no new fetch inside the window, a
successful fetch after it.

## Image-only output (`outputModalities`)

Landed with `11-27-image-gen-fixes`. `outputModalities` decides the execution
path: `isImageGenerationModel` (`image` present, `text` absent) sends a model
to the image bypass, anything containing `text` chats; with `image` as well,
the chat turn requests and stores images in the reply (`11-28`) — see
[Image Generation](./image-generation.md).

### Fill normalization

`fillMetadataForModelId` / `fillMetadataForModelIds` pass every catalog result
through `withImageFamilyOutput(modelId, hit)` (`src/server/ai/model-catalog.ts`).
A "known family" is any id `matchImageFamily` resolves (the `FAMILY_RULES`
table in `src/lib/image-capabilities.ts`).

| catalog result | known family | stored `outputModalities` |
|---|---|---|
| miss | yes | `["image"]` (`metadataSource: "default"`) |
| miss | no | `["text"]` (`defaultModelMetadata()`) |
| contains `image` | yes | `["image"]` |
| contains `image` | no | catalog value (e.g. `openrouter/auto` `[image,text]` → chats) |
| no `image` (e.g. `["video"]`) | either | catalog value |

Every metadata write path inherits this: add, sync, `resetFromCatalog`, and
`hydrateUnsourcedModels` (which still only applies catalog *hits* to
`default` rows — a family-detected miss on an existing row is the migration's
job, not hydrate's). An explicit `outputModalities` on add or update always
wins (`metadataSource: "user"`).

Why: the catalog misses vendor-native ids (`doubao-seedream-4-5-251128`,
`wanx2.1-t2i-turbo`, `qwen-image-plus`, `dall-e-2`) and lists `text` next to
`image` for models that in this system only work through the image endpoint
(`gemini-*-image`, `gpt-image-1.5`, `nano-banana`).

### Editing

`ModelEditorDialog` shows `text` / `image` output chips (ImageIcon — the
input `image` chip's EyeIcon means vision input) with the hint "select only
image for an image-generation model". At least one must be checked
(`Provider.invalidOutputModalities`). Create mode sends `outputModalities`
only when touched (dirty tracking, like every other field); edit mode always
sends it; "Reset from catalog" refreshes the chips. Tokens outside
`["text","image"]` are dropped on save, like unknown input modalities.
`ModelCapabilityIcons` on the settings page shows an ImageIcon for image-only
models.

### Existing rows

Migration `0004_image_only_models.sql` rewrote known-family rows once (see
[Database Guidelines](./database-guidelines.md) "Migrations"): rows whose
outputs contain `image` become `["image"]` regardless of `metadataSource`
(the old UI could not edit outputs, so a `user` row never chose them), and
`["text"]` rows with `NULL`/`default` source become `["image"]`. `user` rows
with `["text"]` are left for the operator.

### Tests

- `model-catalog.test.ts` "image family normalization": every table row.
- `image-only-models-migration.test.ts`: the 0004 statement on seeded rows,
  idempotent.
- `import-postgres.test.ts`: imported family rows end up `["image"]`.
- `ModelEditorDialog.test.tsx`: empty selection blocked, create omits the
  untouched field, edit always sends it, reset refreshes; capability icon.

### Wrong vs Correct

#### Wrong

```ts
// Trusting the catalog verbatim: gemini-2.5-flash-image ([text,image]) flips
// to the chat path under image-only routing and stops producing images.
return (await lookupModelMetadata(modelId)) ?? defaultModelMetadata();
```

#### Correct

```ts
return withImageFamilyOutput(modelId, await lookupModelMetadata(modelId));
```
