import { createHash } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type RequestListener } from "node:http";

import type { startMcpServer } from "./mcp-harness";

/** An in-process authorization server. Reject code/PKCE, resource, client,
 * callback and refresh-token mismatches rather than handing out canned tokens. */
export async function startOAuthServer(remote: Awaited<ReturnType<typeof startMcpServer>>, sameOrigin = false) {
  const codes = new Map<string, URLSearchParams>();
  const clients = new Map<string, string>();
  const refreshTokens = new Map<string, string>();
  const accepted = new Set<string>();
  const handle: RequestListener = async (request, response) => {
    const path = request.url;
    fixture.requests.push({ path, headers: request.headers });
    const json = (body: object, status = 200) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    const error = (kind: string, status = 400) => json({ error: kind, error_description: "PRIVATE-remote-error" }, status);
    if (path === "/resource") return json({
      resource: fixture.resource, authorization_servers: [fixture.authority], scopes_supported: ["unsolicited"],
      authorization_response_iss_parameter_supported: true,
    });
    if (path === "/.well-known/oauth-authorization-server") {
      if (fixture.metadataRedirect) return response.writeHead(302, { location: fixture.metadataRedirect }).end();
      return json(fixture.metadata);
    }
    if (path === "/metadata") return json(fixture.metadata);
    let body = "";
    for await (const chunk of request) body += chunk;
    if (path === "/register") {
      const metadata = JSON.parse(body);
      fixture.registrations.push(metadata);
      if (fixture.registrationStatus) return error("invalid_client", fixture.registrationStatus);
      if (fixture.registrationRedirect) return response.writeHead(307, { location: fixture.registrationRedirect }).end();
      const id = `dynamic-${fixture.registrations.length}`;
      clients.set(id, metadata.redirect_uris[0]);
      return json({ ...metadata, client_id: id }, 201);
    }
    if (path !== "/token") return error("invalid_request", 404);
    const params = new URLSearchParams(body);
    const client = params.get("client_id");
    if (!client || (!clients.has(client) && client !== "public" && client !== "private") ||
      (client === "private" && params.get("client_secret") !== "PRIVATE-secret")) return error("invalid_client");
    if (params.get("resource") !== remote.url) return error("invalid_target");
    if (params.get("grant_type") === "authorization_code") {
      fixture.exchanges.push(params);
      const code = params.get("code")!;
      const consent = codes.get(code);
      codes.delete(code);
      const callback = params.get("redirect_uri");
      if (!consent || consent.get("client_id") !== client || callback !== consent.get("redirect_uri") ||
        (clients.has(client) && clients.get(client) !== callback) || consent.get("resource") !== remote.url ||
        consent.get("code_challenge_method") !== "S256" || consent.get("code_challenge") !==
          createHash("sha256").update(params.get("code_verifier") ?? "").digest("base64url")) return error("invalid_grant");
      if (fixture.exchangeError) return error("invalid_grant");
      await fixture.onExchange();
    } else {
      fixture.refreshes.push(params);
      const token = params.get("refresh_token")!;
      if (params.get("grant_type") !== "refresh_token" || refreshTokens.get(token) !== client) return error("invalid_grant");
      await fixture.onRefresh();
      if (fixture.refreshError) return error(fixture.refreshError, fixture.refreshStatus);
      if (fixture.rotate) refreshTokens.delete(token);
    }
    if (fixture.tokenRedirect) return response.writeHead(307, { location: fixture.tokenRedirect }).end();
    const n = fixture.exchanges.length + fixture.refreshes.length;
    const access = `PRIVATE-access-${n}`;
    const refresh = `PRIVATE-refresh-${n}`;
    accepted.add(`Bearer ${access}`);
    const issueRefresh = fixture.allowRefresh && (fixture.rotate || params.has("code"));
    if (issueRefresh) refreshTokens.set(refresh, client);
    return json({ token_type: "Bearer", access_token: access, expires_in: fixture.expiresIn,
      ...(issueRefresh && { refresh_token: refresh }) });
  };
  const server = createServer(handle);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  const origin = new URL(remote.url).origin;
  const issuer = sameOrigin ? origin : `http://127.0.0.1:${address.port}`;
  const fixture = {
    requests: [] as { path: string | undefined; headers: IncomingHttpHeaders }[],
    registrations: [] as { redirect_uris: string[]; scope: string }[], exchanges: [] as URLSearchParams[], refreshes: [] as URLSearchParams[],
    resource: remote.url, authority: issuer, issuer, accepted,
    metadata: {
      issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`,
      registration_endpoint: `${issuer}/register` as string | undefined,
      code_challenge_methods_supported: ["S256"], response_types_supported: ["code"],
      authorization_response_iss_parameter_supported: true as boolean | undefined,
    },
    metadataRedirect: "", registrationRedirect: "", tokenRedirect: "", registrationStatus: 0, exchangeError: false,
    expiresIn: undefined as number | undefined, rotate: true, allowRefresh: true, rejectAll: false,
    refreshError: "", refreshStatus: 400,
    onRefresh: (): void | Promise<void> => {}, onExchange: (): void | Promise<void> => {},
    consent(authorizationUrl: string) {
      const params = new URL(authorizationUrl).searchParams;
      const code = `PRIVATE-code-${crypto.randomUUID()}`;
      codes.set(code, params);
      return new URLSearchParams({ state: params.get("state")!, code, iss: issuer });
    },
    close() { server.close(); },
  };
  remote.oauth = { handle, challenge: `Bearer resource_metadata="${origin}/resource", scope="read write"`,
    accepts: (authorization) => !!authorization && !fixture.rejectAll && accepted.has(authorization) };
  return fixture;
}
