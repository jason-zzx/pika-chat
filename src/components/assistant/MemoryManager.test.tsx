import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { SidebarProvider } from "@/components/ui/sidebar";
import { AccountUserIdContext } from "@/hooks/use-account-user";
import { listMemories, mutateMemory } from "@/lib/api/memory";
import type { MemorySource } from "@/lib/schemas/memory";
import { renderWithIntl } from "@/test-utils/render-with-intl";
import MemoryManager from "./MemoryManager";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/lib/api/memory", () => ({ listMemories: vi.fn(), mutateMemory: vi.fn() }));

beforeEach(() => vi.resetAllMocks());

function openManager() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onNavigate = vi.fn();
  renderWithIntl(
    <QueryClientProvider client={client}>
      <AccountUserIdContext value="u">
        <SidebarProvider>
          <MemoryManager assistantId="a" onNavigate={onNavigate} />
        </SidebarProvider>
      </AccountUserIdContext>
    </QueryClientProvider>,
  );
  expect(listMemories).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Memory" }));
  return onNavigate;
}

it("edits the observed version and deletes only the refreshed entry", async () => {
  vi.mocked(listMemories)
    .mockResolvedValueOnce([{ id: "m", content: "npm", version: 1, source: null }])
    .mockResolvedValueOnce([{ id: "m", content: "pnpm", version: 2, source: null }])
    .mockResolvedValue([]);
  vi.mocked(mutateMemory).mockResolvedValue(undefined);
  openManager();
  fireEvent.click(await screen.findByRole("button", { name: "Edit memory" }));
  const content = await screen.findByRole("textbox", { name: "Edit memory" });
  expect(content).toHaveValue("npm");
  expect(screen.getByText("<1% of memory used")).toBeInTheDocument();
  fireEvent.change(content, { target: { value: "pnpm" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("pnpm", { selector: "p" })).toBeVisible();
  expect(mutateMemory).toHaveBeenCalledWith("a", { id: "m", version: 1, content: "pnpm" });
  fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
  const confirm = await screen.findByRole("dialog", { name: "Delete this memory?" });
  fireEvent.click(within(confirm).getByRole("button", { name: "Delete" }));
  expect(await screen.findByText(/Related chats are still saved/)).toBeVisible();
  expect(mutateMemory).toHaveBeenLastCalledWith("a", { id: "m", version: 2 });
  expect(screen.getByText(/No memories yet/)).toBeVisible();
  expect(screen.getByText("0% of memory used")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Memory" })).toHaveFocus());
});

const source: MemorySource = {
  messageId: "v1", groupId: "g", topicId: "t", title: "Project", role: "user", createdAt: new Date(),
};
const entry = { id: "m", content: "npm", version: 1, source };

it("keeps an unsaved edit and blocks navigation if rechecking the source fails", async () => {
  vi.mocked(listMemories).mockResolvedValueOnce([entry]).mockRejectedValueOnce(new Error("offline"));
  const onNavigate = openManager();
  fireEvent.click(await screen.findByRole("button", { name: "Edit memory" }));
  const content = await screen.findByRole("textbox", { name: "Edit memory" });
  fireEvent.change(content, { target: { value: "pnpm" } });
  fireEvent.click(screen.getByRole("button", { name: /Project · You/ }));
  expect(await screen.findByText("Source no longer available")).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Edit memory" })).toHaveValue("pnpm");
  expect(onNavigate).not.toHaveBeenCalled();
  expect(push).not.toHaveBeenCalled();
});

it.each([false, true])("revalidates sources only from the editor (replaced: %s)", async (replaced) => {
  vi.mocked(listMemories).mockResolvedValueOnce([entry])
    .mockResolvedValue([{ ...entry, source: replaced ? { ...source, messageId: "v2" } : source }]);
  const onNavigate = openManager();
  const remove = await screen.findByRole("button", { name: "Delete" });
  expect(screen.queryByText(/Project/)).not.toBeInTheDocument();
  fireEvent.click(remove);
  const confirm = await screen.findByRole("dialog", { name: "Delete this memory?" });
  expect(within(confirm).queryByText(/Project/)).not.toBeInTheDocument();
  fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
  fireEvent.click(await screen.findByRole("button", { name: "Edit memory" }));
  fireEvent.click(await screen.findByRole("button", { name: /Project · You/ }));
  if (replaced) {
    expect(await screen.findByText("Source no longer available")).toBeVisible();
    expect(push).not.toHaveBeenCalled();
    expect(onNavigate).not.toHaveBeenCalled();
  } else {
    await waitFor(() => expect(push).toHaveBeenCalledWith("/assistant/a/t?m=g&v=v1"));
    expect(onNavigate).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  }
  expect(listMemories).toHaveBeenCalledTimes(2);
});
