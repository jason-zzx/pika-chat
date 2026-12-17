import { APICallError, DefaultGeneratedFile } from "ai";
import { z } from "zod";

import { providerFetch } from "@/lib/ai/provider-fetch";
import {
  imageCapabilityFor,
  type ImageModelCapability,
} from "@/lib/image-capabilities";
import type { ProviderApiFormat } from "@/lib/provider-format";
import type { ProviderEndpoint } from "@/lib/ai/provider-factory";
import { AppError } from "@/lib/api/app-error";

export function encodeBytes(data: Uint8Array) {
  return new DefaultGeneratedFile({ data, mediaType: "application/octet-stream" }).base64;
}

function decodeBytes(data: string) {
  return new DefaultGeneratedFile({ data, mediaType: "application/octet-stream" }).uint8Array;
}

export type GeneratedImage = { bytes: Uint8Array; mediaType: string };

export type ImageGenParams = {
  prompt: string;
  size?: string;
  n: number;
  quality?: string;
  imageSize?: string;
  /** Reference images for editing (img2img); absent = pure text-to-image. */
  references?: GeneratedImage[];
};

export type ImageGenResult = {
  images: GeneratedImage[];
  /** Gemini image models may return accompanying text alongside the image;
   * `images` is empty only when text accompanies it (google text-only answer). */
  text?: string;
};

/**
 * Image generation is slow (high-quality / 4K / batched renders). Kept just
 * under undici's default 300s headersTimeout: non-streaming image endpoints
 * send headers only when the render is done, so this signal must fire first
 * to surface as a timeout instead of a generic "fetch failed".
 */
const GENERATION_TIMEOUT_MS = 290_000;

const IMAGE_MEDIA_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);
const FALLBACK_MEDIA_TYPE = "image/png";
const MAX_DOWNLOADED_IMAGE_BYTES = 50 * 1024 * 1024;

// Gemini-compatible gateways emit explicit `null` for unset fields, so every
// optional field is `.nullish()` — a bare `.optional()` rejects `null` and
// fails the whole response (see provider-configs spec / discovery.ts).
const openAiImagesResponseSchema = z.object({
  data: z.array(
    z.object({
      b64_json: z.string().nullish(),
      url: z.string().nullish(),
    }),
  ),
});

const googleResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        finishReason: z.string().nullish(),
        content: z
          .object({
            parts: z
              .array(
                z.object({
                  text: z.string().nullish(),
                  // Gemini 3 thinking parts: collected text must skip them.
                  thought: z.boolean().nullish(),
                  inlineData: z
                    .object({
                      data: z.string().nullish(),
                      mimeType: z.string().nullish(),
                    })
                    .nullish(),
                }),
              )
              .nullish(),
          })
          .nullish(),
      }),
    )
    .nullish(),
  promptFeedback: z.object({ blockReason: z.string().nullish() }).nullish(),
});

function unexpectedResponse(): AppError {
  return new AppError("PROVIDER_ERROR", 502, "provider.unexpectedResponse");
}

/* --- ImageGenParams → vendor payload mapping (kept next to its transport) --- */

/**
 * OpenAI Images API (`POST /images/generations`). `size` passes through
 * verbatim for every sizeMode: openai-size and freeform are already "WxH",
 * and an aspect-ratio tier on a gateway-served model is the gateway's call.
 * Always requests b64_json; gateways that only return `url` are handled in
 * the response parser.
 */
function openAiImagesRequestBody(
  modelId: string,
  params: ImageGenParams,
): Record<string, unknown> {
  const references = params.references ?? [];
  return {
    model: modelId,
    prompt: params.prompt,
    n: params.n,
    response_format: "b64_json",
    ...(params.size ? { size: params.size } : {}),
    ...(params.quality ? { quality: params.quality } : {}),
    // generations-param transport (Seedream, gateway-served Gemini): the
    // references ride as base64 data URLs — a `/api/files/<id>` url is
    // authenticated and unreachable for the provider.
    ...(references.length > 0
      ? {
          image: references.map(
            (reference) =>
              `data:${reference.mediaType};base64,${encodeBytes(reference.bytes)}`,
          ),
        }
      : {}),
  };
}

