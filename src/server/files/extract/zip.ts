import "server-only";

import { fromBufferPromise, getFileNameLowLevel, type Entry } from "yauzl";

import { sanitizeExtractedText } from "./knowledge";

/** Largest part read as a whole: relationships, manifests and other index files. */
const MAX_INDEX_BYTES = 1024 * 1024;
const UTF8_NAME_FLAG = 0x800;

export type ZipArchive = Awaited<ReturnType<typeof openZip>>;

/**
 * Opens an archive whose entries are read as text, one inflated chunk at a
 * time. Throws when they inflate to more than `maxBytes` in total; 100 MiB is
 * far above any legitimate document. yauzl fails a read whose length differs
 * from the size the central directory declares, so nothing is inflated for this.
 */
export async function openZip(buffer: Buffer, maxBytes = 100 * 1024 * 1024) {
  if (!isZipContainer(buffer)) throw new Error("not a ZIP container");
  // Bytes after the archive make yauzl refuse a file that Office and readers
  // open: end the buffer at the end-of-central-directory record, which takes at
  // least 22 bytes, and its comment.
  const end = buffer.lastIndexOf("PK\x05\x06", buffer.length - 22);
  const archive = end < 0 ? buffer : buffer.subarray(0, end + 22 + buffer.readUInt16LE(end + 20));
  const zip = await fromBufferPromise(archive, { decodeStrings: false });
  const entries = new Map<string, Entry>();
  const namesByLowerCase = new Map<string, string>();
  let inflatedBytes = 0;
  for await (const entry of zip.eachEntry()) {
    // Writers often omit the UTF-8 flag, and yauzl would then read CP437.
    const name = getFileNameLowLevel(UTF8_NAME_FLAG, entry.fileNameRaw, entry.extraFields, false);
    entries.set(name, entry);
    namesByLowerCase.set(name.toLowerCase(), name);
    inflatedBytes += entry.uncompressedSize;
  }
  if (inflatedBytes > maxBytes) throw new Error("archive inflates beyond the extraction limit");

  function find(name: string): Entry {
    const entry = entries.get(name);
    if (!entry) throw new Error(`missing archive entry: ${name}`);
    return entry;
  }

  /** Control characters are illegal in XML and never stored; dropping them here keeps such a file readable. */
  async function* text(name: string): AsyncGenerator<string> {
    const decoder = new TextDecoder();
    for await (const chunk of await zip.openReadStreamPromise(find(name))) {
      yield sanitizeExtractedText(decoder.decode(chunk, { stream: true }));
    }
    yield decoder.decode();
  }

  return {
    names: [...entries.keys()],
    has: (name: string) => entries.has(name),
    /** The entry an Office part name refers to. Case does not count there, and some writers store `SharedStrings.xml`. */
    partName: (name: string) => (entries.has(name) ? name : (namesByLowerCase.get(name.toLowerCase()) ?? name)),
    size: (name: string) => find(name).uncompressedSize,
    text,
    async read(name: string): Promise<string> {
      if (find(name).uncompressedSize > MAX_INDEX_BYTES) throw new Error(`archive entry too large: ${name}`);
      let content = "";
      for await (const chunk of text(name)) content += chunk;
      return content;
    },
  };
}

/**
 * Every ZIP container — and therefore every docx/xlsx/pptx/epub — opens with
 * the local-file-header signature `PK\x03\x04`.
 */
const ZIP_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

/** True when `buffer` begins with the ZIP local-file-header signature. */
export function isZipContainer(buffer: Buffer): boolean {
  return buffer.subarray(0, ZIP_SIGNATURE.length).equals(ZIP_SIGNATURE);
}
