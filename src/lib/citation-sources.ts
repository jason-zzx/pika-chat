import type { ChatUIMessage } from "@/lib/schemas/chat";
import {
  fetchPageToolOutputSchema,
  searchWebToolOutputSchema,
  type SearchProvider,
} from "@/lib/schemas/search-provider";

export type CitationSource = {
  num: number;
  title: string;
  url: string;
  provider: SearchProvider;
};

/**
 * Walks the message's tool parts and builds the turn's source list sorted by
 * `num`. Only completed, successful outputs contribute; error outputs carry
 * no nums, and pre-R14 persisted results (no `num` field) are skipped.
 * Returns undefined when nothing is resolvable so callers can keep the
 * plain Markdown render path.
 */
export function collectCitationSources(
  parts: ChatUIMessage["parts"],
): CitationSource[] | undefined {
  const sources: CitationSource[] = [];
  for (const part of parts) {
    if (part.type === "tool-searchWeb" && part.state === "output-available") {
      const parsed = searchWebToolOutputSchema.safeParse(part.output);
      if (parsed.success && !("error" in parsed.data)) {
        for (const result of parsed.data.results) {
          if (result.num !== undefined) {
            sources.push({
              num: result.num,
              title: result.title,
              url: result.url,
              provider: parsed.data.provider,
            });
          }
        }
      }
    } else if (
      part.type === "tool-fetchPage" &&
      part.state === "output-available"
    ) {
      const parsed = fetchPageToolOutputSchema.safeParse(part.output);
      if (
        parsed.success &&
        !("error" in parsed.data) &&
        parsed.data.num !== undefined
      ) {
        sources.push({
          num: parsed.data.num,
          title: parsed.data.title ?? parsed.data.url,
          url: parsed.data.url,
          provider: parsed.data.provider,
        });
      }
    }
  }
  return sources.length > 0 ? sources.sort((a, b) => a.num - b.num) : undefined;
}
