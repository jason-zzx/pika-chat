import "server-only";

import { mapChatImages } from "@/lib/ai/chat-image-output";
export { openAiCompatibleImagesTransform } from "@/lib/ai/chat-image-output";
import type { Actor } from "@/server/auth/actor";
import type { ChatChunk } from "@/server/ai/generation-stream";
import { generatedImageFilename } from "@/lib/ai/image/params";
import { uploadFile } from "@/server/files/file.service";

export function persistChatImages(options: {
  actor: Actor;
  modelId: string;
  startedAt: Date;
  signal: AbortSignal;
}): TransformStream<ChatChunk, ChatChunk> {
  return mapChatImages({
    signal: options.signal,
    upload: (image, count) => uploadFile({
      filename: generatedImageFilename(options.modelId, options.startedAt, count, image.mediaType),
      mediaType: image.mediaType,
      data: Buffer.from(image.bytes),
    }, options.actor, { skipSizeLimit: true }),
  });
}
