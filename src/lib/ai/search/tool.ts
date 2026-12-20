import { tool, type Instructions, type ToolSet } from "ai";

import {
  fetchPageToolInputSchema,
  searchWebToolInputSchema,
  type FetchPageToolOutput,
  type SearchWebToolOutput,
} from "@/lib/schemas/search-provider";
import { ChainError, runChain } from "@/lib/ai/search/chain";
import {
  type SearchProviderCredential,
  createFetchAdapter,
  createSearchAdapter,
} from "@/lib/ai/search/providers";

export const TOOL_TURN_STEP_LIMIT = 5;
const EXTENSION_TURN_STEP_LIMIT = 10;

export const isWebTool = (name: string) => name === "searchWeb" || name === "fetchPage";

/**
 * Appended to the forced final step's instructions (R9 prevention): weak
 * models otherwise answer the tool-less step by emitting their native
 * `<tool_call>…` markup as plain text instead of answering.
 */
export const FORCED_STEP_DIRECTIVE =
  "You have finished researching. Now answer the user's question directly using the information you gathered. Do not call any tools and do not emit any tool-call markup.";

/**
 * Per-request source numbering (R14): every served searchWeb result and the
 * fetchPage page get a `num` from one counter shared across both tools,
 * ordered by call-invocation order while allowing concurrent requests to run
 * in parallel. Failed or aborted calls release their slot without consuming
 * numbers. Error outputs carry no nums.
 */
export function createSourceNumbering() {
  let nextNum = 1;
  let tail = Promise.resolve();
  return {
    inOrder: async <T, R>(
      work: () => Promise<T>,
      stamp: (value: T, next: () => number) => R,
    ): Promise<R> => {
      const prev = tail;
      const { promise, resolve } = Promise.withResolvers<void>();
      tail = prev.then(() => promise);
      try {
        const result = await work();
        await prev;
        return stamp(result, () => nextNum++);
      } finally {
        resolve();
      }
    },
  };
}

export type SourceNumbering = ReturnType<typeof createSourceNumbering>;

function appendForcedStepDirective(
  instructions: Instructions | undefined,
  limited = false,
): Instructions {
  const content = limited
    ? `${FORCED_STEP_DIRECTIVE} The context budget was reached. Some calls, matches or results may be omitted. Explain incomplete work and unconfirmed outcomes.`
    : FORCED_STEP_DIRECTIVE;
  if (instructions === undefined) {
    return content;
  }
  if (typeof instructions === "string") {
    return `${instructions}\n\n${content}`;
  }
  const directive = { role: "system" as const, content };
  return Array.isArray(instructions)
    ? [...instructions, directive]
    : [instructions, directive];
}

/** The last step is always for answering. A compatibility fallback can
 * restore the ordinary limit, and a short context can end the loop earlier. */
export function toolTurnStepSettings(extended: () => boolean = () => false) {
  let forced = false;
  return {
    stopWhen: () => forced,
    lastToolStep: (stepNumber: number) => stepNumber >= (extended() ? EXTENSION_TURN_STEP_LIMIT : TOOL_TURN_STEP_LIMIT) - 2,
    prepareStep: ({ stepNumber, instructions, forceAnswer }: {
      stepNumber: number;
      instructions?: Instructions;
      forceAnswer?: boolean;
    }) => {
      const limit = extended() ? EXTENSION_TURN_STEP_LIMIT : TOOL_TURN_STEP_LIMIT;
      forced = forceAnswer === true || stepNumber >= limit - 1;
      return forced ? {
        toolChoice: "none" as const,
        activeTools: [],
        instructions: appendForcedStepDirective(instructions, forceAnswer),
      } : {};
    },
  };
}

export type WebCall = { toolCallId: string } & (
  | { kind: "searchWeb"; query: string }
  | { kind: "fetchPage"; url: string }
);
export type WebResult = SearchWebToolOutput | FetchPageToolOutput;
export type RunWeb = (call: WebCall, signal?: AbortSignal) => Promise<WebResult>;

/** Execute where the credentials live. Numbering belongs to the model loop,
 * not the endpoint or the order in which cross-page calls arrive. */
export function webExecutor(credentials: SearchProviderCredential[]): RunWeb {
  return async (call, signal) => {
    try {
      if (call.kind === "searchWeb") {
        const chain = credentials.map((entry) => ({
          provider: entry.provider, call: createSearchAdapter(entry, { signal }),
        }));
        const { provider, value } = await runChain(chain, call.query, { signal });
        return { provider, query: call.query, results: value };
      }
      const chain = credentials.flatMap((entry) => {
        const fetchPage = createFetchAdapter(entry, { signal });
        return fetchPage ? [{ provider: entry.provider, call: fetchPage }] : [];
      });
      const { provider, value } = await runChain(chain, call.url, { signal });
      return { provider, ...value };
    } catch (error) {
      if (!(error instanceof ChainError)) throw error;
      return {
        error: call.kind === "searchWeb" ? "search_failed" : "fetch_failed",
        attemptedProviders: error.attemptedProviders,
      };
    }
  };
}

export function searchWebTool(run: RunWeb, options: { hasFetchPage?: boolean; numbering: SourceNumbering }) {
  return tool({
    description:
      "Search the web for current information. Use when the answer depends on recent events, facts, or sources you may not know. Returns titles, links, and content snippets. Some results carry a publishedDate — for time-sensitive questions, weigh how recent a source is." +
      (options.hasFetchPage
        ? " To read one specific page in depth, use the fetchPage tool with its URL."
        : ""),
    inputSchema: searchWebToolInputSchema,
    execute: async ({ query }, { toolCallId, abortSignal }): Promise<SearchWebToolOutput> =>
      options.numbering.inOrder(() => run({ kind: "searchWeb", query, toolCallId }, abortSignal),
        (output, next) => {
          if ("results" in output) return { ...output, results: output.results.map((item) => ({ ...item, num: next() })) };
          if ("error" in output && output.error !== "fetch_failed") return { ...output, error: output.error };
          return { error: "search_failed", attemptedProviders: [] };
        }),
  });
}

export function fetchPageTool(run: RunWeb, options: { numbering: SourceNumbering }) {
  return tool({
    description:
      "Fetch and read the full text content of a specific web page by URL. Use after searchWeb when you need to read one of its results in depth; searchWeb finds information, fetchPage reads one page.",
    inputSchema: fetchPageToolInputSchema,
    execute: async ({ url }, { toolCallId, abortSignal }): Promise<FetchPageToolOutput> =>
      options.numbering.inOrder(() => run({ kind: "fetchPage", url, toolCallId }, abortSignal),
        (output, next) => {
          if ("url" in output) return { ...output, num: next() };
          if ("error" in output && output.error !== "search_failed") return { ...output, error: output.error };
          return { error: "fetch_failed", attemptedProviders: [] };
        }),
  });
}

export function webTools(run: RunWeb, hasFetchPage: boolean): ToolSet {
  const numbering = createSourceNumbering();
  return {
    searchWeb: searchWebTool(run, { numbering, hasFetchPage }),
    ...(hasFetchPage ? { fetchPage: fetchPageTool(run, { numbering }) } : {}),
  };
}
