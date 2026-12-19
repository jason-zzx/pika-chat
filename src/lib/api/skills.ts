import { parseEmpty, parseJson } from "@/lib/api/parse";
import {
  assistantSkillSchema, skillSchema, skillSummarySchema,
  type CreateSkill, type SkillBinding, type UpdateSkill,
} from "@/lib/schemas/skill";

const headers = { "content-type": "application/json" };
const skillUrl = (id: string) => `/api/skills/${encodeURIComponent(id)}`;
const bindingsUrl = (id: string) => `/api/assistants/${encodeURIComponent(id)}/skills`;

export async function listSkills(signal: AbortSignal) {
  return parseJson(await fetch("/api/skills", { signal }), (value) => skillSummarySchema.array().parse(value));
}

export async function getSkill(id: string, signal: AbortSignal) {
  return parseJson(await fetch(skillUrl(id), { signal }), (value) => skillSchema.parse(value));
}

type SkillChange = { create: CreateSkill } | { id: string; update: UpdateSkill } | { remove: string };

export async function mutateSkill(change: SkillChange) {
  if ("remove" in change) return parseEmpty(await fetch(skillUrl(change.remove), { method: "DELETE" }));
  const response = "create" in change
    ? await fetch("/api/skills", { method: "POST", headers, body: JSON.stringify(change.create) })
    : await fetch(skillUrl(change.id), { method: "PATCH", headers, body: JSON.stringify(change.update) });
  await parseJson(response, (value) => skillSummarySchema.parse(value));
}

export async function listAssistantSkills(assistantId: string, signal: AbortSignal) {
  const response = await fetch(bindingsUrl(assistantId), { signal });
  return parseJson(response, (value) => assistantSkillSchema.array().parse(value));
}

export async function setSkillBinding(assistantId: string, input: SkillBinding) {
  return parseEmpty(await fetch(bindingsUrl(assistantId), { method: "PATCH", headers, body: JSON.stringify(input) }));
}
