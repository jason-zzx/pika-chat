export const MEMORY_CONTENT_LIMIT = 500;
export const MEMORY_CONTEXT_CHARS = 4_000;

function serializedLength(entries: readonly { content: string }[]): number {
  return JSON.stringify(
    Object.fromEntries(
      entries.map(({ content }, index) => [`m${index + 1}`, content]),
    ),
  ).length;
}

export function computeMemoryBudget(entries: readonly { content: string }[]): {
  percent: number;
  percentLabel: string;
  isFull: boolean;
} {
  const percent =
    entries.length > 0
      ? Math.min(100, (serializedLength(entries) * 100) / MEMORY_CONTEXT_CHARS)
      : 0;
  return {
    percent,
    percentLabel:
      percent > 0 && percent < 1 ? "<1" : String(Math.floor(percent)),
    isFull:
      serializedLength([...entries, { content: "x" }]) > MEMORY_CONTEXT_CHARS,
  };
}
