import { z } from "zod";

export const SKILL_NAME_LIMIT = 100;
export const SKILL_DESCRIPTION_LIMIT = 1024;
export const SKILL_BODY_LIMIT = 100_000;
export const SKILL_ZIP_BYTES = 2 * 1024 * 1024;
export const SKILL_PATH_LIMIT = 512;

// Imported files and metadata allow tabs and line breaks, but no other controls.
export const SKILL_NON_TEXT = /[^\t\n\r\P{Cc}]|\p{Cs}/u;
const metadata = z.string().refine((value) => !SKILL_NON_TEXT.test(value)).trim().min(1);
export const skillIdSchema = z.string().min(1).max(128);
export const skillFieldsSchema = z.strictObject({
  name: metadata.max(SKILL_NAME_LIMIT).refine((value) => !/[\r\n]/.test(value)),
  description: metadata.max(SKILL_DESCRIPTION_LIMIT),
  // Preserve pasted text, Markdown indentation and trailing whitespace.
  body: z.string().max(SKILL_BODY_LIMIT)
    .refine((value) => !value.includes("\0") && !/\p{Cs}/u.test(value) && value.trim().length > 0),
});
export const createSkillSchema = skillFieldsSchema.extend({ assistantId: z.string().min(1).optional() });
export const updateSkillSchema = skillFieldsSchema.partial().refine((input) => Object.keys(input).length > 0);
export const skillImportSchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("preview") }),
  z.strictObject({ mode: z.literal("confirm"), assistantId: createSkillSchema.shape.assistantId }),
]);
export const skillPreviewSchema = skillFieldsSchema.omit({ body: true }).extend({
  files: z.array(z.strictObject({
    path: z.string().min(1).max(SKILL_PATH_LIMIT), kind: z.enum(["entry", "resource", "hidden", "script", "nonText"]),
  })),
});
export type SkillPreview = z.infer<typeof skillPreviewSchema>;
export const skillSchema = skillFieldsSchema.extend({
  id: skillIdSchema,
  resources: z.array(z.string()).optional(),
});
export const skillSummarySchema = skillSchema.omit({ body: true, resources: true });
export const assistantSkillSchema = skillSummarySchema.extend({ enabled: z.boolean() });
export const skillBindingSchema = z.strictObject({ skillId: skillIdSchema, enabled: z.boolean() });

export type Skill = z.infer<typeof skillSchema>;
export type SkillSummary = z.infer<typeof skillSummarySchema>;
export type CreateSkill = z.infer<typeof createSkillSchema>;
export type UpdateSkill = z.infer<typeof updateSkillSchema>;
export type SkillBinding = z.infer<typeof skillBindingSchema>;
