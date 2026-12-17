import { generateText } from "ai";
import { z } from "zod";

import { createLanguageModel } from "@/lib/ai/provider-factory";
import { AppError } from "@/lib/api/app-error";
import { parseJson } from "@/lib/api/parse";
import { auxiliaryTaskSchema, type AuxiliaryTask } from "@/lib/schemas/browser-work";
import { translateMessageResponseSchema, type TranslateMessageRequest } from "@/lib/schemas/chat";
import type { DirectModel } from "./selection";

export function siteJson(url: string, method: "POST" | "PUT" | "PATCH", value: unknown, signal?: AbortSignal) {
  return fetch(url, {
    method, signal, headers: { "content-type": "application/json" }, body: JSON.stringify(value),
  });
}

export async function generateAuxiliary(
  selected: DirectModel, task: AuxiliaryTask, timeout: number, signal?: AbortSignal,
) {
  const { endpoint, model } = selected;
  const deadline = AbortSignal.timeout(timeout);
  try {
    const result = await generateText({
      model: createLanguageModel(endpoint, model.modelId), ...task,
      maxOutputTokens: task.maxOutputTokens ?? Math.min(model.outputTokens, model.contextTokens),
      abortSignal: signal ? AbortSignal.any([deadline, signal]) : deadline,
    });
    const text = result.text.trim();
    if (text) return text;
  } catch {
    // Never pass SDK errors, request/response bodies or endpoint names to
    // the UI, the site result route, a toast or an error logger.
    throw new AppError("PROVIDER_ERROR", 502, "provider.requestFailed");
  }
  throw new AppError("PROVIDER_ERROR", 502, "provider.unexpectedResponse");
}

export async function directTranslation(
  selected: DirectModel, { messageId, targetLang }: TranslateMessageRequest,
) {
  const url = "/api/translate";
  const target = { messageId, targetLang };
  const prepared = await parseJson(await siteJson(url, "POST", { ...target, browser: true }), (value) =>
    z.union([translateMessageResponseSchema, z.object({ task: auxiliaryTaskSchema })]).parse(value));
  if ("translation" in prepared) return prepared;
  const translation = await generateAuxiliary(selected, prepared.task, 60_000);
  return parseJson(await siteJson(url, "PUT", { ...target, translation }), (value) => translateMessageResponseSchema.parse(value));
}

export async function directCompression(selected: DirectModel, topicId: string) {
  const url = `/api/topics/${encodeURIComponent(topicId)}/compress`;
  const { revision, task } = await parseJson(await siteJson(url, "POST", { browser: true }), (value) =>
    z.object({ task: auxiliaryTaskSchema, revision: z.string() }).parse(value));
  const summary = await generateAuxiliary(selected, task, 30_000);
  const response = await siteJson(url, "PUT", { revision, summary });
  if (!response.ok) throw await response.json();
}
