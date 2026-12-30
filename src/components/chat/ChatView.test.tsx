import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps, Dispatch, SetStateAction } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  listTopicMessages,
  deleteTopicMessage,
  regenerateTopicMessage,
  stopChatStream,
  translateMessage,
} from "@/lib/api/chat";
import { AccountUserIdContext } from "@/hooks/use-account-user";
import { IsGuestProvider } from "@/hooks/use-is-guest";
import { generationKeys } from "@/lib/api/generation";
import { listPendingGenerationRequests } from "@/lib/pending-generation-requests";
import type { Assistant } from "@/lib/schemas/assistant";
import { defaultModelMetadata } from "@/lib/schemas/provider";
import { generationSummary } from "@/test-utils/generation-summary";
import type {
  ChatMessagesResponse,
  ChatUIMessage,
} from "@/lib/schemas/chat";
import {
  composerDraftKey,
  useComposerStore,
} from "@/stores/composer-store";
import { useTemporaryTopicStore } from "@/stores/temporary-topic-store";
import {
  renderWithIntl,
  wrapWithIntl,
} from "@/test-utils/render-with-intl";

import ChatView from "./ChatView";
import type Composer from "./Composer";
import TemporaryTopicGuard from "./TemporaryTopicGuard";
import { acquireChat, noteSendStarted, resetChatPool } from "./chat-pool";

const nav = vi.hoisted(() => ({
  pathname: "/",
  search: "",
  push: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));

vi.mock("streamdown", () => ({
  Streamdown: ({ children }: { children: string }) => <div>{children}</div>,
  // remark-unclosed-fence.ts reads the default plugin list at module scope.
  defaultRemarkPlugins: {},
}));

// Keep the plugin chunks (shiki/katex/mermaid) out of the test runtime.
vi.mock("./markdown-plugins", () => ({
  textNeedsMermaid: () => false,
  useStreamdownPlugins: () => undefined,
}));

const composerProps = vi.hoisted<{ latest?: ComponentProps<typeof Composer> }>(() => ({}));

/** Types into the mounted composer's draft, as the real Composer does. */
function typeDraft(value: string) {
  const key = composerProps.latest?.draftKey;
  if (key === undefined) {
    throw new Error("Composer is not mounted");
  }
  useComposerStore.getState().setDraft(key, value);
}

// Keep the test focused on the history/reseed plumbing.
vi.mock("./Composer", () => ({
  default: (props: ComponentProps<typeof Composer>) => {
    composerProps.latest = props;
    return null;
  },
}));
vi.mock("@/components/layout/InsetHeader", () => ({
  default: ({
    title,
    actions,
  }: {
    title?: string | null;
    actions?: React.ReactNode;
  }) => (
    <header>
      {title ? <h1>{title}</h1> : null}
      {actions}
    </header>
  ),
}));

vi.mock("@/components/assistant/use-assistants", () => ({
  useSetAssistantDefaultModel: () => ({ mutate: vi.fn(), isPending: false }),
}));

const assistantTree = vi.hoisted<{ assistants: Pick<Assistant, "id" | "contextMessageLimit">[] }>(
  () => ({ assistants: [] }),
);
vi.mock("@/hooks/use-assistant-tree", () => ({
  useAssistantTree: () => ({ data: assistantTree, isPending: false }),
}));

const availableModelsMock = vi.hoisted(() => ({
  data: [] as unknown[],
}));

vi.mock("@/components/provider/use-available-models", () => ({
  useAvailableModels: () => ({ data: availableModelsMock.data }),
}));

const modelPreferencesMock = vi.hoisted(() => ({
  data: undefined as { chat?: { providerConfigId: string; modelId: string } | null } | undefined,
}));

vi.mock("@/hooks/use-model-preferences", () => ({
  useModelPreferences: () => ({
    data: modelPreferencesMock.data,
    isPending: false,
  }),
}));

vi.mock("@/lib/api/chat", () => ({
  listTopicMessages: vi.fn(),
  stopChatStream: vi.fn(),
  deleteTopicMessage: vi.fn(),
  selectMessageVersion: vi.fn(),
  regenerateTopicMessage: vi.fn(),
  translateMessage: vi.fn(),
}));

const topicApiMocks = vi.hoisted(() => ({
  compressTopic: vi.fn(),
  deleteTopicBestEffort: vi.fn(),
  getTopic: vi.fn(),
}));

// `getTopic` is stubbed so the compression boundary the detail query returns
// can drive the list marker; the rest of the topic API stays real.
vi.mock("@/lib/api/topic", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/topic")>();
  return {
    ...actual,
    compressTopic: topicApiMocks.compressTopic,
    deleteTopicBestEffort: topicApiMocks.deleteTopicBestEffort,
    getTopic: topicApiMocks.getTopic,
  };
});

type TopicDataPart = {
  type: string;
  data: { topicId: string; streamId: string };
};

const captured = vi.hoisted(() => ({
  onData: undefined as ((part: TopicDataPart) => void) | undefined,
  setMessages: undefined as
    | Dispatch<SetStateAction<ChatUIMessage[]>>
    | undefined,
  sendMessage: undefined as ((...args: never[]) => void) | undefined,
  clearError: undefined as (() => void) | undefined,
  status: "ready" as "ready" | "submitted" | "streaming" | "error",
  error: undefined as Error | undefined,
  initialMessages: undefined as ChatUIMessage[] | undefined,
  resumeStream: vi.fn(async () => undefined),
  // Per-chat message store: the real Chat owns its messages, so switching
  // the pooled chat (draft ↔ created topic ↔ other topic) swaps them.
  chatMessages: new Map<object, ChatUIMessage[]>(),
}));

vi.mock("@ai-sdk/react", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  // Stand-in for the SDK's Chat: the pool constructs it directly, so the
  // mock must export it alongside useChat.
  class FakeChat {
    id: string;
    onData?: (part: TopicDataPart) => void;
    onFinish?: (event: { isError: boolean }) => void;
    onError?: (error: Error) => void;
    constructor(options: {
      id?: string;
      onData?: (part: TopicDataPart) => void;
      onFinish?: (event: { isError: boolean }) => void;
      onError?: (error: Error) => void;
    }) {
      this.id = options.id ?? "test";
      this.onData = options.onData;
      this.onFinish = options.onFinish;
      this.onError = options.onError;
    }
    get status() {
      return captured.status;
    }
    // The real SDK's reconnect entry point. Tests assert whether discovery
    // opened one (and that a manual regeneration did not).
    resumeStream = captured.resumeStream;
  }
  return {
    Chat: FakeChat,
    useChat: (options: { chat?: FakeChat }) => {
      const chat = options.chat;
      const [messages, setMessagesState] = React.useState<ChatUIMessage[]>(
        () => {
          const initial =
            (chat && captured.chatMessages.get(chat)) ??
            captured.initialMessages ??
            [];
          // Record the initial messages as this chat's own, so the
          // adoption effect below does not clobber them on mount.
          if (chat) {
            captured.chatMessages.set(chat, initial);
          }
          return initial;
        },
      );
      const [error, setError] = React.useState<Error | undefined>(
        captured.error,
      );
      // Swapping the pooled chat adopts that chat's messages, like the real
      // hook subscribing to a different Chat instance.
      React.useEffect(() => {
        setMessagesState((chat && captured.chatMessages.get(chat)) ?? []);
      }, [chat]);
      captured.onData = (part) => chat?.onData?.(part);
      // Stable per chat, like the real hook: an unstable setter would
      // re-fire ChatView's seed effect every render.
      const setMessages = React.useCallback<
        Dispatch<SetStateAction<ChatUIMessage[]>>
      >(
        (update) => {
          setMessagesState((current) => {
            const next =
              typeof update === "function" ? update(current) : update;
            if (chat) {
              captured.chatMessages.set(chat, next);
            }
            return next;
          });
        },
        [chat],
      );
      captured.setMessages = setMessages;
      // Mirrors the real hook: clearing is explicit, nothing else resets it.
      // Created once — the real `clearError` is a stable method, and a fresh
      // spy per render would hide the call from the assertion.
      const clearErrorRef = React.useRef<(() => void) | null>(null);
      clearErrorRef.current ??= vi.fn(() => setError(undefined));
      captured.clearError = clearErrorRef.current;
      // Same stability rule as clearError: one spy per mounted hook, or the
      // assertion never sees the call.
      const sendMessageRef = React.useRef<ReturnType<typeof vi.fn> | null>(
        null,
      );
      sendMessageRef.current ??= vi.fn();
      captured.sendMessage =
        sendMessageRef.current as (...args: never[]) => void;
      return {
        messages,
        status: captured.status,
        error,
        sendMessage: sendMessageRef.current,
        stop: vi.fn().mockResolvedValue(undefined),
        setMessages,
        clearError: clearErrorRef.current,
      };
    },
  };
});

// The chat pool is module state: without a reset, chats (and their pooled
// messages) leak across tests.
beforeEach(() => {
  captured.chatMessages.clear();
  captured.initialMessages = undefined;
  captured.status = "ready";
  captured.error = undefined;
  resetChatPool();
  captured.resumeStream.mockClear();
  window.sessionStorage.clear();
});

const attachmentMocks = vi.hoisted(() => ({
  addFiles: vi.fn(),
  attachments: [] as import("@/stores/composer-store").StagedAttachment[],
}));

// Composer is stubbed out above; the drop zone on the content root needs an
// observable addFiles, so the attachment hook is stubbed too.
vi.mock("./use-composer-attachments", async (importOriginal) => {
  // Keep the real slot-count helper: the message editor imports it too.
  const actual =
    await importOriginal<typeof import("./use-composer-attachments")>();
  return {
    ...actual,
    useComposerAttachments: () => ({
      attachments: attachmentMocks.attachments,
      addFiles: attachmentMocks.addFiles,
      removeAttachment: vi.fn(),
      retryAttachment: vi.fn(),
      clearAttachments: vi.fn(),
      restoreAttachments: vi.fn(),
      stageReference: vi.fn(),
    }),
  };
});

type StoredMessage = ChatMessagesResponse["messages"][number];

