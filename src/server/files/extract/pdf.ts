import "server-only";

import type { KnowledgeText } from "./knowledge";
import { getDocumentProxy } from "unpdf";

import { MAX_EXTRACTED_CHARS } from "@/lib/files/constants";

import { extractionFailure } from "./result";
import { errorMessage, truncateText } from "./truncate";
import type { ExtractionResult } from "./types";

declare global {
  /** Remaining decoded bytes, debited by the patched pdf.js (patches/unpdf@1.9.1.patch). */
  var __pikaPdfInflateBudget: number | undefined;
}

const PDF_INFLATE_BUDGET_BYTES = 100 * 1024 * 1024;

/** The budget is process-global, so extractions run one at a time. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Per-page PDF text extraction. Returns `empty` for a PDF that parses but has
 * no text layer (a scanned document) and `failed` for encrypted or corrupt
 * files, so the caller can tell the two apart.
 *
 * pdf.js inflates content streams without any size cap, so a ~1 MB PDF can
 * decode to gigabytes. The patched unpdf debits every decoded byte (native and
 * pure-JS paths alike) from `__pikaPdfInflateBudget` and throws when it runs
 * out; pdf.js may swallow that throw, so the budget is checked afterwards.
 */
export function extractPdf(buffer: Buffer, knowledge?: KnowledgeText): Promise<ExtractionResult> {
  const result = queue.then(() => extractPdfBounded(buffer, knowledge));
  queue = result;
  return result;
}

async function extractPdfBounded(buffer: Buffer, knowledge?: KnowledgeText): Promise<ExtractionResult> {
  globalThis.__pikaPdfInflateBudget = PDF_INFLATE_BUDGET_BYTES;
  const parts: string[] = [];
  let failure: unknown = null;
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    try {
      let length = 0;
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
        // Exhausted, the outcome is decided; later pages would only cost time.
        if ((globalThis.__pikaPdfInflateBudget ?? 0) < 0) {
          break;
        }
        const content = await (await pdf.getPage(pageNumber)).getTextContent();
        const page = content.items
          .filter((item) => "str" in item)
          .map((item) => item.str + (item.hasEOL ? "\n" : ""))
          .join("")
          .trim();
        knowledge?.add(page, { page: pageNumber });
        if (knowledge?.tooLong) break;
        if (page.length === 0) {
          continue;
        }
        length += page.length + (parts.length > 0 ? 2 : 0);
        parts.push(page);
        // The text is truncated at the limit anyway; later pages cannot change it.
        if (!knowledge && length > MAX_EXTRACTED_CHARS) {
          break;
        }
      }
    } finally {
      await pdf.loadingTask.destroy();
    }
  } catch (error) {
    failure = error;
  }
  const exhausted = (globalThis.__pikaPdfInflateBudget ?? 0) < 0;
  globalThis.__pikaPdfInflateBudget = undefined;

  if (exhausted) {
    return extractionFailure("PDF inflates beyond the extraction limit");
  }
  if (failure !== null) {
    return extractionFailure(errorMessage(failure));
  }
  if (parts.length === 0) {
    return { status: "empty", text: "", truncated: false };
  }
  const { text, truncated } = truncateText(parts.join("\n\n"));
  return { status: "ok", text, truncated };
}
