import "server-only";

import { createHash } from "node:crypto";

import { hasFetchPage } from "@/lib/ai/search/providers";
import { webTools, type RunWeb } from "@/lib/ai/search/tool";
import { isPrivateToolPart } from "@/lib/schemas/chat";
import { pairOrNull } from "@/lib/schemas/model-preferences";
import { browserTools, finishBrowserAnswer } from "./browser-turn";
import type { BrowserChannel } from "./browser-channel";
import { turnStream } from "@/lib/ai/turn-stream";

import type { z } from "zod";

import type { ErrorsTranslator } from "@/lib/api/error-contract";
import { isDefaultTopicTitle } from "@/i18n/defaults";
import { assertGuest, type Actor } from "@/server/auth/actor";
import type { ActorRole } from "@/lib/auth-hierarchy";
import type {
  ChatMessageOutcome,
  ChatRequest,
  ChatUIMessage,
  ImageGenerationParams,
} from "@/lib/schemas/chat";
import type { regenerateMessageRequestSchema } from "@/lib/schemas/chat";
import { isImageGenerationModel } from "@/lib/image-capabilities";
import {
  type AttachmentCapabilities,
  assertAttachmentsRoutable,
  resolveAttachmentsForModel,
} from "@/server/ai/attachments";
import type { ChatChunk } from "@/server/ai/generation-stream";
import { assertImageGenerationSupported, imagePromptFromParts } from "@/lib/ai/image/params";
import { resolveImageReferences } from "@/server/ai/image/turn";
import { planChatTools } from "@/server/ai/memory-tools";
import { resolvedMaxOutputTokens } from "@/server/ai/output-budget";
import {
  assertReasoningEffort,
} from "@/lib/ai/reasoning-effort";
import {
  persistChatImages,
} from "@/server/ai/chat-image-output";
import { requireModelForActor } from "@/server/ai/require-model";
import { isAbortError } from "@/lib/ai/search/chain";
import { siteWebExecutor } from "@/server/ai/search/tool";
import { createMcpTurn } from "@/server/ai/mcp-execution";
import { skillExtensions } from "@/server/ai/skill-tools";
import { createStreamFailureTracker } from "@/server/ai/stream-failure";
import { AppError } from "@/server/errors";
import { logger } from "@/server/logger";
import { resolveOwnedFileParts } from "@/server/files/file.service";
import { assertUploadQuota } from "@/server/files/quota";
import {
  boundaryFromSummaryState,
  compressTopicHistory,
  exceedsCompressionThreshold,
  getTopicSummaryState,
  messagesAfterBoundary,
  summaryPrompt,
} from "@/server/services/compression.service";
import {
  generationActor,
  type GenerationRow,
  type PreparedTurn,
} from "@/server/services/generation.service";
import {
  loadMessagesByIds,
} from "@/server/services/message.service";
import { resolveModelPreference } from "@/server/services/model-preferences.service";
import { resolveSearchProviderCredentials } from "@/server/services/search-provider.service";
import { findTopicContextForActor } from "@/server/services/topic.service";
import { requireOwnedAssistant } from "@/server/services/assistant.service";

/**
 * Turn preparation and execution for server-managed generations.
 *
 * `prepare*` runs at the HTTP boundary and performs every check that must fail
 * before a row is written (model availability, attachment routability, image
 * params, ownership, fixed history). `run*` runs in the background executor:
 * it owns the SDK consumption chain and reports the finished turn to the
 * runner, which persists it. The HTTP response is only a subscriber to that
 * chain — a browser disconnect never cancels it (chat task §3/§6).
 */

/** Stable digest of a canonical request payload (order-insensitive keys). */
export type RegenerateMessageRequest = z.infer<
  typeof regenerateMessageRequestSchema
>;

export function requestHashFor(payload: unknown): string {
  return createHash("sha256").update(canonicalJson(payload)).digest("hex");
}

/**
 * Canonical digest of a send request (chat task §4).
 *
 * Exposed separately from `prepareSendTurn` because the HTTP entry has to know
 * the digest BEFORE preparation: a retry of an accepted request must find its
 * receipt without re-running model/attachment validation. Every field that
 * changes what the model is asked (including the browser time zone, which is
 * injected into the instructions) belongs in the digest.
 */
