import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { AccountUserIdContext } from "@/hooks/use-account-user";
import type { McpServer } from "@/lib/schemas/mcp";
import { renderWithIntl, wrapWithIntl } from "@/test-utils/render-with-intl";
import McpScreen from "./McpScreen";

const assistant = {
  id: "a1", name: "Weekly", icon: "X", systemPrompt: null, defaultProviderConfigId: null,
  defaultModelId: null, temperature: null, topP: null, contextMessageLimit: null,
  memoryEnabled: true, knowledgeEnabled: true, topicCount: 0,
};
const server: McpServer = {
  id: "github", name: "GitHub", url: "https://example.test/mcp", configured: true, revision: 1,
  tools: [{ name: "read", readOnly: true, excludedFormats: [] }, { name: "write", readOnly: false, excludedFormats: [] },
    { name: "list", excludedFormats: ["google"] }],
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });

function renderScreen(locale: "en" | "zh-CN" = "zh-CN") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (account: string) => (
    <QueryClientProvider client={client}>
      <AccountUserIdContext.Provider value={account}><McpScreen key={account} /></AccountUserIdContext.Provider>
    </QueryClientProvider>
  );
  const view = renderWithIntl(ui("member"), { locale });
  return (account: string) => view.rerender(wrapWithIntl(ui(account), { locale }));
}

afterEach(() => vi.unstubAllGlobals());

it.each([3, 35])("shows the assistant, tool annotations and current selection for %i tools; never grants new names implicitly", async (count) => {
  const tools = count === 3 ? server.tools : Array.from({ length: count }, (_, n) => ({ name: `item_${n}`, excludedFormats: [] }));
  const writes: string[][] = [];
  let other = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/assistants") return Response.json({ assistants: [assistant] });
    if (url === "/api/mcp-servers") return Response.json(other ? [] : [{ ...server, tools }]);
    expect(url).toBe("/api/assistants/a1/mcp-servers");
    if (init?.method === "PATCH") {
      writes.push(JSON.parse(String(init.body)).names);
      return new Response(null, { status: 204 });
    }
    return Response.json([{ serverId: server.id, revision: 1, names: writes.at(-1) ?? [] }]);
  }));
  const switchTo = renderScreen();
  await screen.findByText(`已启用 0 / ${count} 项`);
  expect(screen.getByRole("combobox", { name: "助手" })).toHaveTextContent("Weekly");
  expect(writes).toEqual([]);
  if (count === 3) {
    for (const text of ["只读", "非只读", "未声明", "以下格式不可用：Google"]) expect(screen.getByText(text)).toBeInTheDocument();
  } else expect(screen.getByText(/选择推荐操作将启用 0 项/)).toBeInTheDocument();
  for (const [label, expected] of [["全部启用", count], ["启用只读工具（推荐）", count === 3 ? 1 : 0], ["全部禁用", 0]] as const) {
    fireEvent.click(button(label));
    await waitFor(() => expect(button(label)).toBeEnabled());
    expect(writes.at(-1)).toHaveLength(expected);
    expect(screen.getByText(`已启用 ${expected} / ${count} 项`)).toBeInTheDocument();
  }
  fireEvent.click(screen.getByRole("checkbox", { name: count === 3 ? "write" : "item_1" }));
  await screen.findByText(`已启用 1 / ${count} 项`);
  expect(writes.at(-1)).toEqual([count === 3 ? "write" : "item_1"]);
  other = true;
  switchTo("other");
  expect(screen.queryByText("GitHub")).toBeNull();
  await screen.findByText(/还没有 MCP 服务/);
});

it("keeps stored credentials for restored and equivalent URLs but clears them on a real move for test and save", async () => {
  // Older mobile WebViews have the URL constructor but not the static parse method.
  vi.stubGlobal("URL", Object.defineProperty(class extends URL {}, "parse", { value: undefined }));
  const changes: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/assistants") return Response.json({ assistants: [] });
    if (url === "/api/mcp-servers") return Response.json([server]);
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    changes.push(JSON.parse(String(init?.body)));
    return Response.json(url.endsWith("/test") ? server.tools : server);
  }));
  renderScreen("en");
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
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(changes[4]).toEqual(same);
  fireEvent.click(button("Edit server"));
  editUrl(moved.url);
  fireEvent.click(button("Save"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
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
