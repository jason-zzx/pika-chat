import "server-only";

import { DOMParser } from "@xmldom/xmldom";

import type { KnowledgeText } from "./knowledge";
import { extractionFailure, extractionResult } from "./result";
import { readingLimit } from "./truncate";
import type { ExtractionResult } from "./types";
import { detached, relationships, scanXml } from "./xml-stream";
import { openZip, type ZipArchive } from "./zip";

const NOTES_PREFIX = "ppt/notesSlides/notesSlide";

interface SlidePart {
  page: number;
  path: string;
}

/** Without a presentation order, sort slide filenames numerically so slide2 precedes slide10. */
function fallbackSlides(zip: ZipArchive): SlidePart[] {
  const parts: SlidePart[] = [];
  for (const path of zip.names) {
    const page = /^ppt\/slides\/slide(\d+)\.xml$/.exec(path)?.[1];
    if (page) parts.push({ page: Number(page), path });
  }
  return parts.sort((left, right) => left.page - right.page);
}

/**
 * Text of one slide or notes part: the `<a:t>` runs of every `<a:p>` paragraph,
 * joined per paragraph. Matching on local names keeps the parse independent of
 * the namespace prefixes real producers choose. Stops once the text is longer
 * than `limit`.
 */
async function partText(zip: ZipArchive, path: string, limit: number): Promise<string> {
  const lines: string[] = [];
  let line = "";
  let length = 0;
  await scanXml(zip.text(path), {
    text(text, ancestors) {
      if (ancestors.at(-1) === "t" && ancestors.includes("p")) line += text;
    },
    close(name) {
      if (name !== "p") return;
      const text = line.trim();
      line = "";
      if (!text) return;
      lines.push(detached(text));
      length += text.length;
    },
  }, () => length + line.length > limit);
  // Only a slide that was cut leaves a paragraph open. Trimmed, it could pass for complete.
  if (line) lines.push(line);
  return lines.join("\n");
}

// A slide's filename is a part id, not its position in the show. Resolve
// both the presentation order and speaker notes through package relationships.
async function presentationParts(zip: ZipArchive, knowledge: KnowledgeText) {
  const path = "ppt/presentation.xml";
  if (!zip.has(path)) return null;
  const xml = new DOMParser().parseFromString(await zip.read(path), "text/xml");
  const list = xml.getElementsByTagNameNS("*", "sldIdLst")[0];
  const links = await relationships(zip, path);
  const targets = new Map(links.filter(({ type }) => type === "slide").map(({ id, target }) => [id, target]));
  if (!list || !targets.size) return null;
  const seen = new Set<string>();
  const parts: SlidePart[] = [];
  for (const [index, slide] of Array.from(list.getElementsByTagNameNS("*", "sldId")).entries()) {
    const id = Array.from(slide.attributes).find((attr) => attr.localName === "id" && attr.prefix)?.value;
    const target = id && targets.get(id);
    if (!target || !zip.has(target) || seen.has(target)) {
      knowledge.coverage = "missingSections";
      continue;
    }
    seen.add(target);
    parts.push({ page: index + 1, path: target });
  }
  return parts;
}

/**
 * pptx → per-slide Markdown with speaker notes. Slides are emitted in page
 * order as `## Slide N` sections; when `ppt/notesSlides/notesSlideN.xml`
 * carries text it is appended as a `Notes:` subsection of the matching page.
 *
 * A part that fails to parse is skipped so one damaged slide does not lose the
 * deck; when nothing survives the failure is reported (`failed`) instead of
 * masquerading as a text-free document.
 */
export async function extractPptx(buffer: Buffer, knowledge?: KnowledgeText): Promise<ExtractionResult> {
  const limit = readingLimit(knowledge);
  const zip = await openZip(buffer);
  const order = knowledge ? await presentationParts(zip, knowledge) : null;
  if (knowledge && !order) {
    knowledge.coverage = "missingSections";
  }

  const errors: unknown[] = [];
  const sections: string[] = [];
  const notes = new Set<string>();
  let length = 0;
  for (const part of order ?? fallbackSlides(zip)) {
    const blocks: string[] = [];
    try {
      const body = await partText(zip, part.path, limit - length);
      length += body.length;
      if (body) blocks.push(body);
    } catch (error) {
      errors.push(error);
    }
    try {
      const target = knowledge
        ? (await relationships(zip, part.path)).find(({ type }) => type === "notesSlide")?.target
        : `${NOTES_PREFIX}${part.page}.xml`;
      if (target && !notes.has(target)) {
        notes.add(target);
        if (zip.has(target)) {
          const note = await partText(zip, target, limit - length);
          length += note.length;
          if (note) blocks.push(knowledge ? note : `Notes:\n${note}`);
        } else if (knowledge) knowledge.coverage = "missingSections";
      }
    } catch (error) {
      errors.push(error);
    }
    if (!blocks.length) continue;
    knowledge?.add(blocks.join("\n\n"), order ? { slide: part.page } : undefined);
    sections.push([`## Slide ${part.page}`, ...blocks].join("\n\n"));
    if (length > limit) break;
  }
  if (knowledge && errors.length) knowledge.coverage = "missingSections";
  if (knowledge && !sections.length && knowledge.coverage === "missingSections" && !knowledge.tooLong) {
    return extractionFailure("missing presentation parts");
  }
  return extractionResult(sections, errors);
}
