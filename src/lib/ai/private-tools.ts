import { knowledgeReadSchema, knowledgeSearchSchema } from "@/lib/schemas/knowledge";
import { changeMemorySchema, historyReadSchema, historySearchSchema, learnMemorySchema } from "@/lib/schemas/memory";

  // The anchors are for the private UI projection, not the model or the next turn.
export const toModelOutput = ({ output }: { output: { status: string; model?: unknown } }) =>
    ({ type: "text" as const, value: JSON.stringify(output.model ?? output) });
export const privateDefinitions = {
  searchHistory: { description: "Find past discussions by keywords, inclusive local dates (YYYY-MM-DD), or recent topics if omitted. Spaces mean AND in any order. Double-quote the entire query for a literal phrase.",
      inputSchema: historySearchSchema, },
  readHistory: { description: "Only if the snippet is insufficient, read nearby messages using an exact messageId from searchHistory this turn. Never guess IDs.",
      inputSchema: historyReadSchema, },
  searchKnowledge: { description: "Search this assistant's extracted document text by name, clause or keywords. Space-separated keywords must all appear nearby in any order. Double-quote the entire query for a literal phrase.",
      inputSchema: knowledgeSearchSchema, },
  readKnowledge: { description: "Read nearby extracted text for context using a hitId from searchKnowledge this turn. Section offsets refer to the excerpt.",
      inputSchema: knowledgeReadSchema, },
  learnMemory: { description: "Add: copy one complete first-person statement verbatim with qualifiers; omit memoryId. Update: give memoryId. If the user names both old and new values, send only the new value as content. Otherwise replace just that value in the full saved wording. Never delete.",
        inputSchema: learnMemorySchema, },
  changeMemory: { description: "Only on direct request. Add: copy the user's fact verbatim into content. Update: do not search history first; keep the saved wording, replace only the value the user gave, and send the full updated fact as content. Use the matching memoryId for update/delete. Omit unused fields.",
        inputSchema: changeMemorySchema, },
};
export type PrivateToolName = keyof typeof privateDefinitions;
