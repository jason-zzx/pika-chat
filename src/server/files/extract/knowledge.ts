import "server-only";

import {
  KNOWLEDGE_CHAR_LIMIT, KNOWLEDGE_QUERY_LIMIT,
  type KnowledgeCoverage, type KnowledgeLocation, type KnowledgeRange,
} from "@/lib/schemas/knowledge";
import { textBoundary } from "@/lib/schemas/search";

// C0 controls except tab, newline and carriage return, plus DEL.
export function sanitizeExtractedText(text: string): string {
  return text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
}

export const WINDOW_CHARS = 1600;
export const WINDOW_STEP = WINDOW_CHARS - KNOWLEDGE_QUERY_LIMIT;
export type KnowledgeChunk = {
  ordinal: number; start: number; body: string; locations: KnowledgeRange[];
};

/** Receives the units before attachment labels and truncation. Offsets refer
 * to the joined, sanitized document, never to its overlapping windows. */
export class KnowledgeText {
  coverage: KnowledgeCoverage = "text";
  private units: string[] = [];
  private ranges: KnowledgeRange[] = [];
  private length = 0;

  get tooLong() { return this.length > KNOWLEDGE_CHAR_LIMIT; }

  add(raw: string, location?: KnowledgeLocation | "markdown") {
    const text = sanitizeExtractedText(raw);
    if (!text.trim()) {
      if (location && location !== "markdown" && "page" in location) this.coverage = "blankPages";
      return;
    }
    const start = this.length + (this.length ? 2 : 0);
    this.length = start + text.length;
    if (this.tooLong) return;
    // A heading-less chapter or an unnumbered slide still ends at a known
    // boundary. Keep the separator internal; it is not a source label.
    if (start && this.ranges.at(-1)?.end !== start - 2) {
      this.ranges.push({ start: start - 2, end: start });
    }
    this.units.push(text);
    if (location === "markdown") this.headings(text, start);
    else if (location) this.ranges.push({ start, end: this.length, location });
  }

  private headings(text: string, start: number) {
    let fence = "";
    let previous: KnowledgeRange | undefined;
    for (const match of text.matchAll(/^ {0,3}(`{3,}|~{3,}|#{1,6}[ \t]+)(.*)$/gm)) {
      const marker = match[1] ?? "";
      const value = match[2]?.trim() ?? "";
      if (fence) {
        if (marker.startsWith(fence) && !value) fence = "";
        continue;
      }
      if (!marker.startsWith("#")) {
        fence = marker;
        continue;
      }
      if (previous) previous.end = start + match.index;
      const heading = value.replace(/[ \t]+#+$/, "");
      previous = { start: start + match.index, end: this.length };
      if (heading && heading.length <= 200) previous.location = { heading };
      this.ranges.push(previous);
    }
  }

  chunks(): KnowledgeChunk[] {
    const text = this.units.join("\n\n");
    const chunks: KnowledgeChunk[] = [];
    let first = 0;
    for (let start = 0; start < text.length;) {
      const end = textBoundary(text, Math.min(start + WINDOW_CHARS, text.length));
      while ((this.ranges[first]?.end ?? Infinity) <= start) first++;
      let last = first;
      while ((this.ranges[last]?.start ?? Infinity) < end) last++;
      chunks.push({ ordinal: chunks.length, start, body: text.slice(start, end), locations: this.ranges.slice(first, last) });
      if (end === text.length) break;
      start = textBoundary(text, end - KNOWLEDGE_QUERY_LIMIT);
    }
    return chunks;
  }
}
