import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addKnowledge } from "@/lib/api/knowledge";
import { DEFAULT_FILE_LIMITS } from "@/lib/api/files";
import { SharedTooltipHost, TooltipProvider } from "@/components/ui/tooltip";
import type { ChatFilePart, ChatUIMessage } from "@/lib/schemas/chat";
import { useComposerStore } from "@/stores/composer-store";
import { renderWithIntl, wrapWithIntl } from "@/test-utils/render-with-intl";

import MessageItem from "./MessageItem";
import { MessageAvailabilityContext } from "./message-availability";

vi.mock("@/lib/api/knowledge", () => ({ addKnowledge: vi.fn() }));

const filesApi = vi.hoisted(() => ({
  uploadChatFile: vi.fn(),
  uploadChatFileDirect: vi.fn(),
  deleteChatFile: vi.fn(),
  getFileLimits: vi.fn(),
}));

// The in-place editor stages attachments through the composer hook; mock the
// files API so its uploads/deletes stay observable and off the network.
vi.mock("@/lib/api/files", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/files")>();
  return {
    ...actual,
    uploadChatFile: filesApi.uploadChatFile,
    uploadChatFileDirect: filesApi.uploadChatFileDirect,
    deleteChatFile: filesApi.deleteChatFile,
    getFileLimits: filesApi.getFileLimits,
  };
});

vi.mock("streamdown", () => ({
  Streamdown: ({ children }: { children: string }) => <div>{children}</div>,
  // citations.ts reads the default remark plugin list at module scope.
  defaultRemarkPlugins: {},
}));

// Keep the plugin chunks (shiki/katex/mermaid) out of the test runtime.
vi.mock("./markdown-plugins", () => ({
  textNeedsMermaid: () => false,
  useStreamdownPlugins: () => undefined,
}));

function recentIso(): string {
  return new Date(Date.now() - 10_000).toISOString();
}

function userMessage(
  text: string,
  metadata?: ChatUIMessage["metadata"],
): ChatUIMessage {
  return {
    id: "user-1",
    role: "user",
    parts: [{ type: "text", text }],
    metadata,
  };
}

function assistantMessage(
  text: string,
  metadata?: ChatUIMessage["metadata"],
): ChatUIMessage {
  return {
    id: "assistant-1",
    role: "assistant",
    parts: [{ type: "text", text }],
    metadata,
  };
}

