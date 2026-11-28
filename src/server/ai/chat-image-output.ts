import "server-only";

import {
  DefaultGeneratedFile,
  type StreamTextTransform,
  type TextStreamPart,
  type ToolSet,
} from "ai";
import { z } from "zod";

import type { Actor } from "@/server/auth/actor";
import type { ChatChunk } from "@/server/ai/generation-stream";
import { downloadImage } from "@/server/ai/image/generate";
import { generatedImageFilename } from "@/server/ai/image/turn";
import { uploadFile } from "@/server/files/file.service";

/**
 * Chat-channel image output. OpenRouter-style gateways put model images in
 * `choices[].delta.images[].image_url.url`, a field the openai-compatible
 * provider's strict delta schema strips, so it is read from the raw chunk. A
 * chunk without images simply fails to parse.
 */
const rawImagesSchema = z.object({
  choices: z.array(
    z.object({
      delta: z.object({
        images: z.array(z.object({ image_url: z.object({ url: z.string() }) })),
      }),
    }),
  ),
});

/**
 * Turns `delta.images` raw chunks into `file` stream parts and splits the
 * surrounding text part around them, so the image keeps its position between
 * the text written before and after it.
 */
export function openAiCompatibleImagesTransform<TOOLS extends ToolSet>(
  signal: AbortSignal,
): StreamTextTransform<TOOLS> {
  return () => {
    // The provider streams one text block at a time. An image closes the open
    // block; its later deltas continue under a fresh id.
    let openId: string | undefined;
    let emittedId = "";
    let splits = 0;
    return new TransformStream<TextStreamPart<TOOLS>, TextStreamPart<TOOLS>>({
      async transform(chunk, controller) {
        if (chunk.type === "text-start") {
          openId = chunk.id;
          emittedId = chunk.id;
          controller.enqueue(chunk);
          return;
        }
        if (chunk.type === "text-delta" || chunk.type === "text-end") {
          if (chunk.id !== openId) {
            // Already closed before an image: the end has been sent.
            if (chunk.type === "text-end") {
              return;
            }
            splits += 1;
            openId = chunk.id;
            emittedId = `${chunk.id}-${splits}`;
            controller.enqueue({ type: "text-start", id: emittedId });
          }
          if (chunk.type === "text-end") {
            openId = undefined;
          }
          controller.enqueue({ ...chunk, id: emittedId });
          return;
        }
        if (chunk.type !== "raw") {
          controller.enqueue(chunk);
          return;
        }
        const parsed = rawImagesSchema.safeParse(chunk.rawValue);
        if (!parsed.success) {
          return;
        }
        const urls = parsed.data.choices.flatMap((choice) =>
          choice.delta.images.map((image) => image.image_url.url),
        );
        for (const url of urls) {
          const image = await downloadImage(url, signal);
          if (openId !== undefined) {
            controller.enqueue({ type: "text-end", id: emittedId });
            openId = undefined;
          }
          controller.enqueue({
            type: "file",
            file: new DefaultGeneratedFile({
              data: image.bytes,
              mediaType: image.mediaType,
            }),
          });
        }
      },
    });
  };
}

/**
 * Pipes every model-produced file chunk through the upload service so only
 * canonical `/api/files/<id>` URLs reach subscribers, checkpoints and stored
 * parts. `reasoning-file` (thought images) is dropped. A failure errors the
 * stream; the turn's `createUIMessageStream` `onError` reports it.
 */
export function persistChatImages(options: {
  actor: Actor;
  modelId: string;
  startedAt: Date;
  signal: AbortSignal;
}): TransformStream<ChatChunk, ChatChunk> {
  let count = 0;
  return new TransformStream<ChatChunk, ChatChunk>({
    async transform(chunk, controller) {
      if (chunk.type === "reasoning-file") {
        return;
      }
      if (chunk.type !== "file") {
        controller.enqueue(chunk);
        return;
      }
      const image = await downloadImage(chunk.url, options.signal);
      count += 1;
      const uploaded = await uploadFile(
        {
          filename: generatedImageFilename(
            options.modelId,
            options.startedAt,
            count,
            image.mediaType,
          ),
          mediaType: image.mediaType,
          data: image.bytes,
        },
        options.actor,
        { skipSizeLimit: true },
      );
      controller.enqueue({
        type: "file",
        url: uploaded.url,
        mediaType: uploaded.mediaType,
        filename: uploaded.filename,
      });
    },
  });
}
