import { z } from "zod";

export const DEFAULT_ASSISTANT_ICON = "✨";

export const assistantSchema = z.object({
  id: z.string(),
  name: z.string(),
  icon: z.string(),
  systemPrompt: z.string().nullable(),
  defaultProviderConfigId: z.string().nullable(),
  defaultModelId: z.string().nullable(),
  temperature: z.number().nullable(),
  topP: z.number().nullable(),
  contextMessageLimit: z.number().int().nullable(),
  memoryEnabled: z.boolean(),
  knowledgeEnabled: z.boolean(),
  topicCount: z.number().int(),
});
export type Assistant = z.infer<typeof assistantSchema>;

export const assistantTreeSchema = z.object({
  assistants: z.array(assistantSchema),
});
export type AssistantTree = z.infer<typeof assistantTreeSchema>;

export const createAssistantSchema = z.object({
  name: z.string().trim().min(1),
  icon: z.string().trim().min(1).max(32),
  systemPrompt: z.string().nullable().optional(),
  defaultProviderConfigId: z.string().nullable().optional(),
  defaultModelId: z.string().nullable().optional(),
  temperature: z.number().min(0).max(2).nullable().optional(),
  topP: z.number().min(0).max(1).nullable().optional(),
  /** History messages sent before the one being answered; null = no limit. */
  contextMessageLimit: z.number().int().min(0).nullable().optional(),
});
export type CreateAssistantInput = z.infer<typeof createAssistantSchema>;

export const updateAssistantSchema = createAssistantSchema.partial().extend({
  memoryEnabled: z.boolean().optional(),
  knowledgeEnabled: z.boolean().optional(),
});
export type UpdateAssistantInput = z.infer<typeof updateAssistantSchema>;
