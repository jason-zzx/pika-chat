import "server-only";

import JSZip from "jszip";
import mammoth from "mammoth";
import type { TranslatorConfigFactory } from "node-html-markdown";

import type { KnowledgeText } from "./knowledge";
import { createMarkdownConverter, ELEMENT_COST } from "./markdown";
import { extractionResult } from "./result";
import { readingLimit } from "./truncate";
import type { ExtractionResult } from "./types";
import {
  detached,
  isMostlyMarkup,
  prefixedId,
  relatedPart,
  relationships,
  relationshipsPath,
  splitXml,
} from "./xml-stream";
import { openZip, type ZipArchive } from "./zip";

/**
 * Document XML converted at a time: mammoth takes about 70 times its size in
 * memory, and the time node-html-markdown needs grows with its square.
 */
const PIECE_CHARS = 128 * 1024;
const MAX_PIECE_CHARS = 640 * 1024;
/** Links, styles and numbering, which mammoth parses again for every piece. */
const MAX_FORMATTING_BYTES = 512 * 1024;
/** Dropped from those parts: mammoth copies a style name or content type for every use, and a long one fills the memory. */
const LONG_ATTRIBUTE = /=\s*(?:"[^"<]{8192,}"|'[^'<]{8192,}')/g;
const MAX_NOTES_CHARS = 4 * 1024 * 1024;
const MAX_LINK_CHARS = 256 * 1024;
const WORD_NAMESPACE = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

const markdownConverter = createMarkdownConverter();
for (const tag of ["sup", "sub"]) {
  // A note reference is a link in a superscript and stays a plain link.
  const keepTag: TranslatorConfigFactory = ({ node }) =>
    node.querySelector("a") ? {} : { prefix: `<${tag}>`, postfix: `</${tag}>` };
  // Links and table cells have translators of their own.
  for (const translators of [
    markdownConverter.translators,
    markdownConverter.aTagTranslators,
    markdownConverter.tableCellTranslators,
  ]) {
    translators.set(tag, keepTag);
  }
}

/** The parts of mammoth's document tree that lead to a link. */
interface DocumentNode {
  href?: string;
  anchor?: string;
  children?: DocumentNode[];
  /** Content of a note. */
  body?: DocumentNode[];
}

/**
 * A document stores a link target once, but the HTML repeats it for every run
 * of the link. Past the limit links become plain text, or a single long target
 * could fill the memory.
 */
function limitLinks(document: DocumentNode & { notes: { _notes: Record<string, DocumentNode> } }) {
  let length = 0;
  function visit(node: DocumentNode) {
    length += node.href?.length ?? node.anchor?.length ?? 0;
    if (length > MAX_LINK_CHARS) {
      delete node.anchor;
      node.href = "";
    }
    node.children?.forEach(visit);
    node.body?.forEach(visit);
  }
  [document, ...Object.values(document.notes._notes)].forEach(visit);
  return document;
}

/** Footnotes or endnotes as raw XML by id, with the start and end tag of their part. */
async function readNotes(zip: ZipArchive, path: string, kind: "footnote" | "endnote") {
  const texts = new Map<string, string>();
  const notes = {
    kind,
    reference: `${kind}Reference`,
    path,
    texts,
    head: `<w:${kind}s xmlns:w="${WORD_NAMESPACE}">`,
    tail: `</w:${kind}s>`,
  };
  if (!zip.has(path)) return notes;
  const note = new RegExp(`<(?:\\w+:)?${kind}\\s[^<>]*?\\bid\\s*=\\s*["'](-?\\d+)["'][^]*$`);
  let length = 0;
  for await (const { head, body, tail } of splitXml(zip.text(path), {
    cutAfter: new Set([kind]),
    keepWhole: new Set(),
    size: 0,
    maxSize: MAX_PIECE_CHARS,
  })) {
    if (head) notes.head = head;
    if (!tail) break;
    notes.tail = tail;
    const [text, id] = note.exec(body) ?? [];
    if (!text || !id) continue;
    length += text.length;
    if (length > MAX_NOTES_CHARS) break;
    texts.set(id, detached(text));
  }
  return notes;
}

