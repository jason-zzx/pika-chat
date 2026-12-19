import "server-only";

import { asSchema, type ModelMessage, type ToolResultPart, type ToolSet } from "ai";

// The planner already left 20% of the window for output. Keep some of the
// input allowance for the forced instruction and small status-only results.
const STATUS_CHARS = 1024;
const FINAL_DIRECTIVE_CHARS = 384;
const omitted = { type: "text", value: '{"status":"budget","truncated":true}' } as const;
const definitionCost = (name: string, definition: unknown) => JSON.stringify({ name, definition }).length;

function omitResults(messages: ModelMessage[], omit: (part: ToolResultPart) => boolean): ModelMessage[] {
  return messages.map((message) => message.role !== "tool" ? message : {
    ...message,
    content: message.content.map((part) => part.type === "tool-result" && omit(part)
      ? { ...part, output: { ...part.output, ...omitted } } : part),
  });
}

/** A short-lived balance in the same character units as planChatTools.
 * Definitions are charged once, even across concurrent/repeated searches. */
export function extensionBudget(available: number) {
  const definitions = new Set<string>();
  const omittedWeb = new Set<string>();
  let reserved = 0;
  let previousLength: number | undefined;

  function debit(cost: number) {
    if (cost > available - STATUS_CHARS) return false;
    available -= cost;
    return true;
  }
  function reserveDefinition(name: string, definition: unknown) {
    if (definitions.has(name)) return true;
    if (!debit(definitionCost(name, definition))) return false;
    definitions.add(name);
    return true;
  }
  function spend(output: unknown) {
    const cost = JSON.stringify(output).length;
    if (!debit(cost)) return false;
    reserved += cost;
    return true;
  }
  return {
    spend, reserveDefinition,
    // Leave the numbered Web card intact. Only its model-facing result is
    // replaced, and only for this step (providers may reuse the call ID).
    reserveWeb(toolCallId: string, output: unknown) {
      if (!spend(output)) omittedWeb.add(toolCallId);
    },
    get remaining() { return Math.max(0, available - STATUS_CHARS); },
    async includeInitial(instructions: number, tools: ToolSet) {
      // The catalog and its definitions are all-or-nothing, like a single reservation.
      let cost = instructions;
      const names: string[] = [];
      for (const [name, tool] of Object.entries(tools)) {
        if (tool.deferLoading) continue;
        const parameters = await asSchema(tool.inputSchema).jsonSchema;
        cost += definitionCost(name, { description: tool.description, parameters });
        names.push(name);
      }
      if (!debit(cost)) return false;
      for (const name of names) definitions.add(name);
      return true;
    },
    prepare(messages: ModelMessage[]) {
      // SDK prepareStep overrides carry forward. Settle only this step's
      // reservations against the actual additions, including SDK errors.
      const start = previousLength ?? messages.length;
      previousLength = messages.length;
      available += reserved;
      reserved = 0;
      let overBudget = false;
      if (start < messages.length) {
        let added = messages.slice(start);
        if (omittedWeb.size) added = omitResults(added, (part) => omittedWeb.has(part.toolCallId));
        let cost = JSON.stringify(added).length;
        if (cost > available - FINAL_DIRECTIVE_CHARS) {
          // Never rewrite signed thinking, arguments or call/result pairs to
          // satisfy an estimate. Keep short statuses even if still over budget.
          overBudget = true;
          added = omitResults(added, ({ output }) => "value" in output && JSON.stringify(output.value).length > 256);
          cost = JSON.stringify(added).length;
        }
        available -= cost;
        messages = [...messages.slice(0, start), ...added];
      }
      omittedWeb.clear();
      return { messages, forceAnswer: overBudget || available <= STATUS_CHARS };
    },
  };
}

export type ToolBudget = Pick<ReturnType<typeof extensionBudget>, "spend" | "reserveDefinition" | "remaining">;