export function sendRequestHash(request: ChatRequest): string {
  return requestHashFor({
    kind: "send",
    assistantId: request.assistantId,
    topicId: request.topicId ?? null,
    temporary: request.topicId ? false : (request.temporary ?? false),
    browser: request.browser,
    providerConfigId: request.providerConfigId,
    modelId: request.modelId,
    reasoningEffort: request.reasoningEffort ?? null,
    skillId: request.skillId,
    searchMode: request.searchMode ?? "off",
    ...(request.temporaryKnowledge ? { temporaryKnowledge: true } : {}),
    image: request.image ?? null,
    timeZone: request.timeZone ?? null,
    message: request.message,
  });
}

/** Canonical digest of an edit/regenerate request (same rules as send). */
export function regenerateRequestHash(input: {
  topicId: string;
  messageId: string;
  request: RegenerateMessageRequest;
}): string {
  const { request } = input;
  return requestHashFor({
    kind: request.edit ? "edit" : "regenerate",
    topicId: input.topicId,
    messageId: input.messageId,
    browser: request.browser,
    providerConfigId: request.providerConfigId,
    modelId: request.modelId,
    reasoningEffort: request.reasoningEffort ?? null,
    skillId: request.skillId,
    searchMode: request.searchMode ?? "off",
    ...(request.temporaryKnowledge ? { temporaryKnowledge: true } : {}),
    image: request.image ?? null,
    timeZone: request.timeZone ?? null,
    edit: request.edit ?? null,
  });
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
    .join(",")}}`;
}

/** Canonical user/edit message as it is admitted and later replayed. */
function userMessageFrom(
  message: { id: string },
  parts: ChatUIMessage["parts"],
): { id: string; role: "user"; parts: ChatUIMessage["parts"] } {
  return {
    id: message.id,
    role: "user",
    parts,
  };
}

function assertImagePrompt(parts: ChatUIMessage["parts"]) {
  if (!imagePromptFromParts(parts).trim()) {
    throw new AppError("VALIDATION_FAILED", 400, "image.promptRequired");
  }
}

type TurnModel =
  | { kind: "text"; caps: AttachmentCapabilities }
  | { kind: "image"; references: string | { references: number } };

async function prepareModel(request: ChatRequest | RegenerateMessageRequest, actor: Actor): Promise<TurnModel> {
  if (request.browser) assertGuest(actor);
  const direct = request.browser?.chat;
  if (direct?.kind === "text") return { kind: "text", caps: { actor, native: direct.native } };
  if (direct?.kind === "image") return { kind: "image", references: direct };
  const pair = pairOrNull(request);
  if (!pair) throw new AppError("VALIDATION_FAILED", 400, "model.notAvailable");
  const { selected, handle } = await requireModelForActor(pair, actor, { builtinSearch: request.searchMode === "builtin" });
  assertReasoningEffort(selected, handle.apiFormat, request.reasoningEffort);
  if (isImageGenerationModel(selected.outputModalities)) {
    assertImageGenerationSupported(handle.apiFormat, pair.modelId, request.image);
    return { kind: "image", references: pair.modelId };
  }
  return { kind: "text", caps: {
    inputModalities: selected.inputModalities, apiFormat: handle.apiFormat,
    providerConfigId: handle.providerConfigId, filesApi: handle.filesApi,
  } };
}

/**
 * Send/edit path: validate the model and every attachment, resolve the topic
 * and freeze the history ids the turn will run against.
 */
export async function prepareSendTurn(
  input: {
    request: ChatRequest;
    defaultTopicTitle: string;
    actorRole: ActorRole;
    locale?: string;
  },
  actor: Actor,
): Promise<PreparedTurn> {
  const { request } = input;
  const model = await prepareModel(request, actor);
  const isImage = model.kind === "image";
  // The assistant's instructions are frozen with the task: the executor must
  // not read mutable configuration after admission (chat task §4).
  const assistant = await requireOwnedAssistant(request.assistantId, actor);
  const systemPrompt = assistant.systemPrompt;

  const fileParts = request.message.parts.filter(
    (part) => part.type === "file",
  );
  // The quote rides between the attachments and the text, so the model reads
  // it as context right before the user's own words.
  const textParts = request.message.parts.filter(
    (part) => part.type === "data-quote" || part.type === "text",
  );
  let canonicalParts: ChatUIMessage["parts"];
  if (isImage) {
    const { parts } = await resolveImageReferences(
      fileParts,
      actor,
      model.references,
    );
    assertImagePrompt(textParts);
    await assertUploadQuota(actor, 1);
    canonicalParts = [...parts, ...textParts];
  } else {
    const owned = await resolveOwnedFileParts(fileParts, actor);
    canonicalParts = [...owned, ...textParts];
  }
  // What gets persisted (and later replayed) is the CANONICAL message: attachment
  // parts rebuilt from the files table carry the authoritative mediaType,
  // filename and size, not whatever the browser claimed.
  const userMessage = userMessageFrom(request.message, canonicalParts);

  const topicId = request.topicId ?? null;
  let historyMessageIds: string[] = [];
  let titleCandidate = request.temporary !== true;
  let summary: PreparedTurn["summary"] = null;

  if (topicId !== null) {
    const context = findTopicContextForActor(topicId, actor);
    if (!context || context.assistant.id !== request.assistantId) {
      throw new AppError("NOT_FOUND", 404, "topic.notFound");
    }
    titleCandidate =
      !context.topic.temporary && isDefaultTopicTitle(context.topic.title);
    historyMessageIds = await listHistoryIds(topicId, actor);

    if (!isImage) {
      // Capability gate for the whole context — a historical attachment that
      // the current model cannot consume must fail before any write. Only the
      // messages that are actually sent count: everything the persisted
      // summary already covers (or the context limit leaves out) is clipped
      // away first.
      const summaryState = await getTopicSummaryState(topicId, actor);
      summary = summaryOf(summaryState);
      const history = await loadMessagesByIds(
        { topicId, ids: historyMessageIds },
        actor,
      );
      const sentMessages =
        assistant.contextMessageLimit === null
          ? [
              ...messagesAfterBoundary(
                history,
                boundaryFromSummaryState(summaryState),
              ),
              userMessage,
            ]
          : applyContextMessageLimit(
              [...history, userMessage],
              assistant.contextMessageLimit,
            );
      await assertAttachmentsRoutable(sentMessages, model.caps);
    } else {
      summary = summaryOf(await getTopicSummaryState(topicId, actor));
    }
  } else if (!isImage) {
    await assertAttachmentsRoutable([userMessage], model.caps);
  }

  return {
    kind: "send",
    assistantId: request.assistantId,
    topicId,
    browser: request.browser,
    providerConfigId: request.providerConfigId,
    modelId: request.modelId,
    reasoningEffort: request.reasoningEffort,
    skillId: request.skillId,
    searchMode: request.searchMode,
    temporaryKnowledge: request.temporaryKnowledge,
    isImage,
    image: request.image,
    timeZone: request.timeZone,
    historyMessageIds,
    userMessage: { message: userMessage },
    defaultTopicTitle: input.defaultTopicTitle,
    temporary: request.temporary,
    titleCandidate,
    actorRole: input.actorRole,
    actorIsGuest: actor.isGuest,
    locale: input.locale,
    systemPrompt,
    temperature: assistant.temperature ?? undefined,
    topP: assistant.topP ?? undefined,
    contextMessageLimit: assistant.contextMessageLimit ?? undefined,
    summary,
    requestHash: sendRequestHash(request),
  };
}

/**
 * The assistant's context message limit, applied to the full turn payload:
 * the message being answered (always last) plus at most `limit` messages
 * before it. A window that opens on an answer starts at the next user message
 * instead — an answer without its question is noise, and some providers
 * reject a conversation that opens with the assistant.
 */
function applyContextMessageLimit(
  messages: ChatUIMessage[],
  limit: number,
): ChatUIMessage[] {
  const recent = messages.slice(-(limit + 1));
  const firstUser = recent.findIndex((message) => message.role === "user");
  return firstUser > 0 ? recent.slice(firstUser) : recent;
}

/** Frozen compression snapshot carried by `PreparedTurn`. */
function summaryOf(
  state: Awaited<ReturnType<typeof getTopicSummaryState>>,
): PreparedTurn["summary"] {
  if (!state) {
    return null;
  }
  return {
    text: state.summaryText,
    boundaryMessageId: state.summaryUpToMessageId,
    boundaryGroupId: state.summaryUpToGroupId,
  };
}

/**
 * Regenerate/edit path: same validation, plus the version-group target the new
 * answer joins. An edit's user version is persisted at admission, so the frozen
 * history is the context BEFORE the edited message — the edit itself is
 * appended by the executor exactly once, like a newly sent message.
 */
export async function prepareRegenerateTurn(
  input: {
    topicId: string;
    messageId: string;
    request: RegenerateMessageRequest;
    defaultTopicTitle: string;
    actorRole: ActorRole;
    locale?: string;
  },
  actor: Actor,
): Promise<PreparedTurn> {
  const { request, topicId, messageId } = input;
  const model = await prepareModel(request, actor);
  const isImage = model.kind === "image";

  const topicContext = findTopicContextForActor(topicId, actor);
  if (!topicContext) {
    throw new AppError("NOT_FOUND", 404, "topic.notFound");
  }
  const summaryState = await getTopicSummaryState(topicId, actor);
  const summary = summaryOf(summaryState);

  const resolved = await resolveRegeneratePlan(topicId, messageId, actor);
  const targetGroupId = resolved.targetGroupId;
  let historyIds = resolved.historyIds;
  const detachedAnchor = resolved.targetGroupCreatedAt;
  let versionOfGroupId: string | undefined;
  let userMessage: PreparedTurn["userMessage"];
  let editParts: ChatUIMessage["parts"] | null = null;

  const edit = request.edit;
  if (edit) {
    if (resolved.targetRole !== "user") {
      throw new AppError("VALIDATION_FAILED", 400, "message.editTargetNotUser");
    }
    const owned = await resolveOwnedFileParts(
      edit.parts.filter((part) => part.type === "file"),
      actor,
    );
    // Canonical parts: the persisted edit version carries the files-table
    // identity of every attachment, not the browser-reported one.
    editParts = [
      ...owned,
      ...edit.parts.filter(
        (part) => part.type === "data-quote" || part.type === "text",
      ),
    ];
    // The edit becomes the selected version of the clicked user group. The
    // frozen history is the context BEFORE that message, and the edit itself is
    // appended by the executor — exactly once, never twice. The entry to drop
    // is the group's SELECTED row, which is not necessarily the clicked id.
    const replaced = resolved.historyMemberOfTargetGroup ?? messageId;
    historyIds = historyIds.filter((id) => id !== replaced);
    versionOfGroupId = resolved.targetOwnGroupId;
    userMessage = {
      message: userMessageFrom(edit, editParts),
      versionOfGroupId,
    };
  }

  if (isImage) {
    // The prompt source is the message the image turn will read: the edit when
    // there is one, otherwise the last user message of the frozen history.
    const promptParts =
      editParts ?? (await lastUserParts(topicId, historyIds, actor));
    // Reference images are resolved BEFORE any write (chat task §4 step 3): a
    // deleted source image or a model without reference-image input must fail
    // while the topic still has no placeholder and no version was switched.
    await resolveImageReferences(
      promptParts.filter((part) => part.type === "file"),
      actor,
      model.references,
    );
    assertImagePrompt(promptParts);
    await assertUploadQuota(actor, 1);
  } else {
    const contextMessages = await loadMessagesByIds(
      { topicId, ids: historyIds },
      actor,
    );
    // Only what is actually sent decides routability: the persisted summary
    // (or the context limit) clips the history first, so an attachment that is
    // no longer part of the payload cannot reject an otherwise valid turn.
    const editMessage: ChatUIMessage[] =
      userMessage === undefined || editParts === null
        ? []
        : [
            {
              id: userMessage.message.id,
              role: "user",
              parts: editParts,
            },
          ];
    const limit = topicContext.assistant.contextMessageLimit;
    const sentMessages =
      limit === null
        ? [
            ...messagesAfterBoundary(
              contextMessages,
              boundaryFromSummaryState(summaryState),
            ),
            ...editMessage,
          ]
        : applyContextMessageLimit([...contextMessages, ...editMessage], limit);
    await assertAttachmentsRoutable(sentMessages, model.caps);
  }

  return {
    kind: request.edit ? "edit" : "regenerate",
    assistantId: topicContext.assistant.id,
    topicId,
    browser: request.browser,
    providerConfigId: request.providerConfigId,
    modelId: request.modelId,
    reasoningEffort: request.reasoningEffort,
    skillId: request.skillId,
    searchMode: request.searchMode,
    temporaryKnowledge: request.temporaryKnowledge,
    isImage,
    image: request.image,
    timeZone: request.timeZone,
    historyMessageIds: historyIds,
    userMessage,
    targetMessageId: messageId,
    assistantGroupId: targetGroupId ?? undefined,
    assistantGroupCreatedAt: targetGroupId === null ? detachedAnchor : undefined,
    defaultTopicTitle: input.defaultTopicTitle,
    // The turn may name the topic only while it still carries the sentinel
    // title; a user rename wins (chat task §7). A temporary chat is never named.
    titleCandidate:
      !topicContext.topic.temporary &&
      isDefaultTopicTitle(topicContext.topic.title),
    actorRole: input.actorRole,
    actorIsGuest: actor.isGuest,
    locale: input.locale,
    systemPrompt: topicContext.assistant.systemPrompt,
    temperature: topicContext.assistant.temperature ?? undefined,
    topP: topicContext.assistant.topP ?? undefined,
    contextMessageLimit: topicContext.assistant.contextMessageLimit ?? undefined,
    summary,
    requestHash: regenerateRequestHash({ topicId, messageId, request }),
  };
}

/** Parts of the last user message in the frozen history (image prompt source). */
async function lastUserParts(
  topicId: string,
  historyIds: string[],
  actor: Actor,
): Promise<ChatUIMessage["parts"]> {
  if (historyIds.length === 0) {
    return [];
  }
  const history = await loadMessagesByIds({ topicId, ids: historyIds }, actor);
  const lastUser = [...history].reverse().find((message) => message.role === "user");
  return lastUser?.parts ?? [];
}

// --- Execution -------------------------------------------------------------

export type TurnFinalizeInput = {
  outcome: ChatMessageOutcome;
  errorMessage: string | null;
  /**
   * Parts produced by this turn, for cleanup decisions on a deleted target.
   *
   * The text path deliberately omits `parts`: the answer is assembled by the
   * single `applyChunk` reducer in the executor. The image path owns its own
   * assembly because the UI `file` chunk carries no filename, and the persisted
   * attachment card needs it.
   */
  parts?: ChatUIMessage["parts"];
  /** Generated image urls, reclaimed when the batch cannot be stored. */
  generatedFileUrls?: string[];
};

export type TurnHooks = {
  browser?: BrowserChannel;
  /** Cancellation of the whole turn (explicit stop / target deletion). */
  signal: AbortSignal;
  /** Keep checkpoint/terminal sanitization in sync with the live transform. */
  onToolsChanged?: (enabled: boolean) => void;
  /** Every produced UI chunk, in production order. */
  onChunk: (chunk: ChatChunk) => void;
  /** The context is fully built and the model request is about to be issued. */
  onContextSent: () => void;
  /** Persists the finished turn and closes the generation. */
  finalize: (input: TurnFinalizeInput) => Promise<void>;
  /** Locale-captured error translator (no request scope in the background). */
  t: ErrorsTranslator;
};

/** Drains the turn's UI stream through the runner's sole chunk accumulator. */
async function pump(
  stream: ReadableStream<ChatChunk>,
  hooks: TurnHooks,
): Promise<void> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        return;
      }
      hooks.onChunk(value);
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Runs the turn for an admitted generation. The caller (runner) has already
 * claimed the row (queued → running) and owns finalize/checkpoint bookkeeping.
 */
export async function runGenerationTurn(
  row: GenerationRow,
  hooks: TurnHooks,
): Promise<void> {
  const input = row.input;
  const topicId = row.topicId;
  if (!input || topicId === null) {
    throw new AppError("INTERNAL", 500, "generation.notFound");
  }
  const actor = generationActor(row);
  if (input.browser?.chat) {
    if (!hooks.browser) throw new AppError("INTERNAL", 500, "generation.notRunning");
    if (input.browser.chat.kind === "text") return runTextTurn(row, hooks, null);
    const ids = input.userMessageId ? [input.userMessageId] : input.historyMessageIds;
    const parts = await lastUserParts(topicId, ids, actor);
    const references = await resolveOwnedFileParts(parts.filter((part) => part.type === "file"), actor);
    hooks.onContextSent();
    const answer = await hooks.browser.answer({ kind: "image", prompt: imagePromptFromParts(parts), references });
    await finishBrowserAnswer(answer, actor, hooks, { image: true });
    return;
  }
  const pair = pairOrNull(input);
  if (!pair) throw new AppError("VALIDATION_FAILED", 400, "model.notAvailable");
  const resolvedModel = await requireModelForActor(
    pair,
    actor,
    { builtinSearch: input.searchMode === "builtin", imageOutput: true },
  );
  const { selected, handle } = resolvedModel;
  if (isImageGenerationModel(selected.outputModalities)) {
    const { runImageTurn } = await import("@/server/ai/image/turn");
    // An image turn uses no history as context: the prompt is the last user
    // message of the frozen turn (the edit version when there is one) and its
    // file parts are the reference images.
    const contextIds = input.userMessageId
      ? [...input.historyMessageIds, input.userMessageId]
      : input.historyMessageIds;
    const contextMessages = await loadMessagesByIds(
      { topicId, ids: contextIds },
      actor,
    );
    const promptMessage = [...contextMessages]
      .reverse()
      .find((message) => message.role === "user");
    const { references } = await resolveImageReferences(
      promptMessage?.parts.filter((part) => part.type === "file") ?? [],
      actor,
      pair.modelId,
    );
    await runImageTurn(
      {
        actor,
        handle,
        ...pair,
        image: input.image as ImageGenerationParams | undefined,
        prompt: promptMessage ? imagePromptFromParts(promptMessage.parts) : "",
        references,
        topicId,
        messageId: row.assistantMessageId ?? "",
        signal: hooks.signal,
      },
      hooks,
    );
    return;
  }
  await runTextTurn(row, hooks, resolvedModel);
}

async function runTextTurn(
  row: GenerationRow,
  hooks: TurnHooks,
  resolvedModel: Awaited<ReturnType<typeof requireModelForActor>> | null,
): Promise<void> {
  const input = row.input;
  const topicId = row.topicId;
  if (!input || topicId === null || row.assistantMessageId === null) {
    throw new AppError("INTERNAL", 500, "generation.notFound");
  }
  const actor = generationActor(row);
  const t = hooks.t;
  const searchMode = input.searchMode ?? "off";

  const direct = input.browser?.chat;
  const contextTokens = direct?.kind === "text" ? direct.contextTokens : resolvedModel?.selected.contextTokens;
  if (contextTokens === undefined) throw new AppError("INTERNAL", 500, "generation.notRunning");
  function browser() {
    if (!hooks.browser) throw new AppError("INTERNAL", 500, "generation.notRunning");
    return hooks.browser;
  }
  const context = findTopicContextForActor(topicId, actor);
  if (!context) {
    // Deleted between admission and start: nothing to generate into.
    await hooks.finalize({
      outcome: "stopped",
      errorMessage: null,
    });
    return;
  }

  // Tool mode credentials are resolved per turn; a missing provider degrades
  // to a tool-less run exactly as on the request path.
  let searchTools = null;
  let siteSearch: RunWeb | undefined;
  let siteCapability: "search" | "fetch" | undefined;
  if (searchMode === "tool") {
    if (input.browser?.search) {
      // Direct chat executes these tools in its own SDK loop. The server
      // only needs their definitions for the search instructions and budget.
      searchTools = webTools(browser().search, input.browser.search === "fetch");
    } else {
      const credentials = await resolveSearchProviderCredentials(actor);
      if (credentials.length) {
        siteCapability = hasFetchPage(credentials) ? "fetch" : "search";
        siteSearch = siteWebExecutor(credentials, actor.isGuest ? actor.userId : undefined);
        searchTools = webTools(siteSearch, siteCapability === "fetch");
      }
    }
  }

  const contextIds = input.userMessageId
    ? [...input.historyMessageIds, input.userMessageId]
    : input.historyMessageIds;
  const contextMessages = await loadMessagesByIds(
    { topicId, ids: contextIds },
    actor,
  );
  const userMessage = input.userMessageId
    ? contextMessages[contextMessages.length - 1]
    : undefined;
  const history = input.userMessageId
    ? contextMessages.slice(0, -1)
    : contextMessages;

  // The summary and instructions the turn was planned against are FROZEN on
  // the task (chat task §4): a manual compaction that commits mid-turn, or a
  // system-prompt edit, must not silently change this answer's context.
  const frozenBoundary = input.summary?.boundaryMessageId
    ? {
        id: input.summary.boundaryMessageId,
        groupId: input.summary.boundaryGroupId,
      }
    : null;
  // A context message limit replaces compression entirely: the model sees the
  // last messages of the full history, never the summary, and the turn does
  // not auto-compress (a summary of only the window would mark the messages
  // before it as covered).
  const limit = input.contextMessageLimit;
  let historySummary = limit === undefined ? (input.summary?.text ?? null) : null;
  let modelHistory = messagesAfterBoundary(history, frozenBoundary);

  // Auto-compression (PRD R1): only a send/edit introduces new history, and a
  // failed summary must not block the turn — the persisted summary and the
  // post-boundary history stay in effect (AC6).
  if (
    limit === undefined &&
    userMessage !== undefined &&
    modelHistory.length > 0 &&
    exceedsCompressionThreshold(
      [...modelHistory, userMessage],
      contextTokens,
    )
  ) {
    try {
      const local = !resolvedModel || input.browser?.compression;
      const preferencePair = local ? null : await resolveModelPreference(actor, "compression");
      const compressed = await compressTopicHistory(
        {
          topicId,
          ...(local ? {
            browser: (prompt: string) => browser().compress({ kind: "compression", task: summaryPrompt(prompt) }),
          } : {
            handle: preferencePair ? (await requireModelForActor(preferencePair, actor)).handle : resolvedModel.handle,
          }),
          signal: hooks.signal,
          // Exactly the frozen pre-turn history, so this turn's own user
          // message and empty placeholder never enter the summary, and the
          // turn is not refused by its own active generation row.
          history: modelHistory,
          exceptGenerationId: row.id,
        },
        actor,
      );
      historySummary = compressed.summaryText;
      modelHistory = messagesAfterBoundary(modelHistory, {
        id: compressed.summaryUpToMessageId,
        groupId: compressed.summaryUpToGroupId,
      });
    } catch (caught) {
      // A cancelled turn stops here: "compression failed" must never degrade
      // into continuing the turn after an explicit stop or a topic delete
      // (chat task §7).
      if (hooks.signal.aborted || isAbortError(caught)) {
        throw caught;
      }
      logger.warn(
        {
          topicId,
          generationId: row.id,
          errorName: caught instanceof Error ? caught.name : undefined,
        },
        "history compression failed; continuing with the persisted summary",
      );
    }
  }

  const caps: AttachmentCapabilities | null = resolvedModel ? {
    inputModalities: resolvedModel.selected.inputModalities,
    apiFormat: resolvedModel.handle.apiFormat,
    providerConfigId: resolvedModel.handle.providerConfigId,
    filesApi: resolvedModel.handle.filesApi,
  } : direct?.kind === "text" ? { actor, native: direct.native } : null;
  if (!caps) throw new AppError("INTERNAL", 500, "generation.notRunning");
  const routed = await resolveAttachmentsForModel(
    limit !== undefined
      ? applyContextMessageLimit(contextMessages, limit)
      : userMessage
        ? [...modelHistory, userMessage]
        : modelHistory,
    caps,
  );
  const assistantMessageId = row.assistantMessageId;
  const mcp = resolvedModel && input.mcpGrantIds?.length
    ? createMcpTurn(actor, input.assistantId, input.mcpGrantIds, row.kind === "regenerate", resolvedModel.handle.apiFormat)
    : undefined;
  const plan = await planChatTools({
    actor, generationId: row.id, kind: row.kind, input, userMessage,
    contextTokens, routed, historySummary, searchTools, temporary: context.topic.temporary,
    extensions: input.skillIds?.length || mcp ? (budget) => ({
      ...(input.skillIds?.length && skillExtensions(input, actor, budget)),
      ...mcp?.extensions(budget),
    }) : undefined,
    onToolsChanged: hooks.onToolsChanged,
  });
  if (!resolvedModel) {
    const channel = browser();
    const access = browserTools(plan, hooks.signal, channel.cards, siteSearch);
    hooks.onContextSent();
    const answer = await channel.answer({
      kind: "text", tools: access.names, siteSearch: siteCapability, prompt: plan.prompt,
      temperature: input.temperature, topP: input.topP,
      messages: routed.map(({ id, role, parts }) => ({
        id, role, parts: parts.filter((part) => !isPrivateToolPart(part)),
      })),
    }, access.execute);
    await finishBrowserAnswer(answer, actor, hooks, {
      image: false, cards: channel.cards, web: !!searchTools, tools: !!Object.keys(plan.tools).length,
    });
    return;
  }
  const { selected, handle } = resolvedModel;
  const failure = createStreamFailureTracker(
    (error) => handle.describeError(error, plan.hasPrivateContext()), t,
  );
  logger.info(
    {
      userId: actor.userId,
      generationId: row.id,
      topicId,
      model: input.modelId,
      kind: row.kind,
    },
    "generation turn started",
  );

  const stream = await turnStream({
    ...plan, ...input, model: handle.model, messages: routed,
    assistantMessageId, startedAt: row.createdAt, signal: hooks.signal,
    apiFormat: handle.apiFormat, imageOutput: handle.imageOutput,
    maxOutputTokens: resolvedMaxOutputTokens(selected, actor.isGuest),
    describeError: failure.describe, onContextSent: hooks.onContextSent,
    onProviderError: (error) => logger.error({
      topicId, generationId: row.id, errorName: error instanceof Error ? error.name : undefined,
    }, "streamText failed"),
    images: (signal) => persistChatImages({ actor, modelId: selected.modelId, startedAt: row.createdAt, signal }),
  });

  // No UI-message onEnd callback: the SDK otherwise builds another complete
  // message through processUIMessageStream even if we ignore responseMessage.
  // Drain first, then finalize from the runner's sole chunk accumulator.
  try {
    await pump(stream, hooks);
  } finally {
    await mcp?.close();
  }
  await hooks.finalize({
    outcome: hooks.signal.aborted
      ? "stopped"
      : failure.sawFailure ? "failed" : "completed",
    errorMessage: hooks.signal.aborted ? null : failure.message,
  });
}

/** Loads the selected-version message ids of a topic, oldest first. */
async function listHistoryIds(
  topicId: string,
  actor: Actor,
): Promise<string[]> {
  const { listTopicMessages } = await import("@/server/services/message.service");
  const messages = await listTopicMessages({ topicId }, actor);
  return messages.map((message) => message.id);
}

type RegeneratePlan = {
  targetGroupId: string | null;
  historyIds: string[];
  targetRole: "user" | "assistant";
  targetOwnGroupId: string;
  targetGroupCreatedAt: Date;
  /**
   * The clicked message's own group as it appears in the frozen history (its
   * SELECTED row). An edit replaces that entry, so it has to be dropped even
   * when the client clicked a non-selected version.
   */
  historyMemberOfTargetGroup: string | null;
};

async function resolveRegeneratePlan(
  topicId: string,
  messageId: string,
  actor: Actor,
): Promise<RegeneratePlan> {
  const { resolveRegenerateTarget } = await import(
    "@/server/services/message.service"
  );
  const resolved = await resolveRegenerateTarget({ topicId, messageId }, actor);
  const member = resolved.history.find(
    (message) =>
      (message.metadata?.groupId ?? message.id) === resolved.target.groupId,
  );
  return {
    targetGroupId: resolved.targetGroupId,
    historyIds: resolved.history.map((message) => message.id),
    targetRole: resolved.target.role,
    targetOwnGroupId: resolved.target.groupId,
    targetGroupCreatedAt: resolved.target.groupCreatedAt,
    historyMemberOfTargetGroup: member?.id ?? null,
  };
}
