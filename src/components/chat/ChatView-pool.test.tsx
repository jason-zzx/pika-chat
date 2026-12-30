/**
 * Reproduction for the pool regression: send in topic A, switch to topic B
 * mid-stream — B must show its own history, and after A finishes, both
 * topics must still render their histories (no stuck empty views).
 *
 * Unlike ChatView.test.tsx this file keeps the REAL @ai-sdk/react (real
 * Chat instances, real useChat subscriptions) and stubs only the network:
 * the bug lived in the interplay between the pool and the SDK's per-chat
 * message ownership, which the mocked hook could not capture.
 */
import { StrictMode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AccountUserIdContext } from "@/hooks/use-account-user";
import type { GenerationSummary } from "@/lib/schemas/generation";
import {
  listPendingGenerationRequests,
  rememberPendingGenerationRequest,
} from "@/lib/pending-generation-requests";
import {
  deleteTopicMessage,
  listTopicMessages,
  selectMessageVersion,
} from "@/lib/api/chat";
import { generationKeys } from "@/lib/api/generation";
import { chatKeys } from "./use-chat-history";
import { useComposerStore } from "@/stores/composer-store";
import { useTemporaryTopicStore } from "@/stores/temporary-topic-store";
import { generationSummary } from "@/test-utils/generation-summary";
import { renderWithIntl, wrapWithIntl } from "@/test-utils/render-with-intl";

import ChatPoolBridge from "@/components/providers/ChatPoolBridge";

import ChatView from "./ChatView";
import type { SkillMenu } from "./SkillPicker";
import {
  acquireChat,
  attachChatView,
  deferStopUntilAnnounced,
  noteSendStarted,
  reconnectTargetFor,
  resetChatPool,
} from "./chat-pool";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

/**
 * The app tree for a route; one shared QueryClient, like the real SPA.
 * The account context is what enables the server-owned generation discovery
 * (its query keys are account-scoped), so every case renders signed in.
 */
function app(topicId: string | undefined, strict = false) {
  nav.pathname = topicId ? `/assistant/a1/${topicId}` : "/assistant/a1";
  const tree = (
    <QueryClientProvider client={queryClient}>
      <AccountUserIdContext.Provider value="account-a">
        <ChatPoolBridge />
        <ChatView assistantId="a1" topicId={topicId} />
      </AccountUserIdContext.Provider>
    </QueryClientProvider>
  );
  return wrapWithIntl(strict ? <StrictMode>{tree}</StrictMode> : tree);
}

const nav = vi.hoisted(() => ({
  pathname: "/",
  push: vi.fn(),
  searchParams: new URLSearchParams(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: nav.push }),
  useSearchParams: () => nav.searchParams,
}));

vi.mock("streamdown", () => ({
  Streamdown: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="markdown">{children}</div>
  ),
  // remark-unclosed-fence.ts reads the default plugin list at module scope.
  defaultRemarkPlugins: {},
}));

// Keep the plugin chunks (shiki/katex/mermaid) out of the test runtime.
vi.mock("./markdown-plugins", () => ({
  textNeedsMermaid: () => false,
  useStreamdownPlugins: () => undefined,
}));

type ComposerProps = {
  skills?: SkillMenu;
  onSend?: () => void;
  onStop?: () => void;
  inFlight?: boolean;
  canSend?: boolean;
  locked?: boolean;
};

const composerProps = vi.hoisted(() => ({
  latest: undefined as ComposerProps | undefined,
}));

vi.mock("./Composer", () => ({
  default: (props: ComposerProps) => {
    composerProps.latest = props;
    return null;
  },
}));

vi.mock("@/components/layout/InsetHeader", () => ({ default: () => null }));

vi.mock("@/components/assistant/use-assistants", () => ({
  assistantKeys: { all: ["assistants"], tree: () => ["assistant", "tree"] },
  useSetAssistantDefaultModel: () => ({ mutate: vi.fn() }),
}));

vi.mock("@/hooks/use-assistant-tree", () => ({
  useAssistantTree: () => ({
    data: {
      assistants: [
        {
          id: "a1",
          name: "Helper",
          icon: null,
          topicCount: 2,
        },
      ],
    },
  }),
}));

vi.mock("@/components/provider/use-available-models", () => ({
  useAvailableModels: () => ({
    data: [
      {
        configId: "c1",
        configName: "Test",
        modelId: "m1",
        displayName: "GPT-5",
        inputModalities: ["text"],
        outputModalities: ["text"],
        reasoning: false,
        reasoningOptions: [],
      },
    ],
  }),
}));

vi.mock("@/hooks/use-model-preferences", () => ({
  useModelPreferences: () => ({ data: undefined }),
}));

vi.mock("@/lib/api/chat", async (importOriginal) => ({
  // Regenerate stays real: its POST goes through the stubbed fetch.
  ...(await importOriginal<typeof import("@/lib/api/chat")>()),
  listTopicMessages: vi.fn(),
  deleteTopicMessage: vi.fn(),
  selectMessageVersion: vi.fn(),
}));

vi.mock("@/lib/api/topic", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/topic")>();
  return {
    ...actual,
    getTopic: vi.fn(async (id: string) => ({
      id,
      title: id === "t1" ? "Topic A" : "Topic B",
      assistantId: "a1",
      assistant: { id: "a1", name: "Helper", icon: null },
      summaryUpToMessageId: null,
    })),
    compressTopicHistory: vi.fn(),
    updateTopicModelPreference: vi.fn(),
  };
});

vi.mock("./use-composer-attachments", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./use-composer-attachments")>();
  return {
    ...actual,
    useComposerAttachments: () => ({
      attachments: [],
      addFiles: vi.fn(),
      removeAttachment: vi.fn(),
      retryAttachment: vi.fn(),
      clearAttachments: vi.fn(),
      restoreAttachments: vi.fn(),
      stageReference: vi.fn(),
    }),
  };
});

function storedMessage(id: string, role: "user" | "assistant", text: string) {
  return {
    id,
    role,
    parts: [{ type: "text" as const, text }],
    metadata: {
      createdAt: new Date().toISOString(),
      // Carries the model pair so the composer-model seeding effect keeps
      // the store pick (c1/m1) instead of resetting it to null.
      ...(role === "assistant" ? { providerConfigId: "c1", modelId: "m1" } : {}),
    },
  };
}

/**
 * Drains the SDK's serial job queue. With ai 7.0.170 the send request and the
 * first chunk application are chained as microtasks, so a synchronous
 * `act(() => push())` leaves them pending until something yields.
 */
async function drainStreamJobs() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** A fetch response whose SSE body the test controls chunk by chunk. */
function controllableStream() {
  let controller: ReadableStreamDefaultController<string>;
  const stream = new ReadableStream<string>({
    start(c) {
      controller = c;
    },
  });
  return {
    stream,
    push(chunk: object) {
      controller.enqueue(`data: ${JSON.stringify(chunk)}\n\n`);
    },
    fail(error: Error) {
      controller.error(error);
    },
    close() {
      controller.enqueue("data: [DONE]\n\n");
      controller.close();
    },
  };
}

/**
 * Routes the network surfaces the view uses: the chat SSE stream itself, the
 * server-owned generation discovery query (which must answer with an empty
 * list, otherwise its JSON parse would consume the SSE body), the reconnect
 * GET and the receipt lookup by request id.
 */
