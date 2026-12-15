import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import { AccountUserIdContext } from "@/hooks/use-account-user";
import { useMemoryToggle } from "@/hooks/use-memories";
import { updateAssistant } from "@/lib/api/assistant";
import type { Assistant, AssistantTree } from "@/lib/schemas/assistant";
import { assistantKeys, useSetAssistantDefaultModel } from "./use-assistants";

vi.mock("@/lib/api/assistant", () => ({ updateAssistant: vi.fn() }));
beforeEach(() => vi.resetAllMocks());

const assistant: Assistant = {
  id: "a", name: "Work", icon: "✨", systemPrompt: null, memoryEnabled: true,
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
    toggle: useMemoryToggle("a"), sameAssistant: useMemoryToggle("a"), otherAssistant: useMemoryToggle("b"),
  }), { wrapper });
  const rows = (user = "owner") => client.getQueryData<AssistantTree>(assistantKeys.tree(user))?.assistants;
  return { result, rows };
}

it("waits for the server across topics, without changing either assistant on failure", async () => {
  const save = Promise.withResolvers<Assistant>();
  vi.mocked(updateAssistant).mockReturnValueOnce(save.promise);
  const { result, rows } = setup();
  const failed = vi.fn();
  act(() => result.current.toggle.setMemory({ id: "a", memoryEnabled: false }, { onError: failed }));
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
  act(() => result.current.toggle.setMemory({ id: "a", memoryEnabled: false }));
  await waitFor(() => expect(rows()?.[0]?.memoryEnabled).toBe(false));
  model.reject(new Error("rejected"));
  await waitFor(() => expect(rows()?.[0]?.defaultModelId).toBeNull());
  expect(rows()?.map((row) => row.memoryEnabled)).toEqual([false, true]);
  expect(rows("other")?.map((row) => row.memoryEnabled)).toEqual([true, true]);
});
