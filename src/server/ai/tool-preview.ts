import "server-only";

import { TOOL_PREVIEW_BYTES, type ToolPreview } from "@/lib/schemas/extension-tools";

const encoder = new TextEncoder();

/** Only pass dispatched business arguments or returned business data here,
 * never transport objects, credentials, exceptions or raw model input. */
export function toolPreview(value: unknown): ToolPreview | undefined {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (text === undefined) return;
  const buffer = new Uint8Array(TOOL_PREVIEW_BYTES);
  // encodeInto stops before splitting a code point. `read` is in UTF-16 units.
  const prefix = (s: string, bytes: number) => s.slice(0, encoder.encodeInto(s, buffer.subarray(0, bytes)).read);
  if (prefix(text, TOOL_PREVIEW_BYTES) === text) return { text, truncated: false };

  // Keep the object (including short fields *after* a large body) intact if
  // possible. Very wide arrays/objects still get a bounded plain-text prefix.
  let compact = text;
  if (value !== null && typeof value === "object") {
    for (let limit = 1024; limit >= 32; limit /= 2) {
      compact = JSON.stringify(value, (_, item: unknown) => {
        if (typeof item !== "string") return item;
        const head = prefix(item, limit);
        return head === item ? item : `${head}…`;
      });
      if (prefix(compact, TOOL_PREVIEW_BYTES) === compact) break;
    }
  }
  return { text: prefix(compact, TOOL_PREVIEW_BYTES), truncated: true };
}
