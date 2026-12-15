import type { ToolUIPart } from "ai";
import type { z } from "zod";

import { privateSearchInputSchema } from "@/lib/schemas/chat";
import type {
  FetchPageToolOutput,
  SearchWebToolOutput,
} from "@/lib/schemas/search-provider";

export type ToolStatus = "running" | "interrupted" | "failed" | "limited" | "done";

/** An unfinished call is running on a live stream, interrupted on replay. */
export function toolPartFinished(part: ToolUIPart): boolean {
  return (
    part.state !== "input-streaming" &&
    part.state !== "input-available" &&
    part.state !== "approval-requested"
  );
}

export function toolStatus(
  part: ToolUIPart,
  streaming: boolean,
  output: SearchWebToolOutput | FetchPageToolOutput | undefined,
): ToolStatus {
  if (!toolPartFinished(part)) {
    return streaming ? "running" : "interrupted";
  }
  if (!output) {
    return "failed";
  }
  if ("error" in output) {
    return output.error === "limit_reached" ? "limited" : "failed";
  }
  // Older messages can contain a successful fetch with a blank body.
  return "content" in output && !output.content.trim() ? "failed" : "done";
}

export function privateSearchQuery(part: ToolUIPart) {
  if (part.state === "input-streaming") return;
  return privateSearchInputSchema(part.type)?.safeParse(part.input).data?.query;
}

/** The parsed output of an `output-available` part; undefined otherwise. */
export function outputOf<Schema extends z.ZodType>(
  part: ToolUIPart,
  schema: Schema,
): z.infer<Schema> | undefined {
  if (part.state !== "output-available") {
    return undefined;
  }
  const parsed = schema.safeParse(part.output);
  return parsed.success ? parsed.data : undefined;
}

/** User-facing error text for errored or denied tool parts. */
export function toolErrorText(
  part: ToolUIPart,
  deniedMessage: string,
): string | undefined {
  if (part.state === "output-error") {
    return part.errorText;
  }
  if (part.state === "output-denied") {
    return deniedMessage;
  }
  return undefined;
}

export function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}
