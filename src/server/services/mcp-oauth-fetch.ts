import "server-only";

import { lookup } from "node:dns";
import type { LookupFunction } from "node:net";

import { validateDownloadUrl } from "@ai-sdk/provider-utils";
import type { Agent } from "undici";

import { boundedMcpResponse } from "@/server/ai/mcp-client";

// Match @ai-sdk/mcp's OAuth loopback exception, not the result of a DNS lookup.
function loopback({ hostname }: URL) {
  const host = hostname.toLowerCase().replace(/\.+$/, "");
  return host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "[::1]";
}

export function trustedOAuthTarget(target: URL, server: URL, authority?: URL) {
  return target.origin === server.origin ||
    (!!authority && target.origin === authority.origin && loopback(server) && loopback(authority));
}

// The SDK guards literal IPs before fetch. For names, give the actual connector
// only approved answers, including when Node races multiple addresses.
export const publicLookup: LookupFunction = (host, options, done) => {
  lookup(host, { ...options, all: true }, (error, addresses) => {
    if (error) return done(error, []);
    const allowed = addresses.filter(({ address, family }) => {
      try {
        validateDownloadUrl(`https://${family === 6 ? `[${address}]` : address}/`);
        return true;
      } catch {
        return false;
      }
    });
    const first = allowed[0];
    if (!first) return done(new Error("No public OAuth address"), []);
    if (options.all) return done(null, allowed);
    done(null, first.address, first.family);
  });
};
let publicAgent: Agent | undefined;

export function oauthTransport(serverUrl: string, signal: AbortSignal, resource?: string) {
  const server = new URL(serverUrl);
  let authority: URL | undefined;
  let requiredIssuer: string | undefined;
  let rejected = false;
  let resourceChanged = false;
  const fetchFn: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const body = init?.body;
    if (body != null && typeof body !== "string" && !(body instanceof URLSearchParams)) throw new Error("Unexpected OAuth body");
    // The SDK rediscovers metadata and also accepts parent paths. Keep the exact resource used at consent.
    if (resource && body instanceof URLSearchParams && body.get("resource") !== resource) {
      resourceChanged = true;
      throw new Error("OAuth resource changed");
    }
    // Use undici directly: Next's patched fetch may reconstruct the request and
    // lose its dispatcher. Keep the SDK's manual discovery / error POST policy.
    // Loaded on first use to save memory.
    const undici = await import("undici");
    publicAgent ??= new undici.Agent({ connect: { lookup: publicLookup } });
    const response = await undici.fetch(url, {
      method: init?.method, headers: Array.from(new Headers(init?.headers)), body,
      signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
      redirect: init?.redirect,
      dispatcher: trustedOAuthTarget(url, server, authority) ? undefined : publicAgent,
    }).catch(() => {
      // The SDK treats a fetch TypeError as browser CORS and can silently
      // fall back to /register after a blocked AS metadata redirect.
      throw new Error("OAuth request failed");
    });
    // Undici declares node:stream/web's BYOB overload, but this is the same Web Stream in Node.
    const result = boundedMcpResponse(new Response(response.body as ReadableStream<Uint8Array> | null,
      { status: response.status, headers: Array.from(response.headers) }));
    if (init?.method === "POST") {
      rejected = [400, 401, 403].includes(result.status);
    } else if (authority && !resource && result.ok) {
      // Only a successful AS discovery, never PRM or a credential response.
      const metadata = await result.clone().json().catch(() => { throw new Error("Invalid OAuth metadata"); });
      if (metadata?.authorization_response_iss_parameter_supported === true) requiredIssuer = metadata.issuer;
    }
    return result;
  };
  return {
    fetchFn,
    validateAuthorizationServerURL(_server: string | URL, url: string | URL) { authority = new URL(url); },
    requiresIssuer: (issuer?: string) => !!requiredIssuer && requiredIssuer === issuer,
    get rejected() { return rejected; },
    get resourceChanged() { return resourceChanged; },
  };
}
