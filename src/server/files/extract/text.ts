import "server-only";

import type { KnowledgeText } from "./knowledge";
import { truncateText } from "./truncate";
import type { ExtractionResult } from "./types";

/**
 * Plain-text extraction. Decodes as UTF-8 leniently (invalid bytes become the
 * replacement character rather than throwing) and strips a leading BOM.
 */
export function extractPlainText(buffer: Buffer, knowledge?: KnowledgeText, markdown = false): ExtractionResult {
  const decoded = new TextDecoder("utf-8", { fatal: false }).decode(buffer);
  const text = decoded.replace(/^\uFEFF/, "");
  if (text.trim().length === 0) {
    return { status: "empty", text: "", truncated: false };
  }
  knowledge?.add(text, markdown ? "markdown" : undefined);
  const truncated = truncateText(text);
  return { status: "ok", text: truncated.text, truncated: truncated.truncated };
}
