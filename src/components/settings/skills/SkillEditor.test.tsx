import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { AccountUserIdContext } from "@/hooks/use-account-user";
import { renderWithIntl } from "@/test-utils/render-with-intl";
import SkillEditor, { type SkillDraft } from "./SkillEditor";

const saved = { id: "weekly", name: "周报", description: "旧场景" };
const stale = { error: { code: "CONFLICT", messageKey: "skill.stale" } };
const draft = { name: "周报", description: "写周报时使用", body: "1. 列出进展\n" };
const tree = { assistants: [{
  id: "a1", name: "助手", icon: "X", systemPrompt: null, defaultProviderConfigId: null,
  defaultModelId: null, temperature: null, topP: null, contextMessageLimit: null,
  memoryEnabled: true, knowledgeEnabled: true, topicCount: 0,
}] };
const button = (name: string) => screen.getByRole("button", { name });
const field = (name: string) => screen.getByRole("textbox", { name });

/** `renamed` is the name another window gives the skill once the list is read. */
function renderDraft(value: SkillDraft, renamed?: string) {
  const writes: { request: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/assistants") return Response.json(tree);
    if (init?.body) {
      writes.push({ request: `${init.method} ${url}`, body: JSON.parse(String(init.body)) });
      return renamed ? Response.json(stale, { status: 409 }) : Response.json(saved);
    }
    return Response.json([{ ...saved, revision: 7, ...(writes.length && renamed && { name: renamed }) }]);
  }));
  const onClose = vi.fn();
  renderWithIntl(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AccountUserIdContext.Provider value="member">
        <SkillEditor draft={value} onClose={onClose} />
      </AccountUserIdContext.Provider>
    </QueryClientProvider>,
    { locale: "zh-CN" },
  );
  return { writes, onClose };
}

afterEach(() => vi.unstubAllGlobals());

it("updates the skill of the same name in place, without touching its files", async () => {
  const { writes, onClose } = renderDraft(draft);
  fireEvent.click(await screen.findByRole("button", { name: "确认更新" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(writes).toEqual([{ request: "PATCH /api/skills/weekly", body: { ...draft, revision: 7, resources: [] } }]);
});

it("leaves a skill alone that was renamed elsewhere, and then offers to save a new one", async () => {
  const { onClose } = renderDraft(draft, "月报");
  fireEvent.click(await screen.findByRole("button", { name: "确认更新" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("技能已被修改或删除");
  expect(await screen.findByRole("button", { name: "保存" })).toBeEnabled();
  expect(onClose).not.toHaveBeenCalled();
});

it("saves a renamed draft as a new skill for the current assistant", async () => {
  const { writes, onClose } = renderDraft(draft);
  await screen.findByRole("button", { name: "确认更新" });
  fireEvent.change(field("名称"), { target: { value: "月报" } });
  fireEvent.click(await screen.findByRole("checkbox", { name: "为「助手」启用" }));
  fireEvent.click(button("保存"));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(writes).toEqual([{ request: "POST /api/skills", body: { ...draft, name: "月报", assistantId: "a1" } }]);
});

it("keeps the whole text of an unreadable draft and asks for the fields", () => {
  renderDraft({ name: "", description: "", body: "---\nname: a: b\n---\n正文" });
  expect(screen.getByRole("alert")).toHaveTextContent("未能识别名称和适用场景");
  expect(field("正文（Markdown）")).toHaveValue("---\nname: a: b\n---\n正文");
  expect(button("保存")).toBeDisabled();
});