function stubChatFetch(
  server: { stream: ReadableStream<string> },
  generations?: {
    /** Active list the discovery query sees (re-read on every refetch). */
    active?: () => GenerationSummary[];
    /** The reconnect GET: a live prefix stream, or a 204. */
    resume?: () => Response;
    /** The `?requestId=` receipt lookup. */
    lookup?: () => Response;
  },
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : String(input);
      if (generations?.lookup && url.includes("requestId=")) {
        return generations.lookup();
      }
      if (generations?.resume && url.endsWith("/stream")) {
        return generations.resume();
      }
      if (url.includes("/api/chat/generations")) {
        return new Response(
          JSON.stringify({ generations: generations?.active?.() ?? [] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return streamResponse(server.stream);
    }),
  );
}

function jsonGenerationStreamUrl(generationId: string): string {
  return `/api/chat/generations/${generationId}/stream`;
}

function streamResponse(body: ReadableStream<string>): Response {
  return new Response(body.pipeThrough(new TextEncoderStream()), {
    status: 200,
    headers: {
      "content-type": "text/event-stream",
      "x-vercel-ai-ui-message-stream": "v1",
    },
  });
}

// One QueryClient is shared across cases (like the real SPA): a cached history
// from another case would seed before this case's fetch and the seed guard
// would then block it.
beforeEach(() => {
  vi.clearAllMocks();
  resetChatPool();
  queryClient.clear();
  window.sessionStorage.clear();
  useComposerStore.setState({
    pickedModel: { configId: "c1", modelId: "m1" },
    drafts: { "topic:t1": "hello", "draft:a1": "hello" },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useComposerStore.setState({ pickedModel: null, drafts: {} });
});

describe("ChatView pool resume (real AI SDK)", () => {
  it("keeps the reconnect target after the SDK runs both disconnect callbacks", async () => {
    const server = controllableStream();
    stubChatFetch(server);
    const entry = acquireChat("disconnect-topic");
    const detach = attachChatView("disconnect-topic", {
      onData: () => undefined,
      onFinish: () => undefined,
    });
    const sending = entry.chat.sendMessage({ text: "hi" });
    server.push({ type: "data-topic", data: { topicId: "disconnect-topic", streamId: "gen-disconnect" } });
    server.push({ type: "start", messageId: "answer" });
    server.push({ type: "text-start", id: "text" });
    server.push({ type: "text-delta", id: "text", delta: "partial" });
    await waitFor(() => expect(entry.chat.status).toBe("streaming"));
    server.fail(new TypeError("network connection lost"));
    await sending;
    expect(entry.chat.status).toBe("error");
    expect(reconnectTargetFor("disconnect-topic")).toBe("gen-disconnect");
    detach();
  });

  // Flipped when A's stream finishes: the server has persisted the reply by
  // then, so the history mock starts returning it.
  let aReplyPersisted = false;

  beforeEach(() => {
    aReplyPersisted = false;
    vi.mocked(listTopicMessages).mockImplementation(async (topicId) => ({
      messages:
        topicId === "t1"
          ? [
              storedMessage("u1", "user", "A question"),
              storedMessage("a1", "assistant", "A answer"),
              ...(aReplyPersisted
                ? [
                    storedMessage("u2b", "user", "hello"),
                    storedMessage("srv-a2", "assistant", "partial"),
                  ]
                : []),
            ]
          : [
              storedMessage("u2", "user", "B question"),
              storedMessage("a2", "assistant", "B answer"),
            ],
    }));
  });

  /**
   * Sends from the viewed topic; the server stream opens, emits the topic
   * framing and one partial token, then stays open (background stream).
   */
  async function startLiveSend(server: ReturnType<typeof controllableStream>) {
    act(() => {
      composerProps.latest?.onSend?.();
    });
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    act(() => {
      server.push({ type: "start", messageId: "srv-a2" });
      server.push({
        type: "data-topic",
        data: { topicId: "t1", streamId: "s1" },
      });
      server.push({ type: "text-start", id: "txt1" });
      server.push({ type: "text-delta", id: "txt1", delta: "partial" });
    });
    await drainStreamJobs();
    expect(await screen.findByText("partial")).toBeInTheDocument();
  }

  it.each(["disconnect", "eof"])("keeps a skill on %s before data-topic without a receipt lookup", async (end) => {
    const server = controllableStream();
    const lookup = vi.fn(() => Response.json({ generation: generationSummary() }));
    stubChatFetch(server, { lookup });
    renderWithIntl(app("t1"));
    await screen.findByText("A answer");
    act(() => composerProps.latest?.skills?.onSelect({ id: "x", name: "Weekly" }));
    act(() => composerProps.latest?.onSend?.());
    await waitFor(() => expect(composerProps.latest?.inFlight).toBe(true));
    expect(listPendingGenerationRequests("account-a")).toHaveLength(1);
    act(() => end === "eof" ? server.close() : server.fail(new TypeError("network connection lost")));
    await waitFor(() => expect(composerProps.latest?.inFlight).toBe(false));
    expect(composerProps.latest?.skills?.selected?.id).toBe("x");
    expect(lookup).not.toHaveBeenCalled();
    // Normal send recovery keeps a receipt on error, not on clean EOF.
    expect(listPendingGenerationRequests("account-a")).toHaveLength(end === "eof" ? 0 : 1);
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => url === "/api/chat")).toHaveLength(1);
  });

  it.each([
    { kind: "send", status: 503 },
    { kind: "regenerate", status: 503 },
    { kind: "send", status: 400 },
  ] as const)("keeps a skill on $kind HTTP $status without a receipt lookup", async ({ kind, status }) => {
    const error = status === 503
      ? { code: "INTERNAL", messageKey: "generation.notRunning" }
      : { code: "VALIDATION_FAILED", messageKey: "model.notAvailable" };
    const post = vi.fn(() => Response.json({ error }, { status }));
    const lookup = vi.fn(() => Response.json({ generation: generationSummary({ kind }) }));
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("requestId=")) return lookup();
      if (url.includes("active=true")) return Response.json({ generations: [] });
      return post();
    }));
    renderWithIntl(app("t1"));
    const article = (await screen.findByText("A answer")).closest("article");
    if (!article) throw new Error("missing answer row");
    act(() => composerProps.latest?.skills?.onSelect({ id: "x", name: "Weekly" }));
    if (kind === "send") act(() => composerProps.latest?.onSend?.());
    else {
      fireEvent.click(within(article).getByRole("button", { name: "More actions" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Regenerate" }));
    }
    await screen.findByText(status === 503 ? /reply is not running on this server/ : "Selected model is not available");
    expect(composerProps.latest?.skills?.selected?.id).toBe("x");
    expect(lookup).not.toHaveBeenCalled();
    expect(listPendingGenerationRequests("account-a")).toHaveLength(1);
    expect(post).toHaveBeenCalledOnce();
  });

  it("keeps a background approval live, reloads the full arguments on return and reads the stopped result before closing", async () => {
    const server = controllableStream();
    const tool = { toolCallId: "call", input: { serviceName: "Project", toolName: "Publish" } };
    const generation = generationSummary({ id: "s1", pendingApprovalIds: ["p1"] });
    const argumentsUrl = "/api/chat/generations/s1/approvals/p1";
    let active: GenerationSummary[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === argumentsUrl) return Response.json({ arguments: { text: "PRIVATE-arguments" } });
      if (url.includes("active=true")) return Response.json({ generations: active });
      if (url === "/api/chat/stop") return new Response(null, { status: 204 });
      return streamResponse(server.stream);
    }));
    const view = renderWithIntl(app("t1"));
    await screen.findByText("A answer");
    await startLiveSend(server);
    view.rerender(app("t2"));
    await screen.findByText("B answer");
    active = [generation];
    act(() => {
      server.push({ type: "text-end", id: "txt1" });
      server.push({ type: "tool-input-available", toolName: "mcpCall", ...tool });
      server.push({ type: "data-approvals", data: null, transient: true });
      server.push({ type: "tool-output-available", toolCallId: tool.toolCallId, preliminary: true,
        output: { status: "awaiting-approval", generationId: "s1", approvalId: "p1" } });
      // A parallel call may already have returned while this one waits.
      server.push({ type: "tool-input-available", toolName: "mcpCall", toolCallId: "read", input: { ...tool.input, toolName: "Read" } });
      server.push({ type: "tool-output-available", toolCallId: "read", output: { status: "success", durationMs: 5 } });
    });
    await waitFor(() => expect(queryClient.getQueryData(generationKeys.active("account-a"))).toEqual({ generations: active }));
    expect(fetch).not.toHaveBeenCalledWith(argumentsUrl, expect.anything());
    expect(composerProps.latest?.inFlight).toBe(false);
    view.rerender(app("t1"));
    expect(await screen.findByText(/PRIVATE-arguments/)).toBeVisible();
    expect(screen.queryByText("Thinking…")).toBeNull();
    expect(composerProps.latest).toMatchObject({ inFlight: true, canSend: false });
    expect(JSON.stringify(acquireChat("t1").chat.messages)).not.toContain("PRIVATE-");
    expect(JSON.stringify(queryClient.getQueryData(chatKeys.history("account-a", "t1")))).not.toContain("PRIVATE-");
    await act(async () => { composerProps.latest?.onStop?.(); });
    expect(fetch).toHaveBeenCalledWith("/api/chat/stop", expect.objectContaining({ body: JSON.stringify({ streamId: "s1" }) }));
    expect(acquireChat("t1").chat.status).toBe("streaming");
    const output = { status: "not-executed" };
    active = [];
    const answer = storedMessage("srv-a2", "assistant", "partial");
    vi.mocked(listTopicMessages).mockResolvedValue({ messages: [
      storedMessage("u2", "user", "hello"),
      { ...answer, metadata: { ...answer.metadata, outcome: "stopped" },
        parts: [...answer.parts, { type: "tool-mcpCall", ...tool, state: "output-available", output }] },
    ] });
    act(() => {
      server.push({ type: "data-approvals", data: null, transient: true });
      server.push({ type: "tool-output-available", toolCallId: tool.toolCallId, output });
      server.push({ type: "abort" });
      server.close();
    });
    expect(await screen.findByText("Stopped")).toBeVisible();
    expect(screen.getByRole("button", { name: /Not executed.*Project · Publish/ })).toBeVisible();
    expect(screen.queryByText(/PRIVATE-arguments/)).toBeNull();
    expect(screen.queryByText("Allow once")).toBeNull();
    expect(composerProps.latest?.inFlight).toBe(false);
  });

  it("does not stop the next send when Stop beats a pending approval's resume GET", async () => {
    const reconnect = Promise.withResolvers<Response>();
    const next = controllableStream();
    const generation = generationSummary({ assistantMessageId: "a1", pendingApprovalIds: ["p1"] });
    const answer = storedMessage("a1", "assistant", "");
    const call = { type: "tool-mcpCall", toolCallId: "call", state: "output-available",
      input: { serviceName: "Project", toolName: "Publish" } } as const;
    const waiting = { status: "awaiting-approval", generationId: generation.id, approvalId: "p1" };
    let active = [generation];
    vi.mocked(listTopicMessages).mockResolvedValue({ messages: [
      storedMessage("u1", "user", "A question"), { ...answer, parts: [{ ...call, output: waiting }] },
    ] });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/stream")) return reconnect.promise;
      if (url.includes("active=true")) return Response.json({ generations: active });
      if (url.includes("/approvals/")) return Response.json({ arguments: {} });
      if (url === "/api/chat/stop") return new Response(null, { status: 204 });
      return streamResponse(next.stream);
    }));
    renderWithIntl(app("t1"));
    await screen.findByText("Allow once");
    expect(fetch).toHaveBeenCalledWith(jsonGenerationStreamUrl(generation.id), expect.anything());
    await act(async () => { composerProps.latest?.onStop?.(); });
    active = [];
    vi.mocked(listTopicMessages).mockResolvedValue({ messages: [
      storedMessage("u1", "user", "A question"), { ...answer, metadata: { ...answer.metadata, outcome: "stopped" },
        parts: [{ ...call, output: { status: "not-executed" } }] },
    ] });
    reconnect.resolve(new Response(null, { status: 204 }));
    expect(await screen.findByText("Stopped")).toBeVisible();
    await startLiveSend(next);
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => url === "/api/chat/stop")).toHaveLength(1);
    await act(async () => { next.close(); });
  });

  it.each(["edit", "resume"])("keeps an edit's approval actionable on the %s stream and clears it before the turn ends", async (mode) => {
    const server = controllableStream();
    const generation = generationSummary({ kind: "edit", assistantMessageId: "srv-a1b" });
    const pending = { ...generation, pendingApprovalIds: ["p1"] };
    const detailUrl = "/api/chat/generations/gen-9/approvals/p1";
    const streamUrl = mode === "edit" ? "/api/topics/t1/messages/u1/regenerate" : jsonGenerationStreamUrl("gen-9");
    let active: GenerationSummary[] = mode === "edit" ? [] : [pending];
    if (mode === "resume") {
      vi.mocked(listTopicMessages).mockResolvedValue({ messages: [
        storedMessage("u1b", "user", "Edited"), storedMessage("srv-a1b", "assistant", ""),
      ] });
    }
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
      const url = String(input);
      if (url === streamUrl) {
        if (mode === "edit") active = [generation];
        const response = streamResponse(server.stream);
        response.headers.set("x-pika-stream-id", generation.id);
        return response;
      }
      if (url === detailUrl) return options?.method === "POST" ? new Response(null, { status: 204 })
        : Response.json({ arguments: { name: "Private edit" } });
      return Response.json({ generations: active });
    }));
    renderWithIntl(app("t1"));
    if (mode === "edit") {
      fireEvent.click(await screen.findByRole("button", { name: "Edit message" }));
      fireEvent.change(screen.getByRole("textbox", { name: "Edit message" }), { target: { value: "Edited" } });
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    }
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(streamUrl, expect.anything()));
    act(() => {
      server.push({ type: "start", messageId: generation.assistantMessageId });
      server.push({ type: "tool-input-available", toolName: "mcpCall", toolCallId: "call", input: { serviceName: "Project", toolName: "Publish" } });
      active = [pending];
      if (mode === "edit") server.push({ type: "data-approvals", data: null, transient: true });
      server.push({ type: "tool-output-available", toolCallId: "call", ...(mode === "edit" && { preliminary: true }),
        output: { status: "awaiting-approval", generationId: generation.id, approvalId: "p1" } });
    });
    expect(await screen.findByText(/Private edit/)).toBeVisible();
    expect(queryClient.getQueryData(generationKeys.active("account-a"))).toEqual({ generations: [pending] });
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(fetch).toHaveBeenCalledWith(detailUrl, expect.objectContaining({ method: "POST", body: '{"decision":"reject"}' }));
    active = [generation];
    act(() => {
      server.push({ type: "data-approvals", data: null, transient: true });
      server.push({ type: "tool-output-available", toolCallId: "call", output: { status: "not-executed", reason: "rejected" } });
    });
    expect(await screen.findByText(/Rejected · Not executed/)).toBeVisible();
    expect(screen.queryByText(/Private edit/)).toBeNull();
    expect(queryClient.getQueryData(generationKeys.active("account-a"))).toEqual({ generations: [generation] });
    expect(composerProps.latest?.inFlight).toBe(true);
    active = [];
    act(() => {
      server.push({ type: "finish" });
      server.close();
    });
    await waitFor(() => expect(composerProps.latest?.inFlight).toBe(false));
  });

  it("shows each topic's own messages when navigating away and back around a live stream", async () => {
    const server = controllableStream();
    stubChatFetch(server);

    const view = renderWithIntl(app("t1"));
    // Topic A seeded from history.
    expect(await screen.findByText("A answer")).toBeInTheDocument();

    await startLiveSend(server);

    // Switch to B mid-stream: B's own history must render.
    view.rerender(app("t2"));
    expect(await screen.findByText("B answer")).toBeInTheDocument();

    // Back to A: the live stream is still there.
    view.rerender(app("t1"));
    expect(await screen.findByText("partial")).toBeInTheDocument();

    // A finishes (stream closes) while still viewed; the server persisted
    // the reply before closing, so the refetch starts returning it.
    aReplyPersisted = true;
    await act(async () => {
      server.push({ type: "text-end", id: "txt1" });
      server.push({ type: "finish", messageMetadata: undefined });
      server.close();
    });
    await waitFor(() => {
      expect(screen.queryByText("Thinking…")).toBeNull();
    });

    // To B and back to A: both must render their content, not empty views.
    view.rerender(app("t2"));
    expect(await screen.findByText("B answer")).toBeInTheDocument();

    view.rerender(app("t1"));
    expect(await screen.findByText("A answer")).toBeInTheDocument();
    // A's finished reply comes back from the persisted history too.
    expect(await screen.findByText("partial")).toBeInTheDocument();
  });

  async function runDraftRoundTrip(strict: boolean) {
    const server = controllableStream();
    stubChatFetch(server);

    // Start on the assistant draft and send: the topic is created
    // mid-stream (data-topic), exactly like the reported bug.
    const view = renderWithIntl(app(undefined, strict));
    // Set the model pick after mount so the composer-model seeding effect
    // (which resets the pick on a draft) has already run.
    act(() => {
      useComposerStore.setState({
        pickedModel: { configId: "c1", modelId: "m1" },
      });
    });
    await startLiveSend(server);

    // The stream finishes while the (created) topic is viewed.
    aReplyPersisted = true;
    await act(async () => {
      server.push({ type: "text-end", id: "txt1" });
      server.push({ type: "finish", messageMetadata: undefined });
      server.close();
    });

    // To B, back to A: the just-finished conversation must still render.
    view.rerender(app("t2", strict));
    expect(await screen.findByText("B answer")).toBeInTheDocument();

    view.rerender(app("t1", strict));
    expect(await screen.findByText("A answer")).toBeInTheDocument();
    expect(screen.getByText("partial")).toBeInTheDocument();

    // And again: the second round trip must not lose it either.
    view.rerender(app("t2", strict));
    expect(await screen.findByText("B answer")).toBeInTheDocument();
    view.rerender(app("t1", strict));
    expect(await screen.findByText("A answer")).toBeInTheDocument();
    expect(screen.getByText("partial")).toBeInTheDocument();
  }

  it("keeps a draft-created topic's messages across navigation after the stream finishes", async () => {
    await runDraftRoundTrip(false);
  });

  it("survives StrictMode double-effects: detach+reattach in one commit must not swap in an empty chat", async () => {
    await runDraftRoundTrip(true);
  });

  it("opens a fresh draft when New topic is clicked before the send's topic is announced", async () => {
    const server = controllableStream();
    stubChatFetch(server);
    renderWithIntl(app(undefined));
    act(() => {
      useComposerStore.setState({
        pickedModel: { configId: "c1", modelId: "m1" },
      });
    });
    act(() => {
      composerProps.latest?.onSend?.();
    });
    await waitFor(() => expect(composerProps.latest?.inFlight).toBe(true));

    // Same-route New topic: the URL stays on the draft, nothing remounts.
    act(() => {
      useTemporaryTopicStore.getState().requestLeaveTemporaryTopic();
    });
    expect(composerProps.latest?.inFlight).toBe(false);

    // The abandoned send's topic arrives and keeps streaming in the
    // background, filed under its topic — never pulled into this draft.
    await act(async () => {
      server.push({ type: "data-topic", data: { topicId: "t1", streamId: "s1" } });
      server.push({ type: "start", messageId: "srv-a2" });
      server.push({ type: "text-start", id: "txt1" });
      server.push({ type: "text-delta", id: "txt1", delta: "partial" });
    });
    await waitFor(() => expect(reconnectTargetFor("t1")).toBe("s1"));
    expect(screen.queryByText("partial")).toBeNull();
    expect(composerProps.latest?.inFlight).toBe(false);
  });

  it("finishes in the background while away: returning shows the full persisted turn", async () => {
    // Regression: a finish-time invalidation on an INACTIVE history query
    // only marks it stale. Returning used to seed that stale cache (missing
    // the finished turn) and the seed guard then blocked the fresh refetch.
    const server = controllableStream();
    stubChatFetch(server);

    const view = renderWithIntl(app("t1"));
    expect(await screen.findByText("A answer")).toBeInTheDocument();

    await startLiveSend(server);

    // Leave mid-stream; the stream finishes while topic B is viewed.
    view.rerender(app("t2"));
    expect(await screen.findByText("B answer")).toBeInTheDocument();

    aReplyPersisted = true;
    await act(async () => {
      server.push({ type: "text-end", id: "txt1" });
      server.push({ type: "finish", messageMetadata: undefined });
      server.close();
    });
    // The bridge eagerly refreshes the now-inactive history query.
    await waitFor(() => {
      expect(
        queryClient.getQueryData<{ messages: unknown[] }>(
          chatKeys.history("account-a", "t1"),
        )?.messages,
      ).toHaveLength(4);
    });

    // Back to A: the finished turn is there on the FIRST return.
    view.rerender(app("t1"));
    expect(await screen.findByText("partial")).toBeInTheDocument();
    expect(screen.getByText("A answer")).toBeInTheDocument();
  });

  it("regenerates in the background while away: returning shows the new version", async () => {
    // Same regression for the regenerate loop, which ends outside the Chat
    // stream and so used to skip the bridge's eager history refresh: the
    // first return showed the pre-regeneration answer.
    let regenerated = false;
    vi.mocked(listTopicMessages).mockImplementation(async (topicId) => ({
      messages:
        topicId === "t1"
          ? [
              storedMessage("u1", "user", "A question"),
              regenerated
                ? storedMessage("srv-a1b", "assistant", "A regenerated")
                : storedMessage("a1", "assistant", "A answer"),
            ]
          : [
              storedMessage("u2", "user", "B question"),
              storedMessage("a2", "assistant", "B answer"),
            ],
    }));
    const regen = controllableStream();
    let active: GenerationSummary[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/regenerate")) {
          active = [
            generationSummary({
              id: "gen-r",
              kind: "regenerate",
              assistantMessageId: "srv-a1b",
            }),
          ];
          return new Response(regen.stream.pipeThrough(new TextEncoderStream()), {
            status: 200,
            headers: {
              "content-type": "text/event-stream",
              "x-pika-stream-id": "gen-r",
            },
          });
        }
        if (url.endsWith("/stream")) {
          return new Response(null, { status: 204 });
        }
        return new Response(JSON.stringify({ generations: active }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );

    const view = renderWithIntl(app("t1"));
    const article = await screen.findByRole("article", { name: "Assistant" });
    fireEvent.click(within(article).getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Regenerate" }));
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        "/api/topics/t1/messages/a1/regenerate",
        expect.anything(),
      );
    });
    act(() => {
      regen.push({ type: "start", messageId: "srv-a1b" });
      regen.push({ type: "text-start", id: "txt-r" });
      regen.push({ type: "text-delta", id: "txt-r", delta: "A regen" });
    });
    expect(await screen.findByText("A regen")).toBeInTheDocument();

    // Leave mid-regeneration; it finishes while topic B is viewed.
    view.rerender(app("t2"));
    expect(await screen.findByText("B answer")).toBeInTheDocument();
    regenerated = true;
    active = [];
    await act(async () => {
      regen.push({ type: "text-end", id: "txt-r" });
      regen.push({ type: "finish" });
      regen.close();
    });
    // The bridge eagerly refreshes the now-inactive history query.
    await waitFor(() => {
      expect(
        queryClient.getQueryData<{ messages: { id: string }[] }>(
          chatKeys.history("account-a", "t1"),
        )?.messages[1]?.id,
      ).toBe("srv-a1b");
    });

    // Back to A: the new version is there on the FIRST return.
    view.rerender(app("t1"));
    expect(await screen.findByText("A regenerated")).toBeInTheDocument();
    expect(screen.queryByText("A answer")).toBeNull();
  });
});

