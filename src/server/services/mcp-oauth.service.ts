import "server-only";

import { randomBytes } from "node:crypto";

import type { McpOAuthStart, McpOAuthStartResult } from "@/lib/schemas/mcp";
import type { Actor } from "@/server/auth/actor";
import { getEnv } from "@/server/env";
import { AppError } from "@/server/errors";
import { beginOAuth, issueOAuthTokens, readOAuth, type OAuthAuthorization } from "./mcp-oauth";
import { mcpOAuthTarget, saveMcpServer } from "./mcp.service";

type Pending = {
  userId: string;
  fields: Pick<McpOAuthStart, "name" | "url">;
  id?: string;
  revision?: number;
  authorization: OAuthAuthorization;
  returnMode: McpOAuthStart["returnMode"];
  requestId?: string;
  expiresAt: number;
  outcome?: { code: string; issuer?: string } | { error: string };
};
// Next may evaluate start, callback and finish in separate route bundles.
const shared = globalThis as { mcpAuthorizations?: Map<string, Pending> };
const pending = shared.mcpAuthorizations ??= new Map<string, Pending>();
const randomId = () => randomBytes(32).toString("base64url");
const callbackErrors = new Set(["invalid_request", "unauthorized_client", "access_denied", "unsupported_response_type",
  "invalid_scope", "server_error", "temporarily_unavailable", "invalid_target"]);

function remember(key: string, value: Pending) {
  pending.set(key, value);
  setTimeout(() => pending.delete(key), value.expiresAt - Date.now()).unref();
}

export function mcpOAuthRedirectUri() {
  const site = new URL(getEnv().APP_URL ?? "http://localhost:3000");
  return new URL("/api/mcp-servers/oauth/callback", site.origin).href;
}

export async function startMcpOAuth(input: McpOAuthStart, actor: Actor): Promise<McpOAuthStartResult> {
  const { name, url, id, revision, returnMode } = input;
  const previous = mcpOAuthTarget(input, actor);
  const redirectUri = mcpOAuthRedirectUri();
  const stored = !input.client && previous?.url === url && previous.encryptedOAuth
    ? readOAuth(previous.encryptedOAuth).registration : undefined;
  // Interactive DCR starts with neither the old client nor its authorization server pin.
  const preRegistered = stored?.dynamic === false ? stored : undefined;
  if (preRegistered && preRegistered.redirectUri !== redirectUri && input.confirmedRedirectUri !== redirectUri) return { redirectUri };
  const state = randomId();
  const { authorizationUrl, authorization } = await beginOAuth(input, redirectUri, state, preRegistered);
  const requestId = returnMode ? randomId() : undefined;
  remember(state, { userId: actor.userId, fields: { name, url }, id, revision, authorization,
    returnMode, requestId, expiresAt: Date.now() + 10 * 60_000 });
  return { authorizationUrl, requestId };
}

/** No browser session is needed here. Atomically replace state with a separate
 * short-lived ticket; neither the code nor state leaves through the return URL. */
export function receiveMcpOAuth(query: URLSearchParams) {
  const state = query.get("state");
  const draft = state && pending.get(state);
  if (!draft || draft.outcome || draft.expiresAt <= Date.now()) return;
  if (["state", "iss", "code", "error"].some((key) => query.getAll(key).length > 1)) return;
  const { requiresIssuer, registration } = draft.authorization;
  const issuer = query.get("iss") ?? undefined;
  if ((issuer !== undefined || requiresIssuer) && issuer !== registration.authority.issuer) return;
  const code = query.get("code");
  const error = query.get("error");
  if (code === "" || error === "" || !!code === !!error) return;
  pending.delete(state);
  const ticket = randomId();
  const outcome = code ? { code, issuer } : { error: error && callbackErrors.has(error) ? error : "" };
  remember(ticket, { ...draft, outcome, expiresAt: Math.min(draft.expiresAt, Date.now() + 120_000) });
  const { returnMode, requestId } = draft;
  if (!returnMode) return `/settings/extensions?tab=mcp#ticket=${ticket}`;
  const destination = returnMode.kind === "desktop" ? `http://127.0.0.1:${returnMode.port}/mcp/oauth/return`
    : "io.github.jasonzzx.pikachat://mcp/oauth/return";
  return `${destination}?ticket=${ticket}&requestId=${requestId}`;
}

export async function finishMcpOAuth(ticket: string, actor: Actor) {
  const draft = pending.get(ticket);
  if (!draft?.outcome || draft.userId !== actor.userId || draft.expiresAt <= Date.now()) {
    throw new AppError("VALIDATION_FAILED", 400, "mcp.oauthExpired");
  }
  pending.delete(ticket);
  const { fields, id, revision, outcome, authorization } = draft;
  if ("error" in outcome) {
    if (outcome.error) throw new AppError("PROVIDER_ERROR", 400, "mcp.oauthCallbackError", { code: outcome.error });
    throw new AppError("PROVIDER_ERROR", 400, "mcp.oauthAuthorization");
  }
  mcpOAuthTarget(draft, actor);
  const oauth = await issueOAuthTokens(fields.url, { ...authorization, ...outcome });
  return saveMcpServer({ fields, id, revision, oauth }, actor);
}
