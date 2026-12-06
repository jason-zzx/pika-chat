# Image Generation

> Cross-layer contract for images produced by models: a non-streaming bypass of
> the chat pipeline for **image-only** models (`outputModalities` contains
> `image` and not `text`), and image output inside a streaming chat turn for
> **text+image** models (second scenario below). Landed with
> `09-21-image-generation`, extended by `09-24-image-editing` (reference
> images), `11-27-image-gen-fixes` (image-only routing, family normalization,
> download validation, Gemini text-only answers, prompt/quota pre-flight) and
> `11-28-chat-image-output` (chat-turn image output). Complements
> [Chat Attachments](./chat-attachments.md) (generated images are regular
> attachments), [Chat Message Versions](./chat-message-versions.md)
> (regenerate joins the same version group), and
> [Provider Configs](./provider-configs.md) (where `outputModalities` comes
> from and how it is normalized).

## Scenario: a turn on an image-only model

### 1. Scope / Trigger

No new tables, no changes to the `streamText` pipeline. One isomorphic
capability table, one backend image service, and an image branch in the
shared turn preparation/execution that still answers with the UI message
stream protocol.

Modules:

```
src/lib/image-capabilities.ts            family table, matchImageFamily, imageCapabilityFor, isImageGenerationModel (client-safe)
src/server/ai/model-catalog.ts           withImageFamilyOutput: known families stored image-only at fill time
src/server/ai/image/generate.ts          generateImageForEndpoint + per-format adapters + payload mapping + URL download
src/server/ai/image/turn.ts              assertImageGenerationSupported, imagePromptFromParts, resolveImageReferences, runImageTurn
src/server/ai/generation-turn.ts         prepareSendTurn / prepareRegenerateTurn image branches; runGenerationTurn → runImageTurn
src/app/api/chat/route.ts                calls prepareSendTurn (announces the topic via data-topic)
src/app/api/topics/[id]/messages/[messageId]/regenerate/route.ts   calls prepareRegenerateTurn (groupId)
src/server/services/title.service.ts     image-model short-circuit
src/server/ai/attachments.ts             assistant file parts dropped from the payload
src/server/db/migrations/0004_image_only_models.sql   one-time backfill (also run by the PostgreSQL importer)
```

### 2. Signatures

```ts
// lib/image-capabilities.ts — client-safe, same role as provider-format.ts
type ImageSizeMode = "openai-size" | "aspect-ratio" | "freeform";
type ImageModelCapability = {
  sizeMode: ImageSizeMode;
  sizes: string[];        // openai-size/freeform: "WxH" tiers; aspect-ratio: "1:1"
  nMax: number;
  qualities?: string[];   // OpenAI-style tiers
  imageSizes?: string[];  // Gemini imageConfig.imageSize tiers ("1K"|"2K"|"4K")
  freeform?: ImageFreeformConstraints;  // freeform only: { divisibleBy?, ratioMin?, ratioMax?, minSide?, maxSide?, minPixels?, maxPixels? }
  imageInput?: {                        // reference-image input; absent = text-to-image only
    max: number;
    openAiTransport: "edits" | "generations-param";  // wire shape when apiFormat is openai-compatible
  };                                    // google format ignores openAiTransport (always inlineData)
};
isImageGenerationModel(outputModalities: readonly string[]): boolean  // image && !text — the ONLY routing predicate
matchImageFamily(modelId: string): ImageModelCapability | null        // known family, or null
imageCapabilityFor(modelId: string): ImageModelCapability             // matchImageFamily(id) ?? DEFAULT_IMAGE_CAPABILITY
validateFreeformSize(size: string, constraints?: ImageFreeformConstraints): boolean  // shared by turn.ts, image-params.ts, and the picker
DEFAULT_IMAGE_CAPABILITY  // freeform (no constraints), 5 preset ratios, nMax 1

// server/ai/image/generate.ts
type GeneratedImage = { bytes: Buffer; mediaType: string };  // png/jpeg/webp/gif
type ImageGenParams = { prompt: string; size?: string; n: number; quality?: string; imageSize?: string; references?: GeneratedImage[] };
type ImageGenResult = { images: GeneratedImage[]; text?: string };
  // images is empty ONLY when text is present (google text-only answer)
generateImageForEndpoint(endpoint, modelId, params, signal?): Promise<ImageGenResult>

// server/ai/image/turn.ts
assertImageGenerationSupported(apiFormat, modelId, image: ImageGenerationParams | undefined, prompt: string): void
imagePromptFromParts(parts: ChatUIMessage["parts"]): string
  // "quote\n\ntext"; quote alone or text alone when the other is absent; no <quote> tag
resolveImageReferences(fileParts, actor, modelId): Promise<{ parts: ChatFilePart[]; references: GeneratedImage[] }>
  // ownership check + graded 400s + byte read; returns [] references for a text-only prompt
runImageTurn({ actor, handle, providerConfigId, modelId, image, prompt, references?,
  topicId, messageId, signal }, hooks: TurnHooks): Promise<void>
```