describe("ChatView resumes a server-owned turn (real AI SDK)", () => {
  /** History of a topic whose answer is still being produced server-side. */
  function historyWithPlaceholder(answer: string) {
    return {
      messages: [
        storedMessage("u1", "user", "A question"),
        storedMessage("a1", "assistant", "A answer"),
        storedMessage("u2", "user", "hello"),
        storedMessage("srv-a2", "assistant", answer),
      ],
    };
  }

  function expectOrderBefore(first: string, second: string) {
    const text = document.body.textContent ?? "";
    const firstIndex = text.indexOf(first);
    const secondIndex = text.indexOf(second);
    expect(firstIndex).toBeGreaterThanOrEqual(0);
    expect(secondIndex).toBeGreaterThanOrEqual(0);
    expect(firstIndex).toBeLessThan(secondIndex);
  }

  it("seeds the conversation first, then updates the resumed answer in place", async () => {
    vi.mocked(listTopicMessages).mockResolvedValue(
      historyWithPlaceholder("partial"),
    );
    const resume = controllableStream();
    stubChatFetch({ stream: new ReadableStream<string>() }, {
      active: () => [generationSummary()],
      resume: () => streamResponse(resume.stream),
    });

    renderWithIntl(app("t1"));

    // The persisted conversation is on screen before any reconnect opens...
    expect(await screen.findByText("A answer")).toBeInTheDocument();
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        jsonGenerationStreamUrl("gen-9"),
        expect.anything(),
      );
    });

    // ...and the replayed prefix lands on the placeholder's own row.
    act(() => {
      resume.push({ type: "start", messageId: "srv-a2" });
      resume.push({ type: "text-start", id: "txt-resume" });
      resume.push({ type: "text-delta", id: "txt-resume", delta: "resumed" });
    });
    await drainStreamJobs();

    expect(await screen.findByText(/resumed/)).toBeInTheDocument();
    // History was not replaced by the live turn, and the answer did not move
    // to the end of the conversation.
    expect(screen.getByText("A answer")).toBeInTheDocument();
    expectOrderBefore("A answer", "resumed");
  });

  it("retries a failed reconnect after discovery refreshes the unchanged task", async () => {
    vi.mocked(listTopicMessages).mockResolvedValue(historyWithPlaceholder("partial"));
    const generation = generationSummary();
    const resumed = controllableStream();
    const resume = vi.fn(() => {
      if (resume.mock.calls.length === 1) throw new TypeError("offline");
      return streamResponse(resumed.stream);
    });
    stubChatFetch({ stream: new ReadableStream<string>() }, {
      active: () => [generation],
      resume,
    });
    renderWithIntl(app("t1"));
    await waitFor(() => expect(acquireChat("t1").chat.status).toBe("error"), {
      timeout: 5_000,
    });
    // The transcript marks the turn failed and clears the latched error, so a
    // discovery poll in the app always sees "ready" here, never "error".
    await waitFor(() => expect(acquireChat("t1").chat.status).toBe("ready"));
    expect(resume).toHaveBeenCalledTimes(1);
    // Step the clock past the retry rate limit. Only Date is faked: the real
    // SDK and testing-library still need real timers and microtasks.
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    vi.setSystemTime(Date.now() + 6_000);
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: generationKeys.active("account-a") });
    });
    await waitFor(() => expect(resume).toHaveBeenCalledTimes(2), { timeout: 3_000 });
    act(() => {
      resumed.push({ type: "start", messageId: "srv-a2" });
      resumed.push({ type: "text-start", id: "text" });
      resumed.push({ type: "text-delta", id: "text", delta: "reconnected" });
    });
    await drainStreamJobs();
    expect(await screen.findByText("reconnected")).toBeInTheDocument();
    expect(screen.getByText("A answer")).toBeInTheDocument();
  });

  it("marks a failed reconnect on the live mid-list answer, not the tail", async () => {
    // Reloaded during a regeneration of the first answer: its new version is
    // the live placeholder, and a completed answer follows it.
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: [
        storedMessage("u1", "user", "A question"),
        storedMessage("srv-a1b", "assistant", "partial"),
        storedMessage("u2", "user", "hello"),
        storedMessage("a2", "assistant", "B answer"),
      ],
    });
    stubChatFetch({ stream: new ReadableStream<string>() }, {
      active: () => [
        generationSummary({ kind: "regenerate", assistantMessageId: "srv-a1b" }),
      ],
      resume: () => {
        throw new TypeError("offline");
      },
    });
    renderWithIntl(app("t1"));
    await waitFor(() => expect(acquireChat("t1").chat.status).toBe("error"), {
      timeout: 5_000,
    });
    await waitFor(() => expect(acquireChat("t1").chat.status).toBe("ready"));

    // [live srv-a1b, tail a2]: only the live answer shows the failure.
    expect(
      screen
        .getAllByRole("article", { name: "Assistant" })
        .map((article) => within(article).queryByRole("alert") !== null),
    ).toEqual([true, false]);
    expect(screen.getByText("B answer")).toBeInTheDocument();
  });

  it("stops reconnecting once the server refuses the stream with 410", async () => {
    vi.mocked(listTopicMessages).mockResolvedValue(historyWithPlaceholder("partial"));
    const generation = generationSummary();
    const resume = vi.fn(() => new Response(null, { status: 410 }));
    stubChatFetch({ stream: new ReadableStream<string>() }, {
      active: () => [generation],
      resume,
    });
    renderWithIntl(app("t1"));
    await waitFor(() => expect(acquireChat("t1").chat.status).toBe("error"), {
      timeout: 5_000,
    });
    expect(resume).toHaveBeenCalledTimes(1);
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    vi.setSystemTime(Date.now() + 6_000);
    // Discovery still lists the task, exactly as in the retry case above.
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: generationKeys.active("account-a") });
    });
    // One macrotask lets a re-attempt reach fetch if the effect started one.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(resume).toHaveBeenCalledTimes(1);
  });

  it("refreshes canonical history when the reconnect answers 204", async () => {
    // Server state at mount: the turn is still listed as running and history
    // holds only the placeholder. Between discovery and the reconnect the turn
    // settles (204), and history then carries the persisted answer.
    let messages = historyWithPlaceholder("partial").messages;
    let active: GenerationSummary[] = [generationSummary()];
    vi.mocked(listTopicMessages).mockImplementation(async () => ({ messages }));
    stubChatFetch({ stream: new ReadableStream<string>() }, {
      active: () => active,
      resume: () => {
        active = [];
        messages = historyWithPlaceholder("final answer").messages;
        return new Response(null, { status: 204 });
      },
    });

    renderWithIntl(app("t1"));
    expect(await screen.findByText("A answer")).toBeInTheDocument();

    // A missed terminal chunk must not leave the view on the partial text:
    // the 204 path refetches discovery and the history reseed lands.
    expect(await screen.findByText("final answer")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText("partial")).toBeNull();
    });
    expect(screen.getByText("A answer")).toBeInTheDocument();
  });

  it("opens no reconnect beside a send that discovery lists before its data-topic", async () => {
    // Discovery can list the admitted turn before the send's own `data-topic`
    // names it locally. A reconnect opened then was a second consumer of the
    // same answer on this chat.
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: [
        storedMessage("u1", "user", "A question"),
        storedMessage("a1", "assistant", "A answer"),
      ],
    });
    const server = controllableStream();
    let active: GenerationSummary[] = [];
    stubChatFetch(server, { active: () => active });

    renderWithIntl(app("t1"));
    expect(await screen.findByText("A answer")).toBeInTheDocument();
    act(() => {
      composerProps.latest?.onSend?.();
    });
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith("/api/chat", expect.anything());
    });
    active = [generationSummary()];
    await act(async () => {
      await queryClient.refetchQueries({
        queryKey: generationKeys.active("account-a"),
      });
      // Query hands the result to observers on the next tick; let the view
      // render it (and run its effects) before the send's chunks arrive.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    act(() => {
      server.push({ type: "start", messageId: "srv-a2" });
      server.push({
        type: "data-topic",
        data: { topicId: "t1", streamId: "gen-9" },
      });
      server.push({ type: "text-start", id: "txt1" });
      server.push({ type: "text-delta", id: "txt1", delta: "partial" });
    });
    expect(await screen.findByText("partial")).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalledWith(
      jsonGenerationStreamUrl("gen-9"),
      expect.anything(),
    );

    await act(async () => {
      server.close();
    });
  });
});