/**
 * OpenAI `POST /images/edits` (gpt-image family): multipart/form-data with
 * the references as `image[]` file fields (the official SDK shape). No
 * mask/input_fidelity/background — not exposed this round. gpt-image always
 * answers b64_json, so no `response_format` is sent; the response parser is
 * the shared one.
 */
function openAiImagesEditsForm(
  modelId: string,
  params: ImageGenParams,
): FormData {
  const form = new FormData();
  form.set("model", modelId);
  form.set("prompt", params.prompt);
  form.set("n", String(params.n));
  if (params.size) {
    form.set("size", params.size);
  }
  if (params.quality) {
    form.set("quality", params.quality);
  }
  for (const reference of params.references ?? []) {
    const extension = reference.mediaType.split("/")[1] ?? "png";
    form.append(
      "image[]",
      new Blob([new Uint8Array(reference.bytes)], {
        type: reference.mediaType,
      }),
      `reference.${extension}`,
    );
  }
  return form;
}

/**
 * Gemini `generateContent`. Only aspect-ratio models carry an `imageConfig`
 * (aspectRatio from `size`, imageSize from the capability's `imageSizes`
 * tiers); other size modes have no Gemini-side parameter to map to.
 * `responseModalities` must list IMAGE and TEXT — Gemini image models answer
 * through `generateContent` with base64 in `inlineData`, not a dedicated
 * image endpoint.
 */
function googleImageRequestBody(
  params: ImageGenParams,
  capability: ImageModelCapability,
): Record<string, unknown> {
  const imageConfig: Record<string, string> = {};
  if (capability.sizeMode === "aspect-ratio") {
    if (params.size) {
      imageConfig.aspectRatio = params.size;
    }
    if (params.imageSize) {
      imageConfig.imageSize = params.imageSize;
    }
  }
  // Reference images precede the prompt: Gemini reads the image before the
  // edit instruction more reliably in that order.
  const parts: Record<string, unknown>[] = (params.references ?? []).map(
    (reference) => ({
      inlineData: {
        mimeType: reference.mediaType,
        data: encodeBytes(reference.bytes),
      },
    }),
  );
  parts.push({ text: params.prompt });
  return {
    contents: [{ role: "user", parts }],
    generationConfig: {
      responseModalities: ["TEXT", "IMAGE"],
      ...(Object.keys(imageConfig).length > 0 ? { imageConfig } : {}),
    },
  };
}

function parseOrThrow<Schema extends z.ZodType>(
  schema: Schema,
  payload: unknown,
): z.output<Schema> {
  const result = schema.safeParse(payload);
  if (!result.success) {
    throw unexpectedResponse();
  }
  return result.data;
}

/**
 * POSTs a JSON body and parses the JSON response. Non-2xx becomes an
 * `APICallError` so the caller's `describeProviderError` applies the same
 * status → `provider.*` key mapping and scrubbed-verbatim pass-through as the
 * streaming paths — including a 400 whose upstream `error` text lists the
 * legal parameter values. Network failures and aborts propagate as-is;
 * `describeProviderError` maps those to `provider.unreachable` /
 * `provider.timedOut`.
 */
async function postJson(
  url: string,
  body: Record<string, unknown>,
  headers: Headers,
  signal: AbortSignal,
): Promise<unknown> {
  return postImage(url, JSON.stringify(body), headers, signal, body);
}