describe("MessageItem", () => {
  it("renders a user message as a muted right-aligned bubble", () => {
    renderWithIntl(<MessageItem message={userMessage("Hello there")} />);

    const article = screen.getByRole("article", { name: "You" });
    expect(article).toHaveClass("items-end");
    expect(article).toHaveTextContent("Hello there");
    const bubble = article.querySelector("div.bg-bubble");
    expect(bubble).toHaveClass("rounded-lg");
    expect(bubble).not.toHaveClass("w-full");
  });

  it("renders an assistant message as unbubbled document markdown", () => {
    renderWithIntl(<MessageItem message={assistantMessage("Here is an answer")} />);

    const article = screen.getByRole("article", { name: "Assistant" });
    expect(article).toHaveClass("items-start");
    expect(article).toHaveTextContent("Here is an answer");
    const body = article.querySelector("div.w-full");
    expect(body).not.toHaveClass("bg-bubble");
    expect(body).not.toHaveClass("rounded-lg");
    expect(screen.queryByText("gpt-5.2")).not.toBeInTheDocument();
  });

  it("shows the assistant name header and hides the timestamp without createdAt", () => {
    renderWithIntl(<MessageItem message={assistantMessage("Here is an answer")} />);

    const article = screen.getByRole("article", { name: "Assistant" });
    expect(screen.getByText("✨ Assistant")).toBeInTheDocument();
    expect(article.querySelector("time")).toBeNull();
  });

  it("orders the assistant rows: header, body, model id, copy action", () => {
    renderWithIntl(
      <MessageItem
        message={assistantMessage("Here is an answer", {
          modelId: "gpt-5.2",
          createdAt: recentIso(),
        })}
      />,
    );

    const article = screen.getByRole("article", { name: "Assistant" });
    const childTexts = Array.from(article.children).map(
      (child) => child.textContent ?? "",
    );
    expect(childTexts).toEqual([
      expect.stringContaining("✨ Assistant"),
      "Here is an answer",
      "gpt-5.2",
      "",
    ]);
    expect(childTexts[0]).toContain("just now");

    const time = screen.getByText("just now");
    expect(time).toHaveClass("opacity-0");
    expect(time).toHaveClass("group-hover/message:opacity-100");
  });

  it("shows the user timestamp above the bubble and copy below it", async () => {
    const createdAt = recentIso();
    renderWithIntl(
      <TooltipProvider delay={0}>
        <MessageItem message={userMessage("Hello", { createdAt })} />
        <SharedTooltipHost />
      </TooltipProvider>,
    );

    const article = screen.getByRole("article", { name: "You" });
    const children = Array.from(article.children);
    expect(children).toHaveLength(3);
    expect(children[0]?.tagName).toBe("TIME");
    expect(children[1]).toHaveClass("bg-bubble");
    const revealRow = children[2]?.querySelector("div.opacity-0");
    expect(revealRow).toHaveClass("group-hover/message:opacity-100");

    const time = screen.getByText("just now");
    expect(time).toHaveAttribute("datetime", createdAt);
    expect(time).not.toHaveAttribute("title");
    fireEvent.pointerEnter(time, { pointerType: "mouse" });
    fireEvent.mouseEnter(time);
    // The exact format is asserted in MessageTimestamp.test.tsx.
    expect(
      await screen.findByText(/\d{2}:\d{2}:\d{2}/, {
        selector: "[data-slot=tooltip-content]",
      }),
    ).toBeInTheDocument();
  });

  it("offers a labelled copy action for both roles", () => {
    const { rerender } = renderWithIntl(
      <MessageItem message={userMessage("Hello")} />,
    );
    expect(
      screen.getByRole("button", { name: "Copy message" }),
    ).toBeInTheDocument();

    rerender(wrapWithIntl(<MessageItem message={assistantMessage("Answer")} />));
    expect(
      screen.getByRole("button", { name: "Copy message" }),
    ).toBeInTheDocument();
  });

  it("keeps stopped and failed captions under the assistant message", () => {
    const { rerender } = renderWithIntl(
      <MessageItem
        message={assistantMessage("Partial", { outcome: "stopped" })}
      />,
    );
    expect(screen.getByText("Stopped")).toBeInTheDocument();

    rerender(
      wrapWithIntl(
        <MessageItem
          message={assistantMessage("Partial", {
            outcome: "failed",
            errorMessage: "model does not exist",
          })}
        />,
      ),
    );
    expect(screen.getByRole("alert")).toHaveTextContent("model does not exist");
  });

  it("renders a JSON provider payload in the error container", () => {
    const payload = JSON.stringify(
      {
        message: "The model `foo` does not exist",
        type: "invalid_request_error",
        code: "model_not_found",
      },
      null,
      2,
    );

    renderWithIntl(
      <MessageItem
        message={assistantMessage("", {
          outcome: "failed",
          errorMessage: payload,
        })}
      />,
    );

    const alert = screen.getByRole("alert");
    // The payload arrives already formatted, and the transcript must show it
    // whole — this is the same text a reload reads back from the row.
    expect(alert.querySelector("pre")?.textContent).toBe(payload);
  });

  it("expands thinking while streaming and auto-collapses when text arrives", () => {
    const thinking: ChatUIMessage = {
      id: "assistant-1",
      role: "assistant",
      parts: [{ type: "reasoning", text: "planning the steps" }],
    };
    const { rerender } = renderWithIntl(
      <MessageItem message={thinking} streaming />,
    );

    expect(screen.getByRole("button", { name: "Thinking" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByText("planning the steps")).toBeInTheDocument();

    rerender(
      wrapWithIntl(
        <MessageItem
          streaming
          message={{
            ...thinking,
            parts: [
              { type: "reasoning", text: "planning the steps" },
              { type: "text", text: "Here is the answer" },
            ],
          }}
        />,
      ),
    );

    // The phase ended when the answer text started: it collapses and its
    // label switches to "Thought" even though the turn is still streaming.
    expect(screen.getByRole("button", { name: "Thought" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.getByText("planning the steps")).toBeInTheDocument();
    expect(screen.getByText("Here is the answer")).toBeInTheDocument();
  });

  it("lets the user reopen a collapsed thought after the turn finishes", () => {
    renderWithIntl(
      <MessageItem
        message={{
          id: "assistant-1",
          role: "assistant",
          parts: [
            { type: "reasoning", text: "planning the steps" },
            { type: "text", text: "Here is the answer" },
          ],
        }}
      />,
    );

    const trigger = screen.getByRole("button", { name: "Thought" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("planning the steps")).toBeInTheDocument();
  });

  it("explains when the turn finished at the token limit with no answer", () => {
    renderWithIntl(
      <MessageItem
        message={{
          id: "assistant-1",
          role: "assistant",
          parts: [{ type: "reasoning", text: "still thinking" }],
          metadata: { finishReason: "length" },
        }}
      />,
    );

    expect(
      screen.getByText("Output stopped at the token limit."),
    ).toBeInTheDocument();
  });
});

describe("MessageItem version and action wiring", () => {
  it("shows the version switcher from assistant metadata and forwards selection", () => {
    const onSelectVersion = vi.fn();
    const message = assistantMessage("Answer", {
      versionIndex: 2,
      versionCount: 2,
      versionIds: ["v1", "v2"],
    });
    renderWithIntl(
      <MessageItem message={message} onSelectVersion={onSelectVersion} />,
    );

    expect(
      screen.getByRole("group", { name: "Version 2 of 2" }),
    ).toHaveTextContent("2/2");

    fireEvent.click(screen.getByRole("button", { name: "Previous version" }));
    expect(onSelectVersion).toHaveBeenCalledWith(message, "v1");
  });

  it("hides the version switcher without version metadata", () => {
    renderWithIntl(<MessageItem message={assistantMessage("Answer")} />);

    expect(
      screen.queryByRole("button", { name: "Next version" }),
    ).not.toBeInTheDocument();
  });

  it("forwards regenerate and delete with the message", async () => {
    const onRegenerate = vi.fn();
    const onDelete = vi.fn();
    const message = assistantMessage("Answer");
    renderWithIntl(
      <MessageItem
        message={message}
        onRegenerate={onRegenerate}
        onDelete={onDelete}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Regenerate response" }),
    );
    expect(onRegenerate).toHaveBeenCalledWith(message);

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledWith(message);
  });

  it("offers delete-and-regenerate only on assistant messages", async () => {
    const onDeleteRegenerate = vi.fn();
    const message = assistantMessage("Answer");
    const { rerender } = renderWithIntl(
      <MessageItem message={message} onDeleteRegenerate={onDeleteRegenerate} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Delete and regenerate" }),
    );
    expect(onDeleteRegenerate).toHaveBeenCalledWith(message);

    rerender(
      wrapWithIntl(
        <MessageItem
          message={userMessage("Hello")}
          onDeleteRegenerate={onDeleteRegenerate}
          onDelete={vi.fn()}
        />,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(
      await screen.findByRole("menuitem", { name: "Delete" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "Delete and regenerate" }),
    ).not.toBeInTheDocument();
  });

  it("withholds delete and regenerate entries inside the compressed region", async () => {
    const message = assistantMessage("Answer");
    renderWithIntl(
      <MessageItem
        message={message}
        compressedLocked
        onRegenerate={vi.fn()}
        onDelete={vi.fn()}
        onDeleteRegenerate={vi.fn()}
      />,
    );

    // No standalone regenerate entry.
    expect(
      screen.queryByRole("button", { name: "Regenerate response" }),
    ).not.toBeInTheDocument();
    // The menu stays available for copy / translate, but not for the locked
    // operations.
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(
      await screen.findByRole("menuitem", { name: "Copy" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "Regenerate" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "Delete" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "Delete and regenerate" }),
    ).not.toBeInTheDocument();
  });
});

describe("MessageItem editing (edit-and-regenerate)", () => {
  const originalMatchMedia = window.matchMedia;
  type EditableProps = Omit<ComponentProps<typeof MessageItem>, "message">;

  function renderEditable(message: ChatUIMessage, props: EditableProps = {}) {
    // The editor's attachment hook reads the upload limits via React Query.
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return renderWithIntl(
      <QueryClientProvider client={client}>
        <MessageItem message={message} {...props} />
      </QueryClientProvider>,
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    filesApi.getFileLimits.mockResolvedValue(DEFAULT_FILE_LIMITS);
    // Removing a ready chip fires a best-effort server delete; the hook
    // chains `.catch` onto it, so the mock must return a promise.
    filesApi.deleteChatFile.mockResolvedValue(undefined);
    useComposerStore.setState({ attachments: {}, drafts: {} });
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    delete window.pikaNative;
  });

  it("opens the editor prefilled with the current version; cancel restores it without submitting (R2/R4)", () => {
    const onEditSubmit = vi.fn();
    renderEditable(userMessage("Hello there"), { onEditSubmit });

    fireEvent.click(screen.getByRole("button", { name: "Edit message" }));

    const textarea = screen.getByRole("textbox", { name: "Edit message" });
    expect(textarea).toHaveValue("Hello there");

    fireEvent.change(textarea, { target: { value: "changed" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByText("Hello there")).toBeInTheDocument();
    expect(onEditSubmit).not.toHaveBeenCalled();
  });

  it("also enters the editor from the more menu (R1)", async () => {
    renderEditable(userMessage("Hello there"), { onEditSubmit: vi.fn() });

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));

    expect(
      screen.getByRole("textbox", { name: "Edit message" }),
    ).toBeInTheDocument();
  });

  it("disables send for empty content and re-enables it with text (R7)", () => {
    renderEditable(userMessage("Hello there"), { onEditSubmit: vi.fn() });
    fireEvent.click(screen.getByRole("button", { name: "Edit message" }));

    const textarea = screen.getByRole("textbox", { name: "Edit message" });
    fireEvent.change(textarea, { target: { value: "   " } });
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();

    fireEvent.change(textarea, { target: { value: "changed" } });
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("submits the trimmed edited text and exits the editor", () => {
    const onEditSubmit = vi.fn();
    const message = userMessage("Hello there");
    renderEditable(message, { onEditSubmit });

    fireEvent.click(screen.getByRole("button", { name: "Edit message" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Edit message" }), {
      target: { value: "  changed  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(onEditSubmit).toHaveBeenCalledWith(message, [
      { type: "text", text: "changed" },
    ]);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("shows the sent quote, keeps it through an edit, and drops it once removed (R7)", () => {
    const onEditSubmit = vi.fn();
    const onQuoteJump = vi.fn();
    const quote = { messageKey: "g1", text: "the source line", offset: 4 };
    const message: ChatUIMessage = {
      id: "user-1",
      role: "user",
      parts: [
        { type: "data-quote", data: quote },
        { type: "text", text: "why?" },
      ],
    };
    renderEditable(message, { onEditSubmit, onQuoteJump });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Go to the quoted text: the source line",
      }),
    );
    expect(onQuoteJump).toHaveBeenCalledWith(quote);

    fireEvent.click(screen.getByRole("button", { name: "Edit message" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onEditSubmit).toHaveBeenLastCalledWith(message, [
      { type: "data-quote", data: quote },
      { type: "text", text: "why?" },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Edit message" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove quote" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onEditSubmit).toHaveBeenLastCalledWith(message, [
      { type: "text", text: "why?" },
    ]);
  });

  it("pre-stages the version's attachments as removable chips and submits without the removed one (R3)", async () => {
    const onEditSubmit = vi.fn();
    // sizeBytes rides along structurally on persisted file parts (the SDK's
    // FileUIPart type does not declare it).
    const filePart: ChatFilePart = {
      type: "file",
      url: "/api/files/f1",
      mediaType: "text/plain",
      filename: "notes.txt",
      sizeBytes: 12,
    };
    const message: ChatUIMessage = {
      id: "user-1",
      role: "user",
      parts: [filePart, { type: "text", text: "see attached" }],
    };
    renderEditable(message, { onEditSubmit });

    fireEvent.click(screen.getByRole("button", { name: "Edit message" }));

    // The existing attachment becomes a ready chip without re-uploading.
    expect(await screen.findByText("notes.txt")).toBeInTheDocument();
    expect(filesApi.uploadChatFile).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Remove notes.txt" }));
    expect(screen.queryByText("notes.txt")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onEditSubmit).toHaveBeenCalledWith(message, [
      { type: "text", text: "see attached" },
    ]);
  });

  it("allows an attachment-only edit with no text (R7)", async () => {
    const onEditSubmit = vi.fn();
    const message: ChatUIMessage = {
      id: "user-1",
      role: "user",
      parts: [
        {
          type: "file",
          url: "/api/files/f1",
          mediaType: "text/plain",
          filename: "notes.txt",
        },
      ],
    };
    renderEditable(message, { onEditSubmit });

    fireEvent.click(screen.getByRole("button", { name: "Edit message" }));
    await screen.findByText("notes.txt");

    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toBeEnabled();
    fireEvent.click(send);

    expect(onEditSubmit).toHaveBeenCalledWith(message, [
      {
        type: "file",
        url: "/api/files/f1",
        mediaType: "text/plain",
        filename: "notes.txt",
      },
    ]);
  });

  it("uploads a newly added file through the shared flow and sends it first (R3)", async () => {
    filesApi.uploadChatFile.mockResolvedValue({
      id: "file-9",
      url: "/api/files/file-9",
      filename: "added.txt",
      mediaType: "text/plain",
      sizeBytes: 5,
      extraction: { status: "ok", truncated: false },
    });
    const onEditSubmit = vi.fn();
    const message = userMessage("Hello there");
    const { container } = renderEditable(message, { onEditSubmit });

    fireEvent.click(screen.getByRole("button", { name: "Edit message" }));
    const input = container.querySelector<HTMLInputElement>(
      'input[type="file"]',
    );
    expect(input).not.toBeNull();
    fireEvent.change(input as HTMLInputElement, {
      target: {
        files: [new File(["hello"], "added.txt", { type: "text/plain" })],
      },
    });

    expect(await screen.findByText("added.txt")).toBeInTheDocument();
    // Wait for the upload to settle so the chip leaves the uploading state.
    await waitFor(() => {
      expect(screen.queryByText("Uploading…")).not.toBeInTheDocument();
    });
    expect(filesApi.uploadChatFile).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    // Files first, then text — the order the server persists. The uploaded
    // file's known size rides along so the optimistic card can show it.
    expect(onEditSubmit).toHaveBeenCalledWith(message, [
      {
        type: "file",
        url: "/api/files/file-9",
        mediaType: "text/plain",
        filename: "added.txt",
        sizeBytes: 5,
      },
      { type: "text", text: "Hello there" },
    ]);
  });

  it("shows no edit entry for assistant messages (R1)", () => {
    renderEditable(assistantMessage("Answer"), { onEditSubmit: vi.fn() });

    expect(
      screen.queryByRole("button", { name: "Edit message" }),
    ).not.toBeInTheDocument();
  });

  it("hides the edit entry inside the compressed zone and without a submit handler (R8)", () => {
    const view = renderEditable(userMessage("Hello there"), {
      onEditSubmit: vi.fn(),
      compressedLocked: true,
    });
    expect(
      screen.queryByRole("button", { name: "Edit message" }),
    ).not.toBeInTheDocument();

    view.unmount();
    renderEditable(userMessage("Hello there"));
    expect(
      screen.queryByRole("button", { name: "Edit message" }),
    ).not.toBeInTheDocument();
  });

  it("submits on Enter on desktop, and leaves Enter as a newline on mobile", () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false });
    const onDesktopSubmit = vi.fn();
    const message = userMessage("Hello there");
    const desktopView = renderEditable(message, { onEditSubmit: onDesktopSubmit });

    fireEvent.click(screen.getByRole("button", { name: "Edit message" }));
    const desktopTextarea = screen.getByRole("textbox", { name: "Edit message" });

    fireEvent.keyDown(desktopTextarea, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(desktopTextarea, { key: "Enter", isComposing: true });
    expect(onDesktopSubmit).not.toHaveBeenCalled();

    fireEvent.keyDown(desktopTextarea, { key: "Enter" });
    expect(onDesktopSubmit).toHaveBeenCalledTimes(1);
    desktopView.unmount();

    window.matchMedia = vi.fn().mockReturnValue({ matches: true });
    const onMobileSubmit = vi.fn();
    renderEditable(message, { onEditSubmit: onMobileSubmit });
    fireEvent.click(screen.getByRole("button", { name: "Edit message" }));
    const mobileTextarea = screen.getByRole("textbox", { name: "Edit message" });
    expect(fireEvent.keyDown(mobileTextarea, { key: "Enter" })).toBe(true);
    expect(onMobileSubmit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onMobileSubmit).toHaveBeenCalledTimes(1);
  });

  it("keeps the editor open on an Escape that dismisses an IME composition", () => {
    renderEditable(userMessage("Hello there"), { onEditSubmit: vi.fn() });
    fireEvent.click(screen.getByRole("button", { name: "Edit message" }));
    const textarea = screen.getByRole("textbox", { name: "Edit message" });

    fireEvent.keyDown(textarea, { key: "Escape", isComposing: true });
    // Safari reports the IME keystroke as keyCode 229 instead.
    fireEvent.keyDown(textarea, { key: "Escape", keyCode: 229 });
    expect(screen.getByRole("textbox", { name: "Edit message" })).toBeInTheDocument();

    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
});

describe("MessageItem thinking shimmer", () => {
  function contentlessAssistant(): ChatUIMessage {
    return { id: "assistant-1", role: "assistant", parts: [] };
  }

  it("shows the shimmering Thinking placeholder while a stream has no content", () => {
    renderWithIntl(<MessageItem streaming message={contentlessAssistant()} />);

    const shimmer = screen.getByText("Thinking…");
    expect(shimmer).toHaveClass("animate-thinking-shimmer");
    expect(shimmer).toHaveClass("motion-reduce:animate-none");
    expect(shimmer).toHaveClass("bg-clip-text");
    // B5: the sweep must be clearly visible — dim ends against a bright band.
    expect(shimmer).toHaveClass("from-muted-foreground/40");
    expect(shimmer).toHaveClass("via-primary");
  });

  it("replaces the shimmer as soon as a text part arrives", () => {
    const { rerender } = renderWithIntl(
      <MessageItem streaming message={contentlessAssistant()} />,
    );
    expect(screen.getByText("Thinking…")).toBeInTheDocument();

    rerender(
      wrapWithIntl(
        <MessageItem
          streaming
          message={{
            id: "assistant-1",
            role: "assistant",
            parts: [{ type: "text", text: "Here is the answer" }],
          }}
        />,
      ),
    );

    expect(screen.queryByText("Thinking…")).not.toBeInTheDocument();
    expect(screen.getByText("Here is the answer")).toBeInTheDocument();
  });

  it("replaces the shimmer as soon as a reasoning part arrives", () => {
    const { rerender } = renderWithIntl(
      <MessageItem streaming message={contentlessAssistant()} />,
    );

    rerender(
      wrapWithIntl(
        <MessageItem
          streaming
          message={{
            id: "assistant-1",
            role: "assistant",
            parts: [{ type: "reasoning", text: "planning the steps" }],
          }}
        />,
      ),
    );

    expect(screen.queryByText("Thinking…")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Thinking" }),
    ).toBeInTheDocument();
  });

  it("shows no placeholder for a contentless message that is not streaming", () => {
    renderWithIntl(<MessageItem message={contentlessAssistant()} />);

    expect(screen.queryByText("Thinking…")).not.toBeInTheDocument();
  });
});

describe("MessageItem tap-to-reveal", () => {
  it("reports taps through onReveal and renders the controlled revealed state (R9)", () => {
    const onReveal = vi.fn();
    const { rerender } = renderWithIntl(
      <MessageItem
        message={assistantMessage("Answer", { createdAt: recentIso() })}
        revealed={false}
        onReveal={onReveal}
      />,
    );

    const article = screen.getByRole("article", { name: "Assistant" });
    expect(article).toHaveAttribute("data-revealed", "false");

    fireEvent.click(article);
    expect(onReveal).toHaveBeenCalledTimes(1);
    // Single-active semantics: the item never toggles itself off — a repeat
    // tap just reports again and the state stays where the parent put it.
    fireEvent.click(article);
    expect(onReveal).toHaveBeenCalledTimes(2);
    expect(article).toHaveAttribute("data-revealed", "false");

    rerender(
      wrapWithIntl(
        <MessageItem
          message={assistantMessage("Answer", { createdAt: recentIso() })}
          revealed
          onReveal={onReveal}
        />,
      ),
    );
    expect(article).toHaveAttribute("data-revealed", "true");

    fireEvent.click(article);
    // Still no local hide: the row remains revealed until the parent moves
    // the single reveal slot to another message.
    expect(article).toHaveAttribute("data-revealed", "true");
  });

  it("marks the reveal rows with the data-revealed variant", () => {
    renderWithIntl(
      <MessageItem message={assistantMessage("Answer", { createdAt: recentIso() })} />,
    );

    const article = screen.getByRole("article", { name: "Assistant" });
    const revealRows = article.querySelectorAll("div.opacity-0, time.opacity-0");
    expect(revealRows.length).toBeGreaterThan(0);
    for (const row of revealRows) {
      expect(row).toHaveClass("group-data-[revealed=true]/message:opacity-100");
      expect(row).toHaveClass("group-hover/message:opacity-100");
    }
  });

  it("renders user messages revealed when the prop is set", () => {
    const onReveal = vi.fn();
    renderWithIntl(<MessageItem message={userMessage("Hello")} revealed onReveal={onReveal} />);

    const article = screen.getByRole("article", { name: "You" });
    expect(article).toHaveAttribute("data-revealed", "true");

    fireEvent.click(article);
    expect(onReveal).toHaveBeenCalledTimes(1);
    expect(article).toHaveAttribute("data-revealed", "true");
  });

  it("does not report a reveal when an action button is clicked", () => {
    const onReveal = vi.fn();
    renderWithIntl(
      <MessageItem
        message={assistantMessage("Answer")}
        revealed={false}
        onReveal={onReveal}
        onRegenerate={vi.fn()}
      />,
    );

    const article = screen.getByRole("article", { name: "Assistant" });
    // The copy button is covered by the B4 feedback test (its transient
    // feedback legitimately reveals the row); here the regenerate button
    // must not trigger the tap-to-reveal path.
    fireEvent.click(
      screen.getByRole("button", { name: "Regenerate response" }),
    );

    expect(onReveal).not.toHaveBeenCalled();
    expect(article).toHaveAttribute("data-revealed", "false");
  });

  it("does not report a reveal when the click selected text", () => {
    const getSelection = vi
      .spyOn(window, "getSelection")
      .mockReturnValue({ isCollapsed: false } as Selection);
    const onReveal = vi.fn();
    renderWithIntl(
      <MessageItem
        message={assistantMessage("Answer")}
        revealed={false}
        onReveal={onReveal}
      />,
    );

    const article = screen.getByRole("article", { name: "Assistant" });
    fireEvent.click(article);

    expect(onReveal).not.toHaveBeenCalled();
    expect(article).toHaveAttribute("data-revealed", "false");
    getSelection.mockRestore();
  });

  it("keeps the actions row visible while the dropdown menu is open (B2)", async () => {
    renderWithIntl(
      <MessageItem
        message={assistantMessage("Answer")}
        onDelete={vi.fn()}
      />,
    );

    const article = screen.getByRole("article", { name: "Assistant" });
    expect(article).toHaveAttribute("data-revealed", "false");

    // Opening the menu moves focus into the portaled popup; without the
    // menu-open state counting as revealed, the row would vanish here.
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(await screen.findByRole("menuitem", { name: "Delete" })).toBeInTheDocument();
    expect(article).toHaveAttribute("data-revealed", "true");

    fireEvent.keyDown(document, { key: "Escape" });
    await screen.findByRole("article", { name: "Assistant" });
    await vi.waitFor(() => {
      expect(
        screen.getByRole("article", { name: "Assistant" }),
      ).toHaveAttribute("data-revealed", "false");
    });
  });

  it("keeps the actions row visible for the copy feedback window, then hides it again (B4)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    try {
      const message = assistantMessage("Answer");
      for (const type of ["tool-searchHistory", "tool-searchKnowledge"] as const) {
        message.parts.unshift({ type, toolCallId: type, state: "output-available",
          input: { query: `PRIVATE-${type}` }, output: { status: "empty" } });
      }
      renderWithIntl(<MessageItem message={message} />);

      const article = screen.getByRole("article", { name: "Assistant" });
      expect(article).toHaveAttribute("data-revealed", "false");
      expect(article).toHaveTextContent("PRIVATE-tool-searchHistory");
      expect(article).toHaveTextContent("PRIVATE-tool-searchKnowledge");

      fireEvent.click(screen.getByRole("button", { name: "Copy message" }));
      expect(writeText).toHaveBeenCalledWith("Answer");

      // The 2s check-icon feedback must stay visible even though the pointer
      // and focus may have left the message row.
      await vi.waitFor(() => {
        expect(screen.getByText("Copied")).toBeInTheDocument();
      });
      expect(article).toHaveAttribute("data-revealed", "true");

      await act(async () => {
        vi.advanceTimersByTime(2_100);
      });
      expect(screen.queryByText("Copied")).not.toBeInTheDocument();
      expect(article).toHaveAttribute("data-revealed", "false");
    } finally {
      vi.useRealTimers();
      Object.defineProperty(navigator, "clipboard", {
        value: undefined,
        configurable: true,
      });
    }
  });
});

describe("MessageItem tool parts", () => {
  function searchMessage(): ChatUIMessage {
    return {
      id: "assistant-1",
      role: "assistant",
      parts: [
        { type: "text", text: "Let me look that up." },
        {
          type: "tool-searchWeb",
          toolCallId: "call-1",
          state: "output-available",
          input: { query: "pika chat" },
          output: {
            provider: "tavily",
            query: "pika chat",
            results: [
              {
                title: "pika-chat on GitHub",
                url: "https://github.com/example/pika-chat",
                snippet: "repo",
              },
            ],
          },
        },
        { type: "text", text: "Here is what I found." },
      ],
    };
  }

  it("renders parts interleaved in part order", () => {
    renderWithIntl(<MessageItem message={searchMessage()} />);

    const article = screen.getByRole("article", { name: "Assistant" });
    const before = screen.getByText("Let me look that up.");
    const toolHeader = screen.getByRole("button", {
      name: /Searched the web/,
    });
    const after = screen.getByText("Here is what I found.");

    expect(article).toContainElement(before);
    expect(article).toContainElement(toolHeader);
    expect(article).toContainElement(after);
    expect(
      before.compareDocumentPosition(toolHeader) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      toolHeader.compareDocumentPosition(after) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // Finished tool blocks load collapsed; expanding shows the sources.
    expect(toolHeader).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toolHeader);
    expect(
      screen.getByRole("link", { name: /pika-chat on GitHub/ }),
    ).toHaveAttribute("href", "https://github.com/example/pika-chat");
  });

  it("groups adjacent knowledge lookups across steps, but not across other content or tools", () => {
    const hit = {
      type: "tool-searchKnowledge", toolCallId: "first", input: {}, state: "output-available",
      output: { status: "found", anchors: [{ documentId: "doc", start: 5, length: 3 }] },
    } as const;
    const miss = { ...hit, output: { status: "empty" } };
    const message: ChatUIMessage = {
      id: "answer", role: "assistant",
      parts: [
        { ...miss, toolCallId: "miss-1" }, hit, { type: "step-start" }, { ...miss, toolCallId: "miss-2" },
        { ...hit, toolCallId: "second", output: { status: "found", anchors: [{ documentId: "doc", start: 12, length: 3 }] } },
        { ...hit, type: "tool-readKnowledge", toolCallId: "read" },
        { type: "text", text: "Before reasoning" }, { ...hit, toolCallId: "third" },
        { type: "reasoning", text: "Check the file" }, { ...hit, toolCallId: "fourth" },
        { type: "file", filename: "report.txt", mediaType: "text/plain", url: "/api/files/report" },
        { ...hit, toolCallId: "fifth" }, ...searchMessage().parts.slice(1, 2),
        { ...hit, toolCallId: "sixth" }, { ...miss, type: "tool-searchHistory", toolCallId: "history" },
        { ...hit, toolCallId: "seventh" },
      ],
    };
    const { rerender } = renderWithIntl(<MessageItem message={message} />);
    const cards = screen.getAllByRole("button", { name: /^Checked/ });
    expect(cards).toHaveLength(6);
    expect(cards[0]).toHaveAccessibleName("Checked 1 document · 2 matches");
    expect(screen.queryByText(/No match in extracted text/)).not.toBeInTheDocument();
    const separators = [
      screen.getByText("Before reasoning"), screen.getByRole("button", { name: "Thought" }),
      screen.getByRole("link", { name: "report.txt" }), screen.getByRole("button", { name: /Searched the web/ }),
      screen.getByRole("button", { name: "No matching messages" }),
    ];
    for (const [i, separator] of separators.entries()) {
      expect(cards[i]).toAppearBefore(separator);
      expect(cards[i + 1]).toAppearAfter(separator);
    }
    rerender(wrapWithIntl(<MessageItem message={message} hideActions />));
    expect(screen.queryByRole("button", { name: /^Checked|No matching messages/ })).not.toBeInTheDocument();
    expect(screen.getByText("Before reasoning")).toBeVisible();
  });

  it("only renders successful proactive writes, without flashing an open card or interrupting the shimmer", () => {
    const pending = { type: "tool-learnMemory", toolCallId: "call", state: "input-available", input: {} } as const;
    const message: ChatUIMessage = { id: "answer", role: "assistant", parts: [pending] };
    const { rerender } = renderWithIntl(<MessageItem streaming message={message} />);
    expect(screen.queryByRole("button", { expanded: true })).not.toBeInTheDocument();
    expect(screen.getByText("Thinking…")).toBeVisible();
    const parts = ["duplicate", "full", "failed", "denied", "conflict"].map((status) => ({
      ...pending, toolCallId: status, state: "output-available" as const, output: { status },
    }));
    rerender(wrapWithIntl(<MessageItem streaming message={{ ...message, parts }} />));
    expect(screen.queryByRole("button", { name: /memory|failed|not authorized/i })).not.toBeInTheDocument();
    expect(screen.getByText("Thinking…")).toBeVisible();
    const success = { ...pending, state: "output-available" as const, output: { status: "changed", action: "add", changeId: "r" } };
    rerender(wrapWithIntl(<MessageItem streaming message={{ ...message, parts: [...parts, success] }} />));
    expect(screen.getByRole("button", { name: "Memory saved automatically" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Thinking…")).toBeVisible();
    rerender(wrapWithIntl(<MessageItem hideActions message={{ ...message, parts: [success] }} />));
    expect(screen.queryByText("Memory saved automatically")).not.toBeInTheDocument();
  });

  it("waits for all parallel knowledge calls before showing the next-step shimmer", () => {
    const pending = { type: "tool-readKnowledge", toolCallId: "first", state: "input-available", input: {} } as const;
    const done = { ...pending, toolCallId: "last", state: "output-available", output: { status: "empty" } } as const;
    const message: ChatUIMessage = { id: "answer", role: "assistant", parts: [pending, done] };
    const { rerender } = renderWithIntl(<MessageItem streaming message={message} />);
    const card = screen.getByRole("button", { name: "Reading file" });
    expect(card).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByText("Thinking…")).not.toBeInTheDocument();
    rerender(wrapWithIntl(<MessageItem streaming message={{ ...message, parts: [{ ...done, toolCallId: "first" }, done] }} />));
    expect(card).toHaveAttribute("aria-expanded", "false");
    expect(card).toHaveAccessibleName(/No match in extracted text/);
    expect(screen.getByText("Thinking…")).toBeVisible();
  });

  it("suppresses the thinking shimmer while a search tool call is running", () => {
    renderWithIntl(
      <MessageItem
        streaming
        message={{
          id: "assistant-1",
          role: "assistant",
          parts: [
            {
              type: "tool-searchWeb",
              toolCallId: "call-1",
              state: "input-available",
              input: { query: "pika chat" },
            },
          ],
        }}
      />,
    );

    expect(screen.queryByText("Thinking…")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Searching the web/ }),
    ).toHaveAttribute("aria-expanded", "true");
  });

  it("shows the thinking shimmer while waiting for the step after a tool result (R8)", () => {
    renderWithIntl(
      <MessageItem
        streaming
        message={{
          id: "assistant-1",
          role: "assistant",
          parts: [
            {
              type: "tool-searchWeb",
              toolCallId: "call-1",
              state: "output-available",
              input: { query: "pika chat" },
              output: { provider: "tavily", query: "pika chat", results: [] },
            },
          ],
        }}
      />,
    );

    expect(screen.getByText("Thinking…")).toBeInTheDocument();
  });

  it("hides the post-tool shimmer as soon as the next reasoning or text starts (R8)", () => {
    const toolPart = {
      type: "tool-searchWeb" as const,
      toolCallId: "call-1",
      state: "output-available" as const,
      input: { query: "pika chat" },
      output: { provider: "tavily" as const, query: "pika chat", results: [] },
    };
    const { rerender } = renderWithIntl(
      <MessageItem
        streaming
        message={{ id: "assistant-1", role: "assistant", parts: [toolPart] }}
      />,
    );
    expect(screen.getByText("Thinking…")).toBeInTheDocument();

    rerender(
      wrapWithIntl(
        <MessageItem
          streaming
          message={{
            id: "assistant-1",
            role: "assistant",
            parts: [toolPart, { type: "reasoning", text: "next step" }],
          }}
        />,
      ),
    );
    expect(screen.queryByText("Thinking…")).not.toBeInTheDocument();

    rerender(
      wrapWithIntl(
        <MessageItem
          streaming
          message={{
            id: "assistant-1",
            role: "assistant",
            parts: [toolPart, { type: "text", text: "answering" }],
          }}
        />,
      ),
    );
    expect(screen.queryByText("Thinking…")).not.toBeInTheDocument();
  });

  it("shows no post-tool shimmer once the stream has ended (R8)", () => {
    renderWithIntl(
      <MessageItem
        message={{
          id: "assistant-1",
          role: "assistant",
          parts: [
            {
              type: "tool-searchWeb",
              toolCallId: "call-1",
              state: "output-available",
              input: { query: "pika chat" },
              output: { provider: "tavily", query: "pika chat", results: [] },
            },
          ],
        }}
      />,
    );

    expect(screen.queryByText("Thinking…")).not.toBeInTheDocument();
  });

  it("renders a fetchPage tool block interleaved in part order (R12)", () => {
    renderWithIntl(
      <MessageItem
        message={{
          id: "assistant-1",
          role: "assistant",
          parts: [
            { type: "text", text: "Reading that page." },
            {
              type: "tool-fetchPage",
              toolCallId: "call-1",
              state: "output-available",
              input: { url: "https://pika.example.com/docs" },
              output: {
                provider: "exa",
                url: "https://pika.example.com/docs",
                title: "pika docs",
                content: "Full documentation text.",
                truncated: false,
              },
            },
            { type: "text", text: "Here is the summary." },
          ],
        }}
      />,
    );

    const before = screen.getByText("Reading that page.");
    const toolHeader = screen.getByRole("button", {
      name: "Toggle page fetch details",
    });
    const after = screen.getByText("Here is the summary.");

    expect(toolHeader).toHaveAttribute("aria-expanded", "false");
    expect(
      before.compareDocumentPosition(toolHeader) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      toolHeader.compareDocumentPosition(after) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "pika docs" }),
    ).toBeInTheDocument();
  });

  it("shows the thinking shimmer after a finished fetchPage call while streaming (R8)", () => {
    renderWithIntl(
      <MessageItem
        streaming
        message={{
          id: "assistant-1",
          role: "assistant",
          parts: [
            {
              type: "tool-fetchPage",
              toolCallId: "call-1",
              state: "output-available",
              input: { url: "https://pika.example.com/docs" },
              output: {
                provider: "tavily",
                url: "https://pika.example.com/docs",
                content: "text",
                truncated: false,
              },
            },
          ],
        }}
      />,
    );

    expect(screen.getByText("Thinking…")).toBeInTheDocument();
  });

  it("suppresses the thinking shimmer while a fetchPage call is running", () => {
    renderWithIntl(
      <MessageItem
        streaming
        message={{
          id: "assistant-1",
          role: "assistant",
          parts: [
            {
              type: "tool-fetchPage",
              toolCallId: "call-1",
              state: "input-available",
              input: { url: "https://pika.example.com/docs" },
            },
          ],
        }}
      />,
    );

    expect(screen.queryByText("Thinking…")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Toggle page fetch details" }),
    ).toHaveAttribute("aria-expanded", "true");
  });
});

describe("MessageItem thinking duration", () => {
  it("shows the recorded duration once thinking has finished", () => {
    renderWithIntl(
      <MessageItem
        message={{
          id: "assistant-1",
          role: "assistant",
          parts: [
            { type: "reasoning", text: "planning the steps" },
            { type: "text", text: "Here is the answer" },
          ],
          metadata: { reasoningMs: 3210 },
        }}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Thought (3.2s)" }),
    ).toBeInTheDocument();
  });

  it("shows Thinking without a duration while still streaming", () => {
    renderWithIntl(
      <MessageItem
        streaming
        message={{
          id: "assistant-1",
          role: "assistant",
          parts: [{ type: "reasoning", text: "planning the steps" }],
          metadata: { reasoningMs: 3210 },
        }}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Thinking" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Thought/ }),
    ).not.toBeInTheDocument();
  });

  it("shows each reasoning phase its own duration from live metadata (R6)", () => {
    renderWithIntl(
      <MessageItem
        message={{
          id: "assistant-1",
          role: "assistant",
          parts: [
            { type: "reasoning", text: "first thought" },
            {
              type: "tool-searchWeb",
              toolCallId: "call-1",
              state: "output-available",
              input: { query: "pika chat" },
              output: { provider: "tavily", query: "pika chat", results: [] },
            },
            { type: "reasoning", text: "second thought" },
            { type: "text", text: "Here is the answer" },
          ],
          metadata: { reasoningDurations: [2000, 900] },
        }}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Thought (2.0s)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Thought (0.9s)" }),
    ).toBeInTheDocument();
  });

  it("collapses a finished phase to its own duration while the next step still streams (R6)", () => {
    renderWithIntl(
      <MessageItem
        streaming
        message={{
          id: "assistant-1",
          role: "assistant",
          parts: [
            { type: "reasoning", text: "first thought" },
            {
              type: "tool-searchWeb",
              toolCallId: "call-1",
              state: "output-available",
              input: { query: "pika chat" },
              output: { provider: "tavily", query: "pika chat", results: [] },
            },
            { type: "reasoning", text: "second thought" },
          ],
          metadata: { reasoningDurations: [2000] },
        }}
      />,
    );

    // The first phase ended: collapsed, labelled with its own duration even
    // though the turn is still streaming.
    const first = screen.getByRole("button", { name: "Thought (2.0s)" });
    expect(first).toHaveAttribute("aria-expanded", "false");
    // The second phase is the active one: open and still "Thinking".
    const second = screen.getByRole("button", { name: "Thinking" });
    expect(second).toHaveAttribute("aria-expanded", "true");
  });

  it("reads per-phase durations from persisted reasoning parts on reload (R6)", () => {
    // Discriminators pinned with `as const` so the hoisted literals stay
    // narrow enough for the UIMessage part union (a plain array would widen
    // `type` to string); durationMs lives in the stored-part schema, outside
    // the SDK's part type, and is carried through structurally.
    const parts = [
      { type: "reasoning" as const, text: "first thought", durationMs: 2000 },
      {
        type: "tool-searchWeb" as const,
        toolCallId: "call-1",
        state: "output-available" as const,
        input: { query: "pika chat" },
        output: { provider: "tavily" as const, query: "pika chat", results: [] },
      },
      { type: "reasoning" as const, text: "second thought", durationMs: 900 },
      { type: "text" as const, text: "Here is the answer" },
    ];
    renderWithIntl(
      <MessageItem
        message={{ id: "assistant-1", role: "assistant", parts }}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Thought (2.0s)" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Thought (0.9s)" }),
    ).toBeInTheDocument();
  });

  it("renders its chrome from the zh-CN catalog", () => {
    renderWithIntl(
      <MessageItem
        message={assistantMessage("Partial", { outcome: "stopped" })}
      />,
      { locale: "zh-CN" },
    );

    expect(
      screen.getByRole("article", { name: "助手" }),
    ).toBeInTheDocument();
    expect(screen.getByText("已停止")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "复制消息" }),
    ).toBeInTheDocument();
  });
});

describe("MessageItem attachments", () => {
  it("renders a generated image inline on an assistant message", () => {
    // Declared as a variable so the stored-only `sizeBytes` field is carried
    // structurally (excess-property checks skip non-fresh objects).
    const parts = [
      {
        type: "file" as const,
        url: "/api/files/gen-1",
        mediaType: "image/png",
        filename: "generated.png",
        sizeBytes: 2048,
      },
      { type: "text" as const, text: "here you go" },
    ];
    renderWithIntl(
      <MessageItem
        message={{ id: "assistant-1", role: "assistant", parts }}
      />,
    );

    const article = screen.getByRole("article", { name: "Assistant" });
    const image = screen.getByRole("img", { name: "generated.png" });
    expect(article).toContainElement(image);
    expect(image).toHaveAttribute("src", "/api/files/gen-1");
    // Same rendering contract as user attachments: frame on the img itself.
    expect(image.className).toContain("rounded-lg");
    expect(image.className).toContain("border");
    expect(screen.getByText("here you go")).toBeInTheDocument();
  });

  it("hides copy and translate actions on generated-image messages", () => {
    renderWithIntl(
      <MessageItem
        message={{
          id: "assistant-1",
          role: "assistant",
          parts: [
            {
              type: "file",
              url: "/api/files/gen-1",
              mediaType: "image/png",
              filename: "generated.png",
            },
          ],
        }}
        onTranslate={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Copy message" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Translate" }),
    ).not.toBeInTheDocument();
    // The more menu stays: it still carries delete etc.
    expect(
      screen.getByRole("button", { name: "More actions" }),
    ).toBeInTheDocument();
  });

  it("offers explicit addition only for visible documents in the chat and sends the exact version", async () => {
    const client = new QueryClient();
    const message: ChatUIMessage = {
      id: "version-2", role: "user", metadata: { groupId: "group" }, parts: [
        { type: "file", url: "/api/files/f1", mediaType: "application/pdf", filename: "report.pdf" },
        { type: "file", url: "/api/files/f2", mediaType: "video/mp4", filename: "clip.mp4" },
        { type: "file", url: "/api/files/f3", mediaType: "image/png", filename: "photo.png" },
      ],
    };
    function item(canAddKnowledge: boolean, hideActions = false) {
      return (
        <QueryClientProvider client={client}>
          <MessageAvailabilityContext value={{
            assistantId: "a", topicId: "t", canAddKnowledge,
            canEdit: false, canEditImage: false, canShare: false, canTranslate: false,
          }}>
            <MessageItem message={message} hideActions={hideActions} />
          </MessageAvailabilityContext>
        </QueryClientProvider>
      );
    }
    const view = renderWithIntl(item(false));
    const add = () => screen.queryByRole("button", { name: "Add to knowledge base" });
    expect(add()).toBeNull();
    view.rerender(wrapWithIntl(item(true, true)));
    expect(add()).toBeNull();
    view.rerender(wrapWithIntl(item(true)));
    const button = screen.getByRole("button", { name: "Add to knowledge base" });
    expect(button.closest("a")).toBeNull();
    expect(button.closest('[class*="opacity-0"]')).toBeNull();
    expect(addKnowledge).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(addKnowledge).toHaveBeenCalledWith("a", { messageId: "version-2", fileId: "f1" }));
  });

  it("renders a file card linking to the canonical attachment url", () => {
    renderWithIntl(
      <MessageItem
        message={{
          id: "user-1",
          role: "user",
          parts: [
            {
              type: "file",
              url: "/api/files/f1",
              mediaType: "application/pdf",
              filename: "report.pdf",
            },
            { type: "text", text: "see attached" },
          ],
        }}
      />,
    );

    const link = screen.getByRole("link", { name: "report.pdf" });
    expect(link).toHaveAttribute("href", "/api/files/f1");
    // Opens in a new tab; no hover gate, the tap is the interaction.
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getByText("see attached")).toBeInTheDocument();
  });

  it("renders the attachment size when the part carries one", () => {
    // Declared as a variable so the stored-only `sizeBytes` field is carried
    // structurally (excess-property checks skip non-fresh objects), mirroring
    // the reasoning `durationMs` pattern above.
    const parts = [
      {
        type: "file" as const,
        url: "/api/files/f1",
        mediaType: "text/plain",
        filename: "notes.txt",
        sizeBytes: 1536,
      },
    ];
    renderWithIntl(
      <MessageItem message={{ id: "user-1", role: "user", parts }} />,
    );

    expect(screen.getByText("1.5 KB")).toBeInTheDocument();
  });

  it("renders an image thumbnail for an image attachment", () => {
    renderWithIntl(
      <MessageItem
        message={{
          id: "user-1",
          role: "user",
          parts: [
            {
              type: "file",
              url: "/api/files/img-1",
              mediaType: "image/png",
              filename: "cat.png",
            },
          ],
        }}
      />,
    );

    const image = screen.getByRole("img", { name: "cat.png" });
    expect(image).toHaveAttribute("src", "/api/files/img-1");
    // Click opens the in-page preview dialog instead of navigating away.
    const button = image.closest("button");
    expect(button).not.toBeNull();
    // The frame is drawn on the img itself so it hugs the rendered size; a
    // bordered wrapper cannot track an image capped by both max-w and max-h
    // and leaves a blank gap beside it.
    expect(button?.className).toContain("inline-block");
    expect(image.className).toContain("border");
    expect(image.className).toContain("rounded-lg");
    expect(image.className).not.toContain("object-cover");
  });

  it("opens the image preview dialog when the thumbnail is clicked", async () => {
    renderWithIntl(
      <MessageItem
        message={{
          id: "user-1",
          role: "user",
          parts: [
            {
              type: "file",
              url: "/api/files/img-1",
              mediaType: "image/png",
              filename: "cat.png",
            },
          ],
        }}
      />,
    );

    fireEvent.click(screen.getByRole("img", { name: "cat.png" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeInTheDocument();
    // The dialog renders its own full-size img with the same source.
    const previews = within(dialog).getAllByRole("img", { name: "cat.png" });
    expect(previews[0]).toHaveAttribute("src", "/api/files/img-1");
  });

  function imageMessage() {
    return {
      id: "user-1",
      role: "user" as const,
      parts: [
        {
          type: "file" as const,
          url: "/api/files/img-1",
          mediaType: "image/png",
          filename: "cat.png",
          sizeBytes: 2048,
        },
      ],
    };
  }

  it("offers \"edit this image\" on the thumbnail when onEditImage is provided", () => {
    const onEditImage = vi.fn();
    renderWithIntl(
      <MessageItem message={imageMessage()} onEditImage={onEditImage} />,
    );

    const edit = screen.getByRole("button", { name: "Edit this image" });
    // Hover-revealed on pointer devices, always visible on touch (the
    // preview dialog button is the no-hover fallback path).
    expect(edit.className).toContain("group-hover/edit:opacity-100");
    expect(edit.className).toContain("[@media(hover:none)]:opacity-100");
    fireEvent.click(edit);
    expect(onEditImage).toHaveBeenCalledWith(
      expect.objectContaining({ url: "/api/files/img-1" }),
    );
  });

  it("renders no edit button without onEditImage", () => {
    renderWithIntl(<MessageItem message={imageMessage()} />);

    expect(
      screen.queryByRole("button", { name: "Edit this image" }),
    ).not.toBeInTheDocument();
  });

  it("routes the preview dialog's edit button to the same handler and closes the dialog", async () => {
    const onEditImage = vi.fn();
    renderWithIntl(
      <MessageItem message={imageMessage()} onEditImage={onEditImage} />,
    );

    fireEvent.click(screen.getByRole("img", { name: "cat.png" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Edit this image" }),
    );

    expect(onEditImage).toHaveBeenCalledWith(
      expect.objectContaining({ url: "/api/files/img-1" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("shrinks the image button to the rendered image width on load", () => {
    renderWithIntl(
      <MessageItem
        message={{
          id: "user-1",
          role: "user",
          parts: [
            {
              type: "file",
              url: "/api/files/img-1",
              mediaType: "image/png",
              filename: "cat.png",
            },
          ],
        }}
      />,
    );

    const image = screen.getByRole("img", { name: "cat.png" });
    // jsdom never loads images: fake the intrinsic/rendered size and fire the
    // load event the ref callback listens for.
    Object.defineProperty(image, "naturalWidth", { value: 1200 });
    Object.defineProperty(image, "offsetWidth", { value: 256 });
    fireEvent.load(image);

    const button = image.closest("button");
    expect(button?.style.width).toBe("256px");
  });

  it("renders an attachment-only message without a text bubble", () => {
    renderWithIntl(
      <MessageItem
        message={{
          id: "user-1",
          role: "user",
          parts: [
            {
              type: "file",
              url: "/api/files/f1",
              mediaType: "text/plain",
              filename: "notes.txt",
            },
          ],
        }}
      />,
    );

    expect(screen.getByRole("link", { name: "notes.txt" })).toBeInTheDocument();
    // No empty bubble is rendered when the message carries no text.
    expect(document.querySelector("div.bg-bubble p")).toBeNull();
  });

  it("renders audio as a native player plus the name card", () => {
    const parts = [
      {
        type: "file" as const,
        url: "/api/files/a1",
        mediaType: "audio/mpeg",
        filename: "clip.mp3",
        sizeBytes: 15_360,
      },
    ];
    renderWithIntl(
      <MessageItem message={{ id: "user-1", role: "user", parts }} />,
    );

    const audio = document.querySelector("audio");
    expect(audio).not.toBeNull();
    expect(audio).toHaveAttribute("src", "/api/files/a1");
    // Native controls are the tap path — no hover anywhere in this card.
    expect(audio).toHaveAttribute("controls");
    expect(audio).toHaveAttribute("preload", "none");
    expect(audio).toHaveAttribute(
      "aria-label",
      "Audio player for clip.mp3",
    );
    // The name card's accessible name folds in the size, so match the prefix.
    expect(screen.getByRole("link", { name: /clip\.mp3/ })).toHaveAttribute(
      "href",
      "/api/files/a1",
    );
    expect(screen.getByText("15 KB")).toBeInTheDocument();
  });

  it("renders video as a native player", () => {
    renderWithIntl(
      <MessageItem
        message={{
          id: "user-1",
          role: "user",
          parts: [
            {
              type: "file",
              url: "/api/files/v1",
              mediaType: "video/mp4",
              filename: "clip.mp4",
            },
          ],
        }}
      />,
    );

    const video = document.querySelector("video");
    expect(video).toHaveAttribute("src", "/api/files/v1");
    expect(video).toHaveAttribute("controls");
    expect(video).toHaveAttribute("aria-label", "Video player for clip.mp4");
  });

  it("does not report a reveal when the media controls are tapped", () => {
    const onReveal = vi.fn();
    renderWithIntl(
      <MessageItem
        message={{
          id: "user-1",
          role: "user",
          parts: [
            {
              type: "file",
              url: "/api/files/a1",
              mediaType: "audio/mpeg",
              filename: "clip.mp3",
            },
          ],
        }}
        onReveal={onReveal}
      />,
    );

    const audio = document.querySelector("audio");
    if (!audio) {
      throw new Error("expected an audio player");
    }
    fireEvent.click(audio);
    expect(onReveal).not.toHaveBeenCalled();
  });
});

describe("MessageItem translations", () => {
  it("renders persisted translation blocks with native language tags (assistant)", () => {
    renderWithIntl(
      <MessageItem
        message={assistantMessage("Hello **world**", {
          translations: { "zh-CN": "你好**世界**", ja: "こんにちは" },
        })}
      />,
    );

    const article = screen.getByRole("article", { name: "Assistant" });
    expect(article).toHaveTextContent("简体中文");
    expect(article).toHaveTextContent("你好**世界**");
    expect(article).toHaveTextContent("日本語");
    expect(article).toHaveTextContent("こんにちは");
  });

  it("renders translation blocks for user messages", () => {
    renderWithIntl(
      <MessageItem
        message={userMessage("你好", {
          translations: { en: "Hello" },
        })}
      />,
    );

    const article = screen.getByRole("article", { name: "You" });
    expect(article).toHaveTextContent("English");
    expect(article).toHaveTextContent("Hello");
  });

  it("renders no translation block when translations are absent or empty", () => {
    const { rerender } = renderWithIntl(
      <MessageItem message={assistantMessage("Hello")} />,
    );
    expect(screen.queryByText("English")).not.toBeInTheDocument();

    rerender(
      wrapWithIntl(
        <MessageItem
          message={assistantMessage("Hello", { translations: {} })}
        />,
      ),
    );
    expect(screen.queryByText("English")).not.toBeInTheDocument();
  });

  it("passes the translate action through with the message and language", async () => {
    const onTranslate = vi.fn();
    renderWithIntl(
      <MessageItem
        message={assistantMessage("Hello")}
        onTranslate={onTranslate}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Translate" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "日本語" }),
    );
    expect(onTranslate).toHaveBeenCalledWith(
      expect.objectContaining({ id: "assistant-1" }),
      "ja",
    );
  });

  it("collapses and re-expands a translation block, hiding its body (R6)", () => {
    renderWithIntl(
      <MessageItem
        message={assistantMessage("Hello", {
          translations: { "zh-CN": "你好**世界**" },
        })}
      />,
    );

    const toggle = screen.getByRole("button", {
      name: "Hide the 简体中文 translation",
    });
    // Expanded by default: language tag and body both visible.
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("简体中文")).toBeInTheDocument();
    expect(screen.getByText("你好**世界**")).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    const content = document.getElementById(
      toggle.getAttribute("aria-controls") ?? "",
    );
    // Collapsed: the body container is grid-rows-[0fr] and taken out of the
    // a11y tree; the language tag stays in the header.
    expect(content).toHaveClass("grid-rows-[0fr]");
    expect(content).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("简体中文")).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(content).toHaveClass("grid-rows-[1fr]");
  });

  it("keeps each language's collapse state independent (R6)", () => {
    renderWithIntl(
      <MessageItem
        message={assistantMessage("Hello", {
          translations: { "zh-CN": "你好", ja: "こんにちは" },
        })}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Hide the 简体中文 translation" }),
    );

    expect(
      screen.getByRole("button", { name: "Show the 简体中文 translation" }),
    ).toHaveAttribute("aria-expanded", "false");
    // The other language is untouched.
    expect(
      screen.getByRole("button", { name: "Hide the 日本語 translation" }),
    ).toHaveAttribute("aria-expanded", "true");
  });
});

describe("MessageItem translation progress", () => {
  it("shows the shimmering pending placeholder while a translation is in flight (R5)", () => {
    renderWithIntl(
      <MessageItem
        message={assistantMessage("Hello")}
        translatingTargetLang="ja"
      />,
    );

    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Translating to 日本語");
    const shimmer = status.querySelector("span");
    expect(shimmer).toHaveClass("animate-thinking-shimmer");
    expect(shimmer).toHaveClass("motion-reduce:animate-none");
  });

  it("renders the pending placeholder for user messages too (R5)", () => {
    renderWithIntl(
      <MessageItem message={userMessage("你好")} translatingTargetLang="en" />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Translating to English",
    );
  });

  it("keeps the pending placeholder alongside existing translations (R5)", () => {
    renderWithIntl(
      <MessageItem
        message={assistantMessage("Hello", {
          translations: { "zh-CN": "你好" },
        })}
        translatingTargetLang="ja"
      />,
    );

    expect(screen.getByText("简体中文")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Translating to 日本語",
    );
  });

  it("drops the placeholder once the translation lands (R5)", () => {
    const { rerender } = renderWithIntl(
      <MessageItem
        message={assistantMessage("Hello")}
        translatingTargetLang="ja"
      />,
    );
    expect(screen.getByRole("status")).toBeInTheDocument();

    rerender(
      wrapWithIntl(
        <MessageItem
          message={assistantMessage("Hello", {
            translations: { ja: "こんにちは" },
          })}
        />,
      ),
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByText("こんにちは")).toBeInTheDocument();
  });
});

describe("MessageItem usage stats", () => {
  it("renders compact inline stats on the model row and opens the detail card", async () => {
    renderWithIntl(
      <MessageItem
        message={assistantMessage("Answer", {
          modelId: "gpt-5.2",
          usage: {
            inputTokens: 1200,
            outputTokens: 350,
            totalTokens: 1550,
            cacheReadTokens: 600,
            durationMs: 4200,
            ttftMs: 800,
            outputMs: 2500,
          },
        })}
      />,
    );

    const trigger = screen.getByRole("button", {
      name: /Token usage and speed: ↑1\.2k ↓350 · 140\.0 tok\/s/,
    });
    expect(trigger).toHaveTextContent("↑1.2k ↓350 · 140.0 tok/s");

    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("1,200");
    expect(dialog).toHaveTextContent("350");
    expect(dialog).toHaveTextContent("600");
    expect(dialog).toHaveTextContent("50%");
    expect(dialog).toHaveTextContent("140.0 tok/s");
    expect(dialog).toHaveTextContent("Time to first token0.8s");
    expect(dialog).toHaveTextContent("4.2s");
    // TTFT is card-only, never on the inline trigger.
    expect(trigger).not.toHaveTextContent("0.8s");

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("shows counts from 1,000 in k with one decimal, also in zh-CN", () => {
    renderWithIntl(
      <MessageItem
        message={assistantMessage("Answer", {
          modelId: "gpt-5.2",
          usage: {
            inputTokens: 123_456,
            outputTokens: 1000,
            durationMs: 1000,
            outputMs: 400,
          },
        })}
      />,
      { locale: "zh-CN" },
    );

    expect(
      screen.getByRole("button", { name: /Token 用量与速度/ }),
    ).toHaveTextContent("↑123.5k ↓1.0k · 2.5k tok/s");
  });

  it("omits cache rows when cacheReadTokens is unreported and shows 0/0% when 0", async () => {
    const { rerender } = renderWithIntl(
      <MessageItem
        message={assistantMessage("Answer", {
          modelId: "deepseek-chat",
          usage: {
            inputTokens: 100,
            outputTokens: 50,
            durationMs: 1000,
            outputMs: 500,
          },
        })}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: /Token usage and speed/ }),
    );
    const unreportedDialog = await screen.findByRole("dialog");
    expect(unreportedDialog).not.toHaveTextContent("Cache hits");
    expect(unreportedDialog).not.toHaveTextContent("Cache hit rate");

    rerender(
      wrapWithIntl(
        <MessageItem
          message={assistantMessage("Answer", {
            modelId: "claude-sonnet-4",
            usage: {
              inputTokens: 100,
              outputTokens: 50,
              cacheReadTokens: 0,
              durationMs: 1000,
              outputMs: 500,
            },
          })}
        />,
      ),
    );

    const zeroDialog = await screen.findByRole("dialog");
    expect(zeroDialog).toHaveTextContent("Cache hits");
    expect(zeroDialog).toHaveTextContent("0%");
  });

  it("hides TPS when outputMs is 0 and hides hit rate when inputTokens is 0", async () => {
    renderWithIntl(
      <MessageItem
        message={assistantMessage("Answer", {
          modelId: "gemini-2.5-flash",
          usage: {
            inputTokens: 0,
            outputTokens: 20,
            cacheReadTokens: 0,
            durationMs: 1000,
            outputMs: 0,
          },
        })}
      />,
    );

    const trigger = screen.getByRole("button", {
      name: /Token usage and speed: ↑0 ↓20$/,
    });
    expect(trigger).not.toHaveTextContent("tok/s");

    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).not.toHaveTextContent("Output speed");
    expect(dialog).not.toHaveTextContent("Cache hit rate");
    expect(dialog).toHaveTextContent("Time to first token—");
  });

  it("renders no usage trigger for legacy/stopped/empty-usage rows", () => {
    const { rerender } = renderWithIntl(
      <MessageItem
        message={assistantMessage("Legacy", {
          modelId: "gpt-4o",
          usage: { totalTokens: 42 },
        })}
      />,
    );
    expect(
      screen.queryByRole("button", { name: /Token usage and speed/ }),
    ).not.toBeInTheDocument();

    rerender(
      wrapWithIntl(
        <MessageItem
          message={assistantMessage("Stopped", {
            modelId: "gpt-4o",
            outcome: "stopped",
          })}
        />,
      ),
    );
    expect(
      screen.queryByRole("button", { name: /Token usage and speed/ }),
    ).not.toBeInTheDocument();
  });
});

describe("MessageItem assistant images", () => {
  const image = (name: string): ChatFilePart => ({
    type: "file",
    url: `/api/files/${name}`,
    mediaType: "image/png",
    filename: `${name}.png`,
  });
  const message = (parts: ChatUIMessage["parts"]): ChatUIMessage => ({
    id: "assistant-img",
    role: "assistant",
    parts,
  });

  it("renders images in part order between text blocks and keeps copy and translate", () => {
    const { container } = renderWithIntl(
      <MessageItem
        message={message([
          { type: "text", text: "before" },
          image("one"),
          { type: "text", text: "after" },
        ])}
        onTranslate={vi.fn()}
      />,
    );
    const nodes = [
      screen.getByText("before"),
      screen.getByAltText("one.png"),
      screen.getByText("after"),
    ];
    expect(container.querySelectorAll("img")).toHaveLength(1);
    expect(
      nodes[0]!.compareDocumentPosition(nodes[1]!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      nodes[1]!.compareDocumentPosition(nodes[2]!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Copy message" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Translate" })).toBeInTheDocument();
  });

  it("hides copy for an image-only message", () => {
    renderWithIntl(<MessageItem message={message([image("one")])} />);
    expect(screen.getByAltText("one.png")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Copy message" }),
    ).not.toBeInTheDocument();
  });

  it("keeps image-first order for image-channel messages", () => {
    renderWithIntl(
      <MessageItem
        message={message([image("one"), { type: "text", text: "caption" }])}
      />,
    );
    expect(
      screen.getByAltText("one.png").compareDocumentPosition(
        screen.getByText("caption"),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