describe("Stop before the send's data-topic (real AI SDK)", () => {
  /** The user message and the placeholder the server closed as stopped. */
  function stoppedTurn(userId: string, assistantId: string) {
    const placeholder = storedMessage(assistantId, "assistant", "");
    return [
      storedMessage(userId, "user", "hello"),
      {
        ...placeholder,
        parts: [],
        metadata: { ...placeholder.metadata, outcome: "stopped" as const },
      },
    ];
  }

  /**
   * One response per `/api/chat` POST, in order; the stop endpoint answers
   * 204, discovery lists nothing, anything else is a 404.
   */
  function stubSends(...posts: (() => Response | Promise<Response>)[]) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/chat/stop") {
          return new Response(null, { status: 204 });
        }
        if (url.includes("/api/chat/generations")) {
          return new Response(JSON.stringify({ generations: [] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        const post = url === "/api/chat" ? posts.shift() : undefined;
        return post ? post() : new Response(null, { status: 404 });
      }),
    );
  }

  function stopCalls(): unknown[] {
    return vi
      .mocked(fetch)
      .mock.calls.filter((call) => String(call[0]) === "/api/chat/stop")
      .map((call) => JSON.parse(String(call[1]?.body)));
  }

  async function startDraftSend() {
    renderWithIntl(app(undefined));
    act(() => {
      useComposerStore.setState({
        pickedModel: { configId: "c1", modelId: "m1" },
      });
    });
    act(() => {
      composerProps.latest?.onSend?.();
    });
    await waitFor(() => expect(composerProps.latest?.inFlight).toBe(true));
  }

  it("stops a new chat's turn once data-topic names it, showing it stopped from the click", async () => {
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: stoppedTurn("u1", "srv-a1"),
    });
    const server = controllableStream();
    stubSends(() => streamResponse(server.stream));
    await startDraftSend();

    act(() => {
      composerProps.latest?.onStop?.();
    });
    // No Stop button any more, but the composer stays locked: the Chat is
    // still busy with the unannounced send.
    expect(composerProps.latest).toMatchObject({
      inFlight: false,
      canSend: false,
      locked: true,
    });
    expect(stopCalls()).toEqual([]);

    act(() => {
      server.push({ type: "data-topic", data: { topicId: "t1", streamId: "s1" } });
      server.push({ type: "start", messageId: "srv-a1" });
      server.push({ type: "text-start", id: "txt1" });
      server.push({ type: "text-delta", id: "txt1", delta: "partial" });
    });
    await waitFor(() => expect(stopCalls()).toEqual([{ streamId: "s1" }]));
    // The view converges on the persisted stopped placeholder; nothing the
    // stream carried after the announce was rendered.
    expect(await screen.findByText("Stopped")).toBeInTheDocument();
    expect(screen.queryByText("partial")).toBeNull();
    expect(composerProps.latest).toMatchObject({
      inFlight: false,
      locked: false,
    });
  });

  it("stops the new turn on an existing topic, not the previous turn's id", async () => {
    const earlier = [
      storedMessage("u1", "user", "A question"),
      storedMessage("a1", "assistant", "A answer"),
    ];
    let messages = earlier;
    vi.mocked(listTopicMessages).mockImplementation(async () => ({ messages }));
    const first = controllableStream();
    const second = controllableStream();
    stubSends(
      () => streamResponse(first.stream),
      () => streamResponse(second.stream),
    );
    renderWithIntl(app("t1"));
    expect(await screen.findByText("A answer")).toBeInTheDocument();

    // A completed first turn leaves its id ("s-old") in the view.
    act(() => {
      composerProps.latest?.onSend?.();
    });
    act(() => {
      first.push({ type: "data-topic", data: { topicId: "t1", streamId: "s-old" } });
      first.push({ type: "start", messageId: "srv-a2" });
      first.push({ type: "text-start", id: "txt1" });
      first.push({ type: "text-delta", id: "txt1", delta: "first reply" });
      first.push({ type: "text-end", id: "txt1" });
      first.push({ type: "finish" });
      first.close();
    });
    expect(await screen.findByText("first reply")).toBeInTheDocument();
    act(() => {
      useComposerStore.getState().setDraft("topic:t1", "second");
    });
    await waitFor(() => expect(composerProps.latest?.canSend).toBe(true));

    act(() => {
      composerProps.latest?.onSend?.();
    });
    await waitFor(() => expect(composerProps.latest?.inFlight).toBe(true));
    act(() => {
      composerProps.latest?.onStop?.();
    });
    act(() => {
      useComposerStore.getState().setDraft("topic:t1", "again");
    });
    // Shown stopped, while a new send still waits for the Chat to settle.
    expect(composerProps.latest).toMatchObject({
      inFlight: false,
      canSend: false,
    });
    expect(stopCalls()).toEqual([]);

    messages = [
      ...earlier,
      storedMessage("u2", "user", "hello"),
      storedMessage("srv-a2", "assistant", "first reply"),
      ...stoppedTurn("u3", "srv-a3"),
    ];
    act(() => {
      second.push({ type: "data-topic", data: { topicId: "t1", streamId: "s-new" } });
      second.push({ type: "start", messageId: "srv-a3" });
      second.push({ type: "text-start", id: "txt2" });
      second.push({ type: "text-delta", id: "txt2", delta: "second reply" });
    });
    await waitFor(() => expect(stopCalls()).toEqual([{ streamId: "s-new" }]));
    expect(await screen.findByText("Stopped")).toBeInTheDocument();
    expect(screen.queryByText("second reply")).toBeNull();
    await waitFor(() => expect(composerProps.latest?.canSend).toBe(true));
  });

  it("stops at the announce with no view attached", async () => {
    const server = controllableStream();
    stubSends(() => streamResponse(server.stream));
    const entry = acquireChat(noteSendStarted("draft"));
    const sending = entry.chat.sendMessage({ text: "hi" });
    expect(deferStopUntilAnnounced(entry)).toBe(true);

    server.push({ type: "data-topic", data: { topicId: "t1", streamId: "s1" } });
    server.push({ type: "start", messageId: "srv-a1" });
    server.push({ type: "text-start", id: "txt1" });
    server.push({ type: "text-delta", id: "txt1", delta: "partial" });
    await sending;

    await waitFor(() => expect(stopCalls()).toEqual([{ streamId: "s1" }]));
    expect(entry.chat.status).toBe("ready");
    expect(entry.chat.messages.map((message) => message.role)).toEqual(["user"]);
  });

  it("shows a send failure that arrives before the announce, without calling stop", async () => {
    let fail: (response: Response) => void = () => undefined;
    stubSends(
      () =>
        new Promise<Response>((resolve) => {
          fail = resolve;
        }),
    );
    await startDraftSend();
    act(() => {
      composerProps.latest?.onStop?.();
    });
    expect(composerProps.latest?.inFlight).toBe(false);

    await act(async () => {
      fail(
        new Response(
          JSON.stringify({
            error: { code: "VALIDATION_FAILED", messageKey: "model.notAvailable" },
          }),
          { status: 400, headers: { "content-type": "application/json" } },
        ),
      );
    });
    expect(
      await screen.findByText("Selected model is not available"),
    ).toBeInTheDocument();
    expect(composerProps.latest).toMatchObject({
      inFlight: false,
      locked: false,
    });
    expect(stopCalls()).toEqual([]);
  });
});

