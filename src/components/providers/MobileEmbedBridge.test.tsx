import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import Link from "next/link";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { topicKeys } from "@/components/chat/use-chat-history";
import { availableModelKeys } from "@/components/provider/use-available-models";
import { providerConfigKeys } from "@/components/provider/use-provider-configs";
import { searchProviderKeys } from "@/components/search/use-search-providers";
import { AccountUserIdContext } from "@/hooks/use-account-user";
import { fileKeys } from "@/hooks/use-file-limits";
import { knowledgeKeys } from "@/hooks/use-knowledge";
import { mcpKeys } from "@/hooks/use-mcp";
import { memoryKeys } from "@/hooks/use-memories";
import { modelPreferencesKeys } from "@/hooks/use-model-preferences";
import { skillKeys } from "@/hooks/use-skills";
import { assistantKeys } from "@/lib/api/assistant-keys";
import { consumeHitQueue } from "@/lib/search-hit-queue";
import { useComposerStore } from "@/stores/composer-store";
import { useTemporaryTopicStore } from "@/stores/temporary-topic-store";

import MobileEmbedBridge from "./MobileEmbedBridge";

const routerMock = vi.hoisted(() => ({
  replace: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => routerMock,
}));

function installMobileBridge() {
  const listeners = new Set<(event: MobileHostEvent) => void>();
  const openHub = vi.fn();
  const openNativeRoute = vi.fn();
  const reportDraftKeys = vi.fn();
  const onHostEvent = vi.fn((listener: (event: MobileHostEvent) => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  });
  window.pikaNative = {
    serverName: "Home",
    notify: vi.fn(),
    showServerMenu: vi.fn(),
    openServers: vi.fn(),
    mobile: {
      openHub,
      openNativeRoute,
      onHostEvent,
      reportChatState: vi.fn(),
      reportDraftKeys,
      openListSheet: vi.fn(),
      openToolsSheet: vi.fn(),
      openImageParamsSheet: vi.fn(),
      previewImage: vi.fn(),
    },
  };
  return {
    openNativeRoute,
    reportDraftKeys,
    emit: (event: MobileHostEvent) => {
      for (const listener of listeners) {
        listener(event);
      }
    },
  };
}

