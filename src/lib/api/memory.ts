import { parseEmpty, parseJson } from "@/lib/api/parse";
import { memoryActivitySchema, memoryListSchema, type MemoryEntry } from "@/lib/schemas/memory";

function base(assistantId: string) {
  return `/api/assistants/${encodeURIComponent(assistantId)}/memories`;
}

export async function listMemories(assistantId: string) {
  const response = await fetch(base(assistantId));
  return parseJson(response, (data) => memoryListSchema.parse(data));
}

export async function getMemoryActivity(topicId: string, messageId: string, signal: AbortSignal) {
  const response = await fetch(
    `/api/topics/${encodeURIComponent(topicId)}/messages/${encodeURIComponent(messageId)}/memory-activity`,
    { signal },
  );
  return parseJson(response, (data) => memoryActivitySchema.parse(data));
}

export type MemoryMutation = MemoryEntry | Omit<MemoryEntry, "content"> | { changeId: string };

export async function mutateMemory(assistantId: string, input: MemoryMutation) {
  if ("changeId" in input) {
    return parseEmpty(await fetch(`${base(assistantId)}/changes/${encodeURIComponent(input.changeId)}/undo`, { method: "POST" }));
  }
  const { id, ...body } = input;
  return parseEmpty(await fetch(`${base(assistantId)}/${encodeURIComponent(id)}`, {
    method: "content" in input ? "PATCH" : "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
}
