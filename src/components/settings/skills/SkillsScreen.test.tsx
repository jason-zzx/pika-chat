import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { AccountUserIdContext } from "@/hooks/use-account-user";
import { renderWithIntl, wrapWithIntl } from "@/test-utils/render-with-intl";
import SkillsScreen from "./SkillsScreen";

const summary = { id: "weekly", name: "周报", description: "写工作周报" };
const full = { ...summary, body: "  私有正文\n" };
const button = (name: string) => screen.getByRole("button", { name });
const field = (name: string) => screen.getByRole("textbox", { name });
const change = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (account: string) => (
    <QueryClientProvider client={client}>
      <AccountUserIdContext.Provider value={account}>
        <SkillsScreen key={account} />
      </AccountUserIdContext.Provider>
    </QueryClientProvider>
  );
  const locale = "zh-CN";
  const view = renderWithIntl(ui("member"), { locale });
  return (account: string) => view.rerender(wrapWithIntl(ui(account), { locale }));
}

afterEach(() => vi.unstubAllGlobals());

it("creates an online skill with optional assistant binding and keeps the editor on a name conflict", async () => {
  const posted: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/assistants") return Response.json({ assistants: [{
      id: "a1", name: "助手", icon: "X", systemPrompt: null, defaultProviderConfigId: null,
      defaultModelId: null, temperature: null, topP: null, contextMessageLimit: null,
      memoryEnabled: true, knowledgeEnabled: true, topicCount: 0,
    }] });
    if (init?.method !== "POST") return Response.json(posted.length === 2 ? [summary] : []);
    posted.push(JSON.parse(String(init.body)));
    if (posted.length === 1) return Response.json({ error: { code: "CONFLICT", messageKey: "skill.duplicate" } }, { status: 409 });
    return Response.json(summary, { status: 201 });
  }));
  renderScreen();
  fireEvent.click(button("新建技能"));
  change("名称", "重复");
  change("适用场景", full.description);
  expect(button("保存")).toBeDisabled();
  change("正文（Markdown）", full.body);
  const enable = await screen.findByRole("checkbox", { name: "为「助手」启用" });
  expect(enable).not.toBeChecked();
  fireEvent.click(enable);
  fireEvent.click(button("保存"));
  expect(await screen.findByRole("alert")).toHaveTextContent(/同名|名称/);
  expect(field("正文（Markdown）")).toHaveValue(full.body);
  change("名称", full.name);
  fireEvent.click(button("保存"));
  await screen.findByRole("button", { name: "编辑 周报" });
  expect(posted[1]).toEqual({ name: full.name, description: full.description, body: full.body, assistantId: "a1" });
});

it("reads the body only on edit, confirms removal and never reuses a list across accounts", async () => {
  const requests: string[] = [];
  let other = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    requests.push(`${init?.method ?? "GET"} ${url}`);
    if (url === "/api/skills") return Response.json(other ? [] : [summary]);
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    if (init?.method === "PATCH") return Response.json(summary);
    return Response.json(full);
  }));
  const switchTo = renderScreen();
  await screen.findByRole("button", { name: "编辑 周报" });
  expect(requests).toEqual(["GET /api/skills"]);
  fireEvent.click(button("编辑 周报"));
  expect(await screen.findByRole("textbox", { name: "正文（Markdown）" })).toHaveValue(full.body);
  change("正文（Markdown）", "新正文");
  fireEvent.click(button("保存"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(requests).toContain("PATCH /api/skills/weekly");
  fireEvent.click(button("删除 周报"));
  const confirm = await screen.findByRole("alertdialog");
  expect(requests).not.toContain("DELETE /api/skills/weekly");
  fireEvent.click(within(confirm).getByRole("button", { name: "删除" }));
  await waitFor(() => expect(requests).toContain("DELETE /api/skills/weekly"));
  other = true;
  switchTo("other");
  expect(screen.queryByText("周报")).toBeNull();
  await screen.findByText(/还没有技能/);
});
