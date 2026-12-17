import { type ToolSet, type UIMessageChunk } from "ai";
import { z } from "zod";

import { mapChatImages } from "@/lib/ai/chat-image-output";
import { encodeBytes, generateImageForEndpoint, type GeneratedImage } from "@/lib/ai/image/generate";
import { generatedImageFilename } from "@/lib/ai/image/params";
import { createToolCallIds } from "@/lib/ai/memory-stream";
import { privateDefinitions, toModelOutput } from "@/lib/ai/private-tools";
import { createLanguageModel } from "@/lib/ai/provider-factory";
import { hasFetchPage } from "@/lib/ai/search/providers";
import { webExecutor, webTools, type RunWeb } from "@/lib/ai/search/tool";
import { turnStream } from "@/lib/ai/turn-stream";
import { deleteChatFile, getFileLimits, uploadChatFile, uploadChatFileDirect } from "@/lib/api/files";
import { isImageGenerationModel } from "@/lib/image-capabilities";
import { browserUploadErrorSchema, type BrowserAnswer, type BrowserEvent, type BrowserToolCall } from "@/lib/schemas/browser-work";
import { chatStoredPartSchema, type ChatUIMessage } from "@/lib/schemas/chat";
import { isKnowledgeTool } from "@/lib/schemas/knowledge";
import { fetchPageToolOutputSchema, searchWebToolOutputSchema } from "@/lib/schemas/search-provider";
import { generateAuxiliary, siteJson } from "./auxiliary";
import type { DirectModel, LocalTurn } from "./selection";

type Execution = {
  local: LocalTurn;
  messageId: string;
  startedAt: Date;
  signal: AbortSignal;
  url: string;
  publish: (chunk: UIMessageChunk) => void;
};

async function original(url: string, signal: AbortSignal) {
  const response = await fetch(`${url}?relay=1`, { signal });
  if (!response.ok) throw new Error("Attachment unavailable");
  return new Uint8Array(await response.arrayBuffer());
}

async function inlineFiles(messages: ChatUIMessage[], signal: AbortSignal) {
  const urls = new Map<string, Promise<string>>();
  return Promise.all(messages.map(async (message) => ({
    ...message,
    parts: await Promise.all(message.parts.map(async (part) => {
      if (part.type !== "file") return part;
      let data = urls.get(part.url);
      if (!data) {
        data = original(part.url, signal).then((bytes) => `data:${part.mediaType};base64,${encodeBytes(bytes)}`);
        urls.set(part.url, data);
      }
      return { ...part, url: await data };
    })),
  })));
}

const uploadErrorEnvelope = z.object({ error: browserUploadErrorSchema });

function imageUpload({ signal, startedAt }: Execution, fail: (error: unknown) => never) {
  let limits: ReturnType<typeof getFileLimits> | undefined;
  return async (image: GeneratedImage, count: number, batch?: string[]) => {
    const { directUpload } = await (limits ??= getFileLimits()).catch(fail);
    signal.throwIfAborted();
    const name = generatedImageFilename("image", startedAt, count, image.mediaType);
    const file = new File([new Uint8Array(image.bytes)], name, { type: image.mediaType });
    const uploaded = await (directUpload ? uploadChatFileDirect(file) : uploadChatFile(file)).catch(fail);
    batch?.push(uploaded.id);
    signal.throwIfAborted();
    return uploaded;
  };
}

async function renderImages(
  event: Extract<BrowserEvent, { kind: "image" }>, execution: Execution, { model, endpoint }: DirectModel,
  upload: ReturnType<typeof imageUpload>,
): Promise<BrowserAnswer> {
  const { local, signal, publish } = execution;
  const references = await Promise.all(event.references.map(async (part) => ({
    mediaType: part.mediaType, bytes: await original(part.url, signal),
  })));
  const result = await generateImageForEndpoint(endpoint, model.modelId, {
    ...local.image, prompt: event.prompt, n: local.image?.n ?? 1, references,
    imageSize: endpoint.apiFormat === "google" ? local.image?.imageSize : undefined,
  }, signal);
  const staged: string[] = [];
  const parts: BrowserAnswer["parts"] = [];
  try {
    for (const [index, image] of result.images.entries()) {
      const { url, filename, mediaType } = await upload(image, index + 1, staged);
      parts.push({ type: "file", url, mediaType, filename });
    }
  } catch (error) {
    // Only this page knows which uploads belong to the unsubmitted batch.
    // After submission a lost acknowledgement must never delete a saved file.
    for (const id of staged) void deleteChatFile(id).catch(() => undefined);
    throw error;
  }
  // Publish only after the whole batch has passed the normal upload gates.
  for (const part of parts) if (part.type === "file") publish(part);
  if (result.text) {
    parts.push({ type: "text", text: result.text });
    publish({ type: "text-start", id: "text-1" });
    publish({ type: "text-delta", id: "text-1", delta: result.text });
    publish({ type: "text-end", id: "text-1" });
  }
  return { kind: "answer", outcome: "completed", parts, metadata: {} };
}