async function postImage(
  url: string,
  body: BodyInit,
  headers: Headers,
  signal: AbortSignal,
  requestBodyValues: Record<string, unknown>,
): Promise<unknown> {
  const response = await providerFetch(url, {
    method: "POST",
    headers,
    body,
    signal,
  });
  if (!response.ok) {
    const responseBody = await response.text().catch(() => undefined);
    throw new APICallError({
      message: `Image generation request failed with status ${response.status}`,
      url,
      requestBodyValues,
      statusCode: response.status,
      responseBody,
      isRetryable: false,
    });
  }
  return response.json().catch(() => {
    throw unexpectedResponse();
  });
}

function normalizeMediaType(contentType: string | null): string {
  const mediaType = contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
  return IMAGE_MEDIA_TYPES.has(mediaType) ? mediaType : FALLBACK_MEDIA_TYPE;
}

/** Magic-byte sniffing for b64 payloads that declare no media type. */
function sniffImageMediaType(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP"
  ) {
    return "image/webp";
  }
  if (bytes.length >= 4 && String.fromCharCode(...bytes.subarray(0, 4)) === "GIF8") {
    return "image/gif";
  }
  return null;
}

/**
 * A gateway that ignores `response_format: "b64_json"` answers with URLs. The
 * URL is provider-controlled, so only the content is trusted: the body must
 * sniff as an image, which keeps this from being an echo channel for
 * arbitrary internal responses. fetch itself refuses every scheme but
 * http(s) and data: (data: URLs, which some gateways return, decode locally).
 */
