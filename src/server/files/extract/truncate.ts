import "server-only";

import { MAX_EXTRACTED_CHARS } from "@/lib/files/constants";
import { KNOWLEDGE_CHAR_LIMIT } from "@/lib/schemas/knowledge";

import type { KnowledgeText } from "./knowledge";

/**
 * Characters after which an extractor stops reading. It has to read past the
 * limit: a longer text is what marks an attachment as truncated and a knowledge
 * document as too long.
 */
export function readingLimit(knowledge: KnowledgeText | undefined): number {
  return knowledge ? KNOWLEDGE_CHAR_LIMIT : MAX_EXTRACTED_CHARS;
}

/** Clips `text` to `limit` characters, reporting whether clipping happened. */
export function truncateText(
  text: string,
  limit: number = MAX_EXTRACTED_CHARS,
): { text: string; truncated: boolean } {
  if (text.length <= limit) {
    return { text, truncated: false };
  }
  return { text: text.slice(0, limit), truncated: true };
}

/** Human-readable failure detail for logs (never shown to users). */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }
  return String(error);
}
