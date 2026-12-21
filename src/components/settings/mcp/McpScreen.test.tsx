import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { StrictMode, useEffect } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { AccountUserIdContext } from "@/hooks/use-account-user";
import type { McpServer } from "@/lib/schemas/mcp";
import { renderWithIntl, wrapWithIntl } from "@/test-utils/render-with-intl";
import McpScreen from "./McpScreen";

const server: McpServer = {
  id: "github", name: "GitHub", url: "https://example.test/mcp", configured: true, revision: 1,
  tools: [{ name: "read", readOnly: true, excludedFormats: [] }, { name: "write", readOnly: false, excludedFormats: [] },
    { name: "list", excludedFormats: ["google"] }],
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const redirectUri = "https://pika.test/api/mcp-servers/oauth/callback";

function renderScreen(locale: "en" | "zh-CN" = "zh-CN") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (account: string) => (
    <QueryClientProvider client={client}>
      <AccountUserIdContext.Provider value={account}><McpScreen key={account} redirectUri={redirectUri} /></AccountUserIdContext.Provider>
    </QueryClientProvider>
  );
  const view = renderWithIntl(ui("member"), { locale });
  return (account: string) => view.rerender(wrapWithIntl(ui(account), { locale }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete window.pikaNative;
  window.history.replaceState(null, "", "/");
});

it.each([3, 35])("lists servers first, shows read-only tool details with annotations and filter for %i tools, and scopes cache by account", async (count) => {
  const tools = count === 3 ? server.tools : Array.from({ length: count }, (_, n) => ({
    name: `item_${n}`,
    description: n === 12 ? "Special searchable tool" : undefined,
    excludedFormats: [],
  }));
  let other = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    expect(url).toBe("/api/mcp-servers");
    return Response.json(other ? [] : [{ ...server, tools }]);
  }));
  const switchTo = renderScreen();
  const row = await screen.findByRole("button", { name: /GitHub/ });
  expect(row).toHaveTextContent(`${count} 个工具`);
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByRole("combobox")).toBeNull();
  fireEvent.click(row);
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText(`已发现的工具（${count}）`)).toBeInTheDocument();
  expect(dialog.queryByRole("checkbox")).toBeNull();
  if (count === 3) {
    for (const text of ["只读", "非只读", "未声明", "以下格式不可用：Google"]) expect(dialog.getByText(text)).toBeInTheDocument();
  } else {
    const search = dialog.getByRole("searchbox", { name: "搜索工具…" });
    fireEvent.change(search, { target: { value: "searchable" } });
    expect(dialog.getByText("item_12")).toBeInTheDocument();
    expect(dialog.queryByText("item_0")).toBeNull();
    fireEvent.change(search, { target: { value: "does-not-exist" } });
    expect(dialog.getByText("没有匹配的工具。")).toBeInTheDocument();
  }
  other = true;
  switchTo("other");
  expect(screen.queryByText("GitHub")).toBeNull();
  await screen.findByText("还没有 MCP 服务");
});

