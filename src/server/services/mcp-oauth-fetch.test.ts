import type { LookupAddress, LookupAllOptions } from "node:dns";
import { createServer } from "node:net";

import { fetch as request } from "undici";
import { afterAll, afterEach, assert, beforeEach, expect, it, vi } from "vitest";

import { startMcpServer } from "@/test-utils/mcp-harness";
import { startOAuthServer } from "@/test-utils/mcp-oauth-harness";
import { beginOAuth, issueOAuthTokens } from "./mcp-oauth";
import { publicLookup, trustedOAuthTarget } from "./mcp-oauth-fetch";

// Keep the SDK and the actual HTTP/TLS connectors. Never ask a real resolver
// about the synthetic hosts or connect a socket to a real public service.
const lookup = vi.hoisted(() => vi.fn<(host: string, options: LookupAllOptions,
  done: (error: Error | null, addresses: LookupAddress[]) => void) => void>());
vi.mock("node:dns", () => ({ lookup }));
vi.mock("undici", async (original) => {
  const undici = await original<typeof import("undici")>();
  return { ...undici, fetch: vi.fn(undici.fetch) };
});
const remote = await startMcpServer();
const fields = { name: "Calendar", url: remote.url };
const start = () => beginOAuth(fields, "http://localhost:3000/api/mcp-servers/oauth/callback", "state");
let provider: Awaited<ReturnType<typeof startOAuthServer>>;
const connections = vi.fn();
const blocked = createServer((socket) => { connections(); socket.destroy(); });
await new Promise<void>((resolve) => blocked.listen(0, "127.0.0.1", resolve));
const address = blocked.address();
assert(address && typeof address !== "string");
const port = address.port;
const answer = (addresses: LookupAddress[]) => {
  lookup.mockImplementation((_host, options, done) => {
    assert(options.all);
    queueMicrotask(() => done(null, addresses));
  });
};

beforeEach(async () => {
  vi.clearAllMocks();
  answer([{ address: "127.0.0.1", family: 4 }]);
  remote.reset();
  provider = await startOAuthServer(remote);
});
afterEach(() => { vi.mocked(request).mockReset(); provider.close(); });
afterAll(() => { blocked.close(); remote.close(); });

it("exempts the configured origin and only the selected AS origin for the SDK's paired loopback hosts", () => {
  const server = new URL("http://mcp.lan:8090/mcp");
  const local = new URL("http://127.0.0.1:8081/mcp");
  const authority = new URL("https://AS.LOCALHOST.:8082/issuer");
  expect(trustedOAuthTarget(new URL("/resource", server), server)).toBe(true);
  expect(trustedOAuthTarget(new URL("https://mcp.lan:8090/"), server)).toBe(false);
  expect(trustedOAuthTarget(authority, server, authority)).toBe(false);
  expect(trustedOAuthTarget(authority, local)).toBe(false);
  expect(trustedOAuthTarget(new URL("/register", authority), local, authority)).toBe(true);
  expect(trustedOAuthTarget(new URL("https://as.localhost.:8083"), local, authority)).toBe(false);
  for (const [host, trusted] of [["[::1]", true], ["localhost", true], ["127.0.0.2", false], ["as.example", false]] as const) {
    const as = new URL(`http://${host}:8082`);
    expect(trustedOAuthTarget(as, local, as)).toBe(trusted);
  }
});

it("gives the connector only validated IPs, using Node's single and multi-address signatures", async () => {
  const blocked = ["127.0.0.1", "192.168.10.1", "100.64.10.1", "::1", "fd00::1", "::ffff:127.0.0.1", "64:ff9b::a00:1"];
  const allowed = [{ address: "2001:4860:4860::8888", family: 6 }, { address: "8.8.8.8", family: 4 }];
  answer([...blocked.map((address) => ({ address, family: address.includes(":") ? 6 : 4 })), ...allowed]);
  const resolve = (all: boolean) => new Promise<unknown[]>((done) => {
    publicLookup("as.example", { all }, (...args) => done(args));
  });
  expect(await resolve(true)).toEqual([null, allowed]);
  expect(await resolve(false)).toEqual([null, allowed[0]?.address, 6]);
  expect(lookup).toHaveBeenCalledTimes(2);
});