/**
 * docx → Markdown. Mammoth's HTML conversion preserves the document
 * structure (headings, lists, bold, and — crucially — tables) that
 * `extractRawText` flattens into empty-line-separated cell text; a
 * Markdown render keeps the table shape the model needs (PRD acceptance:
 * "docx / xlsx tables arrive as Markdown/CSV"). `node-html-markdown` is a
 * single dependency with built-in GFM table handling. Mammoth's own
 * `convertToMarkdown` is deprecated and untyped, so it is deliberately not
 * used.
 *
 * Both build whole trees, so the document is cut into small docx files that are
 * converted one after another. Each carries only the parts mammoth reads for
 * the text: comments, themes, images and custom XML never leave the archive.
 */
export async function extractDocx(buffer: Buffer, knowledge?: KnowledgeText): Promise<ExtractionResult> {
  const limit = readingLimit(knowledge);
  const zip = await openZip(buffer);
  // mammoth falls back to the same names when a relationship is missing.
  const main = relatedPart(zip, await relationships(zip, ""), "officeDocument") ?? "word/document.xml";
  const links = await relationships(zip, main);
  const partPath = (type: string) => relatedPart(zip, links, type) ?? `word/${type}.xml`;
  const notes = [
    await readNotes(zip, partPath("footnotes"), "footnote"),
    await readNotes(zip, partPath("endnotes"), "endnote"),
  ];

  const piece = new JSZip();
  let budget = MAX_FORMATTING_BYTES;
  // Most important first. What does not fit costs its formatting, not the text.
  for (const path of [
    "[Content_Types].xml",
    relationshipsPath(""),
    relationshipsPath(main),
    ...notes.map((part) => relationshipsPath(part.path)),
    partPath("styles"),
    partPath("numbering"),
  ]) {
    if (!zip.has(path) || zip.size(path) > budget) continue;
    budget -= zip.size(path);
    piece.file(path, (await zip.read(path)).replace(LONG_ATTRIBUTE, '=""'));
  }

  let text = "";
  let markup = 0;
  for await (const { head, body, tail, cost } of splitXml(zip.text(main), {
    cutAfter: new Set(["p", "tr", "tbl"]),
    keepWhole: new Set(["p", "tr"]),
    size: PIECE_CHARS,
    maxSize: MAX_PIECE_CHARS,
    weigh(name, attributes) {
      if (name === "br" || name === "tc") return ELEMENT_COST;
      const texts = notes.find(({ reference }) => reference === name)?.texts;
      // Each reference brings its own copy of the note, as an item of a list with links to and fro.
      return texts ? 8 * ELEMENT_COST + (texts.get(prefixedId(attributes))?.length ?? 0) : 0;
    },
  })) {
    markup += cost;
    if (isMostlyMarkup(markup, text.length)) throw new Error("too little text for its markup");
    piece.file(main, head + body + tail);

    for (const { kind, reference, path, texts, ...part } of notes) {
      const references = body.matchAll(new RegExp(`<(?:\\w+:)?${reference}\\s[^<>]*?\\bid\\s*=\\s*["'](-?\\d+)["']`, "g"));
      const referenced = Array.from(
        new Set(Array.from(references, (match) => match[1] ?? "")),
        // mammoth throws on a reference without a note.
        (id) => texts.get(id) ?? `<w:${kind} xmlns:w="${WORD_NAMESPACE}" w:id="${id}"/>`,
      );
      piece.file(path, part.head + referenced.join("") + part.tail);
    }

    const { value } = await mammoth.convertToHtml(
      { buffer: await piece.generateAsync({ type: "nodebuffer" }) },
      {
        // The image files stay behind, and the Markdown never had them.
        convertImage: mammoth.images.imgElement(async () => ({ src: "" })),
        transformDocument: limitLinks,
      },
    );
    const markdown = markdownConverter.translate(value).trim();
    if (markdown) text += (text ? "\n\n" : "") + markdown;
    if (text.length > limit) break;
  }
  knowledge?.add(text, "markdown");
  return extractionResult(text ? [text] : [], []);
}
