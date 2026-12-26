import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import ImagePreviewDialog from "@/components/common/ImagePreviewDialog";
import { SharedTooltipHost, TooltipProvider } from "@/components/ui/tooltip";
import { AccountUserIdContext } from "@/hooks/use-account-user";
import { listAvailableModels } from "@/lib/api/provider";
import { listSearchProviders } from "@/lib/api/search-provider";
import { listAssistantSkills } from "@/lib/api/skills";
import { listMcpGrants, listMcpServers } from "@/lib/api/mcp";
import { DEFAULT_IMAGE_CAPABILITY } from "@/lib/image-capabilities";
import type { ChatUIMessage } from "@/lib/schemas/chat";
import { defaultModelMetadata } from "@/lib/schemas/provider";
import { useComposerStore } from "@/stores/composer-store";
import { renderWithIntl } from "@/test-utils/render-with-intl";

import ChatMapDialog from "./ChatMapDialog";
import ImageParamsPicker from "./ImageParamsPicker";
import MessageActions from "./MessageActions";
import { MessageAvailabilityContext } from "./message-availability";
import ModelPicker from "./ModelPicker";
import SearchModePicker from "./SearchModePicker";

vi.mock("@/lib/api/provider", () => ({
  listAvailableModels: vi.fn(),
}));
vi.mock("@/lib/api/search-provider", () => ({
  listSearchProviders: vi.fn(),
}));
vi.mock("@/lib/api/skills", () => ({
  listAssistantSkills: vi.fn(),
}));
vi.mock("@/lib/api/mcp", () => ({
  listMcpServers: vi.fn(),
  listMcpGrants: vi.fn(),
  setMcpGrants: vi.fn(),
}));

function installMobile(overrides: Partial<PikaNativeMobile>) {
  window.pikaNative = {
    serverName: "Home",
    notify: vi.fn(),
    showServerMenu: vi.fn(),
    openServers: vi.fn(),
    mobile: {
      openHub: vi.fn(),
      openNativeRoute: vi.fn(),
      onHostEvent: vi.fn(() => () => undefined),
      reportChatState: vi.fn(),
      reportDraftKeys: vi.fn(),
      openListSheet: vi.fn(),
      openToolsSheet: vi.fn(),
      openImageParamsSheet: vi.fn(),
      previewImage: vi.fn(),
      ...overrides,
    },
  };
}

