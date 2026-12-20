import "server-only";

import { createUIMessageStream } from "ai";

import { fileIdFromUrl } from "@/lib/files/media-types";
import {
  imageCapabilityFor,
} from "@/lib/image-capabilities";
import { generatedImageFilename } from "@/lib/ai/image/params";
import { newId } from "@/lib/id";
import type {
  ChatFilePart,
  ChatMessageOutcome,
  ChatUIMessage,
  ImageGenerationParams,
} from "@/lib/schemas/chat";
import type { ChatModelHandle } from "@/server/ai/chat-model";
import {
  generateImageForEndpoint,
  type GeneratedImage,
} from "@/server/ai/image/generate";
import { createStreamFailureTracker } from "@/server/ai/stream-failure";
import type { Actor } from "@/server/auth/actor";
import { AppError } from "@/server/errors";
import {
  getFilesByIds,
  resolveOwnedFileParts,
  uploadFile,
} from "@/server/files/file.service";
import { getFileStorage } from "@/server/files/storage";
import { logger } from "@/server/logger";
import type {
  TurnFinalizeInput,
  TurnHooks,
} from "@/server/ai/generation-turn";

/**
 * Reference-image resolution shared by both image routes (design §3.1/§3.4):
 * ownership + canonicalization via the text path's resolveOwnedFileParts,
 * then the graded capability checks, then the byte read. Everything throws
 * before any topic/message row exists, so a rejected turn leaves nothing
 * behind. Returns the canonical parts (for persisting on the user message)
 * alongside the decoded references.
 */
export async function resolveImageReferences(
  parts: ChatFilePart[],
  actor: Actor,
  modelId: string | { references: number },
): Promise<{ parts: ChatFilePart[]; references: GeneratedImage[] }> {
  const owned = await resolveOwnedFileParts(parts, actor);
  if (owned.length === 0) {
    return { parts: [], references: [] };
  }
  const imageInput = typeof modelId === "string" ? imageCapabilityFor(modelId).imageInput
    : modelId.references > 0 ? { max: modelId.references } : null;
  if (!imageInput) {
    throw new AppError("VALIDATION_FAILED", 400, "image.attachmentUnsupported");
  }
  if (owned.length > imageInput.max) {
    throw new AppError("VALIDATION_FAILED", 400, "image.tooManyReferences", {
      max: imageInput.max,
    });
  }
  if (owned.some((part) => !part.mediaType.startsWith("image/"))) {
    throw new AppError("VALIDATION_FAILED", 400, "image.referenceNotImage");
  }
  if (typeof modelId !== "string") return { parts: owned, references: [] };
  // resolveOwnedFileParts already authorized every id, so the batch read
  // (which does not filter by owner) is safe here.
  const rows = await getFilesByIds(
    owned.map((part) => fileIdFromUrl(part.url) ?? ""),
  );
  const storage = getFileStorage();
  const references = await Promise.all(
    owned.map(async (part) => {
      const row = rows.get(fileIdFromUrl(part.url) ?? "");
      if (!row) {
        throw new AppError("NOT_FOUND", 404, "file.notFound");
      }
      return {
        bytes: await storage.get(row.storageKey),
        mediaType: row.mediaType,
      };
    }),
  );
  return { parts: owned, references };
}

/**
 * Single non-streaming generation turn for an image-output model (design §3):
 * one provider call, each image stored as a regular attachment, and one
 * complete assistant message delivered over the UI message stream protocol so
 * the client's consumption path is unchanged.
 *
 * Runs as a background turn like the text path (chat task R1): the produced
 * chunks go to the runner, which fans them out to whatever subscribers exist
 * and persists the result through `hooks.finalize`. A failed or stopped batch
 * still commits nothing and reclaims the images it uploaded.
 */
