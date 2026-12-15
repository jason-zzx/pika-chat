import "server-only";

import { classifyFile, fileExtension, fileListCategoryOf, normalizeMediaType } from "@/lib/files/media-types";

import { extractEpub } from "./epub";
import { KnowledgeText, sanitizeExtractedText } from "./knowledge";
import { extractOffice } from "./office";
import { extractPdf } from "./pdf";
import { extractPlainText } from "./text";
import type { ExtractionResult } from "./types";
import { archiveInflateFailure } from "./zip";

export type { ExtractionResult, ExtractionStatus } from "./types";

export { sanitizeExtractedText };

export async function extractKnowledge(buffer: Buffer, mediaType: string, filename: string) {
  if (fileListCategoryOf({ mediaType, filename }) !== "document") return { status: "unsupported" } as const;
  const knowledge = new KnowledgeText();
  const result = await extractDocument(buffer, mediaType, filename, knowledge);
  if (result.status === "failed") return { status: "failed" } as const;
  if (knowledge.tooLong) return { status: "tooLong" } as const;
  const chunks = knowledge.chunks();
  if (!chunks.length) return { status: "empty" } as const;
  return { status: "ok", chunks, coverage: knowledge.coverage } as const;
}

/**
 * Dispatches a document to the extractor for its media type.
 *
 * Images are intentionally not handled: they are sent to vision models
 * natively or rejected, never extracted. Audio and video are the same in the
 * other direction — native or rejected, with no extraction fallback. Passing
 * any of them is a programming error. Unsupported formats return `failed`
 * rather than throwing so an unguarded caller degrades to a user-visible
 * "unreadable" error.
 */
export async function extractDocument(
  buffer: Buffer,
  mediaType: string,
  filename = "",
  knowledge?: KnowledgeText,
): Promise<ExtractionResult> {
  const normalized = normalizeMediaType(mediaType);
  const category = classifyFile({ mediaType: normalized, filename });

  const archiveFailure =
    category === "office" || category === "ebook"
      ? await archiveInflateFailure(buffer)
      : null;
  if (archiveFailure) {
    return archiveFailure;
  }

  let result: ExtractionResult;
  switch (category) {
    case "pdf":
      result = await extractPdf(buffer, knowledge);
      break;
    case "office":
      result = await extractOffice(buffer, normalized, filename, knowledge);
      break;
    case "ebook":
      result = await extractEpub(buffer, knowledge);
      break;
    case "text":
      result = extractPlainText(buffer, knowledge,
        normalized === "text/markdown" || ["md", "mdx", "markdown"].includes(fileExtension(filename)));
      break;
    case "image":
      throw new Error("extractDocument does not handle image attachments");
    case "audio":
    case "video":
      throw new Error("extractDocument does not handle media attachments");
    default:
      return {
        status: "failed",
        text: "",
        truncated: false,
        error: `unsupported media type: ${normalized}`,
      };
  }
  return { ...result, text: sanitizeExtractedText(result.text) };
}