it("keeps stored credentials for restored and equivalent URLs but clears them on a real move for test and save", async () => {
  // Older mobile WebViews have the URL constructor but not the static parse method.
  vi.stubGlobal("URL", Object.defineProperty(class extends URL {}, "parse", { value: undefined }));
  const changes: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/mcp-servers") return Response.json([server]);
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    changes.push(JSON.parse(String(init?.body)));
    return Response.json(url.endsWith("/test") ? server.tools : server);
  }));
  renderScreen("en");
  fireEvent.click(await screen.findByRole("button", { name: /GitHub/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Edit server" }));
  const editUrl = (value: string) => fireEvent.change(screen.getByRole("textbox", { name: "Streamable HTTP URL" }), { target: { value } });
  const auth = () => screen.getByRole("combobox", { name: "Authentication" });
  const same = { name: server.name, url: server.url };
  const moved = { name: server.name, url: "https://example.test/other", auth: null };
  expect(auth()).toHaveTextContent("Keep stored credentials");
  fireEvent.click(button("Test connection"));
  await screen.findByText("Connected · 3 tools");
  expect(changes).toEqual([{ ...same, id: server.id }]);
  editUrl("https://");
  expect(button("Test connection")).toBeDisabled();
  expect(button("Save")).toBeDisabled();
  editUrl(moved.url);
  expect(screen.queryByText("Connected · 3 tools")).toBeNull();
  expect(auth()).toHaveTextContent("No authentication");
  expect(screen.getByText(/clears stored credentials/)).toBeInTheDocument();
  fireEvent.click(button("Test connection"));
  await screen.findByText("Connected · 3 tools");
  expect(changes[1]).toEqual({ ...moved, id: server.id });
  const name = screen.getByRole("textbox", { name: "Server name" });
  for (const url of [server.url, "https://EXAMPLE.test:443/root/../mcp"]) {
    fireEvent.change(name, { target: { value: "" } });
    editUrl(url);
    expect(button("Save")).toBeDisabled();
    expect(auth()).toHaveTextContent("Keep stored credentials");
    expect(screen.queryByText(/clears stored credentials/)).toBeNull();
    fireEvent.change(name, { target: { value: server.name } });
    fireEvent.click(button("Test connection"));
    await screen.findByText("Connected · 3 tools");
    expect(changes.at(-1)).toEqual({ ...same, id: server.id });
  }
  fireEvent.click(button("Save"));
  await waitFor(() => expect(screen.getByText("Discovered tools (3)")).toBeInTheDocument());
  expect(changes[4]).toEqual(same);
  fireEvent.click(button("Edit server"));
  editUrl(moved.url);
  fireEvent.click(button("Save"));
  await waitFor(() => expect(screen.getByText("Discovered tools (3)")).toBeInTheDocument());
  expect(changes[5]).toEqual(moved);
  fireEvent.click(button("Edit server"));
  fireEvent.mouseDown(auth());
  const bearer = await screen.findByRole("option", { name: "Bearer token" });
  fireEvent.pointerDown(bearer, { pointerType: "touch" });
  fireEvent.click(bearer);
  expect(screen.getByLabelText("Bearer token")).toHaveValue("");
  expect(button("Save")).toBeDisabled();
  expect(screen.queryByText(/clears stored credentials/)).toBeNull();
  editUrl(moved.url);
  expect(screen.getByText(/clears stored credentials/)).toBeInTheDocument();
  editUrl("https://EXAMPLE.test:443/root/../mcp");
  expect(screen.queryByText(/clears stored credentials/)).toBeNull();
  fireEvent.click(button("Cancel"));
  fireEvent.click(button("Delete"));
  const dialog = within(await screen.findByRole("alertdialog"));
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  expect(changes).toHaveLength(6);
});

const ticket = "t".repeat(43);
const requestId = "r".repeat(43);
const authorizationUrl = "https://authorize.test/consent?state=private";
const oauthServer: McpServer = { ...server, oauthStatus: "connected" };
const fields = { name: server.name, url: server.url };

function native(mcpOAuth?: PikaNativeMcpOAuth) {
  window.pikaNative = { serverName: "Local", notify: vi.fn(), showServerMenu: vi.fn(), openServers: vi.fn(), mcpOAuth };
}

function stubMcp(servers: McpServer[], post: (path: string, init: RequestInit) => Response | Promise<Response>) {
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit = {}) => {
    if (init.method) return post(path, init);
    if (path === "/api/mcp-servers") return Response.json(servers);
    throw new Error("Unexpected request");
  }));
}

function input(label: string | RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

async function addServer() {
  fireEvent.click(await screen.findByRole("button", { name: "Add server" }));
  input("Server name", fields.name);
  input("Streamable HTTP URL", fields.url);
}

it("offers OAuth on an anonymous test challenge, then starts DCR only on explicit approval in the same tab", async () => {
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign });
  const posts: unknown[] = [];
  stubMcp([], (path, init) => {
    posts.push([path, init.method, JSON.parse(String(init.body))]);
    if (path.endsWith("/test")) return Response.json({ error: {
      code: "MCP_OAUTH_CHALLENGE", messageKey: "mcp.oauthChallenge",
    } }, { status: 422 });
    return Response.json({ authorizationUrl });
  });
  renderScreen("en");
  await addServer();
  fireEvent.click(button("Test connection"));
  fireEvent.click(await screen.findByRole("button", { name: "Use OAuth" }));
  expect(screen.getByRole("combobox", { name: "Authentication" })).toHaveTextContent("OAuth");
  expect(screen.queryByRole("button", { name: "Test connection" })).toBeNull();
  expect(screen.queryByLabelText("Client ID")).toBeNull();
  expect(posts).toEqual([["/api/mcp-servers/test", "POST", { ...fields, auth: null }]]);
  fireEvent.click(button("Authorize and save"));
  await waitFor(() => expect(assign).toHaveBeenCalledWith(authorizationUrl));
  expect(posts.slice(1)).toEqual([["/api/mcp-servers/oauth/start", "POST", fields]]);
});

