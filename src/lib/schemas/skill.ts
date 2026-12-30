import { z } from "zod";

export const SKILL_NAME_LIMIT = 100;
export const SKILL_DESCRIPTION_LIMIT = 1024;
export const SKILL_BODY_LIMIT = 100_000;
export const SKILL_ZIP_BYTES = 2 * 1024 * 1024;
export const SKILL_PATH_LIMIT = 512;
export const SKILL_TEXT_LIMIT = 500_000;
export const SKILL_ENTRY_LIMIT = 128;

// Ships with the app and has no row: only the slash menu lists it, and only an
// explicit selection loads it.
export const SKILL_CREATOR = { id: "builtin:skill-creator", name: "skill-creator" } as const;

export const skillArchiveName = (name: string) => `${name.replace(/[\\/]/g, "_")}.zip`;

// Skill text allows tabs and line breaks, but no other controls.
export const SKILL_NON_TEXT = /[^\t\n\r\P{Cc}]|\p{Cs}/u;
const metadata = z.string().refine((value) => !SKILL_NON_TEXT.test(value)).trim().min(1);
export const skillIdSchema = z.string().min(1).max(128);
export const skillFieldsSchema = z.strictObject({
  name: metadata.max(SKILL_NAME_LIMIT).refine((value) => !/[\r\n]/.test(value)),
  description: metadata.max(SKILL_DESCRIPTION_LIMIT),
  // Preserve pasted text, Markdown indentation and trailing whitespace.
  body: z.string().max(SKILL_BODY_LIMIT)
    .refine((value) => !SKILL_NON_TEXT.test(value) && value.trim().length > 0),
});
export const createSkillSchema = skillFieldsSchema.extend({ assistantId: z.string().min(1).optional() });
const resourceSchema = z.strictObject({
  path: z.string().min(1).max(SKILL_PATH_LIMIT),
  text: z.string().max(SKILL_TEXT_LIMIT).refine((text) => !SKILL_NON_TEXT.test(text)),
});
const revision = z.number().int().nonnegative();
export const updateSkillSchema = skillFieldsSchema.partial().extend({
  resources: z.array(resourceSchema).max(SKILL_ENTRY_LIMIT - 1).optional(), revision,
}).refine(({ name, description, body, resources }) => name || description || body || resources?.length);
export const skillImportSchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("preview") }),
  z.strictObject({ mode: z.literal("confirm"), assistantId: createSkillSchema.shape.assistantId }),
  z.strictObject({ mode: z.literal("update"), id: skillIdSchema, revision: z.coerce.number().int().nonnegative() }),
]);
export const skillPreviewSchema = skillFieldsSchema.omit({ body: true }).extend({
  target: z.strictObject({ id: skillIdSchema, revision, paths: z.array(z.string()) }).optional(),
  files: z.array(z.strictObject({
    path: z.string().min(1).max(SKILL_PATH_LIMIT), kind: z.enum(["entry", "resource", "hidden", "script", "nonText"]),
  })),
});
export type SkillPreview = z.infer<typeof skillPreviewSchema>;
export const skillSchema = skillFieldsSchema.extend({
  id: skillIdSchema,
  revision,
  resources: z.array(resourceSchema).optional(),
});
export const skillSummarySchema = skillSchema.omit({ body: true, resources: true, revision: true });
export const skillListSchema = skillSchema.omit({ body: true, resources: true }).array();
export const assistantSkillSchema = skillSummarySchema.extend({ enabled: z.boolean() });
export const skillBindingSchema = z.strictObject({ skillId: skillIdSchema, enabled: z.boolean() });

export type Skill = z.infer<typeof skillSchema>;
export type SkillSummary = z.infer<typeof skillSummarySchema>;
export type CreateSkill = z.infer<typeof createSkillSchema>;
export type UpdateSkill = z.infer<typeof updateSkillSchema>;
export type SkillBinding = z.infer<typeof skillBindingSchema>;
