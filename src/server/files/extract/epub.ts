import "server-only";

import { posix } from "node:path";

import { DOMParser } from "@xmldom/xmldom";

import type { KnowledgeText } from "./knowledge";
import { createMarkdownConverter, ELEMENT_COST } from "./markdown";
import { extractionFailure, extractionResult } from "./result";
import { errorMessage, readingLimit } from "./truncate";
import type { ExtractionResult } from "./types";
import { isMostlyMarkup, splitXml, type SplitOptions } from "./xml-stream";
import { openZip, type ZipArchive } from "./zip";

const CONTAINER_PATH = "META-INF/container.xml";

const markdownConverter = createMarkdownConverter();

/** Converted in one go, a long chapter would block the server. Only an oversized paragraph is cut at a line break. */
const CHAPTER_SPLIT: SplitOptions = {
  cutAfter: new Set([
    "p", "div", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "section", "br",
  ]),
  keepWhole: new Set(["p", "tr", "pre"]),
  size: 64 * 1024,
  maxSize: 576 * 1024,
  // Nested lists and quotes indent every line once per level.
  weigh: (_name, _attributes, depth) => ELEMENT_COST + 4 * depth,
  html: true,
};

/**
 * Resolves a manifest href against the directory holding the OPF. Hrefs inside
 * an OPF are relative to the OPF itself — not to the archive root — and many
 * epubs keep both the OPF and its chapters in a subdirectory (`OEBPS/`).
 */
function resolveHref(opfDirectory: string, href: string): string {
  const withoutFragment = href.split("#")[0] ?? href;
  // OPF hrefs are URIs: producers percent-encode characters the ZIP entry
  // name carries verbatim (spaces above all), so the path has to be decoded
  // before it can name an archive entry. A lone "%" is not valid
  // percent-encoding; then the href names the entry as written.
  let path = withoutFragment;
  try {
    path = decodeURIComponent(withoutFragment);
  } catch {
    // keep the href as written
  }
  // posix.normalize resolves "." and ".." against the OPF directory. An empty
  // directory makes the input absolute, so climbing past the archive root
  // clamps there; a climb out of a real directory leaves a leading ".." that
  // no entry name can carry, and such a chapter reads as missing.
  const resolved = posix
    .normalize(`${opfDirectory}/${path}`)
    .replace(/^\/+/, "");
  return resolved.startsWith("..") ? "" : resolved;
}

/**
 * Drops the XML declaration and the doctype. `node-html-markdown` copies both
 * into its output verbatim, which would otherwise prefix every chapter with
 * markup the model has no use for (and make a text-free chapter look non-empty).
 */
function stripProlog(xhtml: string): string {
  return xhtml
    .replace(/^\s*<\?xml[^>]*\?>/i, "")
    .replace(/^\s*<!DOCTYPE[^>]*>/i, "");
}

/** `full-path` of the OPF that `META-INF/container.xml` points at. */
function opfPath(containerXml: string): string | null {
  const doc = new DOMParser().parseFromString(containerXml, "text/xml");
  const rootfiles = doc.getElementsByTagNameNS("*", "rootfile");
  for (let index = 0; index < rootfiles.length; index += 1) {
    const fullPath = rootfiles[index]?.getAttribute("full-path");
    if (fullPath) {
      return fullPath;
    }
  }
  return null;
}

/**
 * Reading order of the book: the `<itemref idref>` sequence of the spine
 * mapped through the manifest onto chapter hrefs. Local-name matching keeps
 * this working whatever namespace prefixes the producer used.
 */
function spineHrefs(opfXml: string, knowledge?: KnowledgeText): string[] {
  const doc = new DOMParser().parseFromString(opfXml, "text/xml");
  const hrefsById = new Map<string, string>();
  const items = doc.getElementsByTagNameNS("*", "item");
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (!item) {
      continue;
    }
    const id = item.getAttribute("id");
    const href = item.getAttribute("href");
    if (id !== null && href !== null) {
      hrefsById.set(id, href);
    }
  }
  const hrefs: string[] = [];
  const itemrefs = doc.getElementsByTagNameNS("*", "itemref");
  for (let index = 0; index < itemrefs.length; index += 1) {
    const idref = itemrefs[index]?.getAttribute("idref");
    if (idref === null || idref === undefined) {
      if (knowledge) knowledge.coverage = "missingSections";
      continue;
    }
    const href = hrefsById.get(idref);
    if (href !== undefined) {
      hrefs.push(href);
    } else if (knowledge) {
      knowledge.coverage = "missingSections";
    }
  }
  return hrefs;
}

/**
 * epub → Markdown, one section per spine chapter in reading order.
 *
 * A chapter that cannot be read is skipped so one broken file does not lose the
 * book; a missing `META-INF/container.xml`, a missing OPF or an empty spine
 * leaves nothing to read at all and is reported as `failed`.
 */
export async function extractEpub(buffer: Buffer, knowledge?: KnowledgeText): Promise<ExtractionResult> {
  const limit = readingLimit(knowledge);
  let zip: ZipArchive;
  let hrefs: string[];
  let opfDirectory: string;
  try {
    zip = await openZip(buffer);
    if (!zip.has(CONTAINER_PATH)) {
      return extractionFailure(`missing ${CONTAINER_PATH}`);
    }
    const opf = opfPath(await zip.read(CONTAINER_PATH));
    if (opf === null) {
      return extractionFailure(`${CONTAINER_PATH} declares no OPF rootfile`);
    }
    if (!zip.has(opf)) {
      return extractionFailure(`missing OPF package: ${opf}`);
    }
    // A spine listing one chapter many times would re-parse it each time.
    hrefs = [...new Set(spineHrefs(await zip.read(opf), knowledge))];
    opfDirectory = opf.slice(0, Math.max(opf.lastIndexOf("/"), 0));
  } catch (error) {
    return extractionFailure(errorMessage(error));
  }

  if (hrefs.length === 0) {
    return extractionFailure("epub spine declares no chapters");
  }

  const chapters: string[] = [];
  const errors: unknown[] = [];
  let length = 0;
  let markup = 0;
  for (const href of hrefs) {
    const path = resolveHref(opfDirectory, href);
    if (!zip.has(path)) {
      errors.push(new Error(`missing epub chapter: ${path}`));
      continue;
    }
    let chapter = "";
    try {
      for await (const { head, body, tail, cost } of splitXml(zip.text(path), CHAPTER_SPLIT)) {
        markup += cost;
        if (isMostlyMarkup(markup, length + chapter.length)) {
          return extractionFailure("too little text for its markup");
        }
        // Comments print nothing, but the converter would need seconds for thousands of them.
        const xhtml = stripProlog(head + body + tail).replace(/<!--[^]*?(?:-->|$)/g, "");
        const markdown = markdownConverter.translate(xhtml).trim();
        if (markdown) chapter += (chapter ? "\n\n" : "") + markdown;
        if (length + chapter.length > limit) break;
      }
    } catch (error) {
      errors.push(error);
      continue;
    }
    if (!chapter) continue;
    // Added as a whole, or the range of a heading would end with its piece.
    knowledge?.add(chapter, "markdown");
    chapters.push(chapter);
    length += chapter.length;
    if (length > limit) break;
  }

  if (knowledge && errors.length) knowledge.coverage = "missingSections";
  return extractionResult(chapters, errors);
}