it("explains unavailable DCR, shows the site redirect URI and requires an exact issuer before sending a secret", async () => {
  const starts: unknown[] = [];
  stubMcp([], (_path, init) => {
    starts.push(JSON.parse(String(init.body)));
    return Response.json({ error: { code: "PROVIDER_ERROR", messageKey: starts.length === 1
      ? "mcp.oauthClientRequired" : "mcp.oauthAuthorization", message: "untrusted-provider-message" } }, { status: 422 });
  });
  renderScreen("en");
  await addServer();
  fireEvent.mouseDown(screen.getByRole("combobox", { name: "Authentication" }));
  const option = await screen.findByRole("option", { name: "OAuth" });
  fireEvent.pointerDown(option, { pointerType: "touch" });
  fireEvent.click(option);
  const authorize = () => button("Authorize and save");
  fireEvent.click(authorize());
  await screen.findByText(/does not offer dynamic client registration/);
  expect(screen.queryByText(/untrusted-provider-message/)).toBeNull();
  fireEvent.click(button(/pre-registered client/));
  expect(screen.getByLabelText("Redirect URI")).toHaveValue(redirectUri);
  expect(screen.getByLabelText("Redirect URI")).toHaveAttribute("readonly");
  expect(authorize()).toBeDisabled();
  input("Client ID", "registered");
  fireEvent.click(authorize());
  await screen.findByText(/OAuth authorization failed/);
  expect(starts[1]).toEqual({ ...fields, client: { clientId: "registered" } });
  input("Client secret (optional)", "private-secret");
  expect(authorize()).toBeDisabled();
  input(/Expected issuer/, "https://issuer.test/?unexpected=true");
  expect(authorize()).toBeDisabled();
  expect(starts).toHaveLength(2);
  input(/Expected issuer/, "https://issuer.test");
  fireEvent.click(authorize());
  await screen.findByText(/OAuth authorization failed/);
  expect(starts[2]).toEqual({ ...fields, client: { clientId: "registered", clientSecret: "private-secret", issuer: "https://issuer.test" } });
  fireEvent.click(button("Cancel"));
  expect(screen.queryByDisplayValue("private-secret")).toBeNull();
});

it("clears the fragment before one finish, opens the saved server detail and invalidates only this member's tools and grants", async () => {
  window.history.replaceState(null, "", `/settings/extensions?tab=mcp#ticket=${ticket}`);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const saved = { ...oauthServer, id: "second", name: "Second" };
  const servers = [server];
  const finishes: unknown[] = [];
  const grants = ["mcp", "member", "grants", "inactive"];
  const other = ["mcp", "other", "servers"];
  client.setQueryData(grants, []);
  client.setQueryData(other, []);
  stubMcp(servers, (path, init) => {
    finishes.push([path, init.method, JSON.parse(String(init.body)), window.location.hash]);
    servers.push(saved);
    return Response.json(saved);
  });
  // Next installs its history wrapper in a parent effect. An earlier replaceState
  // changes the address bar but leaves the router free to restore the ticket.
  function AppRouter() {
    useEffect(() => {
      const spy = vi.spyOn(window.history, "replaceState");
      return () => spy.mockRestore();
    }, []);
    return <McpScreen redirectUri={redirectUri} />;
  }
  renderWithIntl(<StrictMode><QueryClientProvider client={client}>
    <AccountUserIdContext.Provider value="member"><AppRouter /></AccountUserIdContext.Provider>
  </QueryClientProvider></StrictMode>);
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByText("Second")).toBeInTheDocument();
  expect(dialog.getByText("OAuth connected")).toBeInTheDocument();
  expect(window.history.replaceState).toHaveBeenCalledExactlyOnceWith(null, "", "/settings/extensions?tab=mcp");
  expect(window.location.pathname + window.location.search + window.location.hash).toBe("/settings/extensions?tab=mcp");
  expect(finishes).toEqual([["/api/mcp-servers/oauth/finish", "POST", { ticket }, ""]]);
  expect(client.getQueryState(grants)?.isInvalidated).toBe(true);
  expect(client.getQueryState(other)?.isInvalidated).toBe(false);
});

