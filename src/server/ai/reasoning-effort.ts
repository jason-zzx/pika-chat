import "server-only";

import type { CallSettings } from "ai";

import type { ProviderApiFormat } from "@/lib/provider-format";
import { AppError } from "@/server/errors";

/** ai@7 top-level `reasoning` levels, minus `provider-default` (= no effort). */
const NATIVE_REASONING_LEVELS = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const satisfies readonly NonNullable<CallSettings["reasoning"]>[];

/**
 * The effort as the ai@7 `reasoning` call option, which the claude and google
 * providers map onto their native thinking settings. `undefined` when the value
 * is not one of the SDK levels.
 */
export function nativeReasoningLevel(effort: string | undefined) {
  return NATIVE_REASONING_LEVELS.find((level) => level === effort);
}

/**
 * Rejects an effort the model does not list, and for the native formats one
 * the SDK cannot express. Runs before admission, so the runner trusts the
 * admitted value.
 */
export function assertReasoningEffort(
  model: { reasoning: boolean; reasoningOptions: string[] },
  apiFormat: ProviderApiFormat,
  requested: string | undefined,
): void {
  if (requested === undefined) {
    return;
  }
  if (
    model.reasoning &&
    model.reasoningOptions.includes(requested) &&
    (apiFormat === "openai-compatible" ||
      nativeReasoningLevel(requested) !== undefined)
  ) {
    return;
  }
  throw new AppError("VALIDATION_FAILED", 400, "model.effortUnavailable");
}
