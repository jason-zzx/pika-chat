import "server-only";

import { posix } from "node:path";

import { SaxesParser } from "saxes";

import type { ZipArchive } from "./zip";

/** Input the parser holds while waiting for the next tag. */
const MAX_RUN_CHARS = 1024 * 1024;
/** Start tags repeated in front of every piece. */
const MAX_HEAD_CHARS = 64 * 1024;
/** Elements a parser may hold open; real documents stay below a hundred. */
const MAX_DEPTH = 1_000;

/** Elements HTML never closes, so an EPUB chapter may leave them open. */
const VOID_ELEMENTS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr",
]);

/** Producers choose their own namespace prefixes, so elements are matched without them. */
function localName(name: string): string {
  return name.slice(name.indexOf(":") + 1);
}

/** `head + body + tail` is well-formed: `body` is the input itself, the rest reopens and closes the elements around it. */
export interface XmlPiece {
  head: string;
  body: string;
  tail: string;
  /** Characters of `body` plus what `weigh` added. */
  cost: number;
}

export interface SplitOptions {
  /** Elements after which a piece may end. */
  cutAfter: ReadonlySet<string>;
  /** Elements that are not cut inside. */
  keepWhole: ReadonlySet<string>;
  /** Cost after which a piece ends at the next opportunity. */
  size: number;
  /** Cost of a piece that is refused because it offered no place to cut. */
  maxSize: number;
  /** What an element inside `depth` others costs to convert, in characters, on top of its own. */
  weigh?: (name: string, attributes: Record<string, string>, depth: number) => number;
  /** Match names case-insensitively and accept unclosed void elements. */
  html?: boolean;
}

/**
 * Cuts XML into pieces that a parser building a whole tree can take one by one.
 * Only finds the places to cut: broken input is left for that parser to judge.
 */
export async function* splitXml(
  chunks: AsyncIterable<string>,
  { cutAfter, keepWhole, size, maxSize, weigh, html = false }: SplitOptions,
): AsyncGenerator<XmlPiece> {
  const elementName = (name: string) => (html ? localName(name).toLowerCase() : localName(name));
  const open: { name: string; tag: string; whole: boolean }[] = [];
  const pieces: XmlPiece[] = [];
  let text = "";
  // Positions count characters of the whole input: where `text`, the piece and the last tag start.
  let textStart = 0;
  let pieceStart = 0;
  let tagStart = 0;
  let head = "";
  let weight = 0;

  const parser = new SaxesParser();
  parser.on("error", () => {});
  const isContainer = (tag: { name: string; isSelfClosing: boolean }) =>
    !tag.isSelfClosing && !(html && VOID_ELEMENTS.has(elementName(tag.name)));

  /** Ends the piece behind an element that is complete, provided that it is long enough. */
  function cut(name: string) {
    const cost = parser.position - pieceStart + weight;
    if (cost < size || !cutAfter.has(name)) return;
    // Unless one element holds most of the document, such as a page laid out in a single table cell.
    if (open.at(-1)?.whole && cost < maxSize - size) return;
    if (cost > maxSize) throw new Error("XML block too large");
    pieces.push({
      head,
      body: text.slice(pieceStart - textStart, parser.position - textStart),
      tail: open.map((element) => `</${element.name}>`).reverse().join(""),
      cost,
    });
    head = open.map((element) => element.tag).join("");
    if (head.length > MAX_HEAD_CHARS) throw new Error("XML nesting too large");
    pieceStart = parser.position;
    weight = 0;
  }

  parser.on("opentagstart", () => {
    tagStart = textStart + text.lastIndexOf("<", parser.position - textStart - 1);
  });
  parser.on("opentag", (tag) => {
    const name = elementName(tag.name);
    weight += weigh?.(name, tag.attributes, open.length) ?? 0;
    if (!isContainer(tag)) {
      cut(name);
      return;
    }
    if (open.length >= MAX_DEPTH) throw new Error("XML nesting too large");
    open.push({
      name: tag.name,
      tag: text.slice(tagStart - textStart, parser.position - textStart),
      whole: open.at(-1)?.whole || keepWhole.has(name),
    });
  });
  parser.on("closetag", (tag) => {
    // The parser reports an unclosed <br> only when the element around it ends.
    if (!isContainer(tag)) return;
    open.pop();
    cut(elementName(tag.name));
  });

  for await (const chunk of chunks) {
    text = text.slice(pieceStart - textStart) + chunk;
    textStart = pieceStart;
    parser.write(chunk);
    yield* pieces.splice(0);
    if (textStart + text.length - pieceStart + weight > maxSize) throw new Error("XML block too large");
  }
  const rest = text.slice(pieceStart - textStart);
  if (!pieceStart || rest.trim()) yield { head, body: rest, tail: "", cost: rest.length + weight };
}