Request schema: `chatRequestSchema` and `regenerateMessageRequestSchema` both
carry an optional `image: { size?, n?, quality?, imageSize? }`
(`imageGenerationParamsSchema` in `src/lib/schemas/chat.ts`). All fields are
optional — old clients are unaffected.

### 3. Contracts

**Routing is image-only.** `isImageGenerationModel` (`image` present, `text`
absent) is the single predicate for every image decision: the three
`generation-turn.ts` branches, `Composer`/`ChatView` image mode and
`imageInputMax`, the `ModelPicker` badge, the settings-page capability icon,
and the title short-circuit. A model whose outputs include `text` — e.g.
`openrouter/auto` (`[image,text]`) or Google `deep-research-*`
(`[text,image]`) — is a chat model. When its outputs also include `image`, the chat
turn asks for and stores images in the reply — see
[Scenario: model images in a chat turn](#scenario-model-images-in-a-chat-turn).

**Capability resolution is two-layered.** Provider listing endpoints do not
return image parameters, so:

- *Modality* (does this model take the image path) is `provider_models.output_modalities`,
  filled from the models.dev catalog and **normalized for known families**
  (see [Provider Configs](./provider-configs.md) "Image-only output"),
  user-overridable in `ModelEditorDialog`.
- *Parameter support* (sizes/counts/qualities/reference input) comes from
  the static family table in `image-capabilities.ts`. The table matches the
  lowercase last path segment of the model id (`google/gemini-2.5-flash-image`
  → `gemini-2.5-flash-image`); **rule order is priority** — more specific
  families precede broader ones (`gpt-image-2.5`/`gpt-image-2-5` before
  `gpt-image-2` before `gpt-image-1`; `nano-banana-pro`/`nano-banana-2`
  before plain `nano-banana`); unknown models land on
  `DEFAULT_IMAGE_CAPABILITY` (freeform presets + custom "WxH" input, nMax 1).
  The composer renders options from the same table the server validates
  against — one source, both sides.

Freeform is not always unconstrained: gpt-image-2/2.5 require both sides
divisible by 16 with aspect ratio within 1:3–3:1 and no side above 3840;
seedream-4.5/5.0-lite and the qwen-image-2.0/3.0 families bound the **total
pixel count** instead (`minPixels`/`maxPixels` — e.g. 1024×1024 is rejected on
seedream-4.5). The wan families split three ways (DashScope docs, 2026-09):
`wan2.7-image-pro` allows 768²–4096² total pixels at ratios 1:8–8:1, every
other `wan2.*` id caps at 2048² (ratio bounds for 2.5/2.6 are tighter
upstream; we stay permissive and let the 400 pass through), and legacy `wanx*`
(2.1 and below) is bounded **per side** to [512, 1440] via `minSide`/`maxSide`
— the qwen fixed-tier table never applies to wan ids. Such families carry
`freeform` constraints, and `validateFreeformSize` enforces them in three
places: the picker's custom-size input, the pre-send sanitize, and the
server-side `assertImageGenerationSupported` backstop (400
`image.invalidParams`). The default family stays unconstrained. Gemini splits
by generation: gemini-3-pro-image / 3.1-flash-image / nano-banana-pro /
nano-banana-2 take 15 aspect ratios and 1K/2K/4K, while
gemini-2.5-flash-image / 3.1-flash-lite-image / nano-banana /
nano-banana-2-lite take 10 ratios and 1K only — offering 2K/4K on the latter
would surface as an upstream 400.

**Pre-flight placement.** Both `prepareSendTurn` and `prepareRegenerateTurn`
run the image branch after `requireModelForActor`, before any topic, message,
or generation row exists — a rejected turn leaves nothing behind:

```
isImageGenerationModel(selected.outputModalities)
  ├─ resolveImageReferences(fileParts, actor, modelId) — graded validation:
  │    capability.imageInput absent        → 400 image.attachmentUnsupported
  │    count > imageInput.max              → 400 image.tooManyReferences {max}
  │    any part not image/*                → 400 image.referenceNotImage
  │    (owned parts are canonicalized; bytes read via getFilesByIds + getFileStorage())
  ├─ assertImageGenerationSupported(apiFormat, modelId, image, imagePromptFromParts(parts))
  │    claude                              → 400 model.imageUnsupported
  │    prompt.trim() === ""                → 400 image.promptRequired
  │    size/n/quality/imageSize            → 400 image.invalidParams {param}
  └─ assertUploadQuota(actor, 1)           → 413 file.quotaExceeded (already full)
```

The send path takes the prompt parts from the request (`data-quote` + `text`);
regenerate takes them from the edit when there is one, else from the last user
message of the frozen history. The quota pre-check only rejects an
already-full quota: no output size is estimated, and `uploadFile` still
enforces the quota per image.

**Execution.** `runGenerationTurn` re-resolves the model, and for an
image-only model loads the last user message of the frozen turn, re-resolves
its references, and calls `runImageTurn` with
`imagePromptFromParts(promptMessage.parts)`. The bypass skips everything
text-pipeline-only: history/compression, tools, attachment routing,
reasoning, system prompt.

**Prompt assembly.** `quoteText + "\n\n" + userText`; the quote alone or the
text alone when the other is missing. No `<quote>` tag (the chat path's
`model-messages.ts` wrapping): an image model draws the tag as text.

**Regenerate.** Same gate and same `runImageTurn`; the answer joins the target
version group via `groupId` (`is_selected` switching is the existing
mechanism). Reference images are re-resolved from the same user message's
file parts — a reference deleted since the original turn fails with the
resolver's NOT_FOUND. No `data-topic` chunk — the stream id rides in the
`x-pika-stream-id` header as on the streaming regenerate route. `/api/chat`
instead announces the (possibly freshly created) topic via `data-topic`.

**The response speaks the UI message stream protocol.** A single
non-streaming generation still produces a UI message stream: `start` carries
the pre-allocated assistant message id (follow-up actions reference it), each
image is written as a `file` chunk, accompanying text as text chunks, and
`finish` carries `messageMetadata` `{ providerConfigId, modelId, createdAt }`.
The client's consumption path is byte-identical to streaming.

**Generated images are regular attachments.** Each image goes through
`file.service.uploadFile` (owner = actor, quota via `assertUploadQuota`,
storage backend, `files` row, filename `<model>-<timestamp>[-<n>].<ext>` by
media type) with `skipSizeLimit: true` — the per-file upload cap
(`FILE_UPLOAD_MAX_MB`) guards user uploads, and a 4K render legitimately
outgrows it; the storage quota still applies. Images land on the assistant
message as ordinary `chatFilePart`s (`url: /api/files/<id>`). Delete cascade
and the orphan sweep apply with zero extra wiring.

**Mid-batch cleanup belongs to the runner.** Images upload one at a time and
each one enters `generatedParts` (hence `generatedFileUrls`) right after its
upload. A later upload failure (quota, storage) or a stop that lands *between*
generation and the upload loop (the loop checks `abortSignal.aborted` before
each upload) ends the turn `failed` / `stopped` with those URLs, and the
runner's `cleanupGeneratedFiles` deletes them once finalization decides the
answer is not kept. `runImageTurn` never deletes its own uploads: doing both
deleted every file twice (NOT_FOUND warnings), and a shutdown-abandoned write
must keep files a checkpoint may still reference.

**Persistence is all-or-nothing.** `runImageTurn` runs under the generation
runner and hands its completed parts/generated file URLs to the common
finalizer. Failed turns persist `outcome: "failed"` + scrubbed `errorMessage`;
stopped image turns persist `outcome: "stopped"` without a partial image batch.
A google text-only answer persists `outcome: "completed"` with a single text
part. `POST /api/chat/stop` targets the durable generation ID; browser
disconnect only unsubscribes, never cancels the image request.

**Unresolved terminal writes are not failed batches.** Retain uploaded files
while finalization retries. A transaction that committed but lost its response
must keep the already-referenced images. Cleanup follows the authoritative
stop/delete/failure decision, not the local DB exception. Deletion winning
against finalization cannot recreate messages. See
[Chat Generation Lifecycle](./chat-generation-lifecycle.md); regression cases
live in `generation-execution.integration.test.ts`.

**Provider dispatch.** `FORMAT_ADAPTERS` is a
`Record<ProviderApiFormat, ImageAdapter | null>` keyed exhaustively like
`provider-factory.ts` — adding a format fails compilation here. `claude` is
`null`; the pre-flight gate rejects claude image models, and the `null` arm is
a defensive backstop.

| format | endpoint | notes |
|---|---|---|
| `openai-compatible` | `POST {baseUrl}/images/generations` | `response_format: "b64_json"` always requested. b64 payloads get their media type sniffed from magic bytes (png/jpeg/webp/gif), falling back to png. A gateway answering `url` is downloaded server-side (see "URL download"). Key optional, like discovery. **With references**, the family's `imageInput.openAiTransport` picks the wire shape: `"edits"` switches to `POST {baseUrl}/images/edits` as `multipart/form-data` (`image[]` Blob fields with filename+type — the official SDK shape; `size`/`quality`/`n` only when set; no mask/input_fidelity/background exposure), `"generations-param"` stays on `/images/generations` and adds `image: string[]` of base64 **data URLs** (never `/api/files/<id>` — an authenticated intranet URL the provider cannot fetch). Without references the request is byte-identical to before. |
| `google` | `POST {baseUrl}/models/{model}:generateContent` | `generationConfig.responseModalities: ["TEXT","IMAGE"]`; `imageConfig.aspectRatio`/`imageSize` only for aspect-ratio models. One image per call, so `n` fans out into `n` parallel requests merged into one message (each carrying the references). References prepend as `inlineData` parts before the text part. `inlineData` parts → images, `text` parts → text; parts flagged `thought: true` (Gemini 3 thinking) are skipped. See "Gemini results". |

`imageInput.max` values are documentation-derived; the gpt-image `edits`
transport is empirically verified (2026-09-24), the Gemini and Seedream
families ship unverified with the upstream 400 pass-through as the backstop —
if a family turns out wrong, blanking its `imageInput` field is the minimal
rollback.

**URL download (SSRF).** The URL is provider-controlled and every member can
create a provider config, so only the *content* is trusted:

- The body is read chunk by chunk and aborted past
  `MAX_DOWNLOADED_IMAGE_BYTES` (50 MiB) → 502 `provider.unexpectedResponse`.
- The bytes must sniff as png/jpeg/webp/gif, else 502
  `provider.unexpectedResponse` and nothing is stored. The sniffed type is the
  stored media type; the response `Content-Type` is ignored.
- No address filtering: reaching intranet hosts is normal for a self-hosted
  deployment and matches the `baseUrl` policy. Content validation closes the
  echo channel (internal JSON/HTML can no longer be read back as a "file");
  the remaining blind GET is the same class `baseUrl` already allows.
- No scheme allowlist: Node's fetch only performs `http(s)` and `data:`
  (`file:` → "not implemented", `ftp:` → "unknown scheme", both rejected as
  `fetch failed`, mapped to `provider.unreachable`). `data:` URLs, which some
  gateways put in the `url` field, decode locally.
- Never log the URL (it may be a signed link).

**Gemini results.** The `n` requests run under `Promise.allSettled`:

- Images and text from every fulfilled request are merged (texts joined with
  a blank line).
- At least one image, or text only → returned; a text-only answer (refusal,
  clarifying question) becomes a completed message with that text and no
  images.
- Nothing at all and some request rejected → the first rejection is rethrown
  unchanged (keeps the provider-error mapping; an abort rejects every request,
  so a stop still ends `stopped`).
- Nothing at all and no rejection → 502 `image.blocked` `{reason}` when
  `promptFeedback.blockReason` or a non-`STOP` candidate `finishReason` is
  present, else 502 `provider.unexpectedResponse`.

**Timeout.** `AbortSignal.any([callerSignal, AbortSignal.timeout(290s)])`.
290 s, not 300 s: Node's bundled undici (7.30.2 on Node 24) defaults
`headersTimeout`/`bodyTimeout` to 300 s, and non-streaming image endpoints
send headers only when the render is done — our signal must fire first so the
error is `provider.timedOut` instead of a generic `fetch failed`. Going above
300 s would need a custom dispatcher. The runner has no stall watchdog for
running rows, so nothing else cuts the turn earlier.

**`imageSize` is google-only.** The resolution tier has no openai-compatible
counterpart, so `runImageTurn` strips it before dispatching when
`apiFormat !== "google"` — otherwise a gateway serving a Gemini image model
over the images endpoint would silently render 1K while the user picked 2K.

**Title short-circuit.** The title fallback pair is the composer's current
model; when `isImageGenerationModel` holds for it, `generateText` is
guaranteed to fail and burn the 20 s timeout, so `title.service` goes straight
to the truncated-text title. A text+image model titles through the LLM. An
explicit title preference naming an image model is honored as-is — the
existing catch degrades it to the same fallback.

### 4. Validation & Error Matrix

| Condition | code | status | messageKey |
|---|---|---|---|
| image model on a `claude` config | `VALIDATION_FAILED` | 400 | `model.imageUnsupported` |
| prompt (quote + text) empty after trim | `VALIDATION_FAILED` | 400 | `image.promptRequired` |
| message carries a file part, model has no `imageInput` capability | `VALIDATION_FAILED` | 400 | `image.attachmentUnsupported` |
| reference images exceed `imageInput.max` | `VALIDATION_FAILED` | 400 | `image.tooManyReferences` (`{max}`) |
| reference part is not `image/*` | `VALIDATION_FAILED` | 400 | `image.referenceNotImage` |
| size/n/quality/imageSize outside the capability table | `VALIDATION_FAILED` | 400 | `image.invalidParams` (`{param}`) |
| storage quota already full at pre-flight | `QUOTA_EXCEEDED` | 413 | `file.quotaExceeded` |
| provider non-2xx | `PROVIDER_ERROR` | 502 | `provider.*` via `describeProviderError`; a 400's legal-values text passes through scrubbed-verbatim |
| malformed/empty provider response (no images, no text) | `PROVIDER_ERROR` | 502 | `provider.unexpectedResponse` |
| Gemini returned nothing and reported a block reason | `PROVIDER_ERROR` | 502 | `image.blocked` (`{reason}`) |
| downloaded body over 50 MiB or not an image | `PROVIDER_ERROR` | 502 | `provider.unexpectedResponse` |
| download URL scheme other than http(s)/data | — | 502 | `provider.unreachable` (fetch rejects it) |
| generation exceeds 290 s | — | 502 | `provider.timedOut` |
| quota exceeded while storing a generated image | `QUOTA_EXCEEDED` | 413 | `file.quotaExceeded` |
| generation fails after the stream opened | — | 200 | failed assistant row: `outcome: "failed"` + `errorMessage`, delivered in-stream |
| user stops / client aborts | — | 200 | assistant row persisted with `outcome: "stopped"`, no parts |

Every 400/413 row above the provider rows throws in `prepare*Turn`, **before**
any persistence. Freeform models additionally accept any `WxH` custom size
(`FREEFORM_SIZE_PATTERN`) beyond their presets.

### 5. Good / Base / Bad Cases

- **Good**: gemini image model, n=2 → two parallel `generateContent` calls →
  two `uploadFile` rows → one assistant message with two file parts,
  delivered over a stream the client already speaks.
- **Good**: gemini answers "Which style do you want?" with no image →
  completed assistant message showing that text.
- **Base**: unknown image-only model id → `DEFAULT_IMAGE_CAPABILITY`
  (freeform, nMax 1); custom `1536x640` passes the server gate verbatim.
- **Base**: n=2, one request 500s → the message carries the one image.
- **Bad**: routing on `outputModalities.includes("image")` — sends
  `openrouter/auto` to `/images/generations`.
- **Bad**: storing a gateway's `url` response without sniffing — an internal
  JSON endpoint becomes a downloadable "image".
- **Bad**: routing assistant file parts back into the model payload, or
  building a second response protocol for the single-shot answer.

### 6. Tests Required

- `image-capabilities.test.ts`: every family hit, case/prefix variants,
  unknown model → default, rule-order priority (incl. `nano-banana*` and
  `gpt-image-2-5*`), `isImageGenerationModel` truth table (`[image]` true,
  `[text,image]` false, `[text]` false).
- `model-catalog.test.ts`: family normalization (catalog miss + family →
  `["image"]`; catalog `[text,image]` + family → `["image"]`; non-family
  `[image,text]` untouched; family with catalog `["video"]` untouched).
- `server/ai/image/generate.test.ts`: per-format request body shapes,
  b64_json and url responses, Gemini mixed inlineData+text, timeout/abort,
  non-2xx → `APICallError` mapping, `.nullish()` tolerance of explicit
  `null`s. References: google `inlineData` parts precede the text part;
  `edits` multipart field set; `generations-param` `image` data URLs;
  no-references bodies byte-identical. Download: non-image bytes and >50 MiB
  rejected as `provider.unexpectedResponse`; `ftp:`/`file:` rejected by fetch;
  `data:` decoded; sniffed type beats `Content-Type`. Gemini: text-only →
  `{images: [], text}`; `blockReason` → `image.blocked`; partial failure keeps
  the successes; all failing rethrows the first error; texts merged.
- `server/ai/image/turn.test.ts`: `imagePromptFromParts` quote+text, quote
  only, text only.
- `generation-execution.integration.test.ts`: a `[text,image]` model runs a
  text turn; empty prompt / attachment-only send / attachment-only regenerate
  → `image.promptRequired` with no writes; full quota → 413 on send and
  regenerate with no provider call and no writes; the quote reaches the
  provider prompt; failure persisted as `failed` + `errorMessage`; reference
  byte resolution; regenerate re-resolves references from the source message
  and refuses one that was deleted, before any write.
- `attachments.test.ts`: assistant-role file parts dropped (also on the
  no-user-attachment fast path), a parts-less assistant message removed.
- `title.service` test: image-only fallback pair never calls `generateText`;
  a `[text,image]` fallback pair does; explicit image-model preference still
  goes through the catch fallback.

### 7. Wrong vs Correct

#### Wrong

```ts
// "Can output images" is not "is an image generator": openrouter/auto and
// deep-research list image output next to text and must keep chatting.
const isImage = selected.outputModalities.includes("image");
```

#### Correct

```ts
const isImage = isImageGenerationModel(selected.outputModalities); // image && !text
```

#### Wrong

```ts
// Trusting the gateway's Content-Type (or falling back to png) turns the
// download into an echo channel for any internal response.
return { bytes: Buffer.from(await response.arrayBuffer()),
         mediaType: normalizeMediaType(response.headers.get("content-type")) };
```

#### Correct

```ts
const mediaType = sniffImageMediaType(bytes); // png/jpeg/webp/gif or null
if (!mediaType) {
  throw unexpectedResponse();
}
```

#### Wrong

```ts
// Feeding the whole selected history to the model on a mixed-model topic.
// Assistant messages carry generated images as file parts; routing them back
// kills the topic three ways: a text-only model 400s with
// file.imageRequiresVision, the google adapter throws on an assistant-role
// image it cannot serialize, and stripping them leaves an empty assistant
// turn the provider rejects.
const modelMessages = await toModelMessages(history);
```

#### Correct

```ts
// resolveAttachmentsForModel drops assistant-role file parts outright (they
// are model output, not input) and removes a message left with no parts.
if (message.role !== "user") {
  partsChanged = true;
  continue;  // generated-image output: never routed back into the payload
}
```

#### Wrong

```ts
// A Gemini-compatible gateway answers with explicit `null` for unset fields;
// `.optional()` permits only `undefined`, so HTTP 200 responses get rejected
// as unexpected. Same lesson as discovery (provider-configs spec).
inlineData: z.object({ data: z.string().optional() }).optional(),
```

#### Correct

```ts
inlineData: z.object({ data: z.string().nullish() }).nullish(),
```

### Design Decisions

**A bypass, not a pipeline.** Image-only models get one non-streaming call
that skips history, compression, tools, and attachment routing — none of
which mean anything to a single-shot generator. The cost is duplicated topic
resolution in the branch; the win is that `streamText` and its retry/failure
machinery stay untouched.

**Image-only routing, families normalized at fill time** (`11-27`). The
runtime rule stays a pure modality check so the editor's output chips have
one meaning ("only image checked = image model"). Known families whose catalog
entry also lists `text` (gemini-image, gpt-image-1.5, nano-banana) are stored
image-only by the catalog fill and migration `0004`, because in this system
they only work through the image endpoint. Re-evaluated when chat-turn image
output landed (`11-28`): the families **stay image-only** and no new migration
was written — the image bypass keeps the size/resolution/count picker, and a
user who wants conversational image output (e.g. Gemini image models on
OpenRouter, which only serves them through `chat/completions`) ticks `text`
next to `image` in `ModelEditorDialog`.

**One response protocol.** The answer is delivered through
`createUIMessageStream` so the client's consumption, persistence, and
reseed logic are byte-identical to streaming.

**Static capability table, not DB config.** Parameter support lives in code
(`image-capabilities.ts`) with a freeform escape hatch (custom "WxH" input)
covering the long tail. A DB-backed table would add admin surface for data
that changes at the pace of model releases — code review pace.

**Generated images are just attachments.** Reusing `uploadFile` means quota,
storage backends (local/S3), orphan sweep, delete cascade, and the
management page all work with zero image-specific code.

**Content validation, not address filtering, for downloads** (`11-27`).
Self-hosted deployments legitimately reach intranet services; the threat is
reading responses back, which magic-byte validation removes.

**Params are not persisted on the message.** No "reuse these settings" on
generated messages (YAGNI); the composer's per-draft picks are session-only
client state.

## Scenario: model images in a chat turn

### 1. Scope / Trigger

Landed with `11-28-chat-image-output`. A text turn (`runTextTurn`) on a model
whose `outputModalities` contain both `text` and `image` may return images
interleaved with its text. Before this, the SDK's data-URL `file` chunks were
stored verbatim (no quota, base64 rewritten on every checkpoint) and then
silently dropped on read by `chatFilePartSchema`'s `/api/files/<id>` regex —
images showed live and vanished on reload. Cross-layer: request options,
stream transforms, upload/quota, the chunk accumulator, persistence and the
message renderer.

```
src/server/ai/require-model.ts      imageOutput option → handle.imageOutput (the single switch)
src/server/ai/chat-model.ts         ChatModelHandle.imageOutput; threads the option to the factory
src/server/ai/provider-factory.ts   openai-compatible: transformRequestBody adds `modalities`
src/server/ai/chat-image-output.ts  openAiCompatibleImagesTransform, persistChatImages
src/server/ai/generation-turn.ts    runTextTurn wiring (providerOptions, raw chunks, transforms, abort)
src/server/ai/generation-stream.ts  ChatChunk file variant with filename; applyChunk / partChunks
src/server/ai/image/turn.ts         generatedImageFilename (shared with the image bypass)
src/server/ai/image/generate.ts     downloadImage (exported; shared validation)
src/components/chat/MessageItem.tsx images as content blocks in part order
```

### 2. Signatures

```ts
// require-model.ts — only runGenerationTurn passes imageOutput: true
requireModelForActor(pair, actor, options?: { builtinSearch?: boolean; imageOutput?: boolean })
  // handle.imageOutput = options.imageOutput === true && selected.outputModalities.includes("image")
createChatModelHandle(pair, actor, options?: { builtinSearch?: boolean; imageOutput?: boolean })
  // → ChatModelHandle { …, imageOutput: boolean }  (default false)
createLanguageModel(endpoint, modelId, options?: { builtinSearch?: boolean; imageOutput?: boolean })

// chat-image-output.ts
openAiCompatibleImagesTransform<TOOLS>(signal: AbortSignal): StreamTextTransform<TOOLS>
persistChatImages({ actor, modelId, startedAt, signal }): TransformStream<ChatChunk, ChatChunk>

// generation-stream.ts — the server's own file chunk carries the stored filename
type ChatChunk = UIMessageChunk<ChatMetadata, ChatDataParts>
  | { type: "file"; url: string; mediaType: string; filename?: string };

// image/turn.ts
generatedImageFilename(modelId, at: Date, index: number | undefined, mediaType): string
  // `<model>-<YYYY-MM-DD-HH-MM-SS>[-<n>].<ext>`; image bypass: index only for batches > 1;
  // chat turn: always the 1-based image count of the turn (total unknown while streaming)
```

### 3. Contracts

**One switch, decided once.** `requireModelForActor` computes
`handle.imageOutput`; `runTextTurn` reads only the handle:

| `apiFormat` | request side when `handle.imageOutput` | response side |
|---|---|---|
| `google` | `providerOptions.google.responseModalities: ["TEXT","IMAGE"]` | SDK emits `file` / `reasoning-file` stream parts itself |
| `openai-compatible` | `transformRequestBody` adds `modalities: ["image","text"]` (provider-level option, set at model construction) | `includeRawChunks: true` + `openAiCompatibleImagesTransform` |
| `claude` | nothing | nothing |

Title, translation and compression build their handles without the option, so
they never request images. A model without `image` in its outputs produces a
byte-identical request (`providerOptions: {}` resolves exactly like
`undefined` in both providers). `transformRequestBody` is used instead of
`providerOptions[<name>]` because the latter's key is derived by the SDK from
the config name (`name.split(".")[0].trim()`).

**Pipeline.**

```
streamText({ abortSignal: AbortSignal.any([hooks.signal, imageAbort.signal]),
             includeRawChunks: openai-compatible && imageOutput,
             experimental_transform: [openAiCompatibleImagesTransform?, stripToolCallMarkupTransform?] })
  → toUIMessageStream(...)            file / reasoning-file → data-URL UI chunks
  → .pipeThrough(persistChatImages)   every text turn, every format
  → writer.merge → pump → applyChunk  (synchronous; sees canonical URLs only)
```

**OpenRouter-style `delta.images`.** The openai-compatible provider's strict
`delta` schema strips non-standard fields, so images are read from the raw
chunk with one boundary `safeParse` of
`{ choices: [{ delta: { images: [{ image_url: { url } }] } }] }` (a chunk
without images fails the parse and yields nothing). Each url goes through
`downloadImage` (http(s)/data, 50 MiB cap, magic-byte sniff) and becomes a
`file` stream part (`DefaultGeneratedFile`). The provider streams one text
block at a time under one id, so the transform **splits the text around the
image**: an image closes the open block (`text-end`), the provider's own later
`text-end` for that block is dropped, and further deltas of the same id
continue under `${id}-${n}` with a synthesized `text-start`. Without the split,
`applyChunk` appends the later deltas to the earlier part and the image lands
after all the text.

> **Warning**: the `delta.images` shape is implemented from memory of the
> OpenRouter API and the fake provider mirrors it; it was not verified against
> a live response when this landed (`11-28` AC13). If real chunks differ, fix
> `rawImagesSchema` and the harness fixture together.

**Upload before publish.** `persistChatImages` runs on the UI chunk stream for
every text turn so no data URL reaches subscribers, checkpoints or the row:

- `reasoning-file` (thought / draft images) → dropped: not published, not
  stored, no quota.
- `file` → `downloadImage(chunk.url)` (decodes the data URL locally; size cap;
  the sniffed type is the stored type) → `uploadFile(…, actor, { skipSizeLimit:
  true })` (storage quota applies) → `{ type: "file", url: "/api/files/<id>",
  mediaType, filename }`.
- The upload happens before `pump`, so `applyChunk` stays synchronous; later
  chunks queue behind the upload (backpressure by design).
- `applyChunk` copies `filename` onto the stored part and `partChunks` replays
  it on resume. The client SDK reducer ignores the extra field, so a live part
  has no filename until reload (only alt text / preview title; downloads take
  the name from `Content-Disposition`).
- `message_file_refs` triggers pick the reference up from `parts` at the next
  checkpoint/final write; delete cascade and the 24 h orphan sweep apply.

**Failure.** An error thrown in `persistChatImages` errors the merged stream
and reaches `createUIMessageStream`'s `onError` (`writer.merge`'s
`.catch(handleError)`), which records `failure.describe(error)` **first** and
then calls `imageAbort.abort()`. The order keeps the upload error as the
turn's text; the explicit abort is needed because `void result.consumeStream()`
reads its own tee, so an errored UI stream alone would let the provider keep
streaming. The outcome still derives from `hooks.signal` (not the combined
signal), so the turn ends `failed`, not `stopped`. Parts already produced
(text, earlier images) persist with the failed row; output after the failing
image is discarded. No send-time quota pre-check — a chat model may never
produce an image, and a full quota must not block text answers.

