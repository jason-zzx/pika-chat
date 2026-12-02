import { parseEmpty, parseJson } from "@/lib/api/parse";
import {
  createShareResponseSchema,
  shareListSchema,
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
