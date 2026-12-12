import "server-only";

import { Readable } from "node:stream";

import JSZip from "jszip";

import { extractionFailure } from "./result";
import { errorMessage } from "./truncate";
import type { ExtractionResult } from "./types";

/**
 * The failed extraction for an archive that must not reach a parser, or null
 * when its entries inflate to at most `maxBytes` in total. The parsers
 * (mammoth, SheetJS, jszip `async`) inflate whole entries and only truncate
 * text afterwards, so a ~1 MB zip bomb would otherwise exhaust the heap and
 * kill the process; 100 MiB is far above any legitimate document. Streams each
 * entry and stops at the limit, so the check never holds more than one inflate
 * chunk. A non-zip buffer is refused (every office/ebook format is a ZIP, and a
 * parser fed anything else would run unbounded); a corrupt archive is reported
 * rather than thrown.
 */
export async function archiveInflateFailure(
  buffer: Buffer,
  maxBytes = 100 * 1024 * 1024,
): Promise<ExtractionResult | null> {
  if (!isZipContainer(buffer)) {
    return extractionFailure("not a ZIP container");
  }
  let total = 0;
  try {
    const zip = await JSZip.loadAsync(buffer);
    for (const entry of Object.values(zip.files)) {
      // jszip's node stream is a legacy readable-stream; `wrap` makes it
      // async-iterable, and leaving the loop early destroys it.
      for await (const chunk of new Readable().wrap(entry.nodeStream())) {
        total += chunk.length;
        if (total > maxBytes) {
          return extractionFailure("archive inflates beyond the extraction limit");
        }
      }
    }
  } catch (error) {
    return extractionFailure(errorMessage(error));
  }
  return null;
}

/**
 * Every ZIP container — and therefore every docx/xlsx/pptx/epub — opens with
 * the local-file-header signature `PK\x03\x04`. Parsers used here accept
 * arbitrary bytes without complaining (SheetJS reads a corrupt file as a CSV
 * sheet, jszip fails late with an opaque message), so each extractor checks the
 * signature first and reports a readable "not a …" failure instead.
 */
const ZIP_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

/** True when `buffer` begins with the ZIP local-file-header signature. */
export function isZipContainer(buffer: Buffer): boolean {
  return buffer.subarray(0, ZIP_SIGNATURE.length).equals(ZIP_SIGNATURE);
}
