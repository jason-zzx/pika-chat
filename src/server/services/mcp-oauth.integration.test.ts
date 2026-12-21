import { afterAll, afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import { GET as callback } from "@/app/api/mcp-servers/oauth/callback/route";
import { POST as finish } from "@/app/api/mcp-servers/oauth/finish/route";
import { POST as start } from "@/app/api/mcp-servers/oauth/start/route";
import { POST as test } from "@/app/api/mcp-servers/test/route";
import { mcpOAuthStartResultSchema, mcpServerSchema, type McpOAuthStart, type McpServer } from "@/lib/schemas/mcp";
import { connectMcp } from "@/server/ai/mcp-client";
import { authPost, cookiesFrom, jsonRequest, otherAdminCredentials, userCredentials } from "@/server/auth/auth-test-helpers";
import { getDb } from "@/server/db/client";
import { mcpServers } from "@/server/db/schema";
import { getEnv } from "@/server/env";
import { logger } from "@/server/logger";
import { resetState, seedChat, waitFor } from "@/test-utils/generation-harness";
import { mcpTool, startMcpServer } from "@/test-utils/mcp-harness";
import { startOAuthServer } from "@/test-utils/mcp-oauth-harness";
import nextConfig from "../../../next.config";
import { createAssistant } from "./assistant.service";
import { finishMcpOAuth, mcpOAuthRedirectUri, receiveMcpOAuth, startMcpOAuth } from "./mcp-oauth.service";
import { deleteMcpServer, enabledMcpGrants, listMcpGrants, listMcpServers, mcpConnection,
  saveMcpServer, setMcpGrants, testMcpServer } from "./mcp.service";

// Only Next's request-local translator is unavailable in route tests.
vi.mock("next-intl/server", () => ({ getTranslations: () => (key: string) => key }));
const remote = await startMcpServer();
const fields = { name: "Calendar", url: remote.url };
const { actor, otherActor, assistantId } = await seedChat("http://127.0.0.1:9");
const login = async (body: typeof userCredentials) => cookiesFrom(await authPost(jsonRequest("/api/auth/sign-in/email", { body })));
const [cookie, other] = await Promise.all([login(userCredentials), login(otherAdminCredentials)]);
const request = (body: unknown, session = cookie) => jsonRequest("/api/mcp-servers/oauth", { body, cookie: session });
const visit = (params: URLSearchParams) => callback(new Request(`${mcpOAuthRedirectUri()}?${params}`));
const edit = ({ id, revision }: McpServer) => ({ id, revision });
const db = getDb();
const site = getEnv().APP_URL;
let provider: Awaited<ReturnType<typeof startOAuthServer>>;
const stored = () => db.select().from(mcpServers).get();
const use = async (id: string, signal?: AbortSignal) => (await connectMcp(mcpConnection(id, actor), signal)).close();

beforeEach(async () => {
  getEnv().APP_URL = "http://127.0.0.1:31337";
  remote.reset();
  remote.pages = [[mcpTool("read", true), mcpTool("write")], [mcpTool("old", true), mcpTool("off")]];
  provider = await startOAuthServer(remote);
});
afterEach(() => {
  vi.restoreAllMocks();
  getEnv().APP_URL = site;
  provider.close();
  for (const server of listMcpServers(actor)) deleteMcpServer(server.id, actor);
});
afterAll(async () => { remote.close(); await resetState(); });

async function begin(input: Partial<McpOAuthStart> = {}) {
  const result = await startMcpOAuth({ ...fields, ...input }, actor);
  assert("authorizationUrl" in result);
  return provider.consent(result.authorizationUrl);
}
function accept(query: URLSearchParams) {
  const destination = receiveMcpOAuth(query);
  assert(destination && destination.startsWith("/settings/extensions?tab=mcp#ticket="));
  return destination.slice("/settings/extensions?tab=mcp#ticket=".length);
}
async function authorize(input?: Partial<McpOAuthStart>) {
  return finishMcpOAuth(accept(await begin(input)), actor);
}

it("excludes the callback query from Next's dev request logs without suppressing ordinary requests", () => {
  const incoming = nextConfig.logging && nextConfig.logging.incomingRequests;
  assert(incoming && typeof incoming !== "boolean");
  const ignored = (path: string) => incoming.ignore?.some((pattern) => pattern.test(path));
  const { pathname } = new URL(mcpOAuthRedirectUri());
  expect(ignored(`${pathname}?code=PRIVATE-code&state=PRIVATE-state`)).toBe(true);
  expect(ignored("/api/mcp-servers")).toBe(false);
});

it("uses the challenge, PKCE and one owner-only ticket across new sessions, without saving on test/start/callback", async () => {
  const log = vi.spyOn(logger, "error");
  const warn = vi.spyOn(logger, "warn");
  expect((await start(request(fields, ""))).status).toBe(401);
  for (const invalid of [{ id: "x" }, { revision: 1 }, { auth: null }, { client: { clientId: "private", clientSecret: "PRIVATE-secret" } },
    { client: { clientId: "private", issuer: "not a URL" } }, { returnMode: { kind: "desktop", port: 80 } },
    { returnMode: { kind: "android", uri: "http://localhost" } }]) {
    expect((await start(request({ ...fields, ...invalid }))).status).toBe(400);
  }
  expect(remote.requests).toEqual([]);
  const challenge = await test(request(fields));
  expect(challenge.status).toBe(422);
  expect(await challenge.json()).toMatchObject({ error: { code: "MCP_OAUTH_CHALLENGE" } });
  expect(provider.requests).toEqual([]);
  const started = await start(request(fields));
  expect(started.headers.get("Cache-Control")).toBe("private, no-store");
  const result = mcpOAuthStartResultSchema.parse(await started.json());
  assert("authorizationUrl" in result);
  expect(result.requestId).toBeUndefined();
  expect(result.authorizationUrl).not.toContain("PRIVATE-");
  const params = new URL(result.authorizationUrl).searchParams;
  expect(Object.fromEntries(params)).toMatchObject({ client_id: "dynamic-1", resource: remote.url, scope: "read write",
    redirect_uri: "http://127.0.0.1:31337/api/mcp-servers/oauth/callback", code_challenge_method: "S256" });
  expect(provider.registrations).toMatchObject([{ redirect_uris: [mcpOAuthRedirectUri()], scope: "read write" }]);
  expect(provider.requests.map((r) => r.path)).toEqual(["/resource", "/.well-known/oauth-authorization-server", "/register"]);
  const query = provider.consent(result.authorizationUrl);
  const handoff = await visit(query);
  expect(handoff.status).toBe(303);
  expect(handoff.headers.get("referrer-policy")).toBe("no-referrer");
  expect(handoff.headers.get("cache-control")).toBe("private, no-store");
  const location = handoff.headers.get("location");
  expect(location).toMatch(/^\/settings\/extensions\?tab=mcp#ticket=[A-Za-z0-9_-]{43}$/);
  const ticket = location!.slice("/settings/extensions?tab=mcp#ticket=".length);
  expect((await visit(query)).status).toBe(400);
  expect((await finish(request({ ticket }, ""))).status).toBe(401);
  expect((await finish(request({ ticket, state: query.get("state") }))).status).toBe(400);
  expect((await finish(request({ ticket }, other))).status).toBe(400);
  expect(provider.exchanges).toHaveLength(0);
  expect(stored()).toBeUndefined();
  const fresh = await login(userCredentials);
  const completed = await Promise.all([finish(request({ ticket }, fresh)), finish(request({ ticket }, fresh))]);
  expect(completed.map((response) => response.status).sort()).toEqual([200, 400]);
  const success = completed.find((response) => response.ok)!;
  expect(success.headers.get("cache-control")).toBe("private, no-store");
  const body = await success.json();
  const server = mcpServerSchema.parse(body);
  expect(server).toMatchObject({ ...fields, configured: true, oauthStatus: "connected" });
  expect(server.tools.map((tool) => tool.name)).toEqual(["read", "write", "old", "off"]);
  expect(listMcpGrants(assistantId, actor)).toMatchObject([{ names: [] }]);
  expect(listMcpServers(otherActor)).toEqual([]);
  expect((await start(request({ ...fields, ...edit(server) }, other))).status).toBe(404);
  expect((await start(request({ ...fields, ...edit(server), revision: 0 }))).status).toBe(409);
  expect(stored()).toMatchObject({ encryptedHeaders: null, encryptedOAuth: expect.stringMatching(/^v1\./) });
  expect(provider.exchanges).toHaveLength(1);
  expect(provider.requests.every(({ headers }) => !headers.cookie && !headers.authorization)).toBe(true);
  const verifier = provider.exchanges[0]?.get("code_verifier");
  assert(verifier);
  expect(result.authorizationUrl).not.toContain(verifier);
  const outputs = JSON.stringify([body, listMcpServers(actor), listMcpGrants(assistantId, actor), stored(), log.mock.calls, warn.mock.calls]);
  expect(outputs).not.toMatch(/PRIVATE-|dynamic-1|code_verifier/);
  for (const value of [verifier, ticket, params.get("state"), params.get("code_challenge")]) {
    expect(outputs).not.toContain(value);
  }
});

it("also recognizes a protected tools/list challenge after an anonymous handshake", async () => {
  remote.oauth!.challengeOnList = true;
  await expect(testMcpServer(fields, actor)).rejects.toMatchObject({ code: "MCP_OAUTH_CHALLENGE" });
  expect(stored()).toBeUndefined();
  const server = await authorize();
  expect(server.tools).toHaveLength(4);
  expect(provider.registrations).toMatchObject([{ scope: "read write" }]);
});

it("requires the exact AS issuer on success and denial, rejects forged callbacks, never uses the PRM capability bit", async () => {
  provider.metadataRedirect = `${provider.issuer}/metadata`;
  const query = await begin();
  for (const denied of [false, true]) {
    const reply = new URLSearchParams(query);
    if (denied) { reply.delete("code"); reply.set("error", "access_denied"); }
    reply.delete("iss");
    expect(receiveMcpOAuth(reply)).toBeUndefined();
    reply.set("iss", `${provider.issuer}/`);
    expect(receiveMcpOAuth(reply)).toBeUndefined();
    reply.append("iss", provider.issuer);
    expect(receiveMcpOAuth(reply)).toBeUndefined();
  }
  const forged = new URLSearchParams(query);
  forged.append("error", "access_denied");
  expect(receiveMcpOAuth(forged)).toBeUndefined();
  forged.delete("code");
  forged.set("error_description", "PRIVATE-remote-error");
  const expired = accept(forged);
  await expect(finishMcpOAuth(expired, actor)).rejects.toMatchObject({ messageKey: "mcp.oauthCallbackError", params: { code: "access_denied" } });
  await expect(finishMcpOAuth(expired, actor)).rejects.toMatchObject({ messageKey: "mcp.oauthExpired" });
  expect(provider.exchanges).toEqual([]);
  provider.metadata.authorization_response_iss_parameter_supported = undefined;
  const noIssuer = await begin();
  noIssuer.delete("iss");
  expect((await finishMcpOAuth(accept(noIssuer), actor)).oauthStatus).toBe("connected");
  expect(provider.requests.filter(({ path }) => path === "/metadata")).toHaveLength(3);
});

it("returns only opaque identifiers to the desktop listener and Android fallback, and bounds ticket and state lifetimes", async () => {
  for (const returnMode of [{ kind: "desktop", port: 44444 }, { kind: "android" }] as const) {
    const started = await startMcpOAuth({ ...fields, returnMode }, actor);
    assert("authorizationUrl" in started && started.requestId);
    const reply = await visit(provider.consent(started.authorizationUrl));
    const value = returnMode.kind === "desktop" ? reply.headers.get("location")! : (await reply.text()).replace("&amp;", "&");
    const base = returnMode.kind === "desktop" ? "http://127.0.0.1:44444/mcp" : "io.github.jasonzzx.pikachat://mcp";
    expect(value).toContain(`${base}/oauth/return?ticket=`);
    expect(value).toContain(`&requestId=${started.requestId}`);
    expect(value).not.toMatch(/PRIVATE-|state=|code=/);
    expect(reply.headers.get("referrer-policy")).toBe("no-referrer");
    const ticket = /ticket=([A-Za-z0-9_-]{43})/.exec(value)?.[1];
    assert(ticket);
    await expect(finishMcpOAuth(ticket, otherActor)).rejects.toMatchObject({ messageKey: "mcp.oauthExpired" });
    await finishMcpOAuth(ticket, actor);
  }
  const original = Date.now();
  const early = await begin();
  const late = await begin();
  const expired = await begin();
  const now = vi.spyOn(Date, "now").mockReturnValue(original + 5 * 60_000);
  const earlyTicket = accept(early);
  now.mockReturnValue(original + 9 * 60_000);
  await expect(finishMcpOAuth(earlyTicket, actor)).rejects.toMatchObject({ messageKey: "mcp.oauthExpired" });
  const lateTicket = accept(late);
  now.mockReturnValue(original + 10 * 60_000 + 5000);
  await expect(finishMcpOAuth(lateTicket, actor)).rejects.toMatchObject({ messageKey: "mcp.oauthExpired" });
  expect(receiveMcpOAuth(expired)).toBeUndefined();
  expect(provider.exchanges).toHaveLength(2);
});

it("registers on every DCR start, even after an AS change, retaining only valid same-URL grant IDs", async () => {
  const first = await authorize();
  const second = await createAssistant({ name: "Other", icon: "Y" }, actor);
  const grant = (assistant: string, names: string[]) => setMcpGrants(assistant,
    { serverId: first.id, names, revision: first.revision }, actor);
  grant(assistantId, ["read", "write", "old"]);
  grant(second.id, ["read", "off"]);
  const old = enabledMcpGrants(db, assistantId, actor);
  const retained = enabledMcpGrants(db, second.id, actor);
  const query = await begin({ ...edit(first), returnMode: { kind: "desktop", port: 54321 } });
  grant(second.id, ["read"]);
  const destination = receiveMcpOAuth(query)!;
  const again = await finishMcpOAuth(new URL(destination).searchParams.get("ticket")!, actor);
  expect(enabledMcpGrants(db, assistantId, actor)).toEqual(old);
  expect(provider.registrations).toHaveLength(2);
  expect(provider.exchanges.map((params) => params.get("client_id"))).toEqual(["dynamic-1", "dynamic-2"]);
  const previous = stored();
  getEnv().APP_URL = "http://127.0.0.1:31338";
  const denied = await begin(edit(again));
  denied.delete("code"); denied.set("error", "PRIVATE-unknown");
  await expect(finishMcpOAuth(accept(denied), actor)).rejects.toMatchObject({ messageKey: "mcp.oauthAuthorization", params: undefined });
  expect(stored()).toEqual(previous);
  expect(enabledMcpGrants(db, assistantId, actor)).toEqual(old);
  remote.pages = [[mcpTool("read"), mcpTool("write"), mcpTool("off"), mcpTool("new")]];
  const moved = await authorize(edit(again));
  expect(provider.registrations).toHaveLength(4);
  expect(provider.registrations.at(-1)?.redirect_uris).toEqual([mcpOAuthRedirectUri()]);
  expect(provider.exchanges.at(-1)?.get("client_id")).toBe("dynamic-4");
  expect(provider.exchanges.at(-1)?.get("redirect_uri")).toBe(mcpOAuthRedirectUri());
  expect(listMcpGrants(assistantId, actor)[0]?.names).toEqual(["write"]);
  const remaining = enabledMcpGrants(db, assistantId, actor);
  expect(old).toContain(remaining[0]);
  expect(listMcpGrants(second.id, actor)[0]?.names).toEqual([]);
  provider.close();
  provider = await startOAuthServer(remote, true);
  const rebound = await authorize(edit(moved));
  expect(provider.registrations).toHaveLength(1);
  expect(provider.exchanges[0]?.get("client_id")).toBe("dynamic-1");
  expect(enabledMcpGrants(db, assistantId, actor)).toEqual(remaining);
  setMcpGrants(second.id, { serverId: rebound.id, names: ["read"], revision: rebound.revision }, actor);
  expect(retained).not.toContain(enabledMcpGrants(db, second.id, actor)[0]);
  const otherRemote = await startMcpServer();
  try {
    otherRemote.pages = remote.pages;
    const changed = await saveMcpServer({ id: rebound.id, fields: { ...fields, url: otherRemote.url } }, actor);
    expect(changed.configured).toBe(false);
    expect(stored()).toMatchObject({ encryptedHeaders: null, encryptedOAuth: null, oauthStatus: null });
    expect(otherRemote.requests.every(({ headers }) => !headers.authorization)).toBe(true);
    for (const key of [assistantId, second.id]) expect(enabledMcpGrants(db, key, actor)).toEqual([]);
  } finally { otherRemote.close(); }
});

it("uses pre-registered clients without DCR, protects confidential issuers and asks before using a new canonical redirect URI", async () => {
  provider.close();
  provider = await startOAuthServer(remote, true);
  provider.metadata.registration_endpoint = undefined;
  await expect(begin()).rejects.toMatchObject({ messageKey: "mcp.oauthClientRequired" });
  const client = { clientId: "private", clientSecret: "PRIVATE-secret", issuer: provider.issuer };
  await expect(begin({ client: { ...client, issuer: `${provider.issuer}/` } })).rejects.toMatchObject({ messageKey: "mcp.oauthAuthorization" });
  expect(provider.exchanges).toEqual([]);
  const publicServer = await authorize({ client: { clientId: "public" } });
  provider.metadata.issuer = `${provider.issuer}/`;
  await expect(begin(edit(publicServer))).rejects.toMatchObject({ messageKey: "mcp.oauthAuthorization" });
  provider.metadata.issuer = provider.issuer;
  const started = await start(request({ ...fields, ...edit(publicServer), client }));
  const result = mcpOAuthStartResultSchema.parse(await started.json());
  assert("authorizationUrl" in result);
  expect(result.authorizationUrl).not.toContain(client.clientSecret);
  const first = await finishMcpOAuth(accept(provider.consent(result.authorizationUrl)), actor);
  getEnv().APP_URL = "https://pika.example.test";
  const redirectUri = "https://pika.example.test/api/mcp-servers/oauth/callback";
  const input = { ...fields, ...edit(first) };
  const count = provider.requests.length;
  for (const confirmedRedirectUri of [undefined, "https://unrelated.example.test/callback"]) {
    expect(await startMcpOAuth({ ...input, confirmedRedirectUri }, actor)).toEqual({ redirectUri });
  }
  expect(provider.requests).toHaveLength(count);
  const updated = await authorize({ ...input, confirmedRedirectUri: redirectUri });
  await authorize(edit(updated));
  expect(provider.registrations).toEqual([]);
  expect(provider.exchanges.map((params) => params.get("client_secret"))).toEqual([null, "PRIVATE-secret", "PRIVATE-secret", "PRIVATE-secret"]);
  expect(provider.exchanges.at(-1)?.get("redirect_uri")).toBe(redirectUri);
  expect(JSON.stringify([stored(), updated])).not.toMatch(/PRIVATE-|clientSecret/);
});

it("rejects registration, resource, exchange and catalog failures without overwriting the connection or following redirects", async () => {
  provider.expiresIn = 1;
  const first = await authorize();
  const previous = stored();
  provider.requests.length = 0;
  const log = vi.spyOn(logger, "warn");
  provider.registrationStatus = 403;
  await expect(begin(edit(first))).rejects.toMatchObject({ messageKey: "mcp.oauthRegistration" });
  provider.registrationStatus = 0;
  provider.registrationRedirect = `${provider.issuer}/PRIVATE-redirect`;
  await expect(begin(edit(first))).rejects.toMatchObject({ messageKey: "mcp.oauthRegistration" });
  provider.registrationRedirect = "";
  const query = await begin(edit(first));
  provider.metadata.token_endpoint += "/changed";
  await expect(finishMcpOAuth(accept(query), actor)).rejects.toMatchObject({ messageKey: "mcp.oauthExchange" });
  provider.metadata.token_endpoint = `${provider.issuer}/token`;
  const ticket = accept(await begin(edit(first)));
  provider.resource = new URL("/", remote.url).href;
  await expect(finishMcpOAuth(ticket, actor)).rejects.toMatchObject({ messageKey: "mcp.oauthExchange" });
  expect(stored()).toEqual(previous);
  await expect(use(first.id)).rejects.toMatchObject({ code: "MCP_REAUTHORIZE", status: 422 });
  const expired = stored();
  expect(expired).toEqual({ ...previous, oauthStatus: "reauthorize" });
  expect(provider.requests.map(({ path }) => path)).not.toContain("/token");
  provider.resource = remote.url;
  provider.tokenRedirect = `${provider.issuer}/PRIVATE-redirect`;
  await expect(authorize(edit(first))).rejects.toMatchObject({ messageKey: "mcp.oauthExchange" });
  provider.tokenRedirect = "";
  provider.exchangeError = true;
  await expect(authorize(edit(first))).rejects.toMatchObject({ messageKey: "mcp.oauthExchange" });
  provider.exchangeError = false;
  remote.failPage = 1;
  await expect(authorize(edit(first))).rejects.toMatchObject({ messageKey: "mcp.oauthTools" });
  expect(provider.requests.map((r) => r.path)).not.toContain("/PRIVATE-redirect");
  expect(stored()).toEqual(expired);
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/PRIVATE-|127\.0\.0\.1/);
});

it("checks the original owner/revision before exchange and after network I/O; no stale finish can recreate a server", async () => {
  const first = await authorize();
  const stale = accept(await begin(edit(first)));
  const second = await saveMcpServer({ id: first.id }, actor);
  await expect(finishMcpOAuth(stale, actor)).rejects.toMatchObject({ messageKey: "mcp.stale" });
  expect(provider.exchanges).toHaveLength(1);
  const ticket = accept(await begin(edit(second)));
  provider.onExchange = () => { deleteMcpServer(second.id, actor); };
  await expect(finishMcpOAuth(ticket, actor)).rejects.toMatchObject({ messageKey: "mcp.notFound" });
  expect(listMcpServers(actor)).toEqual([]);
});

it("coalesces lazy renewals, preserves rotated and omitted refresh tokens, and never advances the catalog revision on use", async () => {
  provider.expiresIn = 1;
  const server = await authorize();
  expect(provider.refreshes).toEqual([]);
  const controller = new AbortController();
  const hold = Promise.withResolvers<void>();
  provider.onRefresh = () => hold.promise;
  const cancelled = use(server.id, controller.signal);
  const second = use(server.id);
  const preview = testMcpServer({ ...fields, id: server.id }, actor);
  await waitFor(() => provider.refreshes.length);
  controller.abort();
  await expect(cancelled).rejects.toThrow();
  hold.resolve();
  await Promise.all([second, preview]);
  expect(provider.refreshes).toHaveLength(1);
  expect(listMcpServers(actor)).toEqual([server]);
  provider.rotate = false;
  await use(server.id);
  provider.expiresIn = undefined;
  await saveMcpServer({ id: server.id }, actor);
  await use(server.id);
  expect(provider.refreshes.map((params) => params.get("refresh_token"))).toEqual(["PRIVATE-refresh-1", "PRIVATE-refresh-2", "PRIVATE-refresh-2"]);
  expect(remote.requests.at(-1)?.headers.authorization).toBe("Bearer PRIVATE-access-4");
  expect(provider.registrations).toHaveLength(1);
});

it("distinguishes transient token errors from revocation and never opens a background authorization or registration", async () => {
  provider.expiresIn = 1;
  const server = await authorize();
  const original = stored();
  for (const [status, error] of [[429, "invalid_grant"], [503, "invalid_client"], [400, "server_error"]] as const) {
    provider.refreshError = error; provider.refreshStatus = status;
    await expect(use(server.id)).rejects.toMatchObject({ messageKey: "mcp.oauthRefresh" });
    expect(stored()).toEqual(original);
  }
  provider.refreshError = "invalid_grant";
  await expect(use(server.id)).rejects.toMatchObject({ code: "MCP_REAUTHORIZE", status: 422 });
  const expired = await test(request({ ...fields, id: server.id }));
  expect(expired.status).toBe(422);
  expect(await expired.json()).toMatchObject({ error: { code: "MCP_REAUTHORIZE" } });
  expect(listMcpServers(actor)).toEqual([{ ...server, oauthStatus: "reauthorize" }]);
  expect(provider.registrations).toHaveLength(1);
  expect(provider.refreshes).toHaveLength(4);
  expect(provider.requests.filter(({ path }) => path === "/resource")).toHaveLength(6);
  provider.refreshError = ""; provider.expiresIn = 0; provider.allowRefresh = false;
  const again = await authorize(edit(server));
  await expect(use(again.id)).rejects.toMatchObject({ code: "MCP_REAUTHORIZE", status: 422 });
  expect(provider.registrations).toHaveLength(2);
  expect(provider.refreshes).toHaveLength(4);
});

it.each([true, false])("recovers one handshake 401 and never loops on a second rejection (modern: %s)", async (modern) => {
  remote.modern = modern;
  const server = await authorize();
  remote.requests.length = 0;
  provider.accepted.clear();
  await use(server.id);
  expect(provider.refreshes).toHaveLength(1);
  provider.rejectAll = true;
  await expect(use(server.id)).rejects.toMatchObject({ code: "MCP_REAUTHORIZE", status: 422 });
  expect(provider.refreshes).toHaveLength(2);
  expect(remote.requests.filter(({ method }) => method === (modern ? "server/discover" : "initialize"))).toHaveLength(4);
  if (modern) expect(remote.requests.some(({ method }) => method === "initialize")).toBe(false);
  expect(remote.calls).toEqual([]);
});

it.each(["success", "invalid_grant", "deleted"])("does not publish late renewal (%s) over a new login or delete", async (result) => {
  provider.expiresIn = 1;
  const first = await authorize();
  const hold = Promise.withResolvers<void>();
  provider.onRefresh = () => hold.promise;
  const pending = use(first.id);
  await waitFor(() => provider.refreshes.length);
  provider.expiresIn = undefined;
  if (result === "deleted") deleteMcpServer(first.id, actor);
  else await authorize(edit(first));
  const current = stored();
  if (result === "invalid_grant") provider.refreshError = result;
  hold.resolve();
  if (result === "deleted") await expect(pending).rejects.toMatchObject({ messageKey: "mcp.notFound" });
  else await pending;
  expect(stored()).toEqual(current);
});