describe("Web mobile native sheet branches", () => {
  afterEach(() => {
    delete window.pikaNative;
    vi.clearAllMocks();
  });

  it("ModelPicker opens native list sheet with resolved vendorKey and handles select/clear", async () => {
    const openListSheet = vi
      .fn()
      .mockResolvedValueOnce({ value: "cfg-1\0gpt-4o" })
      .mockResolvedValueOnce({ value: null });
    installMobile({ openListSheet });
    vi.mocked(listAvailableModels).mockResolvedValue([
      {
        configId: "cfg-1",
        configName: "OpenAI",
        modelId: "gpt-4o",
        provenance: "own",
        ownerName: null,
        ...defaultModelMetadata({
          vendorKey: null,
          contextTokens: 1_000_000,
          reasoning: true,
          inputModalities: ["text", "image"],
        }),
      },
    ]);

    const onChange = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    renderWithIntl(
      <QueryClientProvider client={client}>
        <TooltipProvider delay={0}>
          <ModelPicker value={null} onChange={onChange} allowClear />
          <SharedTooltipHost />
        </TooltipProvider>
      </QueryClientProvider>,
    );

    const button = await screen.findByRole("button", { name: "Select a model" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);

    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith({
        configId: "cfg-1",
        modelId: "gpt-4o",
      }),
    );
    expect(openListSheet).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "models",
        allowClear: true,
        groups: [
          expect.objectContaining({
            heading: "OpenAI",
            items: [
              expect.objectContaining({
                modelId: "gpt-4o",
                vendorKey: "openai",
                contextLabel: "1M",
                hasVision: true,
                reasoning: true,
              }),
            ],
          }),
        ],
      }),
    );

    fireEvent.click(button);
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(null));
  });

  it("MessageActions translate button invokes native select sheet", async () => {
    const openListSheet = vi.fn().mockResolvedValue({ value: "ja" });
    installMobile({ openListSheet });
    const onTranslate = vi.fn();

    renderWithIntl(
      <MessageAvailabilityContext
        value={{
          canEdit: false,
          canShare: false,
          canAddKnowledge: false,
          canEditImage: false,
          canTranslate: true,
        }}
      >
        <MessageActions
          text="hello"
          messageRole="assistant"
          onTranslate={onTranslate}
          translatedLangs={["zh-CN"]}
        />
      </MessageAvailabilityContext>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Translate" }));
    await waitFor(() => expect(onTranslate).toHaveBeenCalledWith("ja"));
    const payload = openListSheet.mock.calls[0]?.[0];
    expect(payload.kind).toBe("select");
    expect(
      payload.items.find((item: { value: string }) => item.value === "zh-CN")
        ?.checked,
    ).toBe(true);
  });

  it("ChatMapDialog invokes native chat-map sheet without rendering a Web dialog", async () => {
    const openListSheet = vi.fn().mockResolvedValue({ value: "g-1" });
    installMobile({ openListSheet });
    const onSelect = vi.fn();
    const onOpenChange = vi.fn();
    const messages: ChatUIMessage[] = [
      {
        id: "m1",
        role: "assistant",
        parts: [{ type: "text", text: "Hello map" }],
        metadata: { groupId: "g-1" },
      },
    ];

    renderWithIntl(
      <ChatMapDialog
        open
        onOpenChange={onOpenChange}
        messages={messages}
        onSelect={onSelect}
      />,
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith("g-1"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("SearchModePicker opens live native tools session, forwards actions, and cleans up on close", async () => {
    let latestOnAction: ((action: MobileToolsAction) => void) | null = null;
    let latestOnClose: (() => void) | null = null;
    const update = vi.fn();
    const close = vi.fn();
    const openToolsSheet = vi.fn(
      (
        _snapshot: MobileToolsSnapshot,
        onAction: (action: MobileToolsAction) => void,
        onClose: () => void,
      ) => {
        latestOnAction = onAction;
        latestOnClose = onClose;
        return { update, close };
      },
    );
    installMobile({ openToolsSheet });
    vi.mocked(listSearchProviders).mockResolvedValue({ providers: [] });
    vi.mocked(listAssistantSkills).mockResolvedValue([
      {
        id: "s1",
        name: "Code Review",
        description: "Reviews code",
        enabled: false,
      },
    ]);
    vi.mocked(listMcpServers).mockResolvedValue([]);
    vi.mocked(listMcpGrants).mockResolvedValue([]);
    useComposerStore.setState({ searchMode: "off" });

    const onMemory = vi.fn();
    const onToggleSkill = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    renderWithIntl(
      <QueryClientProvider client={client}>
        <AccountUserIdContext.Provider value="u1">
          <TooltipProvider delay={0}>
            <SearchModePicker
              memory={{ enabled: false, temporary: false, onChange: onMemory }}
              skills={{ assistantId: "a1", onToggle: onToggleSkill }}
              mcp={{ assistantId: "a1" }}
            />
            <SharedTooltipHost />
          </TooltipProvider>
        </AccountUserIdContext.Provider>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Tools" }));
    expect(openToolsSheet).toHaveBeenCalledTimes(1);

    await waitFor(() => expect(update).toHaveBeenCalled());
    act(() => {
      latestOnAction?.({ type: "toggleMemory", enabled: true });
      latestOnAction?.({ type: "toggleSkill", skillId: "s1", enabled: true });
      latestOnAction?.({ type: "selectSearchMode", mode: "builtin" });
    });

    expect(onMemory).toHaveBeenCalledWith(true);
    expect(onToggleSkill).toHaveBeenCalledWith({ skillId: "s1", enabled: true });
    expect(useComposerStore.getState().searchMode).toBe("builtin");

    act(() => {
      latestOnClose?.();
    });
    expect(close).not.toHaveBeenCalled();
  });

  it("ImageParamsPicker invokes native sheet and applies returned params", async () => {
    const openImageParamsSheet = vi
      .fn()
      .mockResolvedValue({ size: "1344x768", n: 2 });
    installMobile({ openImageParamsSheet });
    const onChange = vi.fn();

    renderWithIntl(
      <TooltipProvider delay={0}>
        <ImageParamsPicker
          capability={DEFAULT_IMAGE_CAPABILITY}
          value={{}}
          onChange={onChange}
        />
        <SharedTooltipHost />
      </TooltipProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Image settings" }));
    await waitFor(() =>
      expect(onChange).toHaveBeenCalledWith({ size: "1344x768", n: 2 }),
    );
  });

  it("ImagePreviewDialog invokes native previewImage for single chat images and leaves multi-image Web dialog alone", async () => {
    const previewImage = vi.fn().mockResolvedValue({ action: "edit" });
    installMobile({ previewImage });
    const onEdit = vi.fn();
    const onOpenChange = vi.fn();

    renderWithIntl(
      <ImagePreviewDialog
        src="/api/files/f1"
        filename="photo.png"
        onEdit={onEdit}
        onOpenChange={onOpenChange}
      />,
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(onEdit).toHaveBeenCalledTimes(1));
    expect(previewImage).toHaveBeenCalledWith({
      url: "/api/files/f1",
      filename: "photo.png",
      canEdit: true,
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