/** Value of an attribute in the relationships or WordprocessingML namespace, whatever prefix stands for it. */
export function prefixedId(attributes: Record<string, string>): string {
  return Object.entries(attributes).find(([key]) => key.endsWith(":id"))?.[1] ?? "";
}

/** Handlers get local names; `path` holds those of the elements around the event, innermost last. */
export interface ScanHandlers {
  open?: (name: string, attributes: Record<string, string>, path: readonly string[]) => void;
  text?: (text: string, path: readonly string[]) => void;
  close?: (name: string) => void;
}

/** Runs XML through `handlers` until it ends or `done` returns true. Malformed or cut-off input throws. */
export async function scanXml(
  chunks: AsyncIterable<string> | Iterable<string>,
  handlers: ScanHandlers,
  done: () => boolean = () => false,
): Promise<void> {
  const path: string[] = [];
  let run = 0;
  const parser = new SaxesParser();
  parser.on("opentag", (tag) => {
    run = 0;
    const name = localName(tag.name);
    handlers.open?.(name, tag.attributes, path);
    if (path.push(name) > MAX_DEPTH) throw new Error("XML nesting too large");
  });
  parser.on("closetag", (tag) => {
    path.pop();
    handlers.close?.(localName(tag.name));
  });
  const onText = (text: string) => handlers.text?.(text, path);
  parser.on("text", onText);
  parser.on("cdata", onText);
  for await (const chunk of chunks) {
    run += chunk.length;
    parser.write(chunk);
    if (done()) return;
    // The parser holds a text or a tag until it ends.
    if (run > MAX_RUN_CHARS) throw new Error("XML text too large");
  }
  parser.close();
}

/**
 * Markup may outweigh the text it yields by 16 MiB plus 256 characters for
 * every character of text. Even heavily formatted documents stay below that;
 * one made of empty elements would otherwise keep the queue busy for a minute.
 */
export function isMostlyMarkup(markup: number, text: number): boolean {
  return markup > 16 * 1024 * 1024 + 256 * text;
}

/**
 * V8 keeps the whole string alive that a substring was cut from. A copy lets
 * go of the chunk, otherwise a few short texts could hold an entire part.
 */
export function detached(text: string): string {
  return Buffer.from(text).toString();
}

export interface Relationship {
  id: string;
  /** Last segment of the type URI, which the transitional and strict formats share. */
  type: string;
  target: string;
}

/** Where the relationships of an Office part are stored; `""` stands for the package itself. */
export function relationshipsPath(owner: string): string {
  return posix.join(posix.dirname(owner), "_rels", `${posix.basename(owner)}.rels`);
}

/** Links from an Office part to other parts, with targets resolved to entry names. */
export async function relationships(zip: ZipArchive, owner: string): Promise<Relationship[]> {
  const path = zip.partName(relationshipsPath(owner));
  if (!zip.has(path)) return [];
  const found: Relationship[] = [];
  await scanXml([await zip.read(path)], {
    open(name, { Id, Type, Target, TargetMode }) {
      if (name !== "Relationship" || !Id || !Type || !Target || TargetMode === "External") return;
      found.push({
        id: Id,
        type: Type.slice(Type.lastIndexOf("/") + 1),
        target: zip.partName(posix.resolve("/", posix.dirname(owner), Target).slice(1)),
      });
    },
  });
  return found;
}

/** The first existing part linked as `type`. */
export function relatedPart(zip: ZipArchive, links: readonly Relationship[], type: string): string | undefined {
  return links.find((link) => link.type === type && zip.has(link.target))?.target;
}
