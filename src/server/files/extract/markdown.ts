import "server-only";

import { NodeHtmlMarkdown } from "node-html-markdown";

/**
 * What an HTML element adds to the time node-html-markdown needs, counted in
 * characters of text. The time grows with elements times text, so a paragraph
 * of nothing but line breaks takes far longer than prose of the same length.
 */
export const ELEMENT_COST = 32;
/** Length up to which aligning a table may bring the Markdown of one conversion. */
const MAX_ALIGNED_CHARS = 256 * 1024;

/**
 * node-html-markdown pads every cell to the width of its column, so a few long
 * cells above thousands of empty rows would fill the memory. The padding also
 * slows down every element that follows, because the converter copies its output
 * for each of them. Such a table keeps its rows but stays unaligned.
 */
export function createMarkdownConverter(): NodeHtmlMarkdown {
  const converter = new NodeHtmlMarkdown();
  const table = converter.translators.get("table");
  converter.translators.set("table", (context) => {
    const config = typeof table === "function" ? table(context) : table;
    return {
      ...config,
      postprocess(result) {
        const rows = result.content.split("\n");
        const widths: number[] = [];
        for (const row of rows) {
          row.split(" |").forEach((cell, column) => {
            widths[column] = Math.max(widths[column] ?? 0, cell.length + " | ".length);
          });
        }
        const aligned = rows.length * widths.reduce((sum, width) => sum + width, 0);
        if (result.visitor.result.text.length + aligned > MAX_ALIGNED_CHARS) return result.content;
        return config.postprocess?.(result) ?? result.content;
      },
    };
  });
  return converter;
}
