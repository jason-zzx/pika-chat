import { AppError } from "@/lib/api/app-error";
import { parseEmpty, parseJson } from "@/lib/api/parse";
import {
  assistantSkillSchema, SKILL_ZIP_BYTES, skillArchiveName, skillListSchema, skillPreviewSchema, skillSchema, skillSummarySchema,
  type CreateSkill, type SkillBinding, type SkillPreview, type SkillSummary, type UpdateSkill,
} from "@/lib/schemas/skill";
import { saveBlob } from "@/lib/share/delivery";

const headers = { "content-type": "application/json" };
const skillUrl = (id: string) => `/api/skills/${encodeURIComponent(id)}`;
const bindingsUrl = (id: string) => `/api/assistants/${encodeURIComponent(id)}/skills`;

export async function listSkills(signal: AbortSignal) {
  return parseJson(await fetch("/api/skills", { signal }), (value) => skillListSchema.parse(value));
}

export async function getSkill(id: string, signal: AbortSignal) {
  return parseJson(await fetch(skillUrl(id), { signal }), (value) => skillSchema.parse(value));
}

export async function exportSkill(skill: SkillSummary) {
  const response = await fetch(`${skillUrl(skill.id)}/export`);
  await parseEmpty(response);
  await saveBlob(skillArchiveName(skill.name), await response.blob());
}

function sendArchive(file: File, mode: "preview" | "confirm", assistantId?: string, target?: SkillPreview["target"]) {
  if (file.size > SKILL_ZIP_BYTES) throw new AppError("QUOTA_EXCEEDED", 413, "skill.packageLimit");
  const query = new URLSearchParams(target ? { mode: "update", id: target.id, revision: String(target.revision) } : { mode });
  if (assistantId) query.set("assistantId", assistantId);
  return fetch(`/api/skills/import?${query}`, { method: "POST", headers: { "content-type": "application/zip" }, body: file });
}

export async function previewSkill(file: File) {
  return parseJson(await sendArchive(file, "preview"), (value) => skillPreviewSchema.parse(value));
}

type SkillChange = { create: CreateSkill } | { id: string; update: UpdateSkill } | { remove: string }
  | { archive: File; assistantId?: string; target?: SkillPreview["target"] };

export async function mutateSkill(change: SkillChange) {
  if ("remove" in change) return parseEmpty(await fetch(skillUrl(change.remove), { method: "DELETE" }));
  const response = "archive" in change ? await sendArchive(change.archive, "confirm", change.assistantId, change.target)
    : "create" in change ? await fetch("/api/skills", { method: "POST", headers, body: JSON.stringify(change.create) })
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
