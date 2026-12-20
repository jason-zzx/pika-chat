import "server-only";

import {
  tool, type ModelMessage, type toolSearch, type Tool, type ToolExecuteFunction, type ToolExecutionOptions, type ToolSet,
} from "ai";

import { isWebTool } from "@/lib/ai/search/tool";
import { newId } from "@/lib/id";
import type { Skill } from "@/lib/schemas/skill";
import type { McpCallInput } from "@/lib/schemas/extension-tools";
import { type KnowledgeAnchor } from "@/lib/schemas/knowledge";
import type { ChatUIMessage } from "@/lib/schemas/chat";
import { memoryAlias, type MemoryChange } from "@/lib/schemas/memory";
import type { ChatGenerationInput } from "@/server/db/schema";
import { AppError } from "@/server/errors";
import { estimateMessagesTokens, HISTORY_COMPRESSION_RATIO } from "@/server/services/compression.service";
import type { GenerationRow } from "@/server/services/generation.service";
import { readKnowledge, searchKnowledge } from "@/server/services/knowledge-search.service";
import { changeMemory } from "@/server/services/memory.service";
import { buildChatInstructions, type LoadedSkill } from "./instructions";
import { extensionBudget, type ExtensionReceipt, type ToolBudget } from "./tool-budget";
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

export type ExtensionOutput = { model: ExtensionReceipt };
type ExtensionExecute<Input> = ToolExecuteFunction<Input, ExtensionOutput, Record<string, unknown>>;
// Each SDK tool owns its input schema. Require an executor and constrain its
// result without requiring different skill tools to accept the same input.
type SkillTool = Tool & { execute: ExtensionExecute<never> };
export type McpTurnTool = McpCallInput & {
  definition: Tool & { type: "dynamic" };
  execute: ExtensionExecute<Record<string, unknown>>;
};

/** Only server-authorized tools for this turn. dynamicTool erases the result
 * type, so keep its typed executor and display names alongside the definition.
 * Executors must turn remote failures into safe model results: thrown errors
 * bypass toModelOutput and the SDK sends their messages to the model. */
export type TurnExtensions = {
  skills?: {
    loaded?: LoadedSkill;
    catalog?: Pick<Skill, "name" | "description">[];
    loadSkill?: SkillTool;
    readSkillResource?: SkillTool;
    commitLoads?: () => void;
  };
  mcp?: {
    search: ReturnType<typeof toolSearch>;
    tools: ReadonlyMap<string, McpTurnTool>;
    services?: { name: string; actions: string[] }[];
    budgetLimited?: boolean;
  };
  text?: string;
  guidance?: string;
};

