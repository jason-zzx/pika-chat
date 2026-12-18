import "server-only";

import { tool, type ToolExecutionOptions, type ToolSet } from "ai";

import { newId } from "@/lib/id";
import { type KnowledgeAnchor } from "@/lib/schemas/knowledge";
import type { ChatUIMessage } from "@/lib/schemas/chat";
import { memoryAlias, type MemoryChange } from "@/lib/schemas/memory";
import type { ChatGenerationInput } from "@/server/db/schema";
import { estimateMessagesTokens, HISTORY_COMPRESSION_RATIO } from "@/server/services/compression.service";
import type { GenerationRow } from "@/server/services/generation.service";
import { readKnowledge, searchKnowledge } from "@/server/services/knowledge-search.service";
import { changeMemory } from "@/server/services/memory.service";
import { buildChatInstructions } from "./instructions";
import { privateDefinitions } from "@/lib/ai/private-tools";
import type { Actor } from "@/server/auth/actor";
import { readHistory, searchHistory, type HistoryScope } from "@/server/services/history-search.service";

type Spend = (output: unknown) => boolean;

function buildHistoryTools(
  scope: HistoryScope, actor: Actor, spend: Spend, enabled: () => boolean,
): ToolSet {
  const hits = new Map<string, string>();
  function feedback(status: "empty" | "unavailable", hint: string) {
    const output = { status, hint };
    return spend(output) ? output : { status: "budget" };
  }
  function result(rows: ReturnType<typeof searchHistory>, query?: string) {
    if (!rows.length) return query === undefined
      ? feedback("unavailable", "That search hit is no longer visible. Do not retry its ID.")
      : feedback("empty", "If still needed, try fewer keywords (spaces mean AND). If a category missed, search specific names separately.");
    const output = { status: "found", messageIds: rows.map((row) => row.messageId), results: rows };
    if (!spend(output)) return { status: "budget" };
    if (query !== undefined) for (const row of rows) hits.set(row.messageId, query);
    return output;
  }
  return {
    searchHistory: tool({
      ...privateDefinitions.searchHistory,
      execute: (input, { abortSignal }) => {
        if (!enabled() || abortSignal?.aborted) return { status: "denied" };
        return result(searchHistory(scope, actor, input), input.query ?? "");
      },
    }),
    readHistory: tool({
      ...privateDefinitions.readHistory,
      execute: ({ messageId }, { abortSignal }) => {
        if (!enabled() || abortSignal?.aborted) return { status: "denied" };
        const query = hits.get(messageId);
        if (query === undefined) return feedback("unavailable", "Invalid messageId. Copy it exactly from a searchHistory hit this turn.");
        return result(readHistory(scope, actor, messageId, query));
      },
    }),
  };
}

function buildKnowledgeTools(assistantId: string, actor: Actor, spend: Spend, enabled: () => boolean): ToolSet {
  const hits = new Map<string, KnowledgeAnchor>();
  return {
    searchKnowledge: tool({
      ...privateDefinitions.searchKnowledge,
      execute: ({ query }, { abortSignal }) => {
        if (!enabled() || abortSignal?.aborted) return { status: "denied" };
        const { hits: matches, gaps } = searchKnowledge(assistantId, actor, query);
        const results = matches.map(({ filename, coverage, locations, text }) =>
          ({ hitId: newId(), filename, coverage, locations, text }));
        const status = matches.length ? "found" : "empty";
        const model = {
          status, scope: "Extracted text only; a miss does not establish absence.", gaps, results,
          ...(status === "empty" ? { hint: "Try fewer keywords, a name alone, or search for each question separately." } : {}),
        };
        if (!spend(model)) return { status: "budget" };
        const anchors = matches.map(({ anchor }) => anchor);
        for (const [i, result] of results.entries()) {
          const anchor = anchors[i];
          if (anchor) hits.set(result.hitId, anchor);
        }
        return { status, anchors, model };
      },
    }),
    readKnowledge: tool({
      ...privateDefinitions.readKnowledge,
      execute: ({ hitId }, { abortSignal }) => {
        if (!enabled() || abortSignal?.aborted) return { status: "denied" };
        const anchor = hits.get(hitId);
        if (!anchor) return { status: "unavailable" };
        const context = readKnowledge(assistantId, actor, anchor);
        if (!context) return { status: "unavailable" };
        const { filename, coverage, locations, text, clippedBefore, clippedAfter } = context.source;
        const model = { status: "found", filename, coverage, locations, text, clippedBefore, clippedAfter, sections: context.sections };
        if (!spend(model)) return { status: "budget" };
        return { status: "found", anchors: [anchor], model };
      },
    }),
  };
}

// Reserve the private function definitions and guidance before allocating
// result text. The usual history threshold leaves the remaining 20% for output.
const HISTORY_OVERHEAD_CHARS = 3200;
const KNOWLEDGE_OVERHEAD_CHARS = 2200;
// Serialized definitions + instructions above the read-only tier: 1197
// characters for changeMemory alone, 2123 with learnMemory as well.
const EXPLICIT_OVERHEAD_CHARS = 1200;
const BOTH_WRITES_OVERHEAD_CHARS = 2200;

