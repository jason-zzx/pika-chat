import "server-only";

import { classifyFile, fileExtension, fileListCategoryOf, normalizeMediaType } from "@/lib/files/media-types";

import { KnowledgeText, sanitizeExtractedText } from "./knowledge";
import { extractOffice } from "./office";
import { extractPlainText } from "./text";
import type { ExtractionResult } from "./types";

export type { ExtractionResult, ExtractionStatus } from "./types";

export { sanitizeExtractedText };

/**
 * Office files and ebooks are parsed one at a time: the memory of parallel
 * extractions adds up, and so does the time each keeps the event loop busy.
 */
let archiveQueue: Promise<unknown> = Promise.resolve();

function queueArchive(extract: () => Promise<ExtractionResult>): Promise<ExtractionResult> {
  // The next file is read whatever became of the previous one.
  const result = archiveQueue.then(extract, extract);
  archiveQueue = result;
  return result;
}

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

  // Parsers are loaded with the first file that needs them, to save memory until then.
  let result: ExtractionResult;
  switch (category) {
    case "pdf":
      result = await (await import("./pdf")).extractPdf(buffer, knowledge);
      break;
    case "office":
      result = await queueArchive(() => extractOffice(buffer, normalized, filename, knowledge));
      break;
    case "ebook":
      result = await queueArchive(async () => (await import("./epub")).extractEpub(buffer, knowledge));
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
