import { z } from "zod";

import { PROVIDER_API_FORMATS } from "@/lib/provider-format";

const endpoint = z.string().trim().min(1).max(2048)
  .refine((value) => /^https?:\/\//i.test(value) && !/[\p{Cc}\p{Cs}]/u.test(value))
  .transform((value, ctx) => {
    try {
      return new URL(value);
    } catch {
      ctx.addIssue({ code: "custom" });
      return z.NEVER;
    }
  })
  .refine((url) => !url.username && !url.password && !url.hash)
  .transform((url) => url.href);

// Users may supply authentication, never routing, forwarding or transport controls.
const reserved = /^(?:host|forwarded|via|origin|referer|connection|keep-alive|upgrade|expect|te|trailer|transfer-encoding|accept|user-agent|last-event-id|x-real-ip|x-original-url|x-rewrite-url|x-http-method-override|cf-connecting-ip|true-client-ip)$|^(?:mcp|content|x-forwarded|proxy|sec|accept)-/i;
const header = z.strictObject({
  name: z.string().min(1).max(128).regex(/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/)
    .refine((name) => name.toLowerCase() !== "__proto__" && !reserved.test(name.replaceAll("_", "-"))),
  value: z.string().min(1).max(8192).regex(/^[ -~]+$/).refine((value) => !!value.trim()),
});
const auth = z.union([
  z.strictObject({ token: z.string().min(1).max(8192).regex(/^[!-~]+$/) }),
  z.strictObject({ headers: header.array().min(1).max(16)
    .refine((items) => new Set(items.map(({ name }) => name.toLowerCase())).size === items.length) }),
]);
export const mcpFieldsSchema = z.strictObject({
  name: z.string().trim().min(1).max(100).refine((value) => !/[\p{Cc}\p{Cs}]/u.test(value)),
  url: endpoint,
  // Omitted keeps the stored credentials only for the same URL. null clears them.
  auth: auth.nullish(),
});
export const mcpTestSchema = mcpFieldsSchema.extend({ id: z.string().min(1).optional() });
export const mcpToolSummarySchema = z.object({
  name: z.string(), description: z.string().optional(), readOnly: z.boolean().optional(),
  excludedFormats: z.array(z.enum(PROVIDER_API_FORMATS)),
});
export const mcpServerSchema = z.object({
  id: z.string(), name: z.string(), url: z.string(), configured: z.boolean(), revision: z.int(),
  tools: mcpToolSummarySchema.array(),
});
export const mcpGrantsSchema = z.strictObject({
  serverId: z.string().min(1), revision: z.int(), names: z.array(z.string().min(1).max(256)).max(1000),
});
export type McpFields = z.infer<typeof mcpFieldsSchema>;
export type McpServer = z.infer<typeof mcpServerSchema>;
export type McpGrants = z.infer<typeof mcpGrantsSchema>;