function userMessage(id: string, text: string): StoredMessage {
  return {
    id,
    role: "user",
    parts: [{ type: "text", text }],
    metadata: { createdAt: new Date().toISOString() },
  };
}

function assistantVersion(
  id: string,
  text: string,
  versionIndex: number,
  versionIds: string[],
): StoredMessage {
  return {
    id,
    role: "assistant",
    parts: [{ type: "text", text }],
    metadata: {
      groupId: "g1",
      createdAt: new Date().toISOString(),
      versionIndex,
      versionCount: versionIds.length,
      versionIds,
    },
  };
}

/** An assistant message mid-stream: no outcome stamped yet. */
function assistantDraft(id: string, text: string): StoredMessage {
  return {
    id,
    role: "assistant",
    parts: [{ type: "text", text }],
    metadata: { createdAt: new Date().toISOString() },
  };
}

function renderChatView(
  props?: { assistantId?: string; topicId?: string },
  options?: { userId?: string | null },
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = renderWithIntl(
    <QueryClientProvider client={client}>
      {options?.userId ? (
        // Only tests about account-scoped discovery opt in: wrapping
        // unconditionally would change the tree shape, and the tests that
        // re-render the app by hand would then remount ChatView and lose its
        // session-created topic state.
        <AccountUserIdContext.Provider value={options.userId}>
          <ChatView {...props} />
        </AccountUserIdContext.Provider>
      ) : (
        <ChatView {...props} />
      )}
    </QueryClientProvider>,
  );
  return { client, ...view };
}

describe("ChatView session-created topic history (B8)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    nav.pathname = "/";
  });

  it("adopts the topic URL through Next's history patch by passing null state", () => {
    // Forwarding window.history.state (which carries Next's __NA marker)
    // makes Next's replaceState patch skip the router sync entirely, so the
    // New topic button becomes a same-page no-op. null keeps the patch active.
    const replaceSpy = vi.spyOn(window.history, "replaceState");
    renderChatView({ assistantId: "a1" });

    act(() => {
      captured.onData?.({
        type: "data-topic",
        data: { topicId: "t1", streamId: "s1" },
      });
    });

    expect(replaceSpy).toHaveBeenCalledWith(null, "", "/assistant/a1/t1");
    replaceSpy.mockRestore();
  });

  it("enables the history query for the created topic and reseeds version metadata without a refresh", async () => {
    // While the first reply is streaming, the server has nothing (or only a
    // partial view) persisted yet.
    vi.mocked(listTopicMessages).mockResolvedValue({ messages: [] });
    vi.mocked(deleteTopicMessage).mockResolvedValue(undefined);
    renderChatView();

    // Simulate the locally streamed first exchange, then the server
    // announcing the new topic id (history.replaceState would not re-render
    // the route, so the topicId prop stays undefined).
    act(() => {
      captured.setMessages?.([
        userMessage("u1", "question"),
        assistantVersion("srv-a1", "first answer", 1, ["srv-a1"]),
      ]);
    });
    act(() => {
      captured.onData?.({
        type: "data-topic",
        data: { topicId: "t1", streamId: "s1" },
      });
    });

    // The history query is driven by the effective topic id, not the route
    // prop — it must fire for the session-created topic.
    await waitFor(() => {
      expect(listTopicMessages).toHaveBeenCalledWith("t1");
    });
    // The mid-session fetch must not clobber the live streamed messages
    // (the seed effect is pre-armed for the created topic).
    await waitFor(() => {
      expect(listTopicMessages).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText("first answer")).toBeInTheDocument();

    // A message action (delete here stands in for the post-regenerate
    // reseed): the teardown reseed delivers the persisted version metadata.
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: [
        userMessage("u1", "question"),
        assistantVersion("srv-a2", "second answer", 2, ["srv-a1", "srv-a2"]),
      ],
    });

    const article = screen.getByRole("article", { name: "Assistant" });
    fireEvent.click(
      within(article).getByRole("button", { name: "More actions" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    // Without the B8 fix the reseed never ran for a session-created topic
    // and the switcher only appeared after a refresh.
    expect(
      await screen.findByRole("group", { name: "Version 2 of 2" }),
    ).toHaveTextContent("2/2");
    expect(screen.getByText("second answer")).toBeInTheDocument();
  });

  it("restores a promoted topic when Back from provider settings remounts the draft page", async () => {
    nav.pathname = "/assistant/a1/t1";
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: [userMessage("u1", "before settings")],
    });
    renderChatView();

    expect(await screen.findByText("before settings")).toBeInTheDocument();
    expect(composerProps.latest?.draftKey).toBe(composerDraftKey("t1", "a1", false));
    expect(screen.getByRole("link", { name: "New topic" })).toHaveAttribute("href", "/assistant/a1");
  });

  it("hides the assistant picker once a session-created topic exists", async () => {
    vi.mocked(listTopicMessages).mockResolvedValue({ messages: [] });
    const view = renderChatView();
    expect(composerProps.latest?.showAssistantPicker).toBe(true);
    expect(composerProps.latest?.onOpenChatMap).toBeUndefined();
    expect(composerProps.latest?.onCompress).toBeUndefined();

    act(() => {
      captured.onData?.({
        type: "data-topic",
        data: { topicId: "t1", streamId: "s1" },
      });
    });
    // The topic now belongs to a fixed assistant; the picker must go away
    // even though the route never re-rendered (replaceState only).
    expect(composerProps.latest?.showAssistantPicker).toBe(false);

    // Leaving the session-created topic resets to a fresh draft, and the
    // picker comes back.
    nav.pathname = "/assistant/a1/t1";
    view.rerender(
      wrapWithIntl(
        <QueryClientProvider client={view.client}>
          <ChatView />
        </QueryClientProvider>,
      ),
    );
    nav.pathname = "/";
    view.rerender(
      wrapWithIntl(
        <QueryClientProvider client={view.client}>
          <ChatView />
        </QueryClientProvider>,
      ),
    );
    await waitFor(() => {
      expect(composerProps.latest?.showAssistantPicker).toBe(true);
    });
  });

  it("resets to a clean draft when the URL leaves the session-created topic", async () => {
    // After history.replaceState moved the URL to the created topic, the
    // router still holds the draft route tree, so the New topic button
    // navigates without remounting this view.
    vi.mocked(listTopicMessages).mockResolvedValue({ messages: [] });
    nav.pathname = "/assistant/a1";
    const view = renderChatView({ assistantId: "a1" });

    act(() => {
      captured.setMessages?.([
        userMessage("u1", "question"),
        assistantVersion("srv-a1", "first answer", 1, ["srv-a1"]),
      ]);
    });
    act(() => {
      captured.onData?.({
        type: "data-topic",
        data: { topicId: "t1", streamId: "s1" },
      });
    });

    // The replaceState'd topic URL becomes visible to the router.
    nav.pathname = "/assistant/a1/t1";
    view.rerender(
      wrapWithIntl(
        <QueryClientProvider client={view.client}>
          <ChatView assistantId="a1" />
        </QueryClientProvider>,
      ),
    );
    expect(screen.getByText("first answer")).toBeInTheDocument();

    // /new navigates to the same draft URL as the sidebar, without a send or remount.
    act(() => composerProps.latest?.onNewTopic?.());
    expect(nav.push).toHaveBeenCalledWith("/assistant/a1");
    expect(captured.sendMessage).not.toHaveBeenCalled();
    nav.pathname = "/assistant/a1";
    view.rerender(
      wrapWithIntl(
        <QueryClientProvider client={view.client}>
          <ChatView assistantId="a1" />
        </QueryClientProvider>,
      ),
    );

    await waitFor(() => {
      expect(screen.queryByText("first answer")).toBeNull();
      expect(screen.queryByText("question")).toBeNull();
    });
  });
});

describe("ChatView background stream resume", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    nav.pathname = "/assistant/a1/t1";
    captured.status = "streaming";
  });

  it("shows the pooled in-flight messages immediately, and a stale history fetch cannot clobber them", async () => {
    // A stream for t1 is still running in the pool: its accumulated
    // messages live on the pooled chat.
    const pooled = acquireChat("t1");
    captured.chatMessages.set(pooled.chat as unknown as object, [
      userMessage("u1", "question"),
      assistantDraft("srv-a1", "partial ans"),
    ]);
    noteSendStarted("t1");
    // The history fetch for t1 lags behind the live stream.
    let resolveHistory: ((data: ChatMessagesResponse) => void) | undefined;
    vi.mocked(listTopicMessages).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveHistory = resolve;
        }),
    );

    renderChatView({ assistantId: "a1", topicId: "t1" });

    // No loading veil over a live chat: the partial answer is already there.
    expect(screen.getByText("partial ans")).toBeInTheDocument();
    expect(screen.queryByText("Loading conversation…")).toBeNull();

    // The belated history response (missing the in-flight answer) must not
    // wipe the live messages.
    await act(async () => {
      resolveHistory?.({ messages: [userMessage("u1", "question")] });
    });
    await waitFor(() => {
      expect(screen.getByText("partial ans")).toBeInTheDocument();
    });
  });
});