**Lifecycle.** Chat-turn images are **not** reported as `generatedFileUrls`:
failed and stopped text turns keep their parts, and those parts reference the
images. A target deleted mid-turn leaves the uploaded rows unreferenced for
the orphan sweep.

**Replay is unchanged.** `resolveAttachmentsForModel` still drops every
assistant file part (no thought-signature persistence); multi-turn editing
goes through "edit this image", which stages the canonical url as a user
attachment.

**Not handled:** images embedded as markdown data URLs in the text,
non-streaming `message.images` (chat turns always stream), image parameters
(size/aspect ratio) on the chat path, and pre-existing rows that already hold
data-URL parts (still filtered on read; no migration).

### 4. Validation & Error Matrix

| Condition | code / messageKey | turn outcome |
|---|---|---|
| storage quota exceeded while storing an image | `QUOTA_EXCEEDED` 413 `file.quotaExceeded` | `failed`; prior parts kept; provider aborted |
| image bytes not png/jpeg/webp/gif, or > 50 MiB | `PROVIDER_ERROR` 502 `provider.unexpectedResponse` | `failed`; nothing stored for that image |
| gateway image URL answers non-2xx | `APICallError` → `provider.*` | `failed` |
| gateway rejects `modalities`, or google rejects `IMAGE` | provider 400 passthrough | `failed` before output — untick `image` on the model |
| user stops after an image was stored | — | `stopped`; image part and file row kept |
| topic deleted mid-turn | — | message not stored; uploaded rows reclaimed by the orphan sweep |