describe("lost confirmation recovery (reload looks the receipt up)", () => {
  it("adopts the task found by request id and retires the receipt", async () => {
    rememberPendingGenerationRequest({
      requestId: "0190a5c0-0000-7000-8000-000000000001",
      userId: "account-a",
    });
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: [
        storedMessage("u1", "user", "A question"),
        storedMessage("srv-a2", "assistant", "final answer"),
      ],
    });
    stubChatFetch({ stream: new ReadableStream<string>() }, {
      lookup: () =>
        new Response(
          JSON.stringify({
            generation: generationSummary({ status: "completed", finishedAt: new Date().toISOString() }),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    });
    const fetchMock = vi.mocked(fetch);

    renderWithIntl(app("t1"));

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some((call) =>
          String(call[0]).includes("requestId="),
        ),
      ).toBe(true);
    });
    // The receipt resolved into a task: it is retired, and the topic's history
    // is refreshed so the finished answer appears.
    await waitFor(() => {
      expect(listPendingGenerationRequests("account-a")).toEqual([]);
    });
    expect(await screen.findByText("final answer")).toBeInTheDocument();
    // Recovery NEVER re-POSTs: that would be a second model call.
    expect(fetchMock.mock.calls.some((call) => call[1]?.method === "POST"))
      .toBe(false);
  });

  it("keeps a pending receipt when the lookup returns a server error envelope", async () => {
    const requestId = "0190a5c0-0000-7000-8000-000000000003";
    rememberPendingGenerationRequest({ requestId, userId: "account-a" });
    stubChatFetch({ stream: new ReadableStream<string>() }, {
      lookup: () => new Response(JSON.stringify({
        error: { code: "INTERNAL", messageKey: "unexpected" },
      }), { status: 500, headers: { "content-type": "application/json" } }),
    });
    const fetchMock = vi.mocked(fetch);
    renderWithIntl(app("t1"));
    await waitFor(() => expect(fetchMock.mock.calls.some(call => String(call[0]).includes("requestId="))).toBe(true));
    await drainStreamJobs();
    expect(listPendingGenerationRequests("account-a")).toEqual([
      expect.objectContaining({ requestId }),
    ]);
  });

  it("retires a receipt the server no longer knows, without re-sending", async () => {
    rememberPendingGenerationRequest({
      requestId: "0190a5c0-0000-7000-8000-000000000002",
      userId: "account-a",
    });
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: [
        storedMessage("u1", "user", "A question"),
        storedMessage("a1", "assistant", "A answer"),
      ],
    });
    stubChatFetch({ stream: new ReadableStream<string>() }, {
      lookup: () =>
        new Response(
          JSON.stringify({
            error: { code: "NOT_FOUND", messageKey: "generation.notFound" },
          }),
          { status: 404, headers: { "content-type": "application/json" } },
        ),
    });

    renderWithIntl(app("t1"));
    expect(await screen.findByText("A answer")).toBeInTheDocument();

    await waitFor(() => {
      expect(listPendingGenerationRequests("account-a")).toEqual([]);
    });
  });
});