describe("ChatView message delete", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    nav.pathname = "/assistant/a1/t1";
  });

  async function clickDelete(articleName: string) {
    const article = await screen.findByRole("article", { name: articleName });
    fireEvent.click(
      within(article).getByRole("button", { name: "More actions" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
  }

  it("keeps the row mounted while the reseed is in flight when the group has remaining versions", async () => {
    const v1 = assistantVersion("srv-a1", "first answer", 1, [
      "srv-a1",
      "srv-a2",
    ]);
    let resolveReseed:
      | ((value: { messages: StoredMessage[] }) => void)
      | undefined;
    vi.mocked(listTopicMessages)
      // Initial history seed.
      .mockResolvedValueOnce({ messages: [userMessage("u1", "question"), v1] })
      // The delete teardown reseed: held back so the mid-flight state is
      // observable.
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveReseed = resolve;
          }),
      );
    vi.mocked(deleteTopicMessage).mockResolvedValue(undefined);
    renderChatView({ assistantId: "a1", topicId: "t1" });
    await screen.findByText("first answer");

    await clickDelete("Assistant");
    await waitFor(() => {
      expect(deleteTopicMessage).toHaveBeenCalledWith("t1", "srv-a1");
    });

    // No blank window: the row keeps showing the deleted version until the
    // reseed delivers the server's fallback selection.
    expect(screen.getByText("first answer")).toBeInTheDocument();

    await act(async () => {
      resolveReseed?.({
        messages: [
          userMessage("u1", "question"),
          assistantVersion("srv-a2", "second answer", 2, ["srv-a2"]),
        ],
      });
    });
    expect(await screen.findByText("second answer")).toBeInTheDocument();
    expect(screen.queryByText("first answer")).toBeNull();
  });

  it("removes the row at once when the deleted version was the group's last one", async () => {
    const only = assistantVersion("srv-a1", "only answer", 1, ["srv-a1"]);
    vi.mocked(listTopicMessages)
      .mockResolvedValueOnce({
        messages: [userMessage("u1", "question"), only],
      })
      // Reseed hangs: the local removal must not depend on it.
      .mockImplementationOnce(() => new Promise(() => {}));
    vi.mocked(deleteTopicMessage).mockResolvedValue(undefined);
    renderChatView({ assistantId: "a1", topicId: "t1" });
    await screen.findByText("only answer");

    await clickDelete("Assistant");
    await waitFor(() => {
      expect(screen.queryByText("only answer")).toBeNull();
    });
  });
});

describe("ChatView attachment drop zone", () => {
  beforeEach(() => {
    nav.pathname = "/assistant/a1";
    attachmentMocks.addFiles.mockClear();
  });

  function contentRoot(container: HTMLElement): HTMLElement {
    // The view's root holds the chat column and, beside it, the preview.
    return container.firstElementChild?.firstElementChild as HTMLElement;
  }

  it("shows the drop overlay while files are dragged over the content area", () => {
    const { container } = renderChatView({ assistantId: "a1" });
    const root = contentRoot(container);
    expect(screen.queryByText("Release to attach files")).toBeNull();

    fireEvent.dragEnter(root, { dataTransfer: { types: ["Files"] } });
    expect(screen.getByText("Release to attach files")).toBeInTheDocument();

    fireEvent.dragLeave(root, { dataTransfer: { types: ["Files"] } });
    expect(screen.queryByText("Release to attach files")).toBeNull();
  });

  it("keeps the overlay through nested enter/leave pairs from child elements", () => {
    const { container } = renderChatView({ assistantId: "a1" });
    const root = contentRoot(container);

    fireEvent.dragEnter(root, { dataTransfer: { types: ["Files"] } });
    // Crossing into a child fires another enter; leaving the child must not
    // hide the overlay while the pointer is still inside the zone.
    fireEvent.dragEnter(root, { dataTransfer: { types: ["Files"] } });
    fireEvent.dragLeave(root, { dataTransfer: { types: ["Files"] } });
    expect(screen.getByText("Release to attach files")).toBeInTheDocument();

    fireEvent.dragLeave(root, { dataTransfer: { types: ["Files"] } });
    expect(screen.queryByText("Release to attach files")).toBeNull();
  });

  it("routes dropped files to the composer attachments and hides the overlay", () => {
    const { container } = renderChatView({ assistantId: "a1" });
    const root = contentRoot(container);

    fireEvent.dragEnter(root, { dataTransfer: { types: ["Files"] } });
    const file = new File(["x"], "dropped.txt", { type: "text/plain" });
    fireEvent.drop(root, {
      dataTransfer: { types: ["Files"], files: [file] },
    });

    expect(attachmentMocks.addFiles).toHaveBeenCalledWith([file]);
    expect(screen.queryByText("Release to attach files")).toBeNull();
  });

  it("ignores drags that carry no files", () => {
    const { container } = renderChatView({ assistantId: "a1" });
    const root = contentRoot(container);

    fireEvent.dragEnter(root, { dataTransfer: { types: ["text/plain"] } });
    fireEvent.drop(root, {
      dataTransfer: { types: ["text/plain"], files: [] },
    });

    expect(screen.queryByText("Release to attach files")).toBeNull();
    expect(attachmentMocks.addFiles).not.toHaveBeenCalled();
  });

  it("refuses a drop during a new topic's first send until the topic exists", () => {
    vi.mocked(listTopicMessages).mockResolvedValue({ messages: [] });
    captured.status = "streaming";
    const { container } = renderChatView({ assistantId: "a1" });
    const root = contentRoot(container);

    fireEvent.dragEnter(root, { dataTransfer: { types: ["Files"] } });
    expect(screen.queryByText("Release to attach files")).toBeNull();

    const file = new File(["x"], "dropped.txt", { type: "text/plain" });
    fireEvent.drop(root, {
      dataTransfer: { types: ["Files"], files: [file] },
    });
    expect(attachmentMocks.addFiles).not.toHaveBeenCalled();

    act(() => {
      captured.onData?.({
        type: "data-topic",
        data: { topicId: "t1", streamId: "s1" },
      });
    });
    fireEvent.dragEnter(root, { dataTransfer: { types: ["Files"] } });
    expect(screen.getByText("Release to attach files")).toBeInTheDocument();
    fireEvent.drop(root, {
      dataTransfer: { types: ["Files"], files: [file] },
    });
    expect(attachmentMocks.addFiles).toHaveBeenCalledWith([file]);
  });

  it("withholds edit-this-image during a new topic's first send until the topic exists", () => {
    vi.mocked(listTopicMessages).mockResolvedValue({ messages: [] });
    captured.status = "streaming";
    captured.initialMessages = [
      {
        id: "u1",
        role: "user",
        parts: [
          {
            type: "file",
            url: "/api/files/f1",
            mediaType: "image/png",
            filename: "cat.png",
          },
        ],
      },
    ];
    renderChatView({ assistantId: "a1" });
    expect(screen.queryByRole("button", { name: "Edit this image" })).toBeNull();

    act(() => {
      captured.onData?.({
        type: "data-topic",
        data: { topicId: "t1", streamId: "s1" },
      });
    });
    expect(
      screen.getByRole("button", { name: "Edit this image" }),
    ).toBeInTheDocument();
  });
});

describe("ChatView send file parts", () => {
  const testModel = {
    configId: "c1",
    providerId: "p1",
    modelId: "m1",
    displayName: "GPT-5",
    ...defaultModelMetadata(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    nav.pathname = "/assistant/a1/t1";
    availableModelsMock.data = [testModel];
    useComposerStore.setState({
      pickedModel: { configId: "c1", modelId: "m1" },
    });
    topicApiMocks.getTopic.mockResolvedValue({
      id: "t1",
      title: "Chat",
      assistantId: "a1",
      assistant: { id: "a1", name: "Helper", icon: null },
      summaryUpToMessageId: null,
    });
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: [
        userMessage("u1", "question"),
        // Carries the model pair so the composer-model seeding effect keeps
        // the store pick (c1/m1) instead of resetting it to null.
        {
          id: "srv-a1",
          role: "assistant",
          parts: [{ type: "text", text: "answer" }],
          metadata: {
            createdAt: new Date().toISOString(),
            providerConfigId: "c1",
            modelId: "m1",
          },
        },
      ],
    });
  });

  afterEach(() => {
    availableModelsMock.data = [];
    attachmentMocks.attachments = [];
    useComposerStore.setState({ pickedModel: null });
  });

  it("holds the send while the chips exceed the per-message cap", async () => {
    const chips = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        id: `att-${index}`,
        filename: `f-${index}.txt`,
        mediaType: "text/plain",
        status: "ready" as const,
        url: `/api/files/file-${index}`,
      }));
    // A failed send restores its chips next to ones added meanwhile.
    attachmentMocks.attachments = chips(6);
    const view = renderChatView({ assistantId: "a1", topicId: "t1" });
    await screen.findByRole("article", { name: "You" });
    expect(composerProps.latest?.canSend).toBe(false);

    attachmentMocks.attachments = chips(5);
    view.rerender(
      wrapWithIntl(
        <QueryClientProvider client={view.client}>
          <ChatView assistantId="a1" topicId="t1" />
        </QueryClientProvider>,
      ),
    );
    expect(composerProps.latest?.canSend).toBe(true);
  });

  it("carries sizeBytes on the outgoing file parts so the optimistic card shows the size", async () => {
    attachmentMocks.attachments = [
      {
        id: "att-1",
        filename: "notes.txt",
        mediaType: "text/plain",
        sizeBytes: 2048,
        status: "ready",
        url: "/api/files/file-1",
      },
    ];
    renderChatView({ assistantId: "a1", topicId: "t1" });
    await screen.findByRole("article", { name: "You" });

    act(() => {
      composerProps.latest?.onSend?.();
    });

    expect(captured.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        parts: [
          expect.objectContaining({
            type: "file",
            url: "/api/files/file-1",
            mediaType: "text/plain",
            filename: "notes.txt",
            sizeBytes: 2048,
          }),
        ],
      }),
      expect.anything(),
    );
  });

  it("sends the draft's quote between the files and the text, then clears it", async () => {
    attachmentMocks.attachments = [
      {
        id: "att-1",
        filename: "notes.txt",
        mediaType: "text/plain",
        sizeBytes: 2048,
        status: "ready",
        url: "/api/files/file-1",
      },
    ];
    const quote = { messageKey: "g1", text: "answer", offset: 0 };
    useComposerStore.setState({
      drafts: { "topic:t1": "why?" },
      quotes: { "topic:t1": quote },
    });
    renderChatView({ assistantId: "a1", topicId: "t1" });
    await screen.findByRole("article", { name: "You" });

    act(() => {
      composerProps.latest?.onSend?.();
    });

    expect(captured.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        parts: [
          expect.objectContaining({ type: "file" }),
          { type: "data-quote", data: quote },
          { type: "text", text: "why?" },
        ],
      }),
      expect.anything(),
    );
    expect(useComposerStore.getState().quotes["topic:t1"]).toBeNull();
  });
});

