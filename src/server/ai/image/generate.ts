import "server-only";

import { generateImageForEndpoint as generate } from "@/lib/ai/image/generate";

export { downloadImage, type GeneratedImage, type ImageGenParams, type ImageGenResult } from "@/lib/ai/image/generate";

/** The file service accepts Node buffers. Keep that contract at the boundary
 * while the shared image adapters operate on Web byte arrays. */
export async function generateImageForEndpoint(...args: Parameters<typeof generate>) {
  const result = await generate(...args);
  return {
    ...result,
    images: result.images.map(({ bytes, mediaType }) => ({
      bytes: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      mediaType,
    })),
  };
}
