import { APICallError, RetryError, wrapLanguageModel, type LanguageModel, type LanguageModelMiddleware, type UIMessageChunk } from "ai";
import { z } from "zod";

import { newId } from "@/lib/id";
import { privateSearchInputSchema, type ChatDataParts, type ChatMetadata } from "@/lib/schemas/chat";
import {
  fixedExtensionTools, loadSkillCardSchema, mcpCallCardSchema, mcpCallProgressSchema,
  readSkillResourceCardSchema, type ExtensionName, type McpCallInput,
} from "@/lib/schemas/extension-tools";
import { isKnowledgeTool, knowledgeResultSchema } from "@/lib/schemas/knowledge";
import { isMemoryTool, memoryResultSchema } from "@/lib/schemas/memory";
import { writeCardName } from "./private-tools";
import { isWebTool } from "./search/tool";

const rejection = z.object({ error: z.object({
  param: z.string().nullish(), code: z.union([z.string(), z.number()]).nullish(),
  message: z.string(),
}) });

function rejectsTools(error: unknown) {
  if (!APICallError.isInstance(error) || ![400, 422].includes(error.statusCode ?? 0)) return false;
  const detail = rejection.safeParse(error.data).data?.error;
  if (!detail || (detail.param && detail.param !== "tools")) return false;
  return (detail.param === "tools" && detail.code === "unsupported_parameter") ||
    detail.code === "unsupported_tools" ||
    /^(?:(?:this |the )?model (?:does not|doesn't) support (?:tools|function calling)|(?:tools|function calling) (?:is|are) not supported(?: (?:by|for) this model)?)[.!]?$/i.test(detail.message.trim());
}

/** Catch only a rejected first doStream promise. A stream (even an empty
 * one) is already a committed attempt: never consume or retry it here. */
export function withMemoryFallback(
  model: LanguageModel,
  fallbackInstructions: string,
  onFallback: () => void,
): LanguageModel {
  if (typeof model === "string") return model;
  let first = true;
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      async wrapStream({ params, doStream, model }) {
        if (!first) return doStream();
        first = false;
        try {
          return await doStream();
        } catch (error) {
          if (params.abortSignal?.aborted || !rejectsTools(error)) throw error;
          const tools = params.tools?.filter((tool) => isWebTool(tool.name));
          if (!tools || tools.length === params.tools?.length) throw error;
          onFallback();
          try {
            return await model.doStream({
              ...params,
              prompt: params.prompt.map((part) => part.role === "system"
                ? { ...part, content: fallbackInstructions } : part),
              tools: tools.length ? tools : undefined,
              toolChoice: tools.length ? params.toolChoice : undefined,
            });
          } catch (failure) {
            // A retryable fallback failure must not make streamText retry the
            // original request with the rejected definitions back in it.
            if (!APICallError.isInstance(failure) || !failure.isRetryable) throw failure;
            throw new RetryError({
              reason: "maxRetriesExceeded", message: "Tool compatibility attempt failed",
              errors: [error, failure],
            });
          }
        }
      },
    },
  });
}

type Chunk = UIMessageChunk<ChatMetadata, ChatDataParts>;

/** Some Claude-compatible streams reuse an ID even within a single response.
 * Separate malformed duplicates before SDK execution: by projection time a
 * parallel result has only its ID, so it could land on another tool's card.
 * Skip duplicate partial input rather than attach it to the earlier call. */
export const distinctToolCalls: LanguageModelMiddleware = {
  specificationVersion: "v4",
  async wrapStream({ doStream }) {
    const response = await doStream();
    const completed = new Map<string, string>();
    const stream: typeof response.stream = response.stream.pipeThrough(new TransformStream({
      transform(part, controller) {
        if ((part.type === "tool-input-start" || part.type === "tool-input-delta" || part.type === "tool-input-end") &&
            completed.has(part.id)) return;
        if ("toolCallId" in part) {
          const raw = part.toolCallId;
          if (part.type === "tool-call") completed.set(raw, completed.has(raw) ? newId() : raw);
          const id = completed.get(raw);
          if (id !== undefined && id !== raw) part = { ...part, toolCallId: id };
        }
        controller.enqueue(part);
      },
    }));
    return { ...response, stream };
  },
};

/** Some providers restart call IDs at zero each step. The browser's tool
 * RPC and UI projection can run in either order; both need the same ID for
 * the server-issued card. Never change what the provider itself sees. */
export function createToolCallIds() {
  const byCall = new Map<string, Map<number, string>>();
  let currentStep = 0;
  return {
    beginStep(step: number) { currentStep = step; },
    resolve(raw: string, step = currentStep) {
      let ids = byCall.get(raw);
      if (!ids) {
        ids = new Map();
        byCall.set(raw, ids);
      }
      const existing = ids.get(step);
      if (existing !== undefined) return existing;
      const id = ids.size ? newId() : raw;
      ids.set(step, id);
      return id;
    },
  };
}

type ExtensionCall = { name: ExtensionName; input?: McpCallInput };

// The SDK's toolSearch result is a list of definitions. Nothing about the
// matches except their count belongs in a transcript.
const matches = z.object({ tools: z.array(z.unknown()) });
function extensionOutput(name: ExtensionName, raw: unknown) {
  if (name === "searchMcpTools") {
    const result = matches.safeParse(raw).data;
    return result && { status: "success", count: result.tools.length };
  }
  const schema = name === "mcpCall" ? mcpCallCardSchema
    : name === "loadSkill" ? loadSkillCardSchema : readSkillResourceCardSchema;
  return schema.safeParse(raw).data;
}

