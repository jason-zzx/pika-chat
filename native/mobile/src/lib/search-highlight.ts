/**
 * Search-term matching and title windowing aligned with `src/lib/schemas/search.ts`
 * so native global search highlights titles and 2-line snippets identically to Web.
 */

const TITLE_HEAD = 16;
const TITLE_TOTAL = 48;

const CJK =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const WORD_START = String.raw`(?:(?<![\p{L}\p{N}\p{Co}])|(?<=${CJK.source}))`;

type TextSpan = {
  text: string;
  highlighted: boolean;
};

export function searchTerms(query: string): string[] {
  const text = query.trim();
  if (!text) return [];
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    const phrase = text.slice(1, -1);
    return phrase.trim() ? [phrase] : [];
  }
  return [
    ...new Map(
      text.split(/\s+/).map((term) => [term.toLowerCase(), term]),
    ).values(),
  ];
}

function* literalMatches(
  text: string,
  term: string,
  options: { overlap?: boolean; title?: boolean } = {},
) {
  const { overlap = false, title = false } = options;
  const first = term.match(/^[\p{L}\p{N}]/u)?.[0];
  const boundary = !title && first && !CJK.test(first) ? WORD_START : "";
  const literal = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    boundary + (overlap ? `(?=(${literal}))` : literal),
    "giu",
  );
  for (const match of text.matchAll(pattern)) {
    yield {
      start: match.index,
      end: match.index + (match[1] ?? match[0]).length,
    };
  }
}

function textBoundary(
  text: string,
  offset: number,
  direction: "left" | "right" = "left",
): number {
  const code = text.charCodeAt(offset);
  return offset > 0 && code >= 0xdc00 && code <= 0xdfff
    ? offset + (direction === "left" ? -1 : 1)
    : offset;
}

function* searchWindows(text: string, terms: string[]) {
  const cursors = terms.map((term) => {
    const matches = literalMatches(text, term, {
      overlap: terms.length > 1,
      title: true,
    });
    return { matches, hit: matches.next().value };
  });
  while (true) {
    let start = Infinity;
    for (const { hit } of cursors) if (hit) start = Math.min(start, hit.start);
    if (start === Infinity) return;
    let end = start;
    let count = 0;
    for (const { hit } of cursors) {
      if (hit && hit.end - start <= TITLE_TOTAL) {
        end = Math.max(end, hit.end);
        count++;
      }
    }
    yield { start, end, count };
    for (const cursor of cursors) {
      if (cursor.hit && cursor.hit.start === start) {
        cursor.hit = cursor.matches.next().value;
      }
    }
  }
}

function windowTitle(text: string, terms: string[]): string {
  if (text.length <= TITLE_TOTAL) return text;
  if (!terms.length) return `${text.slice(0, textBoundary(text, TITLE_TOTAL))}…`;
  let best: { start: number; end: number; count: number } | undefined;
  for (const span of searchWindows(text, terms)) {
    if (
      !best ||
      span.count > best.count ||
      (span.count === best.count &&
        span.end - span.start < best.end - best.start)
    ) {
      best = span;
    }
    if (terms.length === 1) break;
  }
  if (!best) return text.slice(0, textBoundary(text, TITLE_TOTAL));
  const start = textBoundary(
    text,
    Math.max(0, best.start - TITLE_HEAD, best.end - TITLE_TOTAL),
    "right",
  );
  const end = textBoundary(text, Math.min(text.length, start + TITLE_TOTAL));
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

export function buildHighlightSpans(
  text: string,
  query: string,
  title = false,
): TextSpan[] {
  const terms = searchTerms(query);
  const visible = title ? windowTitle(text, terms) : text;
  const rawMatches = terms
    .flatMap((term) => [...literalMatches(visible, term, { title })])
    .sort((a, b) => a.start - b.start);

  if (rawMatches.length === 0) {
    return [{ text: visible, highlighted: false }];
  }

  const spans: TextSpan[] = [];
  let cursor = 0;
  let rangeStart = -1;
  let rangeEnd = -1;
  const flush = () => {
    if (rangeStart < 0) return;
    if (rangeStart > cursor) {
      spans.push({
        text: visible.slice(cursor, rangeStart),
        highlighted: false,
      });
    }
    spans.push({
      text: visible.slice(rangeStart, rangeEnd),
      highlighted: true,
    });
    cursor = rangeEnd;
  };
  for (const m of rawMatches) {
    if (rangeStart >= 0 && m.start <= rangeEnd) {
      rangeEnd = Math.max(rangeEnd, m.end);
    } else {
      flush();
      rangeStart = m.start;
      rangeEnd = m.end;
    }
  }
  flush();
  if (cursor < visible.length) {
    spans.push({ text: visible.slice(cursor), highlighted: false });
  }
  return spans;
}