### 5. Good / Base / Bad Cases

- **Good**: openai-compatible stream "A", `delta.images` (png), "B" → parts
  `[text A, file /api/files/<id>, text B]`, one owned `files` row, one ref, no
  `data:` anywhere in the stored JSON, readable via `listTopicMessages`.
- **Good**: google `inlineData` between two texts → same shape; a
  `thought: true` image alongside adds no part and no row.
- **Base**: a `[text]` model → request bodies unchanged, no raw chunks, the
  persist transform passes everything through.
- **Bad**: letting the SDK's data-URL `file` chunk reach `applyChunk` — base64
  in every checkpoint, then invisible after reload.
- **Bad**: enqueuing the image between deltas of one open text id — the text
  after the image renders before it.

### 6. Tests Required

- `chat-image-output.integration.test.ts` (real runner + fake provider):
  `modalities` only for `[text,image]` chat calls and never on the runner's
  title call; google `responseModalities` only for `[text,image]`;
  openai-compatible and google ordering, ownership, refs, no `data:`, reload;
  thought image dropped; full quota → `failed` with the quota text, text before
  the image kept, no row, provider connection aborted; non-image bytes →
  `failed` with `provider.unexpectedResponse`; stop after the image keeps it;
  next turn does not send the assistant image; the image reused as a user
  attachment reaches the model; transform unit case — image closes block `a`,
  the provider's own `text-end a` is dropped, block `b` stays balanced.