function projectExtension(call: ExtensionCall, toolCallId: string, chunk: Chunk): Chunk | undefined {
  const toolName = call.name;
  const input = call.input ?? {};
  const { type } = chunk;
  switch (type) {
    case "tool-input-start": return { type, toolName, toolCallId };
    case "tool-input-available": return { type, toolName, toolCallId, input };
    case "tool-input-error": return { type, toolName, toolCallId, input, errorText: "not-executed" };
    case "tool-output-error": return { type, toolCallId, errorText: "failed" };
    case "tool-output-available": {
      if (chunk.preliminary) {
        // The SDK emits the final yield twice. Only explicit progress cards
        // are safe and useful before the definitive output arrives.
        const output = toolName === "mcpCall" && mcpCallProgressSchema.safeParse(chunk.output).data;
        return output ? { type, toolCallId, output, preliminary: true } : undefined;
      }
      const output = extensionOutput(toolName, chunk.output);
      return output ? { type, toolCallId, output } : { type: "tool-output-error", toolCallId, errorText: "failed" };
    }
  }
}

/** Keep raw inputs and results in this SDK loop. Only completed search
 * queries and projected results may reach the live/replay accumulator. */
export function projectMemoryStream(
  registered: readonly string[], aliases?: ReadonlyMap<string, McpCallInput>, ids = createToolCallIds(),
  loadedSkill?: string,
) {
  const calls = new Map<string, {
    step: number; id: string; private: boolean; knowledge: boolean; write?: boolean;
    extension?: ExtensionCall; hidden: boolean;
  }>();
  let step = -1;
  return new TransformStream<Chunk, Chunk>({
    transform(chunk, controller) {
      if (chunk.type === "start-step") step++;
      if (!("toolCallId" in chunk)) {
        controller.enqueue(chunk);
        // Explicit text was loaded before the first request. Emit only its
        // private receipt, after start so the SDK already has the answer ID.
        if (chunk.type === "start" && loadedSkill) {
          const toolCallId = ids.resolve(newId(), step);
          controller.enqueue({ type: "tool-input-available", toolCallId, toolName: "loadSkill", input: {} });
          controller.enqueue({ type: "tool-output-available", toolCallId, output: { status: "success", name: loadedSkill } });
        }
        return;
      }
      let call = calls.get(chunk.toolCallId);
      if ("toolName" in chunk && call?.step !== step) {
        const name = chunk.toolName;
        const input = aliases?.get(name);
        const fixed = fixedExtensionTools.find((tool) => tool === name);
        call = {
          step, id: ids.resolve(chunk.toolCallId, step), private: isMemoryTool(name), knowledge: isKnowledgeTool(name),
          extension: input ? { name: "mcpCall", input } : fixed ? { name: fixed } : undefined,
          hidden: !chunk.providerExecuted && !registered.includes(name),
        };
        calls.set(chunk.toolCallId, call);
      }
      if (!call || call.hidden) return;
      if (call.extension) {
        const projected = projectExtension(call.extension, call.id, chunk);
        if (projected) controller.enqueue(projected);
        return;
      }
      if ("toolName" in chunk && isMemoryTool(chunk.toolName)) call.private = true;
      if ("toolName" in chunk && isKnowledgeTool(chunk.toolName)) call.knowledge = true;
      const toolCallId = call.id;
      if (!call.private && !call.knowledge) {
        controller.enqueue({ ...chunk, toolCallId });
        return;
      }
      const { type } = chunk;
      // A part's type is fixed by its first UI chunk. Wait for authorization
      // rather than flashing the model's chosen channel and changing on reload.
      call.write ||= "toolName" in chunk && (chunk.toolName === "learnMemory" || chunk.toolName === "changeMemory");
      if (call.write) {
        if (type === "tool-input-start" || type === "tool-input-available") return;
        if (type === "tool-output-available" || type === "tool-output-error") {
          const toolName = writeCardName(type === "tool-output-available" ? chunk.output : undefined);
          controller.enqueue({ type: "tool-input-start", toolCallId, toolName });
          controller.enqueue({ type: "tool-input-available", toolCallId, toolName, input: {} });
        }
      }
      switch (type) {
        case "tool-input-start":
          controller.enqueue({ type, toolCallId, toolName: chunk.toolName });
          break;
        case "tool-input-available": {
          const input = privateSearchInputSchema(`tool-${chunk.toolName}`)?.safeParse(chunk.input).data ?? {};
          controller.enqueue({ type, toolCallId, toolName: chunk.toolName, input });
          break;
        }
        case "tool-input-error":
          controller.enqueue({ type, toolCallId, toolName: call.write ? writeCardName() : chunk.toolName, input: {}, errorText: "failed" });
          break;
        case "tool-output-error":
          controller.enqueue({ type, toolCallId, errorText: "failed" });
          break;
        case "tool-output-available":
          controller.enqueue({ type, toolCallId, output: (call.knowledge ? knowledgeResultSchema : memoryResultSchema).safeParse(chunk.output).data ?? { status: "failed" } });
          break;
      }
    },
  });
}
