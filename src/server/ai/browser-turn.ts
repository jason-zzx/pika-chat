import "server-only";

import { privateDefinitions, writeCardName, type PrivateToolName } from "@/lib/ai/private-tools";
import { withReasoningDurations } from "@/lib/ai/reasoning-timer";
import type { RunWeb } from "@/lib/ai/search/tool";
import { fileIdFromUrl } from "@/lib/files/media-types";
import type { BrowserAnswer, BrowserToolCall } from "@/lib/schemas/browser-work";
import { privateSearchInputSchema, type ChatUIMessage } from "@/lib/schemas/chat";
import { isKnowledgePart, isKnowledgeTool, knowledgeResultSchema } from "@/lib/schemas/knowledge";
import { isMemoryPart, memoryResultSchema } from "@/lib/schemas/memory";
import type { Actor } from "@/server/auth/actor";
import { AppError } from "@/server/errors";
import { fileUrl, getFilesForActor } from "@/server/files/file.service";
import type { TurnHooks } from "./generation-turn";
import type { planChatTools } from "./memory-tools";
import { stripMarkupFromTextParts } from "@/lib/ai/search/markup-sanitizer";

type Part = ChatUIMessage["parts"][number];

/** Executions share the turn's grants, hit maps and budget. The browser only
 * supplies a function input; it cannot choose the assistant or the source. */
export function browserTools(
  plan: Awaited<ReturnType<typeof planChatTools>>, signal: AbortSignal,
  cards: Map<string, Part>, siteSearch?: RunWeb,
) {
  const seen = new Set<string>();
  const names = Object.keys(plan.tools).filter((name): name is PrivateToolName =>
    Object.hasOwn(privateDefinitions, name));
  async function execute(call: BrowserToolCall, requestSignal: AbortSignal) {
    if (call.kind !== "web") signal.throwIfAborted();
    if (call.kind === "endFirstStep") {
      plan.endFirstStep();
      return null;
    }
    const id = call.kind === "web" ? call.call.toolCallId : call.toolCallId;
    if (seen.has(id)) throw new AppError("CONFLICT", 409, "generation.notRunning");
    seen.add(id);
    if (call.kind === "web") {
      if (!siteSearch || !Object.hasOwn(plan.tools, call.call.kind)) {
        throw new AppError("FORBIDDEN", 403, "generic");
      }
      const searchSignal = AbortSignal.any([signal, requestSignal]);
      try {
        return await siteSearch(call.call, searchSignal);
      } catch (error) {
        if (searchSignal.aborted) throw new AppError("CONFLICT", 409, "generation.notRunning");
        throw error;
      }
    }
    const name = names.find((key) => key === call.name);
    const tool = name && plan.tools[name];
    if (!name || !tool?.execute) throw new AppError("FORBIDDEN", 403, "generic");
    const input = privateDefinitions[name].inputSchema.parse(call.input);
    const output = await tool.execute(input, { toolCallId: id, abortSignal: signal, messages: [], context: undefined });
    const card = name === "changeMemory" || name === "learnMemory" ? writeCardName(output) : name;
    const type = `tool-${card}` as const;
    const schema = isKnowledgeTool(name) ? knowledgeResultSchema : memoryResultSchema;
    cards.set(id, {
      type, state: "output-available", toolCallId: id,
      input: privateSearchInputSchema(type)?.safeParse(input).data ?? {},
      output: schema.safeParse(output).data ?? { status: "failed" },
    });
    return output;
  }
  return { names, execute };
}

/** Only canonical site file references and server-issued private cards can
 * survive. Any stop/delete race is still settled by finalizeGeneration. */
export async function finishBrowserAnswer(
  answer: BrowserAnswer, actor: Actor, hooks: TurnHooks,
  options: { image: boolean; cards?: Map<string, Part>; web?: boolean; tools?: boolean },
) {
  const batch = options.image;
  const files = answer.parts.filter((part) => part.type === "file");
  const owned = await getFilesForActor(files.map((file) => fileIdFromUrl(file.url) ?? ""), actor);
  const parts: Part[] = [];
  // Deduplicate without emptying the live source map before the final commit.
  const remaining = new Map(options.cards);
  for (const part of answer.parts) {
    if (part.type === "file") {
      const file = owned.get(fileIdFromUrl(part.url) ?? "");
      if (!file || !file.mediaType.startsWith("image/") || file.mediaType !== part.mediaType) {
        throw new AppError("NOT_FOUND", 404, "file.notFound");
      }
      parts.push({ type: "file", url: fileUrl(file.id), mediaType: file.mediaType, filename: file.filename });
    } else if (isMemoryPart(part) || isKnowledgePart(part)) {
      const card = remaining.get(part.toolCallId);
      if (card && card.type === part.type) {
        parts.push(card);
        remaining.delete(part.toolCallId);
      }
    } else if (part.type === "text" || (!batch && (part.type === "reasoning" || part.type === "step-start"))) {
      parts.push(part);
    } else if (options.web && (part.type === "tool-searchWeb" || part.type === "tool-fetchPage")) {
      parts.push(part);
    }
  }
  const { outcome, metadata, uploadError } = answer;
  const timed = withReasoningDurations(parts, metadata.reasoningDurations ?? []);
  hooks.onChunk({ type: "finish", messageMetadata: metadata });
  await hooks.finalize({
    outcome,
    errorMessage: outcome === "failed"
      ? hooks.t(uploadError?.messageKey ?? "provider.requestFailed", uploadError?.params)
      : null,
    parts: batch && outcome !== "completed" ? [] : options.tools ? stripMarkupFromTextParts(timed) : timed,
    // Never delete arbitrary client-supplied file IDs on cancellation. Orphan
    // uploads are reclaimed by the existing unreferenced-file sweep.
    ...(batch ? { generatedFileUrls: [] } : {}),
  });
}
