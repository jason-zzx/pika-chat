import "server-only";

import { posix } from "node:path";

import type { KnowledgeText } from "./knowledge";
import { DOMParser } from "@xmldom/xmldom";
import JSZip from "jszip";

import { extractionFailure, extractionResult } from "./result";
import { errorMessage } from "./truncate";
import type { ExtractionResult } from "./types";
import { isZipContainer } from "./zip";

const NOTES_PREFIX = "ppt/notesSlides/notesSlide";

interface SlidePart {
  page: number;
  entry: JSZip.JSZipObject;
}

/** Without a presentation order, sort slide filenames numerically so slide2 precedes slide10. */
function fallbackSlides(zip: JSZip): SlidePart[] {
  const parts: SlidePart[] = [];
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const page = /^ppt\/slides\/slide(\d+)\.xml$/.exec(name)?.[1];
    if (page) parts.push({ page: Number(page), entry });
  }
  return parts.sort((left, right) => left.page - right.page);
}

/**
 * Text of one slide or notes part: the `<a:t>` runs of every `<a:p>` paragraph,
 * joined per paragraph. Matching on local names keeps the parse independent of
 * the namespace prefixes real producers choose.
 */
function partText(xml: string): string {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const paragraphs = doc.getElementsByTagNameNS("*", "p");
  const lines: string[] = [];
  for (let index = 0; index < paragraphs.length; index += 1) {
    const paragraph = paragraphs[index];
    if (!paragraph) {
      continue;
    }
    const runs = paragraph.getElementsByTagNameNS("*", "t");
    const pieces: string[] = [];
    for (let run = 0; run < runs.length; run += 1) {
      const text = runs[run]?.textContent;
      if (text) {
        pieces.push(text);
      }
    }
    const line = pieces.join("").trim();
    if (line.length > 0) {
      lines.push(line);
    }
  }
  return lines.join("\n");
}

// A slide's filename is a part id, not its position in the show. Resolve
// both the presentation order and speaker notes through package relationships.
async function relationships(zip: JSZip, owner: string, type: string) {
  const dir = posix.dirname(owner);
  const rels = zip.file(`${dir}/_rels/${posix.basename(owner)}.rels`);
  const targets = new Map<string, string>();
  if (!rels) return targets;
  const xml = new DOMParser().parseFromString(await rels.async("string"), "text/xml");
  for (const rel of Array.from(xml.getElementsByTagNameNS("*", "Relationship"))) {
    const target = rel.getAttribute("Target");
    const id = rel.getAttribute("Id");
    if (target && id && rel.getAttribute("Type")?.endsWith(`/${type}`) && rel.getAttribute("TargetMode") !== "External") {
      targets.set(id, posix.resolve("/", dir, target).slice(1));
    }
  }
  return targets;
}

async function presentationParts(zip: JSZip, knowledge: KnowledgeText) {
  const path = "ppt/presentation.xml";
  const entry = zip.file(path);
  if (!entry) return null;
  const xml = new DOMParser().parseFromString(await entry.async("string"), "text/xml");
  const list = xml.getElementsByTagNameNS("*", "sldIdLst")[0];
  const targets = await relationships(zip, path, "slide");
  if (!list || !targets.size) return null;
  const seen = new Set<string>();
  const parts: SlidePart[] = [];
  for (const [index, slide] of Array.from(list.getElementsByTagNameNS("*", "sldId")).entries()) {
    const id = Array.from(slide.attributes).find((attr) => attr.localName === "id" && attr.prefix)?.value;
    const name = id && targets.get(id);
    const entry = name && zip.file(name);
    if (!entry || seen.has(entry.name)) {
      knowledge.coverage = "missingSections";
      continue;
    }
    seen.add(entry.name);
    parts.push({ page: index + 1, entry });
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
  if (!isZipContainer(buffer)) {
    return extractionFailure("not a pptx (zip) container");
  }

  let zip: JSZip;
  let order: SlidePart[] | null;
  try {
    zip = await JSZip.loadAsync(buffer);
    order = knowledge ? await presentationParts(zip, knowledge) : null;
  } catch (error) {
    return extractionFailure(errorMessage(error));
  }
  if (knowledge && !order) {
    knowledge.coverage = "missingSections";
  }

  const errors: unknown[] = [];
  const sections: string[] = [];
  const notes = new Set<string>();
  for (const part of order ?? fallbackSlides(zip)) {
    const blocks: string[] = [];
    try {
      const body = partText(await part.entry.async("string"));
      if (body) blocks.push(body);
    } catch (error) {
      errors.push(error);
    }
    try {
      const target = knowledge
        ? (await relationships(zip, part.entry.name, "notesSlide")).values().next().value
        : `${NOTES_PREFIX}${part.page}.xml`;
      if (target && !notes.has(target)) {
        notes.add(target);
        const entry = zip.file(target);
        if (entry) {
          const note = partText(await entry.async("string"));
          if (note) blocks.push(knowledge ? note : `Notes:\n${note}`);
        } else if (knowledge) knowledge.coverage = "missingSections";
      }
    } catch (error) {
      errors.push(error);
    }
    if (!blocks.length) continue;
    knowledge?.add(blocks.join("\n\n"), order ? { slide: part.page } : undefined);
    sections.push([`## Slide ${part.page}`, ...blocks].join("\n\n"));
    if (knowledge?.tooLong) break;
  }
  if (knowledge && errors.length) knowledge.coverage = "missingSections";
  if (knowledge && !sections.length && knowledge.coverage === "missingSections" && !knowledge.tooLong) {
    return extractionFailure("missing presentation parts");
  }
  return extractionResult(sections, errors);
}
