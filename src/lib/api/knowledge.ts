import { parseEmpty, parseJson } from "@/lib/api/parse";
import { knowledgeDocumentSchema, knowledgeSourcesSchema, type AddKnowledge } from "@/lib/schemas/knowledge";

function base(assistantId: string) {
  return `/api/assistants/${encodeURIComponent(assistantId)}/knowledge`;
}

export function knowledgeFileUrl(assistantId: string, documentId: string) {
  return `${base(assistantId)}/${encodeURIComponent(documentId)}/file`;
}

export async function listKnowledge(assistantId: string) {
  const response = await fetch(base(assistantId));
  return parseJson(response, (data) => knowledgeDocumentSchema.array().parse(data));
}

export async function addKnowledge(assistantId: string, input: AddKnowledge) {
  const response = await fetch(base(assistantId), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJson(response, (data) => knowledgeDocumentSchema.parse(data));
}

export async function removeKnowledge(assistantId: string, documentId: string) {
  return parseEmpty(await fetch(`${base(assistantId)}/${encodeURIComponent(documentId)}`, { method: "DELETE" }));
}

export async function getKnowledgeSources(topicId: string, messageId: string, signal: AbortSignal) {
  const response = await fetch(
    `/api/topics/${encodeURIComponent(topicId)}/messages/${encodeURIComponent(messageId)}/knowledge-sources`,
    { signal },
  );
  return parseJson(response, (data) => knowledgeSourcesSchema.parse(data));
}