export async function runImageTurn(
  {
    actor,
    handle,
    providerConfigId,
    modelId,
    image,
    prompt,
    references,
    topicId,
    generationId,
    messageId,
    signal,
  }: {
    actor: Actor;
    handle: ChatModelHandle;
    providerConfigId: string;
    modelId: string;
    image: ImageGenerationParams | undefined;
    prompt: string;
    /** Reference images resolved from the user message's file parts. */
    references?: GeneratedImage[];
    topicId: string;
    generationId: string;
    /** Pre-allocated assistant row this turn fills. */
    messageId: string;
    signal: AbortSignal;
  },
  hooks: TurnHooks,
): Promise<void> {
  const t = hooks.t;
  const failure = createStreamFailureTracker(
    (error) => handle.describeError(error, { operation: "image", generationId, signal }), t,
  );
  // Captured before generation so the persisted createdAt matches the
  // finish metadata, like streamStartedAt on the streaming path.
  const generatedAt = new Date();

  logger.debug(
    { userId: actor.userId, generationId, topicId, model: modelId, providerConfigId },
    "image generation started",
  );

  // Parts accumulated in execute; finalization persists them on success only, so
  // a failed or stopped turn never leaves half-written images behind.
  const generatedParts: ChatUIMessage["parts"] = [];

  const stream = createUIMessageStream<ChatUIMessage>({
    generateId: newId,
    execute: async ({ writer }) => {
      // The start chunk carries the assistant row id, so a reconnecting
      // client replays into that same message (B6 + chat task §6).
      writer.write({ type: "start", messageId });
      hooks.onContextSent();
      const result = await generateImageForEndpoint(
        handle.endpoint,
        modelId,
        {
          prompt,
          n: image?.n ?? 1,
          // Empty stays undefined: a no-references request must remain
          // byte-identical to plain text-to-image.
          references: references?.length ? references : undefined,
          ...(image?.size ? { size: image.size } : {}),
          ...(image?.quality ? { quality: image.quality } : {}),
          // imageSize is a Gemini-only tier: the openai-compatible adapter
          // has no such parameter, so a gateway serving a gemini model over
          // the OpenAI format would silently drop it. Strip it instead of
          // letting "user picked 2K, got 1K" pass validation unnoticed.
          ...(image?.imageSize && handle.endpoint.apiFormat === "google"
            ? { imageSize: image.imageSize }
            : {}),
        },
        signal,
      );
      for (const [index, generated] of result.images.entries()) {
        // A stop can land between generation and the upload loop. The runner
        // reclaims the files reported in `generatedFileUrls`.
        if (signal.aborted) break;
        // The upload service owns validation, quota, storage and the row —
        // a generated image is just an attachment written from bytes. The
        // per-file upload cap is skipped (a 4K render outgrows it); the
        // storage quota is not.
        const uploaded = await uploadFile(
          {
            filename: generatedImageFilename(
              modelId,
              generatedAt,
              result.images.length > 1 ? index + 1 : undefined,
              generated.mediaType,
            ),
            mediaType: generated.mediaType,
            data: generated.bytes,
          },
          actor,
          { skipSizeLimit: true },
        );
        const filePart: ChatFilePart = {
          type: "file",
          url: uploaded.url,
          mediaType: uploaded.mediaType,
          filename: uploaded.filename,
          sizeBytes: uploaded.sizeBytes,
        };
        generatedParts.push(filePart);
        writer.write({
          type: "file",
          url: uploaded.url,
          mediaType: uploaded.mediaType,
        });
      }
      if (result.text) {
        generatedParts.push({ type: "text", text: result.text });
        writer.write({ type: "text-start", id: "text-1" });
        writer.write({ type: "text-delta", id: "text-1", delta: result.text });
        writer.write({ type: "text-end", id: "text-1" });
      }
      writer.write({
        type: "finish",
        messageMetadata: {
          providerConfigId,
          modelId,
          createdAt: generatedAt.toISOString(),
        },
      });
    },
    onError: (error: unknown) => failure.describe(error),
  });

  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      hooks.onChunk(value);
    }
  } finally {
    reader.releaseLock();
  }
  const outcome: ChatMessageOutcome = signal.aborted
    ? "stopped"
    : failure.sawFailure ? "failed" : "completed";
  const final: TurnFinalizeInput = {
    parts: outcome === "completed" ? generatedParts : [],
    outcome,
    errorMessage: outcome === "failed" ? failure.message : null,
    generatedFileUrls: generatedParts.flatMap((part) =>
      part.type === "file" ? [part.url] : [],
    ),
  };
  await hooks.finalize(final);
}
