import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SharedTooltipHost, TooltipProvider } from "@/components/ui/tooltip";
import { renderWithIntl, wrapWithIntl } from "@/test-utils/render-with-intl";

import MessageActions from "./MessageActions";
import { MessageAvailabilityContext } from "./message-availability";

function mockClipboard(writeText: ReturnType<typeof vi.fn> | undefined) {
  Object.defineProperty(navigator, "clipboard", {
    value: writeText ? { writeText } : undefined,
    configurable: true,
  });
}

function mockExecCommand(result: boolean) {
  const execCommand = vi.fn().mockReturnValue(result);
  Object.defineProperty(document, "execCommand", {
    value: execCommand,
    configurable: true,
    writable: true,
  });
  return execCommand;
}

const TWO_VERSIONS = {
  versionIndex: 1,
  versionCount: 2,
  versionIds: ["v1", "v2"],
};

describe("MessageActions", () => {
  it("reveals on hover, focus-within, and the tap-to-reveal data attribute", () => {
    const { container } = renderWithIntl(
      <MessageActions text="hello" messageRole="assistant" />,
    );

    const revealRow = container.querySelector("div.opacity-0");
    expect(revealRow).toHaveClass("group-hover/message:opacity-100");
    expect(revealRow).toHaveClass("group-focus-within/message:opacity-100");
    expect(revealRow).toHaveClass(
      "group-data-[revealed=true]/message:opacity-100",
    );
  });

  afterEach(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: undefined,
      configurable: true,
    });
    Reflect.deleteProperty(document, "execCommand");
  });

  it("copies the message text and announces success", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    mockClipboard(writeText);
    renderWithIntl(
      <TooltipProvider delay={0}>
        <MessageActions text="hello world" messageRole="assistant" />
        <SharedTooltipHost />
      </TooltipProvider>,
    );

    const copyBtn = screen.getByRole("button", { name: "Copy message" });
    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("hello world");
    });
    expect(await screen.findByText("Copied")).toBeInTheDocument();
    fireEvent.pointerEnter(copyBtn, { pointerType: "mouse" });
    fireEvent.mouseEnter(copyBtn);
    expect(
      await screen.findByText("Copied", { selector: "[data-slot=tooltip-content]" }),
    ).toBeInTheDocument();
  });

  it("shows a transient failure tooltip when both clipboard paths fail", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    mockClipboard(writeText);
    mockExecCommand(false);
    renderWithIntl(
      <TooltipProvider delay={0}>
        <MessageActions text="hello" messageRole="assistant" />
        <SharedTooltipHost />
      </TooltipProvider>,
    );

    const copyBtn = screen.getByRole("button", { name: "Copy message" });
    fireEvent.click(copyBtn);

    expect(await screen.findByText("Copy failed")).toBeInTheDocument();
    fireEvent.pointerEnter(copyBtn, { pointerType: "mouse" });
    fireEvent.mouseEnter(copyBtn);
    expect(
      await screen.findByText("Copy failed", {
        selector: "[data-slot=tooltip-content]",
      }),
    ).toBeInTheDocument();
    expect(copyBtn).toHaveAttribute("aria-label", "Copy message");
  });

  it("falls back to execCommand when the clipboard API is missing (B9)", async () => {
    mockClipboard(undefined);
    const execCommand = mockExecCommand(true);
    renderWithIntl(<MessageActions text="hello world" messageRole="assistant" />);

    fireEvent.click(screen.getByRole("button", { name: "Copy message" }));

    expect(await screen.findByText("Copied")).toBeInTheDocument();
    expect(execCommand).toHaveBeenCalledWith("copy");
  });

  it("falls back to execCommand when the clipboard API rejects (B9)", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    mockClipboard(writeText);
    const execCommand = mockExecCommand(true);
    renderWithIntl(<MessageActions text="hello world" messageRole="assistant" />);

    fireEvent.click(screen.getByRole("button", { name: "Copy message" }));

    expect(await screen.findByText("Copied")).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith("hello world");
    expect(execCommand).toHaveBeenCalledWith("copy");
  });

  it("shows the version switcher for multi-version messages and selects the next version", () => {
    const onSelectVersion = vi.fn();
    renderWithIntl(
      <MessageActions
        text="hello"
        messageRole="assistant"
        version={TWO_VERSIONS}
        onSelectVersion={onSelectVersion}
      />,
    );

    const switcher = screen.getByRole("group", { name: "Version 1 of 2" });
    expect(switcher).toHaveTextContent("1/2");
    // R9: the switcher shares the reveal row with the other actions instead
    // of being always visible.
    expect(switcher.closest("div.opacity-0")).toHaveClass(
      "group-data-[revealed=true]/message:opacity-100",
    );
    expect(
      screen.getByRole("button", { name: "Previous version" }),
    ).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Next version" }));
    expect(onSelectVersion).toHaveBeenCalledWith("v2");
  });

  it("disables next at the last version and selects the previous version", () => {
    const onSelectVersion = vi.fn();
    renderWithIntl(
      <MessageActions
        text="hello"
        messageRole="assistant"
        version={{ ...TWO_VERSIONS, versionIndex: 2 }}
        onSelectVersion={onSelectVersion}
      />,
    );

    expect(
      screen.getByRole("group", { name: "Version 2 of 2" }),
    ).toHaveTextContent("2/2");
    expect(screen.getByRole("button", { name: "Next version" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Previous version" }));
    expect(onSelectVersion).toHaveBeenCalledWith("v1");
  });

  it("hides the version switcher for single-version messages", () => {
    renderWithIntl(
      <MessageActions
        text="hello"
        messageRole="assistant"
        version={{ versionIndex: 1, versionCount: 1, versionIds: ["v1"] }}
        onSelectVersion={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Next version" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Previous version" }),
    ).not.toBeInTheDocument();
  });

  it("invokes regenerate from the toolbar button", () => {
    const onRegenerate = vi.fn();
    renderWithIntl(
      <MessageActions
        text="hello"
        messageRole="assistant"
        onRegenerate={onRegenerate}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Regenerate response" }),
    );
    expect(onRegenerate).toHaveBeenCalledTimes(1);
  });

  it("lists copy, regenerate, delete-and-regenerate, and delete for assistant messages", async () => {
    const onDeleteRegenerate = vi.fn();
    renderWithIntl(
      <MessageActions
        text="hello"
        messageRole="assistant"
        onRegenerate={vi.fn()}
        onDeleteRegenerate={onDeleteRegenerate}
        onDelete={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));

    expect(await screen.findByRole("menuitem", { name: "Copy" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Regenerate" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("menuitem", { name: "Delete and regenerate" }),
    );
    expect(onDeleteRegenerate).toHaveBeenCalledTimes(1);
  });

  it("omits delete-and-regenerate from the user message menu", async () => {
    renderWithIntl(
      <MessageActions
        text="hello"
        messageRole="user"
        onRegenerate={vi.fn()}
        onDeleteRegenerate={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));

    expect(await screen.findByRole("menuitem", { name: "Copy" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Regenerate" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "Delete and regenerate" }),
    ).not.toBeInTheDocument();
  });

  it("never wraps menu item labels (B3)", async () => {
    renderWithIntl(
      <MessageActions
        text="hello"
        messageRole="assistant"
        onRegenerate={vi.fn()}
        onDeleteRegenerate={vi.fn()}
        onDelete={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));

    const item = await screen.findByRole("menuitem", {
      name: "Delete and regenerate",
    });
    expect(item).toHaveClass("whitespace-nowrap");
    for (const name of ["Copy", "Regenerate", "Delete"]) {
      expect(screen.getByRole("menuitem", { name })).toHaveClass(
        "whitespace-nowrap",
      );
    }
  });

  it("reports menu open state so the parent can keep the row visible (B2)", async () => {
    const onMenuOpenChange = vi.fn();
    renderWithIntl(
      <MessageActions
        text="hello"
        messageRole="assistant"
        onDelete={vi.fn()}
        onMenuOpenChange={onMenuOpenChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(
      await screen.findByRole("menuitem", { name: "Delete" }),
    ).toBeInTheDocument();
    // Base UI calls onOpenChange(open, eventDetails); assert the open flag.
    expect(onMenuOpenChange.mock.calls.some(([open]) => open === true)).toBe(
      true,
    );
  });

  it("shows the check icon for two seconds after copying, then reverts (B4)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const writeText = vi.fn().mockResolvedValue(undefined);
    mockClipboard(writeText);
    try {
      renderWithIntl(
        <TooltipProvider delay={0}>
          <MessageActions text="hello" messageRole="assistant" />
          <SharedTooltipHost />
        </TooltipProvider>,
      );

      const copyBtn = screen.getByRole("button", { name: "Copy message" });
      fireEvent.click(copyBtn);

      await vi.waitFor(() => {
        expect(screen.getByText("Copied")).toBeInTheDocument();
      });
      expect(copyBtn.querySelector(".lucide-check")).toBeInTheDocument();

      await act(async () => {
        vi.advanceTimersByTime(2_100);
      });

      expect(screen.queryByText("Copied")).not.toBeInTheDocument();
      expect(copyBtn.querySelector(".lucide-copy")).toBeInTheDocument();
      fireEvent.pointerEnter(copyBtn, { pointerType: "mouse" });
      fireEvent.mouseEnter(copyBtn);
      expect(
        await screen.findByText("Copy message", {
          selector: "[data-slot=tooltip-content]",
        }),
      ).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports copy feedback activity while the check icon shows (B4)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const writeText = vi.fn().mockResolvedValue(undefined);
    mockClipboard(writeText);
    const onCopyFeedbackChange = vi.fn();
    try {
      renderWithIntl(
        <MessageActions
          text="hello"
          messageRole="assistant"
          onCopyFeedbackChange={onCopyFeedbackChange}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "Copy message" }));

      await vi.waitFor(() => {
        expect(onCopyFeedbackChange).toHaveBeenCalledWith(true);
      });

      await act(async () => {
        vi.advanceTimersByTime(2_100);
      });
      expect(onCopyFeedbackChange).toHaveBeenLastCalledWith(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("places the edit button right of the version switcher and heads the menu for user messages", async () => {
    const onEdit = vi.fn();
    renderWithIntl(
      <MessageActions
        text="hello"
        messageRole="user"
        version={TWO_VERSIONS}
        onSelectVersion={vi.fn()}
        onEdit={onEdit}
        onRegenerate={vi.fn()}
      />,
    );

    // With a version switcher the pencil sits on its right — before
    // regenerate and copy.
    const editButton = screen.getByRole("button", { name: "Edit message" });
    const switcher = screen.getByRole("group", { name: "Version 1 of 2" });
    expect(
      switcher.compareDocumentPosition(editButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      editButton.compareDocumentPosition(
        screen.getByRole("button", { name: "Regenerate response" }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    fireEvent.click(editButton);
    expect(onEdit).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    const items = await screen.findAllByRole("menuitem");
    // The edit item heads the menu (before copy/regenerate/delete).
    expect(items[0]).toHaveTextContent("Edit");
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalledTimes(2);
  });

  it("shows the edit button leftmost when no version switcher renders", () => {
    renderWithIntl(
      <MessageActions
        text="hello"
        messageRole="user"
        onEdit={vi.fn()}
        onRegenerate={vi.fn()}
      />,
    );

    const editButton = screen.getByRole("button", { name: "Edit message" });
    expect(
      editButton.compareDocumentPosition(
        screen.getByRole("button", { name: "Regenerate response" }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      editButton.compareDocumentPosition(
        screen.getByRole("button", { name: "Copy message" }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("offers no edit entry for assistant messages or without onEdit", async () => {
    const onEdit = vi.fn();
    const { rerender } = renderWithIntl(
      <MessageActions text="hello" messageRole="assistant" onEdit={onEdit} />,
    );

    // The role gate: an assistant row never shows the entry even when the
    // handler is passed.
    expect(
      screen.queryByRole("button", { name: "Edit message" }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(
      await screen.findByRole("menuitem", { name: "Copy" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("menuitem", { name: "Edit" }),
    ).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });

    // A user row without the handler stays entry-less too.
    rerender(wrapWithIntl(<MessageActions text="hello" messageRole="user" />));
    expect(
      screen.queryByRole("button", { name: "Edit message" }),
    ).not.toBeInTheDocument();
    expect(onEdit).not.toHaveBeenCalled();
  });

  it("hides the copy button when hideCopy is set", () => {
    renderWithIntl(
      <MessageActions text="hello" messageRole="assistant" hideCopy />,
    );

    expect(
      screen.queryByRole("button", { name: "Copy message" }),
    ).not.toBeInTheDocument();
  });

  it("hides the translate entry when onTranslate is not provided", () => {
    renderWithIntl(<MessageActions text="hello" messageRole="assistant" />);

    expect(
      screen.queryByRole("button", { name: "Translate" }),
    ).not.toBeInTheDocument();
  });

  it.each(["user", "assistant"] as const)(
    "lists the eight target languages for %s messages and translates on pick",
    async (messageRole) => {
      const onTranslate = vi.fn();
      renderWithIntl(
        <MessageActions
          text="hello"
          messageRole={messageRole}
          onTranslate={onTranslate}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "Translate" }));

      const items = await screen.findAllByRole("menuitem");
      expect(items).toHaveLength(8);
      for (const name of [
        "简体中文",
        "English",
        "日本語",
        "한국어",
        "Français",
        "Deutsch",
        "Español",
        "Русский",
      ]) {
        expect(
          screen.getByRole("menuitem", { name }),
        ).toBeInTheDocument();
      }

      fireEvent.click(screen.getByRole("menuitem", { name: "Français" }));
      expect(onTranslate).toHaveBeenCalledWith("fr");
    },
  );

  it("marks already-translated languages in the menu", async () => {
    renderWithIntl(
      <MessageActions
        text="hello"
        messageRole="assistant"
        onTranslate={vi.fn()}
        translatedLangs={["en"]}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Translate" }));

    const translated = await screen.findByRole("menuitem", { name: "English" });
    expect(translated.querySelector("svg")).not.toHaveClass("invisible");
    expect(
      screen.getByRole("menuitem", { name: "Deutsch" }).querySelector("svg"),
    ).toHaveClass("invisible");
  });

  it("reports translate menu open state like the more menu (B2)", async () => {
    const onMenuOpenChange = vi.fn();
    renderWithIntl(
      <MessageActions
        text="hello"
        messageRole="user"
        onTranslate={vi.fn()}
        onMenuOpenChange={onMenuOpenChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Translate" }));
    expect(
      await screen.findByRole("menuitem", { name: "English" }),
    ).toBeInTheDocument();
    expect(onMenuOpenChange.mock.calls.some(([open]) => open === true)).toBe(
      true,
    );
  });
});

describe("MessageActions availability context", () => {
  const handlers = {
    onEdit: vi.fn(),
    onShare: vi.fn(),
    onTranslate: vi.fn(),
  };

  function renderWith(availability: {
    canEdit: boolean;
    canShare: boolean;
    canTranslate: boolean;
  }) {
    return renderWithIntl(
      <MessageAvailabilityContext
        value={{ ...availability, canEditImage: true }}
      >
        <MessageActions text="hello" messageRole="user" {...handlers} />
      </MessageAvailabilityContext>,
    );
  }

  it("shows the gated entries while they are available", () => {
    renderWith({ canEdit: true, canShare: true, canTranslate: true });

    expect(screen.getByRole("button", { name: "Edit message" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Translate" })).toBeVisible();
  });

  it("hides edit and translate when the context withdraws them, without new props", () => {
    renderWith({ canEdit: false, canShare: false, canTranslate: false });

    expect(screen.queryByRole("button", { name: "Edit message" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Translate" })).toBeNull();
  });

  it("flips the entries when only the context value changes", () => {
    const { rerender } = renderWith({
      canEdit: true,
      canShare: true,
      canTranslate: true,
    });
    expect(screen.getByRole("button", { name: "Edit message" })).toBeVisible();

    rerender(
      wrapWithIntl(
        <MessageAvailabilityContext
          value={{
            canEdit: false,
            canShare: true,
            canTranslate: true,
            canEditImage: true,
          }}
        >
          <MessageActions text="hello" messageRole="user" {...handlers} />
        </MessageAvailabilityContext>,
      ),
    );

    expect(screen.queryByRole("button", { name: "Edit message" })).toBeNull();
    expect(screen.getByRole("button", { name: "Translate" })).toBeVisible();
  });
});
