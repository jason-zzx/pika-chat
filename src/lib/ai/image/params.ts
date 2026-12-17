import { imageCapabilityFor, isSizeAllowed, type ImageModelCapability } from "@/lib/image-capabilities";
import type { ChatUIMessage, ImageGenerationParams } from "@/lib/schemas/chat";
import type { ProviderApiFormat } from "@/lib/provider-format";
import { AppError } from "@/lib/api/app-error";

/** First offending image parameter, or null when the request is usable. */
function invalidImageParam(
  capability: ImageModelCapability,
  image: ImageGenerationParams | undefined,
): "size" | "n" | "quality" | "imageSize" | null {
  if (!image) {
    return null;
  }
  if (image.size !== undefined && !isSizeAllowed(capability, image.size)) {
    return "size";
  }
  if (image.n !== undefined && image.n > capability.nMax) {
    return "n";
  }
  if (
    image.quality !== undefined &&
    !capability.qualities?.includes(image.quality)
  ) {
    return "quality";
  }
  // A capability without imageSizes rejects any imageSize tier outright.
  if (
    image.imageSize !== undefined &&
    !capability.imageSizes?.includes(image.imageSize)
  ) {
    return "imageSize";
  }
  return null;
}

/**
 * Pre-flight gate shared by both image routes: claude has no image adapter,
 * and request params must fit the model's capability table. Throws before any
 * persistence so a rejected turn leaves nothing behind.
 */
export function assertImageGenerationSupported(
  apiFormat: ProviderApiFormat,
  modelId: string,
  image: ImageGenerationParams | undefined,
): void {
  if (apiFormat === "claude") {
    throw new AppError("VALIDATION_FAILED", 400, "model.imageUnsupported");
  }
  const invalid = invalidImageParam(imageCapabilityFor(modelId), image);
  if (invalid) {
    throw new AppError("VALIDATION_FAILED", 400, "image.invalidParams", {
      param: invalid,
    });
  }
}

/**
 * Image prompt: quote text first, user text after, blank line between. No
 * `<quote>` tag — an image model would draw the tag as text.
 */
export function imagePromptFromParts(parts: ChatUIMessage["parts"]): string {
  const quote = parts.find((part) => part.type === "data-quote")?.data.text;
  const text = parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
  return quote && text ? `${quote}\n\n${text}` : (quote ?? text);
}

const GENERATED_IMAGE_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/png": "png",
  "image/gif": "gif",
};

/** `<model>-<timestamp>[-<n>].<ext>`; shared by the image and chat channels. */
export function generatedImageFilename(
  modelId: string,
  at: Date,
  index: number | undefined,
  mediaType: string,
): string {
  const base = `${modelId.replace(/[^a-z0-9]+/gi, "-")}-${at
    .toISOString()
    .slice(0, 19)
    .replace(/[T:]/g, "-")}`;
  return `${base}${index === undefined ? "" : `-${index}`}.${GENERATED_IMAGE_EXTENSIONS[mediaType] ?? "png"}`;
}