export function planChatTools(options: {
  actor: Actor;
  generationId: string;
  input: ChatGenerationInput;
  kind: GenerationRow["kind"];
  userMessage?: ChatUIMessage;
  routed: ChatUIMessage[];
  contextTokens: number;
  historySummary: string | null;
  searchTools: ToolSet | null;
  onToolsChanged?: (enabled: boolean) => void;
}) {
  const { actor, input, searchTools, userMessage, onToolsChanged } = options;
  const base = {
    systemPrompt: input.systemPrompt, searchEnabled: searchTools !== null,
    timeZone: input.timeZone, historySummary: options.historySummary, now: new Date(),
  };
  let available = (options.contextTokens * HISTORY_COMPRESSION_RATIO - estimateMessagesTokens(options.routed)) * 2
    - buildChatInstructions(base).length - 320;
  const memories = [];
  for (const entry of input.memorySnapshot ?? []) {
    const cost = JSON.stringify({ [memoryAlias(memories.length)]: entry.content }).length;
    if (cost > available) continue;
    memories.push(entry);
    available -= cost;
  }
  const historyTools = input.memorySnapshot !== undefined && available > HISTORY_OVERHEAD_CHARS;
  if (historyTools) available -= HISTORY_OVERHEAD_CHARS;
  const knowledgeTools = input.knowledgeEnabled === true && available > KNOWLEDGE_OVERHEAD_CHARS;
  if (knowledgeTools) available -= KNOWLEDGE_OVERHEAD_CHARS;
  const writable = historyTools && available > EXPLICIT_OVERHEAD_CHARS && options.kind !== "regenerate" &&
    userMessage?.role === "user" && userMessage.id === input.userMessageId;
  // Even a changeMemory call needs this stronger grant if the original text
  // does not independently authorize an explicit change.
  const allowProactive = writable && input.memoryRevision !== undefined &&
    memories.length === input.memorySnapshot?.length && available > BOTH_WRITES_OVERHEAD_CHARS;
  if (writable) available -= allowProactive ? BOTH_WRITES_OVERHEAD_CHARS : EXPLICIT_OVERHEAD_CHARS;
  // Synchronous debits from one balance, including simultaneous calls.
  const spend: Spend = (output) => {
    const cost = JSON.stringify(output).length;
    if (cost > available) return false;
    available -= cost;
    return true;
  };
  const privateTools = historyTools || knowledgeTools;
  const instructions = buildChatInstructions({
    ...base, memories, historyTools, knowledgeTools,
    writable: allowProactive ? "both" : writable ? "explicit" : false,
  });
  const fallback = buildChatInstructions({ ...base, memories, writable: false });
  let privateEnabled = privateTools;
  let firstStep = true;
  const toolsEnabled = () => privateEnabled || searchTools !== null;
  const tools: ToolSet = { ...searchTools };
  if (historyTools) {
    Object.assign(tools, buildHistoryTools({
      topicId: input.topicId, assistantId: input.assistantId,
      includeCurrentTitle: options.kind === "send",
      historyMessageIds: input.historyMessageIds, timeZone: input.timeZone,
    }, actor, spend, () => privateEnabled));
  }
  if (knowledgeTools) {
    Object.assign(tools, buildKnowledgeTools(input.assistantId, actor, spend, () => privateEnabled));
  }
  if (writable) {
    const aliases = new Map(memories.map(({ id }, index) => [memoryAlias(index), id]));
    const visible = new Set(aliases.values());
    const execute = (name: "learnMemory" | "changeMemory") =>
      (change: MemoryChange, { toolCallId, abortSignal }: ToolExecutionOptions<unknown>) => {
        if (!firstStep || !privateEnabled || abortSignal?.aborted) return { status: "denied" } as const;
        // Reject unknown aliases, including real IDs, before mapping the input.
        const memoryId = change.memoryId && aliases.get(change.memoryId);
        if (change.memoryId && !memoryId) return { status: "denied" } as const;
        return changeMemory(options.generationId, toolCallId, { ...change, memoryId }, visible, actor,
          { tool: name, allowProactive });
      };
    tools.changeMemory = tool({ ...privateDefinitions.changeMemory, execute: execute("changeMemory") });
    if (allowProactive) tools.learnMemory = tool({ ...privateDefinitions.learnMemory, execute: execute("learnMemory") });
  }
  onToolsChanged?.(toolsEnabled());
  // Even an empty admitted snapshot grants memory access. Merely offering
  // knowledge tools does not make an otherwise web-only request private.
  let privateContext = input.memorySnapshot !== undefined;
  return {
    tools,
    prompt: { instructions, fallback, privateTools },
    endFirstStep: () => { firstStep = false; },
    disablePrivate: () => {
      privateEnabled = false;
      onToolsChanged?.(toolsEnabled());
    },
    onPrivateContext: () => { privateContext = true; },
    hasPrivateContext: () => privateContext,
  };
}
