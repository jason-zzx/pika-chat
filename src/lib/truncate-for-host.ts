/** Shortens `text` to at most `maxUnits` UTF-16 units (what the native hosts'
 * validators count), ending in `…` and never splitting a surrogate pair. */
export function truncateForHost(text: string, maxUnits: number): string {
  if (text.length <= maxUnits) {
    return text;
  }
  const cut = text.slice(0, maxUnits - 1);
  // A cut ending in a high surrogate split a pair; drop the lone half.
  return `${/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut}…`;
}