async function runText(
  event: Extract<BrowserEvent, { kind: "text" }>, execution: Execution, { model, endpoint }: DirectModel,
  upload: ReturnType<typeof imageUpload>,
): Promise<BrowserAnswer> {
  const { local, signal, messageId, startedAt, url, publish } = execution;
  const rpc = async (call: BrowserToolCall) => {
    const response = await siteJson(url, "POST", call, signal);
    if (!response.ok) throw new Error("Tool unavailable");
    return response.json();
  };
  const tools: ToolSet = {};
  // activeTools only filters declarations; an incompatible endpoint can
  // still emit an undeclared call that the SDK would execute by name.
  let privateEnabled = event.prompt.privateTools;
  const toolCallIds = createToolCallIds();
  for (const name of event.tools) {
    tools[name] = {
      ...privateDefinitions[name],
      execute: (input, { toolCallId }) => privateEnabled
        ? rpc({ kind: "private", name, toolCallId: toolCallIds.resolve(toolCallId), input })
        : { status: "denied" },
      ...(isKnowledgeTool(name) ? { toModelOutput } : {}),
    };
  }
  if (event.siteSearch) {
    const run: RunWeb = async (call) => {
      const output = await rpc({ kind: "web", call: { ...call, toolCallId: toolCallIds.resolve(call.toolCallId) } });
      return (call.kind === "searchWeb" ? searchWebToolOutputSchema : fetchPageToolOutputSchema).parse(output);
    };
    Object.assign(tools, webTools(run, event.siteSearch === "fetch"));
  } else if (local.search.length) {
    Object.assign(tools, webTools(webExecutor(local.search), hasFetchPage(local.search)));
  }
  const imageOutput = model.outputModalities.includes("image");
  let failed = false;
  let answer: BrowserAnswer | undefined;
  const messages = await inlineFiles(event.messages, signal);
  signal.throwIfAborted();
  const stream = await turnStream({
    model: createLanguageModel(endpoint, model.modelId, { builtinSearch: local.builtin, imageOutput }),
    apiFormat: endpoint.apiFormat, maxOutputTokens: Math.min(model.outputTokens, model.contextTokens),
    assistantMessageId: messageId, startedAt, signal, imageOutput, messages, tools, toolCallIds,
    prompt: event.prompt, reasoningEffort: local.reasoningEffort, temperature: event.temperature, topP: event.topP,
    endFirstStep: async () => {
      if (tools.changeMemory || tools.learnMemory) await rpc({ kind: "endFirstStep" });
    },
    disablePrivate: () => { privateEnabled = false; },
    // Redaction also runs for recoverable tool errors. Only a stream-level
    // error (below) or a failed SDK outcome makes the whole answer fail.
    describeError: () => "failed",
    images: (signal) => mapChatImages({ signal, upload }),
    onEnd: ({ responseMessage, isAborted, outcome }) => {
      const { usage, finishReason, reasoningMs, reasoningDurations } = responseMessage.metadata ?? {};
      answer = {
        kind: "answer",
        outcome: signal.aborted || isAborted ? "stopped" : outcome.status === "failed" ? "failed" : "completed",
        metadata: { usage, finishReason, reasoningMs, reasoningDurations },
        parts: responseMessage.parts.flatMap((part) => {
          const parsed = chatStoredPartSchema.safeParse(part);
          return parsed.success ? [parsed.data] : [];
        }),
      };
    },
  });
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    // The generation SSE owns framing, stable identity and terminal outcome.
    if (value.type === "error") failed = true;
    else if (value.type !== "start" && value.type !== "abort" && value.type !== "finish") {
      publish(value);
    }
  }
  if (!answer) throw new Error("Missing browser result");
  if (failed && answer.outcome === "completed") answer.outcome = "failed";
  return answer;
}

export async function executeBrowserEvent(event: BrowserEvent, execution: Execution) {
  const { local, signal, url } = execution;
  if (event.kind === "title") {
    // Independent of the response subscription: a short answer may finish
    // before naming does. Empty output asks for the existing text fallback.
    const title = local.title && !(local.chat && signal.aborted) && !isImageGenerationModel(local.title.model.outputModalities)
      ? await generateAuxiliary(local.title, event.task, 20_000).catch(() => "") : "";
    const response = await siteJson(`/api/topics/${encodeURIComponent(event.topicId)}/title`, "PATCH", {
      title: title.length <= 200 ? title : "",
    });
    if (response.ok) local.onTitle(event.topicId);
    return;
  }
  if (event.kind === "compression") {
    const summary = local.compression && !signal.aborted
      ? await generateAuxiliary(local.compression, event.task, 30_000, signal).catch(() => "") : "";
    await siteJson(url, "POST", { kind: event.kind, summary });
    return;
  }
  if (event.kind === "searchWeb" || event.kind === "fetchPage") {
    const output = await webExecutor(local.search)(event, signal);
    await siteJson(url, "POST", { kind: event.kind, toolCallId: event.toolCallId, output }, signal);
    return;
  }
  if (!local.chat) throw new Error("Missing local model");
  // The SDK catches mixed-image upload failures and still returns the text
  // produced so far. Capture the site error before it enters that stream.
  let uploadError: BrowserAnswer["uploadError"];
  const upload = imageUpload(execution, (error) => {
    uploadError = uploadErrorEnvelope.safeParse(error).data?.error ?? { messageKey: "file.uploadFailed" };
    throw new Error(uploadError.messageKey);
  });
  let answer: BrowserAnswer;
  try {
    signal.throwIfAborted();
    answer = event.kind === "image"
      ? await renderImages(event, execution, local.chat, upload)
      : await runText(event, execution, local.chat, upload);
  } catch {
    answer = { kind: "answer", outcome: "failed", parts: [], metadata: {} };
  }
  if (signal.aborted) answer.outcome = "stopped";
  else if (uploadError) {
    answer.outcome = "failed";
    answer.uploadError = uploadError;
  }
  // Stopping the provider must not cancel the save of its partial text.
  const response = await siteJson(url, "POST", answer);
  if (!response.ok) throw new Error("Browser result rejected");
}