- `generation-stream.test.ts`: `filename` survives `applyChunk` and the resume
  prefix.
- `src/test-utils/generation-harness.ts` fixtures: `TEST_PNG` is a real PNG
  (sniffing rejects fake strings); `deltas` accepts `{ images: [url] }`;
  `googleParts` scripts `:streamGenerateContent?alt=sse`.

### 7. Wrong vs Correct

#### Wrong

```ts
// The SDK's file chunk is a data URL: it skips upload and quota, bloats every
// checkpoint, and fails chatFilePartSchema on read.
writer.merge(toUIMessageStream({ stream: result.stream, … }));
```

#### Correct

```ts
writer.merge(
  toUIMessageStream({ stream: result.stream, … }).pipeThrough(
    persistChatImages({ actor, modelId: input.modelId, startedAt, signal: turnSignal }),
  ),
);
```

#### Wrong

```ts
// Reusing the image-bypass cleanup for chat images: a failed or stopped text
// turn keeps its parts, so reclaiming the files breaks images it still shows.
await hooks.finalize({ outcome, errorMessage, generatedFileUrls: uploadedUrls });
```

#### Correct

```ts
// Text turns report no generatedFileUrls; the parts own the references and a
// deleted target falls to the orphan sweep.
await hooks.finalize({ outcome, errorMessage });
```

### Design Decisions (`11-28`)

- **Sources**: google native and OpenRouter-style `delta.images`; markdown
  data URLs inside text are out of scope (stream buffering and false
  positives).
- **Upload at the UI-chunk layer**, not in a `StreamTextTransform`: a stream
  part's `file` must carry bytes, so only the UI chunk can switch to a URL.
  The OpenRouter transform runs one layer earlier only because raw chunks
  never reach `toUIMessageStream`.
- **No replay, no thought-signature storage**: replay is impossible on
  openai-compatible (the SDK drops assistant file parts) and costs a full
  image per turn on google; "edit this image" covers multi-turn editing.
- **Thought images dropped**, matching the bypass skipping `thought: true`.
- **Quota failure fails the turn** instead of a persisted "image skipped"
  notice (no new part type, schema or copy); no pre-check.
- **No chat-path image parameters**: precise size control stays on the image
  bypass.
