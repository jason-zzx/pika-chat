import "server-only";

import { auth, MCPClientOAuthError, type OAuthAuthorizationServerInformation, type OAuthClientInformation,
  type OAuthTokens } from "@ai-sdk/mcp";

import type { McpOAuthStart } from "@/lib/schemas/mcp";
import { connectMcp } from "@/server/ai/mcp-client";
import { decryptSecret } from "@/server/crypto";
import { AppError } from "@/server/errors";
import { oauthTransport } from "./mcp-oauth-fetch";

type Registration = {
  client: OAuthClientInformation;
  dynamic: boolean;
  redirectUri: string;
  authority: OAuthAuthorizationServerInformation;
  resource: string;
  resourceMetadataUrl?: string;
};
export type OAuthCredentials = { registration: Registration; tokens: OAuthTokens; expiresAt?: number };
export type OAuthAuthorization = { registration: Registration; verifier: string; requiresIssuer: boolean };
export const readOAuth = (encrypted: string): OAuthCredentials => JSON.parse(decryptSecret(encrypted));
export const reauthorize = () => new AppError("MCP_REAUTHORIZE", 422, "mcp.reauthorize");

// The SDK's WWW-Authenticate extractor is not a public export. A Bearer
// challenge may omit the metadata URL; auth() then tries the well-known paths.
export function bearerChallenge(header: string | null) {
  if (!header || !/^Bearer(?:\s|$)/i.test(header)) return;
  return {
    resourceMetadataUrl: /(?:^|[,\s])resource_metadata="([^"]*)"/i.exec(header)?.[1],
    scope: /(?:^|[,\s])scope="([^"]*)"/i.exec(header)?.[1],
  };
}

export async function beginOAuth(input: McpOAuthStart, redirectUri: string, state: string, preRegistered?: Registration) {
  const { url } = input;
  const signal = AbortSignal.timeout(20_000);
  const transport = oauthTransport(url, signal);
  let phase: "mcp.oauthDiscovery" | "mcp.oauthRegistration" | "mcp.oauthAuthorization" = "mcp.oauthDiscovery";
  try {
    let challengeHeader: string | null | undefined;
    try {
      const probe = await connectMcp({ url, onUnauthorized(header) { challengeHeader = header; } }, signal);
      // Some servers allow the handshake but challenge the first tools/list.
      await probe.listTools({ options: { signal } }).finally(() => probe.close());
    } catch (error) {
      if (challengeHeader === undefined) throw error;
    }
    const challenge = bearerChallenge(challengeHeader ?? null);
    const resourceMetadataUrl = challenge?.resourceMetadataUrl;
    let client: OAuthClientInformation | undefined = input.client ? {
      client_id: input.client.clientId, client_secret: input.client.clientSecret, issuer: input.client.issuer,
    } : preRegistered?.client;
    const dynamic = !client;
    let authority = preRegistered?.authority;
    let verifier: string | undefined;
    let target: URL | undefined;
    const unexpected = (): never => { throw new Error("Unexpected OAuth exchange"); };
    await auth({
      redirectUrl: redirectUri,
      clientMetadata: {
        client_name: "Pika Chat", redirect_uris: [redirectUri], grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"], token_endpoint_auth_method: "none",
      },
      validateAuthorizationServerURL: transport.validateAuthorizationServerURL,
      clientInformation() {
        phase = client ? "mcp.oauthAuthorization" : "mcp.oauthRegistration";
        return client;
      },
      saveClientInformation(value) { client = value; },
      authorizationServerInformation: () => authority,
      saveAuthorizationServerInformation(value) { authority = value; },
      state() { phase = "mcp.oauthAuthorization"; return state; },
      saveCodeVerifier(value) { verifier = value; },
      redirectToAuthorization(value) { target = value; },
      tokens: () => undefined, saveTokens: unexpected, codeVerifier: unexpected,
    }, {
      serverUrl: url, scope: challenge?.scope,
      resourceMetadataUrl: resourceMetadataUrl ? new URL(resourceMetadataUrl) : undefined, fetchFn: transport.fetchFn,
    });
    const resource = target?.searchParams.get("resource");
    if (!target || !/^https?:$/.test(target.protocol) || target.username || target.password ||
      !resource || !client || !authority || !verifier) throw new Error("Incomplete OAuth authorization");
    const registration = { client, authority, resource, resourceMetadataUrl, redirectUri, dynamic };
    return {
      authorizationUrl: target.href,
      authorization: { registration, verifier, requiresIssuer: transport.requiresIssuer(authority.issuer) },
    };
  } catch (error) {
    // SDK 2.0.119 has no typed error for metadata without registration_endpoint.
    // A failed /register POST (even 403) is not evidence that DCR is unavailable.
    if (error instanceof Error && error.constructor === Error &&
      error.message === "Incompatible auth server: does not support dynamic client registration") {
      throw new AppError("PROVIDER_ERROR", 422, "mcp.oauthClientRequired");
    }
    throw new AppError("PROVIDER_ERROR", 502, phase);
  }
}

/** A code exchange or refresh can use only the already bound client. Never
 * supply saveClientInformation, and stop auth() before its interactive fallback. */
export async function issueOAuthTokens(url: string, input: OAuthCredentials | (OAuthAuthorization & {
  code: string; issuer?: string;
})): Promise<OAuthCredentials> {
  const { registration } = input;
  const { authority, client, redirectUri, resourceMetadataUrl, resource } = registration;
  const refresh = "tokens" in input;
  const transport = oauthTransport(url, AbortSignal.timeout(refresh ? 10_000 : 20_000), resource);
  const failed = (): never => { throw new AppError("PROVIDER_ERROR", 502, refresh ? "mcp.oauthRefresh" : "mcp.oauthExchange"); };
  let tokens: OAuthTokens | undefined;
  try {
    await auth({
      redirectUrl: redirectUri, clientMetadata: { redirect_uris: [redirectUri] },
      validateAuthorizationServerURL: transport.validateAuthorizationServerURL,
      clientInformation: () => client, authorizationServerInformation: () => authority,
      tokens: () => refresh ? input.tokens : undefined,
      codeVerifier: () => refresh ? failed() : input.verifier,
      saveTokens(value) { tokens = value; },
      // invalid_grant normally causes a second discovery and authorization.
      invalidateCredentials() { throw transport.rejected ? reauthorize() : failed(); },
      state: failed, saveCodeVerifier: failed, redirectToAuthorization: failed,
    }, {
      serverUrl: url, fetchFn: transport.fetchFn,
      resourceMetadataUrl: resourceMetadataUrl ? new URL(resourceMetadataUrl) : undefined,
      ...(!refresh && { authorizationCode: input.code, callbackIssuer: input.issuer }),
    });
  } catch (error) {
    // The SDK swallows the resource mismatch on refresh and falls back to state().
    if (refresh && transport.resourceChanged) throw reauthorize();
    // Otherwise require an explicit credential rejection from the token POST, never 429/5xx or network errors.
    if (refresh && transport.rejected && (MCPClientOAuthError.isInstance(error) || error instanceof AppError && error.code === "MCP_REAUTHORIZE")) {
      throw reauthorize();
    }
    return failed();
  }
  if (!tokens?.access_token || tokens.token_type.toLowerCase() !== "bearer") return failed();
  return { registration, tokens, expiresAt: tokens.expires_in === undefined ? undefined : Date.now() + tokens.expires_in * 1000 };
}