it("shows a localized rejection even for an empty list, without replaying the ticket on account change", async () => {
  window.history.replaceState(null, "", `/settings/extensions?tab=mcp#ticket=${ticket}`);
  const finish = vi.fn(() => Response.json({ error: { code: "PROVIDER_ERROR", messageKey: "mcp.oauthCallbackError",
    params: { code: "access_denied" }, details: "untrusted-provider-message" } }, { status: 400 }));
  stubMcp([], finish);
  const switchTo = renderScreen();
  await screen.findByText("未完成 OAuth 授权（access_denied）。");
  expect(screen.queryByText(/untrusted-provider-message/)).toBeNull();
  switchTo("other");
  await screen.findByText("还没有 MCP 服务");
  expect(screen.queryByText(/access_denied/)).toBeNull();
  expect(finish).toHaveBeenCalledTimes(1);
});

it("releases desktop preparation for redirect confirmation, then reauthorizes from the row action and shows updated tools", async () => {
  const updatedUri = "http://127.0.0.1:41000/api/mcp-servers/oauth/callback";
  const starts: unknown[] = [];
  const finishes: unknown[] = [];
  const prepare = vi.fn(async () => ({ kind: "desktop" as const, port: 42000 + starts.length }));
  const open = vi.fn(async () => ({ ticket, requestId }));
  const cancel = vi.fn();
  native({ prepare, open, cancel });
  let current: McpServer = { ...server, oauthStatus: "reauthorize" };
  vi.stubGlobal("fetch", vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/mcp-servers") return Response.json([current]);
    if (path === "/api/mcp-servers/oauth/start") {
      starts.push(JSON.parse(String(init?.body)));
      return Response.json(starts.length === 1 ? { redirectUri: updatedUri } : { authorizationUrl, requestId });
    }
    finishes.push([path, JSON.parse(String(init?.body))]);
    current = { ...oauthServer, revision: 2, tools: [...server.tools, { name: "added", excludedFormats: [] }] };
    return Response.json(current);
  }));
  renderScreen();
  await screen.findByText("OAuth · 需要重新授权");
  fireEvent.click(button("重新授权"));
  fireEvent.click(button("授权并保存"));
  await screen.findByText(/站点回调地址已变化/);
  expect(screen.getByLabelText("回调地址")).toHaveValue(updatedUri);
  expect(open).not.toHaveBeenCalled();
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(finishes).toEqual([]);
  fireEvent.click(button("已更新，继续授权"));
  await screen.findByText("已发现的工具（4）");
  const dialog = within(screen.getByRole("dialog"));
  const edit = { ...fields, id: server.id, revision: server.revision };
  expect(starts).toEqual([
    { ...edit, returnMode: { kind: "desktop", port: 42000 } },
    { ...edit, returnMode: { kind: "desktop", port: 42001 }, confirmedRedirectUri: updatedUri },
  ]);
  expect(open).toHaveBeenCalledExactlyOnceWith({ authorizationUrl, requestId });
  expect(finishes).toEqual([["/api/mcp-servers/oauth/finish", { ticket }]]);
  expect(dialog.getByText("OAuth 已连接")).toBeInTheDocument();
  expect(dialog.getByText("added")).toBeInTheDocument();
  fireEvent.click(dialog.getByRole("button", { name: "删除" }));
  expect(await screen.findByRole("alertdialog")).toHaveTextContent(/不会撤销服务商处的授权/);
});