it("lets the SDK reject non-trusted private literals and cross-origin PRM before target fetch", async () => {
  provider.authority = `http://127.0.0.2:${port}`;
  await expect(start()).rejects.toMatchObject({ messageKey: "mcp.oauthDiscovery" });
  expect(vi.mocked(request).mock.calls.map(([url]) => String(url))).toEqual([new URL("/resource", remote.url).href]);
  remote.oauth!.challenge = `Bearer resource_metadata="${provider.issuer}/resource"`;
  await expect(start()).rejects.toMatchObject({ messageKey: "mcp.oauthDiscovery" });
  expect(request).toHaveBeenCalledTimes(1);
  expect(lookup).not.toHaveBeenCalled();
});

it.each(["http", "https"])("blocks %s DNS-to-loopback at discovery, redirect, registration, code and refresh, with zero TCP connections", async (scheme) => {
  const host = `${scheme}://as.example:${port}`;
  provider.authority = host;
  await expect(start()).rejects.toThrow();
  expect(lookup).toHaveBeenCalled();
  provider.authority = provider.issuer;
  const rejected = async (operation: Promise<unknown>) => {
    lookup.mockClear();
    await expect(operation).rejects.toThrow();
    expect(lookup).toHaveBeenCalledWith("as.example", expect.objectContaining({ all: true }), expect.any(Function));
    expect(connections).not.toHaveBeenCalled();
  };
  provider.metadataRedirect = `${host}/metadata`;
  await rejected(start());
  expect(provider.registrations).toHaveLength(0);
  provider.metadataRedirect = "";
  provider.metadata.registration_endpoint = `${host}/register`;
  await rejected(start());
  provider.metadata.registration_endpoint = `${provider.issuer}/register`;
  provider.metadata.token_endpoint = `${host}/token`;
  const flow = await start();
  const code = provider.consent(flow.authorizationUrl).get("code")!;
  await rejected(issueOAuthTokens(remote.url, { ...flow.authorization, code, issuer: provider.issuer }));
  await rejected(issueOAuthTokens(remote.url, { registration: flow.authorization.registration,
    tokens: { token_type: "Bearer", refresh_token: "PRIVATE-refresh", access_token: "PRIVATE-access" } }));
  expect(provider.exchanges).toHaveLength(0);
  expect(provider.refreshes).toHaveLength(0);
});

it("routes every cross-origin hop through the guarded dispatcher with the actual SDK (simulated public AS)", async () => {
  // Substitute only the wire destination after observing the undici options.
  const actual = await vi.importActual<typeof import("undici")>("undici");
  const issuer = "https://public-as.example";
  const wire: string[] = [];
  vi.mocked(request).mockImplementation((input, init) => {
    const url = new URL(String(input));
    if (url.origin === new URL(remote.url).origin) {
      expect(init?.dispatcher).toBeUndefined();
      return actual.fetch(input, init);
    }
    expect(url.origin).toBe(issuer);
    expect(init?.dispatcher).toBeInstanceOf(actual.Agent);
    expect(init?.redirect).toBe(init?.method === "POST" ? "error" : "manual");
    wire.push(url.pathname);
    return actual.fetch(new URL(url.pathname, provider.issuer), { ...init, dispatcher: undefined });
  });
  provider.authority = issuer;
  Object.assign(provider.metadata, { issuer, authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`, registration_endpoint: `${issuer}/register` });
  provider.metadataRedirect = `${issuer}/metadata`;
  const { authorizationUrl, authorization } = await start();
  expect(authorization.requiresIssuer).toBe(true);
  const code = provider.consent(authorizationUrl).get("code")!;
  const tokens = await issueOAuthTokens(remote.url, { ...authorization, issuer, code });
  await issueOAuthTokens(remote.url, tokens);
  const metadata = ["/.well-known/oauth-authorization-server", "/metadata"];
  expect(wire).toEqual([...metadata, "/register", ...metadata, "/token", ...metadata, "/token"]);
  expect(provider.registrations).toHaveLength(1);
  expect(provider.exchanges).toHaveLength(1);
  expect(provider.refreshes).toHaveLength(1);
});