describe("message actions while a regeneration streams (real AI SDK)", () => {
  /**
   * Topic t1: an earlier turn plus the turn whose answer `a1` is regenerated
   * into `srv-a1b`. The history mock follows the server: once admitted the
   * group lists both versions, and `selected` names the one it shows.
   */
  function setupRegeneration() {
    const server = {
      admitted: false,
      selected: "srv-a1b" as "a1" | "srv-a1b",
      deleted: new Set<string>(),
      finished: false,
    };
    const version = (id: string) => {
      const versionIds = (server.admitted ? ["a1", "srv-a1b"] : ["a1"]).filter(
        (versionId) => !server.deleted.has(versionId),
      );
      return {
        groupId: "a1",
        versionIds,
        versionCount: versionIds.length,
        versionIndex: versionIds.indexOf(id) + 1,
      };
    };
    const answer = () => {
      if (!server.admitted || server.selected === "a1") {
        const stored = storedMessage("a1", "assistant", "A answer");
        return { ...stored, metadata: { ...stored.metadata, ...version("a1") } };
      }
      const stored = storedMessage(
        "srv-a1b",
        "assistant",
        server.finished ? "A regenerated" : "CHECKPOINT",
      );
      return { ...stored, metadata: { ...stored.metadata, ...version("srv-a1b") } };
    };
    vi.mocked(listTopicMessages).mockImplementation(async () => ({
      messages: [
        storedMessage("u0", "user", "Earlier question"),
        ...(server.deleted.has("a0")
          ? []
          : [storedMessage("a0", "assistant", "Earlier answer")]),
        storedMessage("u1", "user", "A question"),
        answer(),
      ],
    }));
    vi.mocked(selectMessageVersion).mockImplementation(async (_topic, id) => {
      server.selected = id === "a1" ? "a1" : "srv-a1b";
    });
    vi.mocked(deleteTopicMessage).mockImplementation(async (_topic, id) => {
      server.deleted.add(id);
      // Deleting the selected version selects the newest remaining one.
      if (id === "a1") {
        server.selected = "srv-a1b";
      }
    });
    const regen = controllableStream();
    let active: GenerationSummary[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/regenerate")) {
          server.admitted = true;
          active = [
            generationSummary({
              id: "gen-r",
              kind: "regenerate",
              assistantMessageId: "srv-a1b",
            }),
          ];
          return new Response(regen.stream.pipeThrough(new TextEncoderStream()), {
            status: 200,
            headers: {
              "content-type": "text/event-stream",
              "x-pika-stream-id": "gen-r",
            },
          });
        }
        return new Response(
          JSON.stringify({ generations: server.finished ? [] : active }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    return { server, regen };
  }

  /** Regenerates `a1` and streams its first token into `srv-a1b`. */
  async function startRegeneration(regen: ReturnType<typeof controllableStream>) {
    const view = renderWithIntl(app("t1"));
    const article = (await screen.findByText("A answer")).closest("article");
    if (!article) throw new Error("missing answer row");
    fireEvent.click(within(article).getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Regenerate" }));
    act(() => {
      regen.push({
        type: "start",
        messageId: "srv-a1b",
        messageMetadata: {
          groupId: "a1",
          versionIds: ["a1", "srv-a1b"],
          versionCount: 2,
          versionIndex: 2,
        },
      });
      regen.push({ type: "text-start", id: "txt-r" });
      regen.push({ type: "text-delta", id: "txt-r", delta: "A regen" });
    });
    expect(await screen.findByText("A regen")).toBeInTheDocument();
    // The view acts on the version once discovery names it.
    await waitFor(() => {
      expect(
        queryClient.getQueryData<{ generations: GenerationSummary[] }>(
          generationKeys.active("account-a"),
        )?.generations[0]?.id,
      ).toBe("gen-r");
    });
    return view;
  }

  function rowOf(text: string | RegExp): HTMLElement {
    const article = screen.getByText(text).closest("article");
    if (!article) throw new Error(`missing row for ${String(text)}`);
    return article;
  }

  it("switches the generating group away and back while it streams", async () => {
    const { server, regen } = setupRegeneration();
    await startRegeneration(regen);

    fireEvent.click(
      within(rowOf("A regen")).getByRole("button", { name: "Previous version" }),
    );
    // The old version shows; the live one keeps streaming out of sight.
    expect(await screen.findByText("A answer")).toBeInTheDocument();
    expect(selectMessageVersion).toHaveBeenCalledWith("t1", "a1");
    expect(screen.queryByText(/A regen/)).toBeNull();
    act(() => {
      regen.push({ type: "text-delta", id: "txt-r", delta: " more" });
    });
    await drainStreamJobs();
    expect(screen.queryByText(/A regen/)).toBeNull();
    expect(composerProps.latest?.inFlight).toBe(true);

    // Back to it: the live text, not the server's older checkpoint.
    fireEvent.click(
      within(rowOf("A answer")).getByRole("button", { name: "Next version" }),
    );
    expect(await screen.findByText("A regen more")).toBeInTheDocument();
    expect(selectMessageVersion).toHaveBeenLastCalledWith("t1", "srv-a1b");
    expect(screen.queryByText("CHECKPOINT")).toBeNull();
    expect(screen.queryByText("A answer")).toBeNull();

    server.finished = true;
    await act(async () => {
      regen.push({ type: "text-end", id: "txt-r" });
      regen.push({ type: "finish" });
      regen.close();
    });
    expect(await screen.findByText("A regenerated")).toBeInTheDocument();
  });

  it("deletes another message while the reply streams, but not the reply", async () => {
    const { regen } = setupRegeneration();
    await startRegeneration(regen);

    fireEvent.click(
      within(rowOf("Earlier answer")).getByRole("button", { name: "More actions" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await waitFor(() => {
      expect(screen.queryByText("Earlier answer")).toBeNull();
    });
    expect(deleteTopicMessage).toHaveBeenCalledWith("t1", "a0");
    expect(screen.getByText("Earlier question")).toBeInTheDocument();
    // The live answer survived the resync and keeps streaming.
    act(() => {
      regen.push({ type: "text-delta", id: "txt-r", delta: " more" });
    });
    expect(await screen.findByText("A regen more")).toBeInTheDocument();

    fireEvent.click(
      within(rowOf("A regen more")).getByRole("button", { name: "More actions" }),
    );
    expect(await screen.findByRole("menuitem", { name: "Copy" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();

    await act(async () => {
      regen.close();
    });
  });

  it("ignores a history fetch that started before a mid-stream delete", async () => {
    const { regen } = setupRegeneration();
    await startRegeneration(regen);
    // A refetch (window focus, say) is still in flight when the user deletes:
    // it answers with the pre-delete history.
    const preDelete = await listTopicMessages("t1");
    let answerStale: () => void = () => undefined;
    vi.mocked(listTopicMessages).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answerStale = () => resolve(preDelete);
        }),
    );
    void queryClient.refetchQueries({
      queryKey: chatKeys.history("account-a", "t1"),
    });

    fireEvent.click(
      within(rowOf("Earlier answer")).getByRole("button", { name: "More actions" }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await waitFor(() => {
      expect(deleteTopicMessage).toHaveBeenCalledWith("t1", "a0");
    });
    await act(async () => {
      answerStale();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(screen.queryByText("Earlier answer")).toBeNull();
    expect(screen.getByText("A regen")).toBeInTheDocument();

    await act(async () => {
      regen.close();
    });
  });

  it("drops a deleted sibling from the generating version's switcher", async () => {
    const { regen } = setupRegeneration();
    await startRegeneration(regen);
    fireEvent.click(
      within(rowOf("A regen")).getByRole("button", { name: "Previous version" }),
    );
    const oldRow = (await screen.findByText("A answer")).closest("article");
    if (!oldRow) throw new Error("missing old version row");

    // Deleting the shown old version falls back to the live one, whose
    // stream metadata still lists the deleted sibling.
    fireEvent.click(within(oldRow).getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(await screen.findByText("A regen")).toBeInTheDocument();
    expect(deleteTopicMessage).toHaveBeenCalledWith("t1", "a1");
    expect(
      within(rowOf("A regen")).queryByRole("button", { name: "Previous version" }),
    ).toBeNull();

    await act(async () => {
      regen.close();
    });
  });

  it("returns to a still-running regeneration without opening a second consumer", async () => {
    const { regen } = setupRegeneration();
    const view = await startRegeneration(regen);

    // Leaving remounts the view; the regenerate loop keeps consuming the turn.
    view.unmount();
    renderWithIntl(app("t1"));
    act(() => {
      regen.push({ type: "text-delta", id: "txt-r", delta: " more" });
    });
    expect(await screen.findByText("A regen more")).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalledWith(
      "/api/chat/generations/gen-r/stream",
      expect.anything(),
    );

    await act(async () => {
      regen.close();
    });
  });

  it("returns to a regeneration that ended away while its history refresh is in flight", async () => {
    // Returning seeds the cached history, which predates the regeneration; the
    // finish-time refetch still in flight must replace it. The seed marker
    // used to block it, leaving the previous version — or the empty
    // placeholder cached by a mid-turn visit — until a second visit.
    const { server, regen } = setupRegeneration();
    const view = await startRegeneration(regen);
    // Away on another topic, which keeps the pool bridge mounted (this setup's
    // history mock ignores the topic).
    view.unmount();
    const away = renderWithIntl(app("t2"));
    expect(await screen.findByText("CHECKPOINT")).toBeInTheDocument();

    // Hold the finish-time refetch open; it then reads the default mock.
    const refresh = Promise.withResolvers<void>();
    let refreshing = false;
    vi.mocked(listTopicMessages).mockImplementationOnce(async (topicId) => {
      refreshing = true;
      await refresh.promise;
      return listTopicMessages(topicId);
    });
    server.finished = true;
    await act(async () => {
      regen.push({ type: "finish" });
      regen.close();
    });
    await waitFor(() => expect(refreshing).toBe(true));

    away.unmount();
    renderWithIntl(app("t1"));
    expect(await screen.findByText("A answer")).toBeInTheDocument();
    await act(async () => {
      refresh.resolve();
    });
    expect(await screen.findByText("A regenerated")).toBeInTheDocument();
    expect(screen.queryByText("A answer")).toBeNull();
  });
});
