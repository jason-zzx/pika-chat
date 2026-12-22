import type { ToolUIPart, UIMessage } from "ai";
import { z } from "zod";

export const fixedExtensionTools = ["loadSkill", "readSkillResource", "searchMcpTools"] as const;
export type ExtensionName = (typeof fixedExtensionTools)[number] | "mcpCall";
export type ExtensionPart = ToolUIPart & { type: `tool-${ExtensionName}` };
export const isExtensionPart = (part: UIMessage["parts"][number]): part is ExtensionPart =>
  part.type === "tool-mcpCall" || fixedExtensionTools.some((name) => part.type === `tool-${name}`);

export const TOOL_PREVIEW_BYTES = 2 * 1024;
const preview = z.object({
  text: z.string().max(TOOL_PREVIEW_BYTES).refine((text) => new TextEncoder().encode(text).length <= TOOL_PREVIEW_BYTES),
  truncated: z.boolean(),
});
export type ToolPreview = z.infer<typeof preview>;

// Only the executor can attest to what was loaded or dispatched. Model inputs
// are never previews, even when they happen to match the final arguments.
export const extensionErrorSchema = z.enum(["not-executed", "failed"]);
const notExecuted = z.object({ status: z.enum(["not-executed", "budget"]) });
const skill = z.object({
  name: z.string().min(1), status: z.enum(["success", "failed", "not-executed", "budget"]),
});
export const loadSkillCardSchema = z.union([skill, notExecuted]);
export const readSkillResourceCardSchema = z.union([skill.extend({ path: z.string().min(1) }), notExecuted]);
export const searchMcpToolsCardSchema = z.object({ status: z.enum(["success", "budget"]), count: z.int().nonnegative() });
export const mcpCallInputSchema = z.object({ serviceName: z.string().min(1), toolName: z.string().min(1) });
export type McpCallInput = z.infer<typeof mcpCallInputSchema>;
// These are SDK preliminary outputs, not model receipts. They can survive a
// crash checkpoint, but only the live generation can still grant approval.
export const mcpCallProgressSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("awaiting-approval"), generationId: z.string().min(1), approvalId: z.string().min(1) }),
  z.object({ status: z.literal("executing") }),
]);
export const mcpCallCardSchema = z.union([
  mcpCallProgressSchema,
  z.object({ status: z.literal("not-executed"), reason: z.enum(["rejected", "timeout"]) }),
  notExecuted,
  z.object({
    status: z.enum(["success", "failed", "unknown"]),
    durationMs: z.int().nonnegative(),
    reason: z.enum(["connection", "request", "tool-error", "reauthorize"]).optional(),
    httpStatus: z.int().min(400).max(599).optional(),
    rpcCode: z.int().optional(),
    arguments: preview.optional(),
    result: preview.optional(),
  }),
]);
