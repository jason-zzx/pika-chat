import "server-only";

import {
  DOCX_MEDIA_TYPE,
  PPTX_MEDIA_TYPE,
  XLSX_MEDIA_TYPE,
  fileExtension,
  normalizeMediaType,
} from "@/lib/files/media-types";

import type { KnowledgeText } from "./knowledge";
import { extractionFailure } from "./result";
import { errorMessage } from "./truncate";
import type { ExtractionResult } from "./types";

/** The three ZIP/XML formats this extractor can open. */
type OfficeFormat = "docx" | "xlsx" | "pptx";

const OFFICE_FORMAT_BY_MEDIA_TYPE: Record<string, OfficeFormat> = {
  [DOCX_MEDIA_TYPE]: "docx",
  [XLSX_MEDIA_TYPE]: "xlsx",
  [PPTX_MEDIA_TYPE]: "pptx",
};

const OFFICE_FORMAT_BY_EXTENSION: Record<string, OfficeFormat> = {
  docx: "docx",
  xlsx: "xlsx",
  pptx: "pptx",
};

/**
 * Which format to parse: the declared media type when it is one of the known
 * ones, otherwise the filename extension. `classifyFile` accepts a `.pptx` by
 * name when the browser reports an empty or generic type, so the extractor has
 * to agree — otherwise such an upload is accepted and then cached as `failed`.
 */
function officeFormat(
  mediaType: string,
  filename: string,
): OfficeFormat | null {
  return (
    OFFICE_FORMAT_BY_MEDIA_TYPE[normalizeMediaType(mediaType)] ??
    OFFICE_FORMAT_BY_EXTENSION[fileExtension(filename)] ??
    null
  );
}

const OFFICE_EXTRACTORS: Record<
  OfficeFormat,
  (buffer: Buffer, knowledge?: KnowledgeText) => Promise<ExtractionResult>
> = {
  docx: async (...input) => (await import("./docx")).extractDocx(...input),
  xlsx: async (...input) => (await import("./xlsx")).extractXlsx(...input),
  pptx: async (...input) => (await import("./pptx")).extractPptx(...input),
};

export async function extractOffice(
  buffer: Buffer,
  mediaType: string,
  filename = "",
  knowledge?: KnowledgeText,
): Promise<ExtractionResult> {
  const format = officeFormat(mediaType, filename);
  if (format === null) {
    return extractionFailure(`unsupported office media type: ${normalizeMediaType(mediaType)}`);
  }
  // Damage may only surface in the middle of a part, from the archive or any parser.
  try {
    return await OFFICE_EXTRACTORS[format](buffer, knowledge);
  } catch (error) {
    return extractionFailure(errorMessage(error));
  }
}
