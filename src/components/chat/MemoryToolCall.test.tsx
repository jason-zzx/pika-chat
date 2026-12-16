import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { AccountUserIdContext } from "@/hooks/use-account-user";
import { getMemoryActivity, mutateMemory } from "@/lib/api/memory";
import type { MemoryActivity, MemoryResult, MemorySource } from "@/lib/schemas/memory";
import { renderWithIntl } from "@/test-utils/render-with-intl";
import MemoryToolCall from "./MemoryToolCall";
import { MessageAvailabilityContext } from "./message-availability";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/api/memory", () => ({ getMemoryActivity: vi.fn(), mutateMemory: vi.fn() }));

beforeEach(() => vi.resetAllMocks());

function renderCard(output: MemoryResult, streaming = false, proactive = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  renderWithIntl(
    <QueryClientProvider client={client}>
      <AccountUserIdContext value="u">
        <MessageAvailabilityContext value={{
          canEdit: true, canShare: true, canEditImage: false, canTranslate: true,
          assistantId: "a", topicId: "t",
        }}>
          <MemoryToolCall streaming={streaming} messageId="answer" part={{
            type: output.status === "found" ? "tool-searchHistory" : proactive ? "tool-learnMemory" : "tool-changeMemory",
            toolCallId: "call", state: "output-available", input: {}, output,
          }} />
        </MessageAvailabilityContext>
      </AccountUserIdContext>
    </QueryClientProvider>,
  );
  if (!streaming) {
    expect(getMemoryActivity).not.toHaveBeenCalled();
    expect(screen.getByRole("button")).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByRole("button"));
  }
}

it("shows the exact query on each collapsed history card, including a miss, but never invents one", () => {
  const search = { type: "tool-searchHistory", state: "output-available", output: { status: "empty" } } as const;
  const found = { status: "found", messageIds: ["message"] };
  const phrase = `"pnpm  ${"x".repeat(180)}"`;
  renderWithIntl(<>
    <MemoryToolCall streaming messageId="answer" part={{ ...search, toolCallId: "miss", input: { query: "包管理器" } }} />
    <MemoryToolCall streaming={false} messageId="answer" part={{ ...search, toolCallId: "hit", input: { query: phrase }, output: found }} />
    <MemoryToolCall streaming={false} messageId="answer" part={{ ...search, toolCallId: "old", input: {} }} />
    <MemoryToolCall streaming={false} messageId="answer" part={{ ...search, type: "tool-readHistory", toolCallId: "read",
      input: { query: "PRIVATE-read" }, output: found }} />
  </>);
  expect(screen.getByRole("button", { name: "No matching messages 包管理器" })).toHaveAttribute("aria-expanded", "false");
  const hit = screen.getByRole("button", { name: /Found past messages/ });
  expect(hit).toHaveAttribute("aria-expanded", "false");
  expect(hit.textContent).toContain(phrase);
  expect(screen.getByRole("button", { name: "No matching messages" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Read past messages" })).toBeVisible();
  expect(getMemoryActivity).not.toHaveBeenCalled();
});

it.each([false, true])("revalidates the exact source before jumping (deleted or replaced: %s)", async (stale) => {
  const source: MemorySource = { role: "user", messageId: "m", groupId: "g", topicId: "other", title: "Project", createdAt: new Date() };
  vi.mocked(getMemoryActivity).mockResolvedValueOnce({ sources: [source], changes: [] })
    .mockResolvedValue({ sources: stale ? [] : [source], changes: [] });
  renderCard({ status: "found", messageIds: ["m"] });
  const link = await screen.findByRole("button", { name: /Project · You/ });
  expect(getMemoryActivity).toHaveBeenCalledWith("t", "answer", expect.any(AbortSignal));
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

it.each(["add", "update"] as const)("keeps a live proactive %s closed until tapped, rechecking even on a paused reopen", async (action) => {
  const saved = { id: "receipt", action, content: "My work laptop runs Fedora" };
  const recheck = Promise.withResolvers<MemoryActivity>();
  vi.mocked(getMemoryActivity).mockResolvedValueOnce({ sources: [], changes: [{ ...saved, status: "applied" }] })
    .mockReturnValueOnce(recheck.promise);
  renderCard({ status: "changed", action, changeId: saved.id }, true, true);
  const toggle = screen.getByRole("button", { name: action === "add" ? "Memory saved automatically" : "Memory updated automatically" });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(getMemoryActivity).not.toHaveBeenCalled();
  fireEvent.click(toggle);
  expect(await screen.findByText(saved.content)).toBeVisible();
  expect(screen.getByRole("button", { name: "Undo" })).toBeVisible();
  fireEvent.click(toggle);
  const offline = action === "update";
  if (offline) onlineManager.setOnline(false);
  try {
    fireEvent.click(toggle);
    expect(screen.queryByText(saved.content)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  } finally {
    if (offline) onlineManager.setOnline(true);
  }
  recheck.resolve({ sources: [], changes: offline ? [] : [{ ...saved, status: "superseded", content: null }] });
  expect(await screen.findByText(offline ? "Undo expired" : "Changed again since then")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  expect(getMemoryActivity).toHaveBeenCalledTimes(2);
});

it("lazily reloads the applied version of a proactive update and refreshes it after Undo", async () => {
  const change = { id: "receipt", action: "update" as const, content: "I prefer Bun" };
  vi.mocked(getMemoryActivity).mockResolvedValueOnce({ sources: [], changes: [{ ...change, status: "applied" }] })
    .mockResolvedValue({ sources: [], changes: [{ ...change, content: null, status: "undone" }] });
  vi.mocked(mutateMemory).mockResolvedValue(undefined);
  renderCard({ status: "changed", action: "update", changeId: change.id }, false, true);
  expect(await screen.findByText(change.content)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(await screen.findByText("Change undone")).toBeVisible();
  expect(mutateMemory).toHaveBeenCalledWith("a", { changeId: change.id });
  expect(screen.queryByText(change.content)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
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
