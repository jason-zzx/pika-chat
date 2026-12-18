import { knowledgeReadSchema, knowledgeSearchSchema } from "@/lib/schemas/knowledge";
import { changeMemorySchema, historyReadSchema, historySearchSchema, learnMemorySchema } from "@/lib/schemas/memory";

// The anchors are for the private UI projection, not the model or the next turn.
const toModelOutput = ({ output }: { output: { status: string; model?: unknown } }) =>
  ({ type: "text" as const, value: JSON.stringify(output.model ?? output) });

// Tool names express the model's choice, not the user's intent. Neither the
// actual authorization channel nor the receipt belongs in the model result.
function writeModelOutput({ output }: { output: { status: string } }) {
  return { type: "text" as const, value: JSON.stringify({
    status: output.status,
    hint: "Do not retry. If the user directly requested a change, confirm only changed; for any other status explain it was not made. Otherwise stay silent about memory.",
  }) };
}

/** Only a server-confirmed direct request may show a failure. Calls that
 * fail before authorization (including invalid inputs) stay silent. */
export function writeCardName(output?: unknown) {
  return typeof output === "object" && output !== null && "proactive" in output && output.proactive === false
    ? "changeMemory" : "learnMemory";
}

export const privateDefinitions = {
  searchHistory: { description: "Find past discussions by keywords, inclusive local dates (YYYY-MM-DD), or recent topics if omitted. Spaces mean AND in any order. Double-quote the entire query for a literal phrase.",
      inputSchema: historySearchSchema, },
  readHistory: { description: "Only if the snippet is insufficient, read nearby messages using an exact messageId from searchHistory this turn. Never guess IDs.",
      inputSchema: historyReadSchema, },
  searchKnowledge: { description: "Search this assistant's extracted document text by name, clause or keywords. Space-separated keywords must all appear nearby in any order. Double-quote the entire query for a literal phrase.",
      inputSchema: knowledgeSearchSchema, toModelOutput, },
  readKnowledge: { description: "Read nearby extracted text for context using a hitId from searchKnowledge this turn. Section offsets refer to the excerpt.",
      inputSchema: knowledgeReadSchema, toModelOutput, },
  learnMemory: { description: "Automatic add or update. Send the full final fact as content, not a replacement word. Include memoryId only for update.",
        inputSchema: learnMemorySchema, toModelOutput: writeModelOutput, },
  changeMemory: { description: "Direct request. Add: content only. Update: memoryId and full final content. Delete: memoryId only. Use a visible key, never guess.",
        inputSchema: changeMemorySchema, toModelOutput: writeModelOutput, },
};
export type PrivateToolName = keyof typeof privateDefinitions;