describe("ChatView failure rendering", () => {
  const STREAM_ERROR_TEXT = JSON.stringify(
    {
      message: "No available channel for model gpt-5.6-luna",
      code: "model_not_found",
    },
    null,
    2,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    nav.pathname = "/";
    vi.mocked(listTopicMessages).mockResolvedValue({ messages: [] });
  });

  it("shows the stream failure's reason at once, not the generic caption", () => {
    captured.status = "error";
    captured.error = new Error(STREAM_ERROR_TEXT);
    captured.initialMessages = [
      userMessage("u1", "question"),
      assistantDraft("a1", ""),
    ];

    renderChatView({ assistantId: "a1" });

    // The error text is the same string the server persisted, so the
    // transcript never falls back to "the model failed to respond".
    expect(screen.queryByText("The model failed to respond.")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain(
      "No available channel for model gpt-5.6-luna",
    );
  });

  it("releases the latched send error so it cannot flash back mid-request", async () => {
    captured.status = "error";
    captured.error = new Error(STREAM_ERROR_TEXT);
    captured.initialMessages = [
      userMessage("u1", "question"),
      assistantDraft("a1", ""),
    ];

    renderChatView({ assistantId: "a1" });

    await waitFor(() => expect(captured.clearError).toHaveBeenCalled());

    // A regenerate swaps the failed message for an outcome-less placeholder.
    // While the send error was still latched, that made the banner reappear
    // for the whole request.
    act(() => {
      captured.setMessages?.([
        userMessage("u1", "question"),
        {
          id: "regen-placeholder:a1",
          role: "assistant",
          parts: [],
          metadata: {},
        },
      ]);
    });

    expect(screen.queryByText("Unable to send the message")).toBeNull();
  });

  it("keeps the banner for a pre-stream failure, which leaves no message behind", async () => {
    captured.status = "error";
    captured.error = new Error(
      JSON.stringify({
        error: { code: "NOT_FOUND", messageKey: "topic.notFound" },
      }),
    );
    captured.initialMessages = [userMessage("u1", "question")];

    renderChatView({ assistantId: "a1" });

    expect(await screen.findByText("Topic not found")).toBeInTheDocument();
    expect(captured.clearError).not.toHaveBeenCalled();
  });
});