export async function planChatTools(options: {
  actor: Actor;
  generationId: string;
  input: ChatGenerationInput;
  kind: GenerationRow["kind"];
  userMessage?: ChatUIMessage;
  routed: ChatUIMessage[];
  contextTokens: number;
  historySummary: string | null;
  searchTools: ToolSet | null;
  temporary?: boolean;
  extensions?: (budget: ToolBudget) => TurnExtensions;
  onToolsChanged?: (enabled: boolean) => void;
}) {
  const { actor, input, userMessage, onToolsChanged } = options;
  const web = Object.entries(options.searchTools ?? {}).filter(([name]) => isWebTool(name));
  const base = {
    systemPrompt: input.systemPrompt, searchEnabled: web.length > 0,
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
  const allowProactive = writable && !input.skillId && input.memoryRevision !== undefined &&
    memories.length === input.memorySnapshot?.length && available > BOTH_WRITES_OVERHEAD_CHARS;
  if (writable) available -= allowProactive ? BOTH_WRITES_OVERHEAD_CHARS : EXPLICIT_OVERHEAD_CHARS;
  const balance = options.extensions && !options.temporary && !actor.isGuest && !input.browser?.chat && !input.image
    ? extensionBudget(available) : undefined;
  const extensions = balance && options.extensions?.(balance);
  const { loadSkill, readSkillResource, loaded, catalog, commitLoads } = extensions?.skills ?? {};
  let mcp = extensions?.mcp;
  let extended = !!(loadSkill || readSkillResource || mcp);
  const mcpReadOnly = !!balance && options.kind === "regenerate" && !!(mcp || input.mcpGrantIds?.length);
  let budget = extended || loaded || extensions?.text ? balance : undefined;
  const privateTools = historyTools || knowledgeTools;
  const regular = { ...base, memories, historyTools, knowledgeTools, mcpReadOnly,
    writable: allowProactive ? "both" : writable ? "explicit" : false } as const;
  let firstStep = true;
  const tools: ToolSet = Object.fromEntries(web);
  const mcpAliases = new Map<string, McpCallInput>();
  function register<Input>(name: string, definition: Tool, execute: ExtensionExecute<Input>) {
    tools[name] = {
      ...definition,
      // A provider can still emit an undeclared call on the compatibility
      // attempt, whose SDK bindings were prepared before doStream rejected.
      execute: (input: Input, context) => privateEnabled && !context.abortSignal?.aborted
        ? execute(input, context) : { status: "not-executed", model: { status: "not-executed" } },
      toModelOutput: ({ toolCallId, output }: { toolCallId: string; output: ExtensionOutput }) => {
        // ai@7 serializes each final result once before the next prepareStep settles and clears this step's receipts.
        budget?.recordReceipt(toolCallId, output.model);
        return { type: "text" as const, value: JSON.stringify(output.model) };
      },
    };
  }
  if (loadSkill) register("loadSkill", loadSkill, loadSkill.execute);
  if (readSkillResource) register("readSkillResource", readSkillResource, readSkillResource.execute);
  if (mcp) {
    tools.searchMcpTools = mcp.search;
    for (const [alias, { serviceName, toolName, definition, execute }] of mcp.tools) {
      mcpAliases.set(alias, { serviceName, toolName });
      register(alias, { ...definition, deferLoading: true }, execute);
    }
  }
  let instructions = buildChatInstructions(regular);
  const extendedInstructions = (mcpLimited = false) => buildChatInstructions({
    ...regular, loadedSkill: loaded, skillCatalog: catalog, skillResources: !!readSkillResource,
    extensionText: extensions?.text, extensionGuidance: extensions?.guidance,
    extensionTools: extended ? "available" : undefined, mcpServices: mcp?.services, mcpLimited,
  });
  if (budget) {
    let initial = extendedInstructions();
    let fits = await budget.includeInitial(initial.length - instructions.length, tools);
    if (!fits && mcp) {
      // A large optional server directory must not break ordinary turns or
      // crowd out an explicitly selected skill. A failed reservation is free.
      for (const alias of mcpAliases.keys()) delete tools[alias];
      mcpAliases.clear();
      delete tools.searchMcpTools;
      mcp = undefined;
      extended = !!(loadSkill || readSkillResource);
      initial = extendedInstructions();
      fits = !!(extended || loaded || extensions?.text) &&
        await budget.includeInitial(initial.length - instructions.length, tools);
    }
    if (fits) {
      instructions = initial;
    } else if (loaded || extensions?.text) {
      throw new AppError("VALIDATION_FAILED", 400, "generation.extensionTooLarge");
    } else {
      delete tools.loadSkill;
      delete tools.readSkillResource;
      extended = false;
      budget = undefined;
    }
  }
  const fallback = buildChatInstructions({
    ...base, memories, writable: false, loadedSkill: loaded, extensionText: extensions?.text, mcpReadOnly,
    extensionTools: extended || loaded ? "unavailable" : undefined,
  });
  let privateEnabled = privateTools || extended;
  // Synchronous debits from one balance, including simultaneous calls.
  const spend: Spend = budget ? budget.spend : (output) => {
    const cost = JSON.stringify(output).length;
    if (cost > available) return false;
    available -= cost;
    return true;
  };
  if (budget) {
    for (const [name, definition] of web) {
      const execute = definition.execute;
      if (!execute) continue;
      tools[name] = {
        ...definition,
        execute: async (input, context) => {
          const output = await execute(input, context);
          budget.reserveWeb(context.toolCallId, output);
          return output;
        },
      };
    }
  }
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
  onToolsChanged?.(privateEnabled || web.length > 0);
  // Even an empty admitted snapshot grants memory access. Merely offering
  // knowledge tools does not make an otherwise web-only request private.
  let privateContext = input.memorySnapshot !== undefined || !!budget;
  return {
    tools,
    extension: budget ? {
      hasTools: extended, loadedSkill: loaded?.name, aliases: mcpAliases,
      prepare(messages: ModelMessage[]) {
        commitLoads?.();
        return {
          ...budget.prepare(messages),
          instructions: mcp?.budgetLimited ? extendedInstructions(true) : undefined,
        };
      },
    } : undefined,
    prompt: { instructions, fallback, privateTools },
    endFirstStep: () => { firstStep = false; },
    disablePrivate: () => {
      privateEnabled = false;
      onToolsChanged?.(web.length > 0);
    },
    onPrivateContext: () => { privateContext = true; },
    hasPrivateContext: () => privateContext,
  };
}