it("requires a shell upgrade instead of navigating an old WebView or claiming an unsolicited fragment", async () => {
  window.history.replaceState(null, "", `/settings/extensions?tab=mcp#ticket=${ticket}`);
  native();
  const post = vi.fn(() => Response.json({ authorizationUrl }));
  stubMcp([oauthServer], post);
  renderScreen("en");
  fireEvent.click(await screen.findByRole("button", { name: /GitHub/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Reauthorize" }));
  expect(screen.getByText(/Update the Pika Chat app/)).toBeInTheDocument();
  expect(button("Authorize and save")).toBeDisabled();
  expect(window.location.hash).toBe("");
  fireEvent.click(button("Cancel"));
  fireEvent.click(button("Edit server"));
  expect(button("Test connection")).toBeEnabled();
  expect(post).not.toHaveBeenCalled();
});

it("allows Android retry after cancellation, rejects a mismatched request and ignores late returns after closing", async () => {
  const late = Promise.withResolvers<{ ticket: string; requestId: string }>();
  const open = vi.fn<PikaNativeMcpOAuth["open"]>().mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ticket, requestId: "x".repeat(43) }).mockReturnValueOnce(late.promise);
  const cancel = vi.fn();
  native({ prepare: async () => ({ kind: "android" }), open, cancel });
  const posts: unknown[] = [];
  stubMcp([oauthServer], (path, init) => {
    posts.push([path, JSON.parse(String(init.body))]);
    return Response.json({ authorizationUrl, requestId });
  });
  renderScreen("en");
  fireEvent.click(await screen.findByRole("button", { name: /GitHub/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Reauthorize" }));
  fireEvent.click(button("Authorize and save"));
  await screen.findByText(/Authorization was canceled/);
  fireEvent.click(button("Authorize and save"));
  await screen.findByText(/authorization link is invalid/);
  fireEvent.click(button("Authorize and save"));
  await waitFor(() => expect(open).toHaveBeenCalledTimes(3));
  fireEvent.click(button("Cancel"));
  expect(cancel).toHaveBeenCalledTimes(3);
  await act(async () => late.resolve({ ticket, requestId }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Authorize and save" })).toBeNull());
  expect(posts).toEqual(Array(3).fill(["/api/mcp-servers/oauth/start", {
    ...fields, id: server.id, revision: 1, returnMode: { kind: "android" },
  }]));
});

it("aborts a pending start and never opens a browser for a different account", async () => {
  const late = Promise.withResolvers<Response>();
  const open = vi.fn();
  const cancel = vi.fn();
  native({ prepare: async () => ({ kind: "desktop", port: 42000 }), open, cancel });
  const start = vi.fn<(path: string, init: RequestInit) => Promise<Response>>(() => late.promise);
  stubMcp([oauthServer], start);
  const switchTo = renderScreen();
  fireEvent.click(await screen.findByRole("button", { name: /GitHub/ }));
  fireEvent.click(await screen.findByRole("button", { name: "重新授权" }));
  fireEvent.click(button("授权并保存"));
  await waitFor(() => expect(start).toHaveBeenCalledOnce());
  switchTo("other");
  expect(start.mock.calls[0]?.[1].signal?.aborted).toBe(true);
  expect(cancel).toHaveBeenCalledOnce();
  await act(async () => late.resolve(Response.json({ authorizationUrl, requestId })));
  expect(open).not.toHaveBeenCalled();
});

it("distinguishes a temporary renewal error from expired credentials while testing the saved connection", async () => {
  const servers = [oauthServer];
  const posts: unknown[] = [];
  stubMcp(servers, (path, init) => {
    posts.push([path, JSON.parse(String(init.body))]);
    if (posts.length === 1) return Response.json({ error: {
      code: "PROVIDER_ERROR", messageKey: "mcp.oauthRefresh",
    } }, { status: 502 });
    servers[0] = { ...server, oauthStatus: "reauthorize" };
    return Response.json({ error: { code: "MCP_REAUTHORIZE", messageKey: "mcp.reauthorize" } }, { status: 422 });
  });
  renderScreen("en");
  fireEvent.click(await screen.findByRole("button", { name: /GitHub/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Edit server" }));
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.click(button("Test connection"));
  await dialog.findByText(/Could not refresh OAuth access/);
  expect(dialog.queryByRole("button", { name: "Reauthorize" })).toBeNull();
  fireEvent.click(button("Test connection"));
  fireEvent.click(await dialog.findByRole("button", { name: "Reauthorize" }));
  expect(button("Authorize and save")).toBeEnabled();
  fireEvent.click(button("Cancel"));
  await within(screen.getByRole("dialog")).findByText("OAuth · Reauthorization required");
  expect(posts).toEqual(Array(2).fill(["/api/mcp-servers/test", { ...fields, id: server.id }]));
});
