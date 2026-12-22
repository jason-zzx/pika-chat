import type { ToolUIPart } from "ai";
import type { z } from "zod";

import { privateSearchInputSchema } from "@/lib/schemas/chat";
import { mcpCallProgressSchema } from "@/lib/schemas/extension-tools";
import type {
  FetchPageToolOutput,
  SearchWebToolOutput,
} from "@/lib/schemas/search-provider";

export type ToolStatus = "waiting" | "running" | "interrupted" | "failed" | "limited" | "done";

/** An unfinished call is running on a live stream, interrupted on replay. */
export function toolPartFinished(part: ToolUIPart): boolean {
  return (
    part.state !== "input-streaming" &&
    part.state !== "input-available" &&
    part.state !== "approval-requested" &&
    !(part.type === "tool-mcpCall" && part.state === "output-available" && mcpCallProgressSchema.safeParse(part.output).success)
  );
}

export function toolStatus(
  part: ToolUIPart,
  streaming: boolean,
  output: SearchWebToolOutput | FetchPageToolOutput | undefined,
): Exclude<ToolStatus, "waiting"> {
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
  return part.state === "output-available" ? schema.safeParse(part.output).data : undefined;
}

export function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}
