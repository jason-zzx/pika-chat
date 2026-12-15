import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import { AccountUserIdContext } from "@/hooks/use-account-user";
import { useAssistantToggle } from "@/hooks/use-assistant-toggle";
import { updateAssistant } from "@/lib/api/assistant";
import type { Assistant, AssistantTree } from "@/lib/schemas/assistant";
import { assistantKeys, useSetAssistantDefaultModel } from "./use-assistants";

vi.mock("@/lib/api/assistant", () => ({ updateAssistant: vi.fn() }));
beforeEach(() => vi.resetAllMocks());

const assistant: Assistant = {
  id: "a", name: "Work", icon: "✨", systemPrompt: null, memoryEnabled: true, knowledgeEnabled: true,
  defaultProviderConfigId: null, defaultModelId: null, temperature: null, topP: null,
  contextMessageLimit: null, topicCount: 0,
};

function setup() {
  const client = new QueryClient();
  const tree = { assistants: [assistant, { ...assistant, id: "b" }] };
  for (const user of ["owner", "other"]) client.setQueryData(assistantKeys.tree(user), tree);
  function wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <AccountUserIdContext value="owner">{children}</AccountUserIdContext>
      </QueryClientProvider>
    );
  }
  const { result } = renderHook(() => ({
    model: useSetAssistantDefaultModel(),
    knowledge: useAssistantToggle("a", "knowledgeEnabled"),
    knowledgeOnOtherTopic: useAssistantToggle("a", "knowledgeEnabled"),
    toggle: useAssistantToggle("a", "memoryEnabled"),
    sameAssistant: useAssistantToggle("a", "memoryEnabled"),
    otherAssistant: useAssistantToggle("b", "memoryEnabled"),
  }), { wrapper });
  const rows = (user = "owner") => client.getQueryData<AssistantTree>(assistantKeys.tree(user))?.assistants;
  return { result, rows };
}

it("waits for the server across topics, without changing either assistant on failure", async () => {
  const save = Promise.withResolvers<Assistant>();
  vi.mocked(updateAssistant).mockReturnValueOnce(save.promise);
  const { result, rows } = setup();
  const failed = vi.fn();
  act(() => result.current.toggle.set({ id: "a", memoryEnabled: false }, { onError: failed }));
  await waitFor(() => expect(result.current.sameAssistant.pending).toBe(true));
  expect(result.current.otherAssistant.pending).toBe(false);
  expect(rows()?.map((row) => row.memoryEnabled)).toEqual([true, true]);
  expect(updateAssistant).toHaveBeenCalledWith("a", { memoryEnabled: false });
  save.reject(new Error("offline"));
  await waitFor(() => expect(failed).toHaveBeenCalledOnce());
  await waitFor(() => expect(result.current.toggle.pending).toBe(false));
  expect(rows()?.map((row) => row.memoryEnabled)).toEqual([true, true]);
});

it("a failed model update cannot roll back a later confirmed memory toggle or touch another account", async () => {
  const model = Promise.withResolvers<Assistant>();
  vi.mocked(updateAssistant).mockReturnValueOnce(model.promise)
    .mockResolvedValueOnce({ ...assistant, memoryEnabled: false });
  const { result, rows } = setup();
  act(() => result.current.model.mutate({ id: "a", defaultProviderConfigId: "cfg", defaultModelId: "new" }));
  await waitFor(() => expect(rows()?.[0]?.defaultModelId).toBe("new"));
  act(() => result.current.toggle.set({ id: "a", memoryEnabled: false }));
  await waitFor(() => expect(rows()?.[0]?.memoryEnabled).toBe(false));
  model.reject(new Error("rejected"));
  await waitFor(() => expect(rows()?.[0]?.defaultModelId).toBeNull());
  expect(rows()?.map((row) => row.memoryEnabled)).toEqual([false, true]);
  expect(rows("other")?.map((row) => row.memoryEnabled)).toEqual([true, true]);
});

it("merges only the acknowledged switch even when two saves finish out of order", async () => {
  const save = Promise.withResolvers<Assistant>();
  vi.mocked(updateAssistant).mockReturnValueOnce(save.promise)
    .mockResolvedValueOnce({ ...assistant, memoryEnabled: false })
    .mockRejectedValueOnce(new Error("offline"));
  const { result, rows } = setup();
  act(() => result.current.knowledge.set({ id: "a", knowledgeEnabled: false }));
  await waitFor(() => expect(result.current.knowledgeOnOtherTopic.pending).toBe(true));
  expect(updateAssistant).toHaveBeenCalledWith("a", { knowledgeEnabled: false });
  expect(result.current.toggle.pending).toBe(false);
  act(() => result.current.toggle.set({ id: "a", memoryEnabled: false }));
  await waitFor(() => expect(rows()?.[0]).toMatchObject({ knowledgeEnabled: true, memoryEnabled: false }));
  save.resolve({ ...assistant, knowledgeEnabled: false });
  await waitFor(() => expect(rows()?.[0]).toMatchObject({ knowledgeEnabled: false, memoryEnabled: false }));
  const failed = vi.fn();
  act(() => result.current.knowledge.set({ id: "a", knowledgeEnabled: true }, { onError: failed }));
  await waitFor(() => expect(failed).toHaveBeenCalledOnce());
  expect(rows()?.map((row) => row.knowledgeEnabled)).toEqual([false, true]);
  expect(rows("other")?.map((row) => row.knowledgeEnabled)).toEqual([true, true]);
});