describe("MobileEmbedBridge", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    delete window.pikaNative;
  });

  it("intercepts same-origin /settings/* clicks and ignores other links", () => {
    const bridge = installMobileBridge();
    const queryClient = new QueryClient();
    const onSettingsParentClick = vi.fn();

    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <AccountUserIdContext.Provider value="u1">
          <MobileEmbedBridge />
          <div data-testid="links">
            <Link href="/settings/extensions?tab=mcp">
              <svg data-testid="mcp-icon" />
              MCP Settings
            </Link>
            <Link href="/assistant/a1">Assistant</Link>
            <Link href="/settings/general" target="_blank" rel="noreferrer">
              New Tab
            </Link>
            <Link href="/settings/files" download>
              Download
            </Link>
            <a href="https://example.com/settings/general">External</a>
          </div>
        </AccountUserIdContext.Provider>
      </QueryClientProvider>,
    );

    const wrapper = container.querySelector('[data-testid="links"]');
    wrapper?.addEventListener("click", onSettingsParentClick);

    fireEvent.click(screen.getByTestId("mcp-icon"));
    expect(bridge.openNativeRoute).toHaveBeenCalledTimes(1);
    expect(bridge.openNativeRoute).toHaveBeenCalledWith(
      "/settings/extensions?tab=mcp",
    );
    expect(onSettingsParentClick).not.toHaveBeenCalled();

    for (const name of ["Assistant", "New Tab", "Download", "External"]) {
      const link = screen.getByRole("link", { name });
      link.addEventListener("click", (e) => e.preventDefault(), { once: true });
      fireEvent.click(link);
    }
    expect(bridge.openNativeRoute).toHaveBeenCalledTimes(1);
  });

  it("handles navigate, refresh, and all invalidate domains with real QueryKeys", () => {
    const bridge = installMobileBridge();
    const queryClient = new QueryClient();
    const userId = "user-42";

    const seededKeys = {
      assistants: assistantKeys.tree(userId),
      topicDetail: topicKeys.detail(userId, "t1"),
      models: availableModelKeys.all,
      providers: providerConfigKeys.list(),
      preferences: modelPreferencesKeys.all,
      memories: memoryKeys.list(userId, "a1"),
      knowledge: knowledgeKeys.list(userId, "a1"),
      mcp: mcpKeys.servers(userId),
      skills: skillKeys.lists(userId),
      search: searchProviderKeys.list(),
      files: fileKeys.limits(),
    };
    for (const key of Object.values(seededKeys)) {
      queryClient.setQueryData(key, { ok: true });
    }

    render(
      <QueryClientProvider client={queryClient}>
        <AccountUserIdContext.Provider value={userId}>
          <MobileEmbedBridge />
        </AccountUserIdContext.Provider>
      </QueryClientProvider>,
    );

    act(() => {
      bridge.emit({ type: "navigate", path: "/assistant/a1/t2" });
      bridge.emit({ type: "refresh" });
      bridge.emit({
        type: "invalidate",
        domains: [
          "assistants",
          "topics",
          "models",
          "preferences",
          "memories",
          "knowledge",
          "mcp",
          "skills",
          "search",
          "files",
        ],
      });
    });

    expect(routerMock.replace).toHaveBeenCalledWith("/assistant/a1/t2");
    expect(routerMock.refresh).toHaveBeenCalledTimes(1);
    for (const [label, key] of Object.entries(seededKeys)) {
      expect(
        queryClient.getQueryState(key)?.isInvalidated,
        `expected ${label} query to be invalidated`,
      ).toBe(true);
    }
  });

  it("writes searchHitQueue and leaves temporary chat when navigating to a draft", () => {
    const bridge = installMobileBridge();
    const queryClient = new QueryClient();
    const beforeLeave = useTemporaryTopicStore.getState().leaveRequestCount;

    render(
      <QueryClientProvider client={queryClient}>
        <AccountUserIdContext.Provider value="u1">
          <MobileEmbedBridge />
        </AccountUserIdContext.Provider>
      </QueryClientProvider>,
    );

    act(() => {
      bridge.emit({
        type: "navigate",
        path: "/assistant/a1/t9?m=g2",
        searchHitQueue: { topicId: "t9", hits: ["g1", "g2"], current: "g2" },
      });
    });

    expect(consumeHitQueue("t9", "g2")).toEqual({ hits: ["g1", "g2"], index: 1 });
    expect(useTemporaryTopicStore.getState().leaveRequestCount).toBe(beforeLeave);

    act(() => {
      bridge.emit({ type: "navigate", path: "/assistant/a1" });
    });

    expect(useTemporaryTopicStore.getState().leaveRequestCount).toBe(
      beforeLeave + 1,
    );
  });

  it("reports draft keys on mount (including empty) and only when the key set changes", () => {
    useComposerStore.setState({ drafts: {} });
    const bridge = installMobileBridge();
    const queryClient = new QueryClient();

    render(
      <QueryClientProvider client={queryClient}>
        <AccountUserIdContext.Provider value="u1">
          <MobileEmbedBridge />
        </AccountUserIdContext.Provider>
      </QueryClientProvider>,
    );

    expect(bridge.reportDraftKeys).toHaveBeenCalledTimes(1);
    expect(bridge.reportDraftKeys).toHaveBeenLastCalledWith([]);

    act(() => {
      useComposerStore.getState().setDraft("topic:t1", "h");
    });
    expect(bridge.reportDraftKeys).toHaveBeenCalledTimes(2);
    expect(bridge.reportDraftKeys).toHaveBeenLastCalledWith(["topic:t1"]);

    // Subsequent keystrokes on the same draft do not re-emit.
    act(() => {
      useComposerStore.getState().setDraft("topic:t1", "hello world");
      useComposerStore.getState().setDraft("temp-draft:a1", "ignored");
    });
    expect(bridge.reportDraftKeys).toHaveBeenCalledTimes(2);

    act(() => {
      useComposerStore.getState().setDraft("draft:a1", "new draft");
    });
    expect(bridge.reportDraftKeys).toHaveBeenCalledTimes(3);
    expect(bridge.reportDraftKeys).toHaveBeenLastCalledWith([
      "draft:a1",
      "topic:t1",
    ]);

    act(() => {
      useComposerStore.getState().setDraft("topic:t1", "   ");
      useComposerStore.getState().setDraft("draft:a1", "");
    });
    expect(bridge.reportDraftKeys).toHaveBeenLastCalledWith([]);
  });
});
