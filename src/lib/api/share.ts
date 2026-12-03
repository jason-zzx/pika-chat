import { parseEmpty, parseJson } from "@/lib/api/parse";
import {
  createShareResponseSchema,
  shareListSchema,
  writtenTopicResponseSchema,
  type CreateShareInput,
  type ShareSummary,
  type ShareVisibility,
} from "@/lib/schemas/share";

export async function createShare(input: CreateShareInput): Promise<ShareSummary> {
  const response = await fetch("/api/shares", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJson(response, (data) => createShareResponseSchema.parse(data).share);
}

export async function listShares(): Promise<ShareSummary[]> {
  const response = await fetch("/api/shares");
  return parseJson(response, (data) => shareListSchema.parse(data).shares);
}

export async function revokeShare(id: string): Promise<void> {
  const response = await fetch(`/api/shares/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  await parseEmpty(response);
}

export async function updateShareVisibility(input: {
  id: string;
  visibility: ShareVisibility;
}): Promise<ShareSummary> {
  const response = await fetch(`/api/shares/${encodeURIComponent(input.id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ visibility: input.visibility }),
  });
  return parseJson(response, (data) => createShareResponseSchema.parse(data).share);
}

export async function forkShare(input: {
  id: string;
  assistantId: string;
}): Promise<{ id: string; assistantId: string }> {
  const response = await fetch(
    `/api/shares/${encodeURIComponent(input.id)}/fork`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assistantId: input.assistantId }),
    },
  );
  return parseJson(
    response,
    (data) => writtenTopicResponseSchema.parse(data).topic,
  );
}

export async function importConversation(input: {
  assistantId: string;
  conversation: string;
  files: File[];
}): Promise<{ id: string; assistantId: string }> {
  const form = new FormData();
  form.append("conversation", input.conversation);
  for (const file of input.files) {
    form.append("files", file);
  }
  const response = await fetch(
    `/api/assistants/${encodeURIComponent(input.assistantId)}/topics/import`,
    { method: "POST", body: form },
  );
  return parseJson(
    response,
    (data) => writtenTopicResponseSchema.parse(data).topic,
  );
}
