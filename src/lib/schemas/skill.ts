import { z } from "zod";

export const SKILL_NAME_LIMIT = 100;
export const SKILL_DESCRIPTION_LIMIT = 1024;
export const SKILL_BODY_LIMIT = 100_000;

const skillText = z.string().refine((value) => !value.includes("\0"));
export const skillIdSchema = z.string().min(1).max(128);
export const skillFieldsSchema = z.strictObject({
  name: skillText.trim().min(1).max(SKILL_NAME_LIMIT).refine((value) => !/[\r\n]/.test(value)),
  description: skillText.trim().min(1).max(SKILL_DESCRIPTION_LIMIT),
  // Preserve Markdown indentation and trailing whitespace.
  body: skillText.max(SKILL_BODY_LIMIT).refine((value) => value.trim().length > 0),
});
export const createSkillSchema = skillFieldsSchema.extend({ assistantId: z.string().min(1).optional() });
export const updateSkillSchema = skillFieldsSchema.partial().refine((input) => Object.keys(input).length > 0);
export const skillSchema = skillFieldsSchema.extend({ id: skillIdSchema });
export const skillSummarySchema = skillSchema.omit({ body: true });
export const assistantSkillSchema = skillSummarySchema.extend({ enabled: z.boolean() });
export const skillBindingSchema = z.strictObject({ skillId: skillIdSchema, enabled: z.boolean() });

export type Skill = z.infer<typeof skillSchema>;
export type SkillSummary = z.infer<typeof skillSummarySchema>;
export type CreateSkill = z.infer<typeof createSkillSchema>;
export type UpdateSkill = z.infer<typeof updateSkillSchema>;
export type SkillBinding = z.infer<typeof skillBindingSchema>;
