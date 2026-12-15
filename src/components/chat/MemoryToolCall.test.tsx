import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { AccountUserIdContext } from "@/hooks/use-account-user";
import { getMemoryActivity, mutateMemory } from "@/lib/api/memory";
import type { MemoryResult, MemorySource } from "@/lib/schemas/memory";
import { renderWithIntl } from "@/test-utils/render-with-intl";
import MemoryToolCall from "./MemoryToolCall";
import { MessageAvailabilityContext } from "./message-availability";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/api/memory", () => ({ getMemoryActivity: vi.fn(), mutateMemory: vi.fn() }));

beforeEach(() => vi.resetAllMocks());

function renderCard(output: MemoryResult, streaming = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  renderWithIntl(
    <QueryClientProvider client={client}>
      <AccountUserIdContext value="u">
        <MessageAvailabilityContext value={{
          canEdit: true, canShare: true, canEditImage: false, canTranslate: true,
          assistantId: "a", topicId: "t",
        }}>
          <MemoryToolCall streaming={streaming} messageId="answer" part={{
            type: output.status === "found" ? "tool-searchHistory" : "tool-changeMemory",
            toolCallId: "call", state: "output-available", input: {}, output,
          }} />
        </MessageAvailabilityContext>
      </AccountUserIdContext>
    </QueryClientProvider>,
  );
  if (!streaming) {
    expect(getMemoryActivity).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button"));
  }
}

it.each([false, true])("revalidates the exact source before jumping (deleted or replaced: %s)", async (stale) => {
  const source: MemorySource = { role: "user", messageId: "m", groupId: "g", topicId: "other", title: "Project", createdAt: new Date() };
  vi.mocked(getMemoryActivity).mockResolvedValueOnce({ sources: [source], changes: [] })
    .mockResolvedValue({ sources: stale ? [] : [source], changes: [] });
  renderCard({ status: "found", messageIds: ["m"] });
  const link = await screen.findByRole("button", { name: /Project · You/ });
  expect(getMemoryActivity).toHaveBeenCalledWith("t", "answer");
  expect(link.closest("button button")).toBeNull();
  fireEvent.click(link);
  if (stale) {
    await waitFor(() => expect(screen.getByText("Source no longer available")).toBeVisible());
    expect(push).not.toHaveBeenCalled();
  } else {
    await waitFor(() => expect(push).toHaveBeenCalledWith("/assistant/a/other?m=g&v=m"));
  }
  expect(getMemoryActivity).toHaveBeenCalledTimes(2);
});

it("shows the deletion warning and Undo as soon as a live write commits without needing a tap", async () => {
  const change = { id: "receipt", action: "delete" as const, content: null };
  vi.mocked(getMemoryActivity).mockResolvedValue({ sources: [], changes: [{ ...change, status: "applied" }] });
  renderCard({ status: "changed", action: "delete", changeId: change.id }, true);
  expect(await screen.findByText(/Related chats are still saved/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Undo" })).toBeVisible();
});

it("reports deletion without an old-value copy and refreshes the receipt after undo", async () => {
  const change = { id: "receipt", action: "delete" as const, content: null };
  vi.mocked(getMemoryActivity).mockResolvedValueOnce({ sources: [], changes: [{ ...change, status: "applied" }] })
    .mockResolvedValue({ sources: [], changes: [{ ...change, status: "undone" }] });
  vi.mocked(mutateMemory).mockResolvedValue(undefined);
  renderCard({ status: "changed", action: "delete", changeId: change.id });
  const undo = await screen.findByRole("button", { name: "Undo" });
  expect(screen.getByText(/Related chats are still saved/)).toBeVisible();
  expect(undo.closest("button button")).toBeNull();
  fireEvent.click(undo);
  expect(await screen.findByText("Change undone")).toBeVisible();
  expect(mutateMemory).toHaveBeenCalledWith("a", { changeId: "receipt" });
  expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
});