export async function downloadImage(
  url: string,
  signal: AbortSignal,
): Promise<GeneratedImage> {
  // Inline image data is decoded locally. A gateway-provided download URL
  // must not send cookies or direct a browser request back to this site.
  const response = await (/^data:/i.test(url) ? fetch : providerFetch)(url, { signal });
  if (!response.ok) {
    await response.body?.cancel();
    throw new APICallError({
      message: `Image download failed with status ${response.status}`,
      url,
      requestBodyValues: {},
      statusCode: response.status,
      isRetryable: false,
    });
  }
  if (!response.body) {
    throw unexpectedResponse();
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > MAX_DOWNLOADED_IMAGE_BYTES) {
      await reader.cancel();
      throw unexpectedResponse();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  const mediaType = sniffImageMediaType(bytes);
  if (!mediaType) {
    throw unexpectedResponse();
  }
  return { bytes, mediaType };
}

type ImageAdapter = (
  endpoint: ProviderEndpoint,
  modelId: string,
  params: ImageGenParams,
  signal: AbortSignal,
) => Promise<ImageGenResult>;

const openAiCompatibleAdapter: ImageAdapter = async (
  endpoint,
  modelId,
  params,
  signal,
) => {
  const baseUrl = endpoint.baseUrl.replace(/\/+$/, "");
  // openai-compatible keeps the key optional, like discovery.
  const headers = new Headers();
  if (endpoint.apiKey) {
    headers.set("authorization", `Bearer ${endpoint.apiKey}`);
  }
  // With references, the capability table picks the wire shape: the OpenAI
  // family goes to /images/edits as multipart, everyone else stays on
  // /images/generations with an `image` parameter.
  const edits =
    (params.references?.length ?? 0) > 0 &&
    imageCapabilityFor(modelId).imageInput?.openAiTransport === "edits";
  // The multipart edits body sets its own content-type boundary.
  if (!edits) {
    headers.set("content-type", "application/json");
  }
  const payload = parseOrThrow(
    openAiImagesResponseSchema,
    edits
      ? // Multipart edits: fetch sets the content-type boundary itself.
        await postImage(
          `${baseUrl}/images/edits`,
          openAiImagesEditsForm(modelId, params),
          headers,
          signal,
          {},
        )
      : await postJson(
          `${baseUrl}/images/generations`,
          openAiImagesRequestBody(modelId, params),
          headers,
          signal,
        ),
  );
  const images = await Promise.all(
    payload.data.map((item) => {
      if (item.b64_json) {
        const bytes = decodeBytes(item.b64_json);
        return {
          bytes,
          mediaType: sniffImageMediaType(bytes) ?? FALLBACK_MEDIA_TYPE,
        };
      }
      if (item.url) {
        return downloadImage(item.url, signal);
      }
      throw unexpectedResponse();
    }),
  );
  if (images.length === 0) {
    throw unexpectedResponse();
  }
  return { images };
};

async function generateGoogleImage(
  endpoint: ProviderEndpoint,
  modelId: string,
  params: ImageGenParams,
  signal: AbortSignal,
) {
  const url = `${endpoint.baseUrl.replace(/\/+$/, "")}/models/${modelId}:generateContent`;
  const headers = new Headers({ "content-type": "application/json" });
  if (endpoint.apiKey) {
    headers.set("x-goog-api-key", endpoint.apiKey);
  }
  const payload = parseOrThrow(
    googleResponseSchema,
    await postJson(
      url,
      googleImageRequestBody(params, imageCapabilityFor(modelId)),
      headers,
      signal,
    ),
  );
  const images: GeneratedImage[] = [];
  const texts: string[] = [];
  for (const candidate of payload.candidates ?? []) {
    for (const part of candidate.content?.parts ?? []) {
      if (part.inlineData?.data) {
        images.push({
          bytes: decodeBytes(part.inlineData.data),
          mediaType: normalizeMediaType(part.inlineData.mimeType ?? null),
        });
      } else if (part.text && part.thought !== true) {
        texts.push(part.text);
      }
    }
  }
  const blockReason =
    payload.promptFeedback?.blockReason ??
    payload.candidates?.find(
      (candidate) => candidate.finishReason && candidate.finishReason !== "STOP",
    )?.finishReason;
  return { images, texts, blockReason };
}

const googleAdapter: ImageAdapter = async (endpoint, modelId, params, signal) => {
  // generateContent yields one image per call, so n fans out into parallel
  // requests and the results merge into one message. Partial failure keeps
  // the successes; an abort rejects every request.
  const settled = await Promise.allSettled(
    Array.from({ length: Math.max(1, params.n) }, () =>
      generateGoogleImage(endpoint, modelId, params, signal),
    ),
  );
  const results = settled.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );
  const images = results.flatMap((result) => result.images);
  const texts = results.flatMap((result) => result.texts);
  if (images.length === 0 && texts.length === 0) {
    const rejected = settled.find((result) => result.status === "rejected");
    if (rejected) {
      throw rejected.reason;
    }
    const reason = results.find((result) => result.blockReason)?.blockReason;
    throw reason
      ? new AppError("PROVIDER_ERROR", 502, "image.blocked", { reason })
      : unexpectedResponse();
  }
  return {
    images,
    ...(texts.length > 0 ? { text: texts.join("\n\n") } : {}),
  };
};

/**
 * One entry per format, exhaustively keyed like provider-factory.ts: adding a
 * format to `PROVIDER_API_FORMATS` fails compilation here. `null` means the
 * format has no image generation — claude; the chat route rejects image
 * models on such formats before reaching this.
 */
const FORMAT_ADAPTERS: Record<ProviderApiFormat, ImageAdapter | null> = {
  "openai-compatible": openAiCompatibleAdapter,
  claude: null,
  google: googleAdapter,
};

export async function generateImageForEndpoint(
  endpoint: ProviderEndpoint,
  modelId: string,
  params: ImageGenParams,
  signal?: AbortSignal,
): Promise<ImageGenResult> {
  const adapter = FORMAT_ADAPTERS[endpoint.apiFormat];
  if (!adapter) {
    // Defensive: the chat route intercepts image models on claude earlier.
    throw new AppError("VALIDATION_FAILED", 400, "model.imageUnsupported");
  }
  const combined = AbortSignal.any(
    signal
      ? [signal, AbortSignal.timeout(GENERATION_TIMEOUT_MS)]
      : [AbortSignal.timeout(GENERATION_TIMEOUT_MS)],
  );
  return adapter(endpoint, modelId, params, combined);
}
