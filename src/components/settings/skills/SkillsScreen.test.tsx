import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { AccountUserIdContext } from "@/hooks/use-account-user";
import { renderWithIntl, wrapWithIntl } from "@/test-utils/render-with-intl";
import SkillsScreen from "./SkillsScreen";

const summary = { id: "weekly", name: "周报", description: "写工作周报" };
const full = { ...summary, body: "  私有正文\n", resources: ["assets/template.md"] };
const tree = { assistants: [{
  id: "a1", name: "助手", icon: "X", systemPrompt: null, defaultProviderConfigId: null,
  defaultModelId: null, temperature: null, topP: null, contextMessageLimit: null,
  memoryEnabled: true, knowledgeEnabled: true, topicCount: 0,
}] };
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const field = (name: string) => screen.getByRole("textbox", { name });
const change = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });

function renderScreen(locale: "en" | "zh-CN" = "zh-CN") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (account: string) => (
    <QueryClientProvider client={client}>
      <AccountUserIdContext.Provider value={account}>
        <SkillsScreen key={account} />
      </AccountUserIdContext.Provider>
    </QueryClientProvider>
  );
  const view = renderWithIntl(ui("member"), { locale });
  return (account: string) => view.rerender(wrapWithIntl(ui(account), { locale }));
}

afterEach(() => vi.unstubAllGlobals());

it("creates an online skill with optional assistant binding and keeps the editor on a name conflict", async () => {
  const posted: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/assistants") return Response.json(tree);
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
  await screen.findByRole("button", { name: /周报/ });
  expect(posted[1]).toEqual({ name: full.name, description: full.description, body: full.body, assistantId: "a1" });
});

it("opens the edit dialog directly from the row, reads the body and attached resources lazily, deletes from edit, and never reuses a list across accounts", async () => {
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
  const row = await screen.findByRole("button", { name: /周报/ });
  expect(requests).toEqual(["GET /api/skills"]);
  fireEvent.click(row);
  expect(await screen.findByRole("textbox", { name: "正文（Markdown）" })).toHaveValue(full.body);
  expect(screen.getByText("assets/template.md")).toBeVisible();
  change("正文（Markdown）", "新正文");
  fireEvent.click(button("保存"));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(requests).toContain("PATCH /api/skills/weekly");
  fireEvent.click(button(/周报/));
  fireEvent.click(await screen.findByRole("button", { name: "删除 周报" }));
  const confirm = await screen.findByRole("alertdialog");
  expect(requests).not.toContain("DELETE /api/skills/weekly");
  fireEvent.click(within(confirm).getByRole("button", { name: "删除" }));
  await waitFor(() => expect(requests).toContain("DELETE /api/skills/weekly"));
  other = true;
  switchTo("other");
  expect(screen.queryByText("周报")).toBeNull();
  await screen.findByText("还没有技能");
});

it.each(["en", "zh-CN"] as const)("previews each ZIP decision, then confirms only the selected file and binding (%s)", async (locale) => {
  const posts: { url: string; body: RequestInit["body"] }[] = [];
  const file = new File(["archive"], "weekly.zip", { type: "application/zip" });
  const bad = new File(["invalid"], "bad.zip");
  let saved = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/assistants") return Response.json(tree);
    if (url === "/api/skills") return Response.json(saved ? [summary] : []);
    posts.push({ url, body: init?.body });
    if (init?.body === bad) return Response.json({ error: { code: "VALIDATION_FAILED", messageKey: "skill.invalidEntry" } }, { status: 400 });
    if (url.endsWith("mode=preview")) return Response.json({ name: summary.name, description: summary.description, files: [
      { path: "SKILL.md", kind: "entry" }, { path: "template", kind: "resource" },
      { path: ".env", kind: "hidden" }, { path: "scripts/go", kind: "script" }, { path: "image.png", kind: "nonText" },
    ] });
    saved = true;
    return Response.json(summary, { status: 201 });
  }));
  renderScreen(locale);
  fireEvent.click(button(/Import ZIP|导入 ZIP/));
  const pick = (zip: File) => fireEvent.change(screen.getByLabelText(/Choose ZIP|选择 ZIP 文件/), { target: { files: [zip] } });
  const confirm = button(/Confirm import|确认导入/);
  expect(confirm).toBeDisabled();
  pick(file);
  await screen.findByText(summary.description);
  expect(screen.getAllByRole("listitem")).toHaveLength(5);
  for (const [path, reason] of [
    ["SKILL.md", /instructions|正文/], ["template", /reference|参考/], [".env", /hidden|隐藏/],
    ["scripts/go", /scripts (folder|目录)/], ["image.png", /binary|二进制/],
  ] as const) expect(screen.getByText(path).closest("li")).toHaveTextContent(reason);
  expect(posts).toEqual([{ url: "/api/skills/import?mode=preview", body: file }]);
  pick(bad);
  expect(await screen.findByRole("alert")).toHaveTextContent("SKILL.md");
  expect(confirm).toBeDisabled();
  expect(screen.queryByText("template")).toBeNull();
  pick(file);
  await screen.findByText("template");
  const enable = screen.getByRole("checkbox", { name: /助手/ });
  expect(enable).not.toBeChecked();
  fireEvent.click(enable);
  fireEvent.click(confirm);
  await screen.findByRole("button", { name: /周报/ });
  expect(posts).toHaveLength(4);
  expect(posts.at(-1)?.url).toBe("/api/skills/import?mode=confirm&assistantId=a1");
  expect(posts.at(-1)?.body).toBe(file);
});
