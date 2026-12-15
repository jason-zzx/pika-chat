import type { ReactNode } from "react";

type Match = { start: number; end: number };

/** Matches are sorted by start. Merge overlaps, but keep adjacent marks separate. */
export default function HighlightedText({ text, matches, className }: {
  text: string; matches: readonly Match[]; className: string;
}) {
  const ranges: Match[] = [];
  for (const { start, end } of matches) {
    const last = ranges.at(-1);
    if (last && start < last.end) last.end = Math.max(last.end, end);
    else ranges.push({ start, end });
  }

  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const { start, end } of ranges) {
    parts.push(text.slice(cursor, start), <mark key={start} className={className}>{text.slice(start, end)}</mark>);
    cursor = end;
  }
  parts.push(text.slice(cursor));
  return parts;
}