describe("ChatView edit-and-regenerate", () => {
  const testModel = {
    configId: "c1",
    providerId: "p1",
    modelId: "m1",
    displayName: "GPT-5",
    ...defaultModelMetadata(),
  };

  /** Minimal UI message stream carrying one text reply. */
  function streamResponse(messageId: string, text: string): Response {
    const encoder = new TextEncoder();
    const frames = [
      { type: "start", messageId },
      { type: "text-start", id: "p1" },
      { type: "text-delta", id: "p1", delta: text },
      { type: "text-end", id: "p1" },
      { type: "finish" },
    ];
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const frame of frames) {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(frame)}\n\n`),
          );
        }
        controller.close();
      },
    });
    return new Response(stream, {
      headers: { "x-pika-stream-id": "rs-edit-1" },
    });
  }

  /** Assistant message carrying the model pair that seeds the composer pick,
   * and its own version group (the edit placeholder takes it over). */
  function assistantWithModel(id: string, text: string): ChatUIMessage {
    return {
      id,
      role: "assistant",
      parts: [{ type: "text", text }],
      metadata: {
        createdAt: new Date().toISOString(),
        providerConfigId: "c1",
        modelId: "m1",
        groupId: `g-${id}`,
      },
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    nav.pathname = "/assistant/a1/t1";
    availableModelsMock.data = [testModel];
    useComposerStore.setState({
      pickedModel: { configId: "c1", modelId: "m1" },
    });
    topicApiMocks.getTopic.mockResolvedValue({
      id: "t1",
      title: "Chat",
      assistantId: "a1",
      assistant: { id: "a1", name: "Helper", icon: null },
      summaryUpToMessageId: null,
    });
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: [
        userMessage("u1", "question"),
        assistantWithModel("srv-a1", "answer"),
      ],
    });
  });

  afterEach(() => {
    availableModelsMock.data = [];
    useComposerStore.setState({ pickedModel: null });
  });

  async function openEditorAndSubmit(text: string) {
    const article = await screen.findByRole("article", { name: "You" });
    fireEvent.click(
      within(article).getByRole("button", { name: "Edit message" }),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Edit message" }), {
      target: { value: text },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
  }

  it("swaps in the edited version, shows the placeholder immediately, and posts the edit payload against the clicked message id (R5/R6)", async () => {
    let resolveRegen: ((value: Response) => void) | undefined;
    vi.mocked(regenerateTopicMessage).mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveRegen = resolve;
        }),
    );
    renderChatView({ assistantId: "a1", topicId: "t1" }, { userId: "member" });
    act(() => composerProps.latest?.skills?.onSelect({ id: "y", name: "Weekly" }));
    await openEditorAndSubmit("edited question");

    // Immediate feedback (R6): the new version is in place and the answer
    // slot shows the thinking placeholder before the POST resolves.
    expect(screen.getByText("edited question")).toBeInTheDocument();
    expect(screen.queryByText("question")).toBeNull();
    expect(screen.getByText("Thinking…")).toBeInTheDocument();

    await waitFor(() => expect(regenerateTopicMessage).toHaveBeenCalled());
    const call = vi.mocked(regenerateTopicMessage).mock.calls[0];
    expect(call?.[0]).toBe("t1");
    // The path parameter addresses the clicked (pre-edit) message…
    expect(call?.[1]).toBe("u1");
    // …while the body carries the client-minted new version in `edit`, with
    // the composer's current model (R5/AC7).
    expect(call?.[2]).toMatchObject({
      providerConfigId: "c1",
      modelId: "m1",
      searchMode: "off",
      edit: {
        role: "user",
        parts: [{ type: "text", text: "edited question" }],
      },
    });
    expect(call?.[2].skillId).toBe("y");
    expect(call?.[2].edit).not.toHaveProperty("skillId");
    expect(composerProps.latest?.skills?.selected?.id).toBe("y");
    const editId = call?.[2].edit?.id;
    expect(editId).toBeDefined();
    expect(editId).not.toBe("u1");

    // Server truth for the post-edit reseed: the edited version is selected
    // in the same user group; the regenerated answer joins the answer group
    // as its newest version.
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: [
        {
          id: editId as string,
          role: "user",
          parts: [{ type: "text", text: "edited question" }],
          metadata: {
            createdAt: new Date().toISOString(),
            groupId: "u1",
            versionIndex: 2,
            versionCount: 2,
            versionIds: ["u1", editId as string],
          },
        },
        assistantVersion("srv-a2", "new answer", 2, ["srv-a1", "srv-a2"]),
      ],
    });

    await act(async () => {
      resolveRegen?.(streamResponse("srv-a2", "new answer"));
    });

    expect(composerProps.latest?.skills?.selected).toBeUndefined();
    // After the teardown reseed both groups show their newest version with
    // the version switcher (AC3/AC5).
    await waitFor(() => {
      expect(screen.getByText("new answer")).toBeInTheDocument();
      expect(
        within(screen.getByRole("article", { name: "Assistant" })).getByRole(
          "group",
          { name: "Version 2 of 2" },
        ),
      ).toBeInTheDocument();
    });
    expect(
      within(screen.getByRole("article", { name: "You" })).getByRole("group", {
        name: "Version 2 of 2",
      }),
    ).toBeInTheDocument();
  });

  it("restores the pre-edit message and shows a parsed error when the request fails before streaming (AC8)", async () => {
    vi.mocked(regenerateTopicMessage).mockRejectedValue({
      error: { code: "VALIDATION_FAILED", messageKey: "model.notAvailable" },
    });
    renderChatView({ assistantId: "a1", topicId: "t1" }, { userId: "member" });
    act(() => composerProps.latest?.skills?.onSelect({ id: "y", name: "Weekly" }));
    await openEditorAndSubmit("edited question");

    // The pre-edit version and its answer come back; the placeholder and the
    // optimistic version are gone, and the error is the localized envelope
    // message, not raw JSON.
    await screen.findByText("Selected model is not available");
    expect(composerProps.latest?.skills?.selected?.id).toBe("y");
    expect(screen.getByText("question")).toBeInTheDocument();
    expect(screen.getByText("answer")).toBeInTheDocument();
    expect(screen.queryByText("edited question")).toBeNull();
    expect(screen.queryByText("Thinking…")).toBeNull();
  });

  it("hides the edit entry while a turn is in flight (R8)", async () => {
    captured.initialMessages = [userMessage("u1", "question")];
    captured.status = "streaming";
    renderChatView({ assistantId: "a1", topicId: "t1" });
    const article = await screen.findByRole("article", { name: "You" });
    expect(
      within(article).queryByRole("button", { name: "Edit message" }),
    ).not.toBeInTheDocument();
  });

  it("hides the edit entry inside the compressed zone (R8)", async () => {
    topicApiMocks.getTopic.mockResolvedValue({
      id: "t1",
      title: "Chat",
      assistantId: "a1",
      assistant: { id: "a1", name: "Helper", icon: null },
      summaryUpToMessageId: "u1",
    });
    renderChatView({ assistantId: "a1", topicId: "t1" });
    const article = await screen.findByRole("article", { name: "You" });
    // The boundary arrives with the topic detail; the lock then hides the
    // entry (the server 409 stays the backstop).
    await waitFor(() => {
      expect(
        within(article).queryByRole("button", { name: "Edit message" }),
      ).not.toBeInTheDocument();
    });
    expect(
      screen.getByText("Earlier conversation compressed"),
    ).toBeInTheDocument();
  });
});

describe("ChatView translation progress (R5)", () => {
  const testModel = {
    configId: "c1",
    configName: "Test provider",
    modelId: "m1",
    provenance: "own" as const,
    ownerName: null,
    ...defaultModelMetadata(),
  };

  /** Assistant message carrying the model pair that seeds the composer pick,
   * so the translate action is available without touching the Composer. */
  function seededAssistant(id: string, text: string): StoredMessage {
    return {
      id,
      role: "assistant",
      parts: [{ type: "text", text }],
      metadata: {
        groupId: "g1",
        createdAt: new Date().toISOString(),
        versionIndex: 1,
        versionCount: 1,
        versionIds: [id],
        providerConfigId: "c1",
        modelId: "m1",
      },
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    nav.pathname = "/assistant/a1/t1";
    availableModelsMock.data = [testModel];
  });

  afterEach(() => {
    availableModelsMock.data = [];
    useComposerStore.setState({ pickedModel: null });
  });

  it("shows the pending placeholder from menu pick until the translation lands", async () => {
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: [
        userMessage("u1", "question"),
        seededAssistant("srv-a1", "answer"),
      ],
    });
    let resolveTranslation:
      | ((value: { translation: string }) => void)
      | undefined;
    vi.mocked(translateMessage).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveTranslation = resolve;
        }),
    );
    useComposerStore.setState({
      pickedModel: { configId: "c1", modelId: "m1" },
    });

    renderChatView({ assistantId: "a1", topicId: "t1" });

    const article = await screen.findByRole("article", { name: "Assistant" });
    fireEvent.click(within(article).getByRole("button", { name: "Translate" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "日本語" }));

    // The placeholder appears as soon as the request is in flight.
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Translating to 日本語",
      );
    });
    expect(translateMessage).toHaveBeenCalledWith({
      messageId: "srv-a1",
      targetLang: "ja",
      providerConfigId: "c1",
      modelId: "m1",
    });

    await act(async () => {
      resolveTranslation?.({ translation: "こんにちは" });
    });

    // Placeholder replaced by the persisted block, no refetch needed.
    await waitFor(() => {
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });
    expect(screen.getByText("こんにちは")).toBeInTheDocument();
  });

  it("clears the placeholder when the translation request fails", async () => {
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: [
        userMessage("u1", "question"),
        seededAssistant("srv-a1", "answer"),
      ],
    });
    vi.mocked(translateMessage).mockRejectedValue(
      new Error(
        JSON.stringify({
          error: { code: "PROVIDER_ERROR", messageKey: "actions.translate" },
        }),
      ),
    );
    useComposerStore.setState({
      pickedModel: { configId: "c1", modelId: "m1" },
    });

    renderChatView({ assistantId: "a1", topicId: "t1" });

    const article = await screen.findByRole("article", { name: "Assistant" });
    fireEvent.click(within(article).getByRole("button", { name: "Translate" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "日本語" }));

    await waitFor(() => {
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });
    expect(
      await screen.findByText("Unable to translate the message"),
    ).toBeInTheDocument();
  });
});

describe("ChatView compression progress (PRD R7/AC8)", () => {
  const testModel = {
    configId: "c1",
    configName: "Test provider",
    modelId: "m1",
    provenance: "own" as const,
    ownerName: null,
    ...defaultModelMetadata(),
  };

  function assistantWithModel(id: string, text: string): StoredMessage {
    return {
      id,
      role: "assistant",
      parts: [{ type: "text", text }],
      metadata: {
        groupId: "g1",
        createdAt: new Date().toISOString(),
        providerConfigId: "c1",
        modelId: "m1",
      },
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    nav.pathname = "/assistant/a1/t1";
    availableModelsMock.data = [testModel];
    useComposerStore.setState({
      pickedModel: { configId: "c1", modelId: "m1" },
    });
    topicApiMocks.getTopic.mockResolvedValue({
      id: "t1",
      title: "Topic",
      isFavorite: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      summaryUpToMessageId: null,
    });
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: [
        userMessage("u1", "question"),
        assistantWithModel("srv-a1", "answer"),
      ],
    });
  });

  afterEach(() => {
    availableModelsMock.data = [];
    useComposerStore.setState({ pickedModel: null });
  });

  it.each([0, 10])("disables /compact and explains why with a context message limit of %i", async (contextMessageLimit) => {
    assistantTree.assistants = [{ id: "a1", contextMessageLimit }];
    try {
      renderChatView({ assistantId: "a1", topicId: "t1" });
      await screen.findByRole("article", { name: "Assistant" });
      expect(composerProps.latest?.onCompress).toBeDefined();
      expect(composerProps.latest?.compressDisabled).toBe(true);
      expect(composerProps.latest?.compressHint).toMatch(/instead of a summary/);
    } finally {
      assistantTree.assistants = [];
    }
  });

  it("disables /compact without a model or during generation", async () => {
    renderChatView({ assistantId: "a1", topicId: "t1" });
    await screen.findByRole("article", { name: "Assistant" });
    expect(composerProps.latest?.compressDisabled).toBe(false);
    act(() => useComposerStore.getState().setPickedModel(null));
    expect(composerProps.latest?.compressDisabled).toBe(true);
    captured.status = "streaming";
    act(() => useComposerStore.getState().setPickedModel({ configId: "c1", modelId: "m1" }));
    expect(composerProps.latest?.inFlight).toBe(true);
    expect(composerProps.latest?.compressDisabled).toBe(true);
    expect(composerProps.latest?.compressHint).toBeUndefined();
  });

  it("shows the in-flight indicator until the request resolves, then drops it", async () => {
    let resolveCompress:
      | ((value: { summaryUpToMessageId: string; compressedCount: number }) => void)
      | undefined;
    topicApiMocks.compressTopic.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCompress = resolve;
        }),
    );

    renderChatView({ assistantId: "a1", topicId: "t1" });
    await screen.findByRole("article", { name: "Assistant" });

    // The composer is stubbed; drive the manual-compress action directly.
    act(() => composerProps.latest?.onCompress?.());
    expect(topicApiMocks.compressTopic).not.toHaveBeenCalled();

    const confirmDialog = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "Compress" }),
    );

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Compressing context",
      );
    });
    expect(composerProps.latest?.compressDisabled).toBe(true);
    expect(topicApiMocks.compressTopic).toHaveBeenCalledWith("t1", {
      providerConfigId: "c1",
      modelId: "m1",
    });

    await act(async () => {
      // The boundary the server would now report: the detail query is
      // invalidated after compression, so the marker lands on the list.
      topicApiMocks.getTopic.mockResolvedValue({
        id: "t1",
        title: "Topic",
        isFavorite: false,
        createdAt: new Date(),
        updatedAt: new Date(),
        summaryUpToMessageId: "srv-a1",
      });
      resolveCompress?.({ summaryUpToMessageId: "srv-a1", compressedCount: 2 });
    });

    await waitFor(() => {
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });
    // The in-flight indicator is replaced by the real compression marker.
    expect(
      await screen.findByText("Earlier conversation compressed"),
    ).toBeInTheDocument();
  });

  it("clears the indicator and surfaces the localized error on failure", async () => {
    topicApiMocks.compressTopic.mockRejectedValue(
      new Error(
        JSON.stringify({
          error: { code: "PROVIDER_ERROR", messageKey: "actions.compress" },
        }),
      ),
    );

    renderChatView({ assistantId: "a1", topicId: "t1" });
    await screen.findByRole("article", { name: "Assistant" });

    act(() => composerProps.latest?.onCompress?.());
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Compress",
      }),
    );

    await waitFor(() => {
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });
    expect(
      await screen.findByText("Unable to compress the conversation"),
    ).toBeInTheDocument();
  });

  it("does not compress when cancelled in the confirmation dialog", async () => {
    renderChatView({ assistantId: "a1", topicId: "t1" });
    await screen.findByRole("article", { name: "Assistant" });

    act(() => composerProps.latest?.onCompress?.());
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("can no longer be edited or deleted");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(topicApiMocks.compressTopic).not.toHaveBeenCalled();
  });
});

describe("ChatView regenerate image params", () => {
  const imageModel = {
    configId: "c1",
    configName: "Test provider",
    modelId: "gpt-image-2",
    provenance: "own" as const,
    ownerName: null,
    ...defaultModelMetadata(),
    outputModalities: ["image"],
  };
  const textModel = {
    configId: "c1",
    configName: "Test provider",
    modelId: "m1",
    provenance: "own" as const,
    ownerName: null,
    ...defaultModelMetadata(),
  };
  const draftKey = composerDraftKey("t1", "a1");

  function assistantWithModel(
    id: string,
    text: string,
    modelId = "m1",
  ): StoredMessage {
    return {
      id,
      role: "assistant",
      parts: [{ type: "text", text }],
      metadata: {
        groupId: "g1",
        createdAt: new Date().toISOString(),
        providerConfigId: "c1",
        modelId,
      },
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    nav.pathname = "/assistant/a1/t1";
    // A leaked compression boundary from the compression suite would lock
    // the message's regenerate entry (compressed-zone lock), so pin the
    // detail response here.
    topicApiMocks.getTopic.mockResolvedValue({
      id: "t1",
      title: "Topic",
      isFavorite: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      summaryUpToMessageId: null,
    });
    // A null body takes runRegeneration's failStart path after the POST, so
    // the request body is observable without a stream to consume.
    vi.mocked(regenerateTopicMessage).mockResolvedValue({
      body: null,
    } as unknown as Response);
  });

  afterEach(() => {
    availableModelsMock.data = [];
    useComposerStore.setState({ pickedModel: null, imageParams: {} });
  });

  async function triggerRegenerate() {
    const article = await screen.findByRole("article", { name: "Assistant" });
    fireEvent.click(
      within(article).getByRole("button", { name: "More actions" }),
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Regenerate" }),
    );
    await waitFor(() => {
      expect(regenerateTopicMessage).toHaveBeenCalled();
    });
  }

  it("sends the draft's sanitized image params when regenerating with an image model", async () => {
    availableModelsMock.data = [imageModel];
    // The seeded assistant carries the image model pair so the model-seeding
    // effect keeps the picked model instead of replacing it from history.
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: [
        userMessage("u1", "question"),
        assistantWithModel("srv-a1", "answer", "gpt-image-2"),
      ],
    });
    useComposerStore.setState({
      pickedModel: { configId: "c1", modelId: "gpt-image-2" },
      imageParams: {
        [draftKey]: { size: "1024x1024", n: 2, quality: "not-a-tier" },
      },
    });

    renderChatView({ assistantId: "a1", topicId: "t1" }, { userId: "member" });
    await triggerRegenerate();
    expect(composerProps.latest?.skills).toBeUndefined();

    // The stale quality tier is dropped by imageRequestParams; the rest
    // rides along.
    expect(regenerateTopicMessage).toHaveBeenCalledWith(
      "t1",
      "srv-a1",
      expect.objectContaining({
        providerConfigId: "c1",
        modelId: "gpt-image-2",
        image: { size: "1024x1024", n: 2 },
      }),
    );
  });

  it("omits image params when the picked model has no image output", async () => {
    availableModelsMock.data = [textModel];
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: [
        userMessage("u1", "question"),
        assistantWithModel("srv-a1", "answer"),
      ],
    });
    useComposerStore.setState({
      pickedModel: { configId: "c1", modelId: "m1" },
      imageParams: { [draftKey]: { size: "1024x1024", n: 2 } },
    });

    renderChatView({ assistantId: "a1", topicId: "t1" });
    await triggerRegenerate();

    const body = vi.mocked(regenerateTopicMessage).mock.calls[0]?.[2];
    expect(body).not.toHaveProperty("image");
  });

  it("omits the image key when the draft has no valid params", async () => {
    availableModelsMock.data = [imageModel];
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: [
        userMessage("u1", "question"),
        assistantWithModel("srv-a1", "answer", "gpt-image-2"),
      ],
    });
    useComposerStore.setState({
      pickedModel: { configId: "c1", modelId: "gpt-image-2" },
    });

    renderChatView({ assistantId: "a1", topicId: "t1" });
    await triggerRegenerate();

    const body = vi.mocked(regenerateTopicMessage).mock.calls[0]?.[2];
    expect(body).not.toHaveProperty("image");
  });
});

describe("ChatView search-result deep link (?m=)", () => {
  const scrollToMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    nav.pathname = "/assistant/a1/t1";
    nav.search = "?m=g1";
    window.sessionStorage.clear();
    // jsdom implements neither; the jump path (scrollToPosition → scrollTo,
    // prefersReducedMotion → matchMedia) needs both. See MessageList.test.
    Element.prototype.scrollTo = scrollToMock;
    window.matchMedia = vi.fn().mockReturnValue({ matches: false });
  });

  afterEach(() => {
    nav.search = "";
    scrollToMock.mockClear();
  });

  function seedHistory() {
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: [
        userMessage("u1", "question"),
        assistantVersion("srv-a1", "answer", 1, ["srv-a1"]),
      ],
    });
  }

  it("scrolls to and flashes the target row, then strips m from the URL", async () => {
    seedHistory();
    renderChatView({ assistantId: "a1", topicId: "t1" });

    const article = await screen.findByRole("article", { name: "Assistant" });
    expect(article).toHaveAttribute("data-message-key", "g1");

    await waitFor(() => {
      expect(scrollToMock).toHaveBeenCalled();
    });
    expect(nav.replace).toHaveBeenCalledWith("/assistant/a1/t1");
    await waitFor(() => {
      expect(article.className).toContain("bg-primary/8");
    });
  });

  it.each(["srv-a1", "deselected-a1"])("only highlights a memory source when its exact version %s is selected", async (version) => {
    nav.search = `?m=g1&v=${version}`;
    seedHistory();
    renderChatView({ assistantId: "a1", topicId: "t1" });
    const article = await screen.findByRole("article", { name: "Assistant" });
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/assistant/a1/t1"));
    if (version === "srv-a1") {
      await waitFor(() => expect(article.className).toContain("bg-primary/8"));
    } else {
      expect(await screen.findByText("This source is no longer available.")).toBeVisible();
      expect(article.className).not.toContain("bg-primary/8");
    }
  });

  it("jumps again when the same m value reappears after being stripped", async () => {
    seedHistory();
    const view = renderChatView({ assistantId: "a1", topicId: "t1" });
    await screen.findByRole("article", { name: "Assistant" });
    await waitFor(() => {
      expect(scrollToMock).toHaveBeenCalled();
    });
    const callsAfterFirstJump = scrollToMock.mock.calls.length;

    const rerenderView = () =>
      view.rerender(
        wrapWithIntl(
          <QueryClientProvider client={view.client}>
            <ChatView assistantId="a1" topicId="t1" />
          </QueryClientProvider>,
        ),
      );

    // Next applies the replace: the param disappears and the guard re-arms.
    nav.search = "";
    rerenderView();

    // Clicking the same search result puts the same m back on the URL; a
    // one-shot guard would swallow this click.
    nav.search = "?m=g1";
    rerenderView();

    await waitFor(() => {
      expect(scrollToMock.mock.calls.length).toBeGreaterThan(
        callsAfterFirstJump,
      );
    });
    expect(nav.replace).toHaveBeenCalledTimes(2);
  });

  it("strips m without scrolling when the topic has no messages", async () => {
    vi.mocked(listTopicMessages).mockResolvedValue({ messages: [] });
    renderChatView({ assistantId: "a1", topicId: "t1" });

    await waitFor(() => {
      expect(nav.replace).toHaveBeenCalledWith("/assistant/a1/t1");
    });
    expect(scrollToMock).not.toHaveBeenCalled();
  });

  it("shows the stashed in-topic hit navigator and walks it prev/next", async () => {
    seedHistory();
    // The palette stashes the same-topic queue (reading order, oldest
    // first) before the jump.
    window.sessionStorage.setItem(
      "pika:search-hit-queue",
      JSON.stringify({ topicId: "t1", hits: ["g1", "g0"], current: "g1" }),
    );
    renderChatView({ assistantId: "a1", topicId: "t1" });
    await screen.findByRole("article", { name: "Assistant" });

    expect(await screen.findByText("1 / 2")).toBeInTheDocument();
    // The queue is consumed once: gone from storage right after the jump.
    expect(window.sessionStorage.getItem("pika:search-hit-queue")).toBeNull();

    // g0 no longer exists: scrolling no-ops but the position still advances.
    fireEvent.click(screen.getByRole("button", { name: "Next hit" }));
    expect(await screen.findByText("2 / 2")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Previous hit" }));
    expect(await screen.findByText("1 / 2")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Close hit navigation" }),
    );
    expect(screen.queryByText("1 / 2")).toBeNull();
  });

  it("ignores a queue stashed for another topic", async () => {
    seedHistory();
    window.sessionStorage.setItem(
      "pika:search-hit-queue",
      JSON.stringify({ topicId: "other", hits: ["g1", "g0"], current: "g1" }),
    );
    renderChatView({ assistantId: "a1", topicId: "t1" });
    await screen.findByRole("article", { name: "Assistant" });

    await waitFor(() => {
      expect(scrollToMock).toHaveBeenCalled();
    });
    expect(screen.queryByText("1 / 2")).toBeNull();
    expect(window.sessionStorage.getItem("pika:search-hit-queue")).toBeNull();
  });

  it("drops the navigator when the topic changes", async () => {
    seedHistory();
    window.sessionStorage.setItem(
      "pika:search-hit-queue",
      JSON.stringify({ topicId: "t1", hits: ["g1", "g0"], current: "g1" }),
    );
    const view = renderChatView({ assistantId: "a1", topicId: "t1" });
    expect(await screen.findByText("1 / 2")).toBeInTheDocument();

    nav.pathname = "/assistant/a1/t2";
    nav.search = "";
    view.rerender(
      wrapWithIntl(
        <QueryClientProvider client={view.client}>
          <ChatView assistantId="a1" topicId="t2" />
        </QueryClientProvider>,
      ),
    );

    await waitFor(() => {
      expect(screen.queryByText("1 / 2")).toBeNull();
    });
  });
});

describe("ChatView server-owned generation (B3/B4/B5 client)", () => {
  const textModel = {
    configId: "c1",
    configName: "Test provider",
    modelId: "m1",
    provenance: "own" as const,
    ownerName: null,
    ...defaultModelMetadata(),
    outputModalities: ["text"],
  };
  const uuidV7 =
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  /** Discovery answers with the given active list; nothing else is fetched. */
  function stubGenerationDiscovery(generations: () => unknown[]) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : String(input);
        if (url.includes("/api/chat/generations")) {
          return new Response(JSON.stringify({ generations: generations() }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response("not found", { status: 404 });
      }),
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    captured.resumeStream.mockClear();
    nav.pathname = "/assistant/a1/t1";
    availableModelsMock.data = [textModel];
    topicApiMocks.getTopic.mockResolvedValue({
      id: "t1",
      title: "Topic",
      isFavorite: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      summaryUpToMessageId: null,
    });
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: [
        userMessage("u1", "question"),
        {
          id: "srv-a1",
          role: "assistant",
          parts: [{ type: "text", text: "answer" }],
          metadata: {
            createdAt: new Date().toISOString(),
            providerConfigId: "c1",
            modelId: "m1",
          },
        },
      ],
    });
    useComposerStore.setState({
      pickedModel: { configId: "c1", modelId: "m1" },
      drafts: { "topic:t1": "hello" },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    availableModelsMock.data = [];
    useComposerStore.setState({ pickedModel: null, drafts: {} });
  });

  it("sends one stable request id per action and retires its receipt on confirmation", async () => {
    renderChatView({ assistantId: "a1", topicId: "t1" }, { userId: "account-a" });
    await screen.findByRole("article", { name: "Assistant" });

    act(() => composerProps.latest?.onSend?.());

    const sendCall = (
      captured.sendMessage as unknown as { mock: { calls: unknown[][] } }
    ).mock.calls[0];
    const requestId = (sendCall?.[1] as { body?: { requestId?: string } })
      ?.body?.requestId;
    expect(requestId).toMatch(uuidV7);
    // Stored per account, so a reload can look the task up instead of
    // re-sending the model call.
    expect(
      listPendingGenerationRequests("account-a").map((entry) => entry.requestId),
    ).toContain(requestId);

    // The server's confirmation carries the durable generation id: the receipt
    // has done its job.
    act(() => {
      captured.onData?.({
        type: "data-topic",
        data: { topicId: "t1", streamId: "gen-9" },
      });
    });
    expect(listPendingGenerationRequests("account-a")).toEqual([]);
  });

  it("takes a skill once per accepted action, never from a previous send or a rejected regeneration", async () => {
    stubGenerationDiscovery(() => []);
    renderChatView({ assistantId: "a1", topicId: "t1" }, { userId: "account-a" });
    await screen.findByRole("article", { name: "Assistant" });
    act(() => typeDraft(""));
    expect(composerProps.latest?.canSend).toBe(false);
    act(() => composerProps.latest?.skills?.onSelect({ id: "x", name: "Weekly" }));
    expect(composerProps.latest?.canSend).toBe(true);
    expect(captured.sendMessage).not.toHaveBeenCalled();
    act(() => composerProps.latest?.onSend?.());
    expect(captured.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ parts: [{ type: "text", text: "/Weekly" }] }),
      { body: expect.objectContaining({ skillId: "x" }) },
    );
    expect(composerProps.latest?.skills?.selected?.id).toBe("x");
    act(() => captured.onData?.({ type: "data-topic", data: { topicId: "t1", streamId: "gen-9" } }));
    expect(composerProps.latest?.skills?.selected).toBeUndefined();
    const regenerate = async () => {
      const answer = await screen.findByRole("article", { name: "Assistant" });
      fireEvent.click(within(answer).getByRole("button", { name: "More actions" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Regenerate" }));
    };
    const response = () => new Response("", { headers: { "x-pika-stream-id": "gen-10" } });
    vi.mocked(regenerateTopicMessage)
      .mockResolvedValueOnce(response())
      .mockRejectedValueOnce({ error: { code: "NOT_FOUND", messageKey: "skill.unavailable" } })
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(response());
    await regenerate();
    await waitFor(() => expect(regenerateTopicMessage).toHaveBeenCalledTimes(1));
    expect(vi.mocked(regenerateTopicMessage).mock.calls[0]?.[2]).not.toHaveProperty("skillId");
    await waitFor(() => expect(composerProps.latest?.inFlight).toBe(false));
    act(() => composerProps.latest?.skills?.onSelect({ id: "y", name: "Review" }));
    await regenerate();
    await screen.findByText(/selected skill is unavailable/);
    expect(composerProps.latest?.skills?.selected?.id).toBe("y");
    await regenerate();
    await screen.findByText("Unable to regenerate the response");
    expect(composerProps.latest?.skills?.selected?.id).toBe("y");
    await regenerate();
    await waitFor(() => expect(regenerateTopicMessage).toHaveBeenCalledTimes(4));
    for (const [, , body] of vi.mocked(regenerateTopicMessage).mock.calls.slice(1)) {
      expect(body.skillId).toBe("y");
      expect(body).not.toHaveProperty("edit");
    }
    await waitFor(() => expect(composerProps.latest?.skills?.selected).toBeUndefined());
  });

  it("does not consume another selection on a late confirmation or reconnect, and forgets it on assistant/account changes", async () => {
    let active: unknown[] = [];
    stubGenerationDiscovery(() => active);
    const view = renderChatView({ assistantId: "a1", topicId: "t1" }, { userId: "account-a" });
    await screen.findByRole("article", { name: "Assistant" });
    const choose = (id: string) => act(() => composerProps.latest?.skills?.onSelect({ id, name: id }));
    choose("x");
    act(() => composerProps.latest?.onSend?.());
    choose("y");
    act(() => captured.onData?.({ type: "data-topic", data: { topicId: "t1", streamId: "gen-9" } }));
    expect(composerProps.latest?.skills?.selected?.id).toBe("y");
    active = [generationSummary()];
    await act(async () => { await view.client.invalidateQueries({ queryKey: generationKeys.active("account-a") }); });
    await waitFor(() => expect(captured.resumeStream).toHaveBeenCalled());
    expect(captured.sendMessage).toHaveBeenCalledTimes(1);
    expect(composerProps.latest?.skills?.selected?.id).toBe("y");
    const rerender = (account: string, assistantId: string) => view.rerender(wrapWithIntl(
      <QueryClientProvider client={view.client}>
        <AccountUserIdContext.Provider value={account}>
          <ChatView assistantId={assistantId} topicId="t1" />
        </AccountUserIdContext.Provider>
      </QueryClientProvider>,
    ));
    rerender("account-a", "a2");
    expect(composerProps.latest?.skills?.selected).toBeUndefined();
    rerender("account-a", "a1");
    expect(composerProps.latest?.skills?.selected).toBeUndefined();
    choose("z");
    expect(composerProps.latest?.skills?.selected?.id).toBe("z");
    rerender("account-b", "a1");
    expect(composerProps.latest?.skills?.selected).toBeUndefined();
  });

  it("keeps the composer busy and Stop available while the server lists an active turn", async () => {
    stubGenerationDiscovery(() => [generationSummary()]);

    renderChatView({ assistantId: "a1", topicId: "t1" }, { userId: "account-a" });
    await screen.findByRole("article", { name: "Assistant" });

    // Not from this view's local stream state: the turn is server-owned, so a
    // reloaded tab must already refuse a second send and show the stop path.
    await waitFor(() => {
      expect(composerProps.latest?.canSend).toBe(false);
    });
  });

  it("stops the answer the server named, not the tail of the conversation", async () => {
    // A resumed mid-list regeneration ("partial" answers an earlier question,
    // later messages follow): the stop affordance and the stopped stamp must
    // target that row, which is where the server is writing.
    stubGenerationDiscovery(() => [generationSummary()]);
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: [
        userMessage("u1", "first question"),
        {
          id: "srv-a2",
          role: "assistant",
          parts: [{ type: "text", text: "partial" }],
          metadata: {
            createdAt: new Date().toISOString(),
            providerConfigId: "c1",
            modelId: "m1",
          },
        },
        userMessage("u2", "second question"),
        {
          id: "a2",
          role: "assistant",
          parts: [{ type: "text", text: "later answer" }],
          metadata: {
            createdAt: new Date().toISOString(),
            providerConfigId: "c1",
            modelId: "m1",
          },
        },
      ],
    });

    renderChatView({ assistantId: "a1", topicId: "t1" }, { userId: "account-a" });
    expect(await screen.findByText("later answer")).toBeInTheDocument();
    await waitFor(() => {
      expect(composerProps.latest?.canSend).toBe(false);
    });

    await act(async () => {
      composerProps.latest?.onStop?.();
    });

    expect(stopChatStream).toHaveBeenCalledWith("gen-9");
    const messages = [...captured.chatMessages.values()].find((entries) =>
      entries.some((entry) => entry.id === "a2"),
    );
    expect(
      messages?.find((entry) => entry.id === "srv-a2")?.metadata?.outcome,
    ).toBe("stopped");
    // The later answer was never touched.
    expect(
      messages?.find((entry) => entry.id === "a2")?.metadata?.outcome,
    ).toBeUndefined();
  });

  it("does not open an SDK reconnect while a manual regeneration owns the turn", async () => {
    // The regeneration loop consumes the answer itself; a parallel SDK
    // reconnect would apply the same chunks to the same message twice.
    let active: unknown[] = [];
    stubGenerationDiscovery(() => active);
    let closeRegen: (() => void) | null = null;
    vi.mocked(regenerateTopicMessage).mockImplementation(async () => {
      active = [generationSummary({ kind: "regenerate", id: "gen-regen" })];
      // A stream that stays open: the loop is still consuming this turn, which
      // is exactly when a second consumer must not attach.
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode(
              `data: ${JSON.stringify({ type: "start", messageId: "srv-a2" })}\n\n`,
            ),
          );
          closeRegen = () => controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          "content-type": "text/event-stream",
          "x-pika-stream-id": "gen-regen",
        },
      });
    });

    renderChatView({ assistantId: "a1", topicId: "t1" }, { userId: "account-a" });
    const article = await screen.findByRole("article", { name: "Assistant" });
    fireEvent.click(
      within(article).getByRole("button", { name: "More actions" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Regenerate" }));

    await waitFor(() => {
      expect(regenerateTopicMessage).toHaveBeenCalledWith(
        "t1",
        "srv-a1",
        expect.objectContaining({
          requestId: expect.stringMatching(uuidV7),
        }),
      );
    });
    // The submit refreshed discovery, which now reports the regeneration as
    // the topic's active turn...
    await waitFor(() => {
      expect(
        vi
          .mocked(fetch)
          .mock.calls.filter((call) =>
            String(call[0]).includes("/api/chat/generations?active=true"),
          ).length,
      ).toBeGreaterThanOrEqual(2);
    });
    // ...and its consumer is the loop, so no reconnect was opened.
    expect(captured.resumeStream).not.toHaveBeenCalled();

    await act(async () => {
      closeRegen?.();
    });
  });

  it("leaves a session-created topic's regeneration behind on a fresh draft", async () => {
    stubGenerationDiscovery(() => []);
    let closeRegen: (() => void) | null = null;
    vi.mocked(regenerateTopicMessage).mockImplementation(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          closeRegen = () => controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          "content-type": "text/event-stream",
          "x-pika-stream-id": "gen-regen",
        },
      });
    });
    nav.pathname = "/assistant/a1";
    const view = renderChatView({ assistantId: "a1" });
    act(() => {
      useComposerStore.setState({
        pickedModel: { configId: "c1", modelId: "m1" },
      });
    });
    const history = await listTopicMessages("t1");
    act(() => {
      captured.setMessages?.(history.messages);
    });
    act(() => {
      captured.onData?.({
        type: "data-topic",
        data: { topicId: "t1", streamId: "s1" },
      });
    });
    const rerender = () =>
      view.rerender(
        wrapWithIntl(
          <QueryClientProvider client={view.client}>
            <ChatView assistantId="a1" />
          </QueryClientProvider>,
        ),
      );
    // The replaceState'd topic URL becomes visible to the router.
    nav.pathname = "/assistant/a1/t1";
    rerender();

    const article = screen.getByRole("article", { name: "Assistant" });
    fireEvent.click(
      within(article).getByRole("button", { name: "More actions" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Regenerate" }));
    await waitFor(() => {
      expect(regenerateTopicMessage).toHaveBeenCalled();
    });
    await waitFor(() => expect(composerProps.latest?.inFlight).toBe(true));

    // New topic: same route tree, so the view resets to a draft in place
    // while t1's regeneration keeps streaming.
    nav.pathname = "/assistant/a1";
    rerender();
    await waitFor(() => {
      expect(composerProps.latest).toMatchObject({
        inFlight: false,
        locked: false,
      });
    });
    await act(async () => {
      composerProps.latest?.onStop?.();
    });
    expect(stopChatStream).not.toHaveBeenCalled();

    await act(async () => {
      closeRegen?.();
    });
  });
});

describe("ChatView temporary chat", () => {
  const testModel = {
    configId: "c1",
    configName: "Test provider",
    modelId: "m1",
    provenance: "own" as const,
    ownerName: null,
    displayName: "GPT-5",
    ...defaultModelMetadata(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    nav.pathname = "/assistant/a1";
    availableModelsMock.data = [testModel];
    useTemporaryTopicStore.setState({
      temporaryTopicId: null,
      leaveRequestCount: 0,
    });
    useComposerStore.setState({
      pickedModel: { configId: "c1", modelId: "m1" },
      drafts: {},
      recentAssistantId: null,
    });
    vi.mocked(listTopicMessages).mockResolvedValue({ messages: [] });
  });

  afterEach(() => {
    availableModelsMock.data = [];
    useTemporaryTopicStore.setState({
      temporaryTopicId: null,
      leaveRequestCount: 0,
    });
    useComposerStore.setState({
      pickedModel: null,
      drafts: {},
      recentAssistantId: null,
    });
  });

  it("does not offer skills to signed-in demo guests", () => {
    renderWithIntl(
      <QueryClientProvider client={new QueryClient()}>
        <AccountUserIdContext.Provider value="guest">
          <IsGuestProvider value>
            <ChatView assistantId="a1" />
          </IsGuestProvider>
        </AccountUserIdContext.Provider>
      </QueryClientProvider>,
    );
    expect(composerProps.latest?.skills).toBeUndefined();
    expect(composerProps.latest?.onNewTopic).toBeDefined();
  });

  it("uses the same-route leave trigger for /new, deleting the temporary topic and opening the ordinary draft", () => {
    renderWithIntl(
      <QueryClientProvider client={new QueryClient()}>
        <AccountUserIdContext.Provider value="member">
          <TemporaryTopicGuard />
          <ChatView assistantId="a1" />
        </AccountUserIdContext.Provider>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Temporary" }));
    act(() => captured.onData?.({ type: "data-topic", data: { topicId: "t-temp", streamId: "s-temp" } }));
    act(() => captured.setMessages?.([userMessage("u1", "private")]));
    expect(composerProps.latest?.skills).toBeUndefined();
    expect(composerProps.latest?.onCompress).toBeDefined();
    act(() => composerProps.latest?.onNewTopic?.());
    expect(nav.push).toHaveBeenCalledWith("/assistant/a1");
    expect(topicApiMocks.deleteTopicBestEffort).toHaveBeenCalledExactlyOnceWith("t-temp");
    expect(useTemporaryTopicStore.getState().temporaryTopicId).toBeNull();
    expect(composerProps.latest?.draftKey).toBe("draft:a1");
    expect(composerProps.latest?.skills?.assistantId).toBe("a1");
    expect(composerProps.latest?.onCompress).toBeUndefined();
    expect(captured.sendMessage).not.toHaveBeenCalled();
  });

  it("toggles temporary mode on a draft, shows the banner/header, and clears unpersisted drafts on unmount", () => {
    const view = renderChatView({ assistantId: "a1" }, { userId: "member" });
    expect(composerProps.latest?.skills?.assistantId).toBe("a1");

    const toggle = screen.getByRole("button", { name: "Temporary" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("heading", { name: "New topic" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();

    fireEvent.click(toggle);

    expect(composerProps.latest?.skills).toBeUndefined();
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("heading", { name: "Temporary chat" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Temporary chat — not saved to history and deleted when you leave.",
    );

    act(() => {
      typeDraft("secret draft");
    });
    expect(useComposerStore.getState().drafts["temp-draft:a1"]).toBe(
      "secret draft",
    );
    expect(
      window.localStorage.getItem("pika.draft:draft:a1"),
    ).toBeNull();
    expect(
      window.localStorage.getItem("pika.draft:temp-draft:a1"),
    ).toBeNull();

    view.unmount();
    expect(useComposerStore.getState().drafts["temp-draft:a1"]).toBeUndefined();
  });

  it.each(["leave", "assistant"])("forgets a grant on %s before the first data-topic", (exit) => {
    const view = renderChatView({ assistantId: "a1" });
    const toggle = () => fireEvent.click(screen.getByRole("button", { name: "Temporary" }));
    toggle();
    expect(composerProps.latest?.knowledge).toMatchObject({ temporary: true, enabled: false });
    act(() => composerProps.latest?.knowledge?.onChange?.(true));
    expect(composerProps.latest?.knowledge?.enabled).toBe(true);
    expect(composerProps.latest?.memory?.onChange).toBeUndefined();
    act(() => {
      useComposerStore.getState().setPickedModel({ configId: "c1", modelId: "m1" });
      typeDraft("look it up");
    });
    act(() => composerProps.latest?.onSend?.());
    expect(captured.sendMessage).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      body: expect.objectContaining({ temporary: true, temporaryKnowledge: true }),
    }));
    if (exit === "leave") {
      act(() => useTemporaryTopicStore.getState().requestLeaveTemporaryTopic());
    } else {
      for (const id of ["a2", "a1"]) {
        view.rerender(wrapWithIntl(<QueryClientProvider client={view.client}><ChatView assistantId={id} /></QueryClientProvider>));
      }
    }
    expect(composerProps.latest?.knowledge?.temporary).toBe(false);
    toggle();
    expect(composerProps.latest?.knowledge).toMatchObject({ temporary: true, enabled: false });
  });

  it("sends temporary: true, keeps the draft URL across turns, and exits back to a clean draft via the header toggle", () => {
    const replaceStateSpy = vi.spyOn(window.history, "replaceState");
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    renderWithIntl(
      <QueryClientProvider client={client}>
        <ChatView
          assistantId="a1"
          assistantDefaultProviderConfigId="c1"
          assistantDefaultModelId="m1"
        />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Temporary" }));
    act(() => {
      composerProps.latest?.knowledge?.onChange?.(true);
      typeDraft("hello temp");
    });
    act(() => {
      composerProps.latest?.onSend?.();
    });

    expect(captured.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        parts: [{ type: "text", text: "hello temp" }],
      }),
      expect.objectContaining({
        body: expect.objectContaining({
          assistantId: "a1",
          temporary: true,
          temporaryKnowledge: true,
        }),
      }),
    );

    act(() => {
      captured.onData?.({
        type: "data-topic",
        data: { topicId: "t-temp", streamId: "s-temp" },
      });
    });

    expect(replaceStateSpy).not.toHaveBeenCalled();
    expect(useTemporaryTopicStore.getState().temporaryTopicId).toBe("t-temp");
    expect(composerProps.latest?.knowledge).toMatchObject({ temporary: true, enabled: true });
    const toggle = screen.getByRole("button", { name: "Temporary" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("heading", { name: "Temporary chat" }),
    ).toBeInTheDocument();

    // Follow-up drafts stay unpersisted and follow-up turns keep the draft URL.
    act(() => {
      typeDraft("follow up temp");
    });
    expect(window.localStorage.getItem("pika.draft:topic:t-temp")).toBeNull();
    expect(
      window.localStorage.getItem("pika.draft:temp-topic:t-temp"),
    ).toBeNull();
    act(() => {
      composerProps.latest?.onSend?.();
    });
    act(() => {
      captured.onData?.({
        type: "data-topic",
        data: { topicId: "t-temp", streamId: "s-temp-2" },
      });
    });
    expect(replaceStateSpy).not.toHaveBeenCalled();

    expect(captured.sendMessage).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
      body: expect.objectContaining({ topicId: "t-temp", temporaryKnowledge: true }),
    }));
    act(() => composerProps.latest?.knowledge?.onChange?.(false));
    act(() => typeDraft("without documents"));
    act(() => composerProps.latest?.onSend?.());
    expect(captured.sendMessage).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
      body: expect.not.objectContaining({ temporaryKnowledge: expect.anything() }),
    }));

    // Clicking the active toggle exits the temporary chat and resets to a normal draft.
    fireEvent.click(toggle);
    expect(useTemporaryTopicStore.getState().leaveRequestCount).toBe(1);
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("heading", { name: "New topic" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    expect(
      useComposerStore.getState().drafts["temp-topic:t-temp"],
    ).toBeUndefined();
    replaceStateSpy.mockRestore();
  });

  it("restores the default document title when toggling temporary off on the home draft", () => {
    nav.pathname = "/";
    renderChatView({});

    expect(document.title).toBe("Pika Chat");

    const toggle = screen.getByRole("button", { name: "Temporary" });
    fireEvent.click(toggle);
    expect(document.title).toBe("Temporary chat · Pika Chat");

    fireEvent.click(toggle);
    expect(document.title).toBe("Pika Chat");
  });
});

describe("ChatView mobile header new-topic action", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    nav.pathname = "/assistant/a1/t1";
    vi.mocked(listTopicMessages).mockResolvedValue({ messages: [] });
  });

  afterEach(() => {
    useTemporaryTopicStore.setState({
      temporaryTopicId: null,
      leaveRequestCount: 0,
    });
  });

  it("renders a mobile-only New topic link in the header on a topic page", async () => {
    renderChatView({ assistantId: "a1", topicId: "t1" });
    await screen.findByText("Send a message to start this conversation.");

    const link = screen.getByRole("link", { name: "New topic" });
    expect(link).toHaveAttribute("href", "/assistant/a1");
    expect(link).toHaveClass("md:hidden");
  });

  it("omits the New topic link on drafts and temporary topics", () => {
    nav.pathname = "/assistant/a1";
    renderChatView({ assistantId: "a1" });
    expect(screen.queryByRole("link", { name: "New topic" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Temporary" }));
    act(() => {
      captured.onData?.({
        type: "data-topic",
        data: { topicId: "t-temp", streamId: "s-temp" },
      });
    });
    expect(screen.queryByRole("link", { name: "New topic" })).toBeNull();
  });
});
