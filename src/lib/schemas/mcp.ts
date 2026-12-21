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
const webUrl = z.url({ protocol: /^https?$/ });
const oauthClient = z.strictObject({
  clientId: z.string().trim().min(1).max(2048),
  clientSecret: z.string().min(1).max(8192).optional(),
  // Issuer equality is exact, including a possible trailing slash. Do not normalize it like an MCP URL.
  issuer: webUrl.pipe(z.string().max(2048).refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password && !url.search && !url.hash;
  })).optional(),
}).refine(({ clientSecret, issuer }) => !clientSecret || !!issuer, { path: ["issuer"] });
const oauthId = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const mcpOAuthStartSchema = mcpFieldsSchema.pick({ name: true, url: true }).extend({
  id: z.string().min(1).optional(), revision: z.int().optional(), client: oauthClient.optional(),
  returnMode: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("desktop"), port: z.int().min(1024).max(65535) }),
    z.strictObject({ kind: z.literal("android") }),
  ]).optional(),
  confirmedRedirectUri: webUrl.optional(),
}).refine(({ id, revision }) => (id === undefined) === (revision === undefined));
export const mcpOAuthStartResultSchema = z.union([
  z.strictObject({ authorizationUrl: webUrl, requestId: oauthId.optional() }),
  z.strictObject({ redirectUri: webUrl }),
]);
export const mcpOAuthFinishSchema = z.strictObject({ ticket: oauthId });
export type McpOAuthStart = z.infer<typeof mcpOAuthStartSchema>;
export type McpOAuthStartResult = z.infer<typeof mcpOAuthStartResultSchema>;
export const mcpToolSummarySchema = z.object({
  name: z.string(), description: z.string().optional(), readOnly: z.boolean().optional(),
  excludedFormats: z.array(z.enum(PROVIDER_API_FORMATS)),
});
export const mcpServerSchema = z.object({
  id: z.string(), name: z.string(), url: z.string(), configured: z.boolean(), revision: z.int(),
  oauthStatus: z.enum(["connected", "reauthorize"]).optional(),
  tools: mcpToolSummarySchema.array(),
});
export const mcpGrantsSchema = z.strictObject({
  serverId: z.string().min(1), revision: z.int(), names: z.array(z.string().min(1).max(256)).max(1000),
});
export type McpFields = z.infer<typeof mcpFieldsSchema>;
export type McpServer = z.infer<typeof mcpServerSchema>;
export type McpGrants = z.infer<typeof mcpGrantsSchema>;
