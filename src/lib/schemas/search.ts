import { z } from "zod";

import { topicSchema } from "@/lib/schemas/topic";

/** Query length cap for GET /api/search — overlong input is truncated, not
 * rejected (search is a fuzzy match anyway). */
export const SEARCH_QUERY_MAX_LENGTH = 200;

/** Topic title hit: the shared topic projection plus its owning assistant,
 * which the client needs to build the topic URL. */
export const topicHitSchema = topicSchema.extend({
  assistantId: z.string(),
});
export type TopicHit = z.infer<typeof topicHitSchema>;

/** Message content hit: the snippet is built app-side from the selected
 * version's text parts (asymmetric window: ~16 chars head, ~120 total). */
export const messageHitSchema = z.object({
  messageId: z.string(),
  groupId: z.string(),
  topicId: z.string(),
  assistantId: z.string(),
  topicTitle: z.string(),
  role: z.enum(["user", "assistant"]),
  snippet: z.string(),
  createdAt: z.coerce.date(),
});
export type MessageHit = z.infer<typeof messageHitSchema>;

export const searchResponseSchema = z.object({
  topics: z.array(topicHitSchema),
  messages: z.array(messageHitSchema),
});
export type SearchResponse = z.infer<typeof searchResponseSchema>;

/** Asymmetric snippet window (PRD R7c): the sidebar renders `line-clamp-2`,
 * so only a short head context fits before the match — the rest of the
 * budget goes after it, keeping the match inside the first two lines. */
export const SNIPPET_HEAD = 16;
export const SNIPPET_TOTAL = 120;
/** Topic-title window (PRD R7b): a title longer than this renders a slice
 * around the match with ellipses, so `truncate` can never hide the marked
 * term. Head context mirrors the snippet window. */
export const TITLE_HEAD = 16;
export const TITLE_TOTAL = 48;

/** Only quotes around the whole query have special meaning. */
export function searchTerms(query: string): string[] {
  const text = query.trim();
  if (!text) return [];
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    const phrase = text.slice(1, -1);
    return phrase.trim() ? [phrase] : [];
  }
  return [...new Map(text.split(/\s+/).map((term) => [term.toLowerCase(), term])).values()];
}

export function ftsQuery(terms: string[]) {
  // A standalone symbol (e.g. ->) has no FTS token. Check it in the original
  // text only; if nothing is indexable, an empty phrase matches no rows.
  return terms.filter((term) => /[\p{L}\p{N}]/u.test(term)).map(ftsPhrase).join(" AND ") || '""';
}

export function containsTerms(text: string, terms: string[]) {
  return terms.every((term) => !literalMatches(text, term).next().done);
}

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const ALL_CJK = new RegExp(CJK, "gu");
// MATCH proves a word start somewhere in the row, not necessarily at the
// literal with the right punctuation or in the same section. CJK tokens
// stand alone after splitCjk; titles use substring matching instead.
const WORD_START = String.raw`(?:(?<![\p{L}\p{N}\p{Co}])|(?<=${CJK.source}))`;

/** Measure offsets in the original UTF-16 text, not its possibly longer lowercase form. */
export function* literalMatches(text: string, term: string, { overlap = false, title = false } = {}) {
  const first = term.match(/^[\p{L}\p{N}]/u)?.[0];
  const boundary = !title && first && !CJK.test(first) ? WORD_START : "";
  const literal = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(boundary + (overlap ? `(?=(${literal}))` : literal), "giu");
  for (const match of text.matchAll(pattern)) {
    yield { start: match.index, end: match.index + (match[1] ?? match[0]).length };
  }
}

/** At each possible left edge the next occurrence of each term gives the
 * tightest cover. Keep just those cursors, not all hits or combinations. */
export function* searchWindows(text: string, terms: string[], limit: number, title = false) {
  const cursors = terms.map((term) => {
    const matches = literalMatches(text, term, { overlap: terms.length > 1, title });
    return { matches, hit: matches.next().value };
  });
  while (true) {
    let start = Infinity;
    for (const { hit } of cursors) if (hit) start = Math.min(start, hit.start);
    if (start === Infinity) return;
    let end = start;
    let count = 0;
    for (const { hit } of cursors) {
      if (hit && hit.end - start <= limit) {
        end = Math.max(end, hit.end);
        count++;
      }
    }
    yield { start, end, count };
    for (const cursor of cursors) {
      if (cursor.hit && cursor.hit.start === start) cursor.hit = cursor.matches.next().value;
    }
  }
}

/** Move a cut off the middle of a UTF-16 surrogate pair. */
export function textBoundary(text: string, offset: number, direction: "left" | "right" = "left") {
  const code = text.charCodeAt(offset);
  return offset > 0 && code >= 0xdc00 && code <= 0xdfff ? offset + (direction === "left" ? -1 : 1) : offset;
}

/** Prefer the most distinct terms, then the tightest span, then the first.
 * Give up head context before clipping a match that fits the budget. */
export function windowAroundMatch(
  text: string,
  query: string,
  options: { head: number; total: number; title?: boolean },
): string {
  if (text.length <= options.total) {
    return text;
  }
  const terms = searchTerms(query);
  if (!terms.length) return `${text.slice(0, textBoundary(text, options.total))}…`;
  let best;
  for (const span of searchWindows(text, terms, options.total, options.title)) {
    if (!best || span.count > best.count ||
      (span.count === best.count && span.end - span.start < best.end - best.start)) best = span;
    if (terms.length === 1) break;
  }
  if (!best) return text.slice(0, textBoundary(text, options.total));
  const start = textBoundary(text, Math.max(0, best.start - options.head, best.end - options.total), "right");
  const end = textBoundary(text, Math.min(text.length, start + options.total));
  const prefix = start > 0 ? "…" : "";
  const suffix = end < text.length ? "…" : "";
  return `${prefix}${text.slice(start, end)}${suffix}`;
}

/** The text a message is searched by: the `text` of every text part, nothing
 * else (no reasoning, tool payloads, or attachment text). Indexing,
 * verification and snippets all read this one definition. */
export function searchableText(parts: unknown): string {
  if (!Array.isArray(parts)) {
    return "";
  }
  return parts
    .flatMap((part) =>
      typeof part === "object" &&
      part !== null &&
      "type" in part &&
      part.type === "text" &&
      "text" in part &&
      typeof part.text === "string"
        ? [part.text]
        : [],
    )
    .join("\n");
}

/** Puts every CJK character into its own `unicode61` token. */
export function splitCjk(text: string): string {
  return text.replace(ALL_CJK, " $& ");
}

/** FTS5 phrase for candidate lookup. The last word is a prefix match only
 * when the query ends in a letter or number; a query without any word
 * characters yields an empty phrase, which matches no rows. */
export function ftsPhrase(query: string): string {
  // FTS5 ends a quoted string at NUL ("unterminated string"), so NUL becomes
  // a separator; verification still compares the raw query.
  const phrase = `"${splitCjk(query).replaceAll('"', '""').replaceAll("\0", " ")}"`;
  return /[\p{L}\p{N}]$/u.test(query) ? `${phrase}*` : phrase;
}
