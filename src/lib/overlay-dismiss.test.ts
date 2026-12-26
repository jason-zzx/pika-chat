// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import Markdown from "@/components/chat/Markdown";
import { useSlashMenu } from "@/components/chat/use-slash-menu";
import ShareSelectionBar from "@/components/share/ShareSelectionBar";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { renderWithIntl } from "@/test-utils/render-with-intl";

import {
  dismissTopOverlay,
  hasOpenOverlay,
  observeOpenOverlay,
} from "./overlay-dismiss";

const mockStreamdownPlugins = vi.hoisted(() => ({
  mermaid: {
    name: "mermaid" as const,
    type: "diagram" as const,
    language: "mermaid",
    getMermaid: () => ({
      render: async () => ({ svg: "<svg></svg>" }),
    }),
  },
}));

vi.mock("@/components/chat/markdown-plugins", () => ({
  textNeedsMermaid: () => false,
  useStreamdownPlugins: () => mockStreamdownPlugins,
}));

const h = React.createElement;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function ControlledDialog() {
  const [open, setOpen] = React.useState(true);
  return h(
    Dialog,
    { open, onOpenChange: setOpen },
    h(DialogContent, null, h(DialogTitle, null, "Test Dialog")),
  );
}

function ControlledAlertDialog() {
  const [open, setOpen] = React.useState(true);
  return h(
    AlertDialog,
    { open, onOpenChange: setOpen },
    h(
      AlertDialogContent,
      null,
      h(AlertDialogTitle, null, "Delete item?"),
      h(AlertDialogCancel, null, "Cancel"),
    ),
  );
}

function ControlledPopover() {
  const [open, setOpen] = React.useState(true);
  return h(
    Popover,
    { open, onOpenChange: setOpen },
    h(PopoverTrigger, null, "Info"),
    h(PopoverContent, null, "Popover body"),
  );
}

function ControlledSelect() {
  const [open, setOpen] = React.useState(true);
  return h(
    Select,
    { open, onOpenChange: setOpen, defaultValue: "a" },
    h(SelectTrigger, null, h(SelectValue, null)),
    h(SelectContent, null, h(SelectItem, { value: "a" }, "Alpha")),
  );
}

function NestedMenuInsideSheet() {
  const [sheetOpen, setSheetOpen] = React.useState(true);
  const [menuOpen, setMenuOpen] = React.useState(true);
  return h(
    Sheet,
    { open: sheetOpen, onOpenChange: setSheetOpen },
    h(
      SheetContent,
      null,
      h(SheetTitle, null, "Drawer"),
      h(
        DropdownMenu,
        { open: menuOpen, onOpenChange: setMenuOpen },
        h(DropdownMenuTrigger, null, "Actions"),
        h(DropdownMenuContent, null, h(DropdownMenuItem, null, "Delete")),
      ),
    ),
  );
}

async function expectSingleDismiss() {
  expect(hasOpenOverlay()).toBe(true);
  act(() => {
    expect(dismissTopOverlay()).toBe(true);
  });
  await waitFor(() => expect(hasOpenOverlay()).toBe(false));
}

describe("overlay-dismiss", () => {
  it("returns false when no overlay is open and ignores open Tooltips", async () => {
    render(
      h(
        TooltipProvider,
        { delay: 0 },
        h(
          Tooltip,
          { defaultOpen: true },
          h(TooltipTrigger, null, "Hover me"),
          h(TooltipContent, null, "Hint"),
        ),
      ),
    );
    await waitFor(() => {
      expect(
        document.querySelector('[data-slot="tooltip-content"]'),
      ).not.toBeNull();
    });
    expect(hasOpenOverlay()).toBe(false);
    expect(dismissTopOverlay()).toBe(false);
  });

  it("detects and dismisses Dialog, AlertDialog, Popover, and Select", async () => {
    for (const [Component, useIntl] of [
      [ControlledDialog, true],
      [ControlledAlertDialog, false],
      [ControlledPopover, false],
      [ControlledSelect, false],
    ] as const) {
      const view = useIntl
        ? renderWithIntl(h(Component))
        : render(h(Component));
      await expectSingleDismiss();
      view.unmount();
    }
  });

  it("dismisses a nested DropdownMenu inside a Sheet before closing the Sheet", async () => {
    renderWithIntl(h(NestedMenuInsideSheet));
    expect(
      document.querySelector('[data-open][data-slot="dropdown-menu-content"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-open][role="dialog"]'),
    ).not.toBeNull();

    act(() => {
      expect(dismissTopOverlay()).toBe(true);
    });
    await waitFor(() => {
      expect(
        document.querySelector(
          '[data-open][data-slot="dropdown-menu-content"]',
        ),
      ).toBeNull();
    });
    expect(
      document.querySelector('[data-open][role="dialog"]'),
    ).not.toBeNull();
    expect(hasOpenOverlay()).toBe(true);

    await expectSingleDismiss();
  });

  it("observes overlay open/close transitions via MutationObserver", async () => {
    const onChange = vi.fn();
    const stop = observeOpenOverlay(onChange);

    function ToggleableDialog() {
      const [open, setOpen] = React.useState(false);
      return h(
        "div",
        null,
        h("button", { type: "button", onClick: () => setOpen(true) }, "Open"),
        h(
          Dialog,
          { open, onOpenChange: setOpen },
          h(DialogContent, null, h(DialogTitle, null, "Observed")),
        ),
      );
    }

    const view = renderWithIntl(h(ToggleableDialog));
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(view.getByRole("button", { name: "Open" }));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(true));

    act(() => {
      dismissTopOverlay();
    });
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(false));

    stop();
  });

  it("detects, observes, and dismisses Streamdown table and mermaid fullscreen", async () => {
    vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });

    for (const [text, attr] of [
      ["| A | B |\n| --- | --- |\n| 1 | 2 |", "table-fullscreen"],
      ["```mermaid\ngraph TD\n  A-->B\n```", "mermaid-fullscreen"],
    ] as const) {
      const onChange = vi.fn();
      const stop = observeOpenOverlay(onChange);
      const view = renderWithIntl(h(Markdown, { text }));
      fireEvent.click(
        await screen.findByRole("button", { name: "View fullscreen" }),
      );

      await waitFor(() => {
        expect(
          document.querySelector(`[data-streamdown="${attr}"]`),
        ).not.toBeNull();
        expect(onChange).toHaveBeenLastCalledWith(true);
      });
      if (attr === "mermaid-fullscreen") {
        const toolbar = document.querySelector(
          '[data-streamdown="mermaid-fullscreen"] > .absolute',
        );
        const exitBtn = await screen.findByRole("button", {
          name: "Exit fullscreen",
        });
        expect(toolbar?.contains(exitBtn)).toBe(true);
      }

      await expectSingleDismiss();
      await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(false));
      expect(document.querySelector(`[data-streamdown="${attr}"]`)).toBeNull();

      stop();
      view.unmount();
    }
  });

  it("dismisses the slash command menu even while focus stays on the textarea", async () => {
    const queryClient = new QueryClient();
    function SlashHarness() {
      const [draft, setDraft] = React.useState("");
      const slash = useSlashMenu({
        draft,
        onDraftChange: setDraft,
        onNewTopic: vi.fn(),
      });
      return h(
        "div",
        null,
        slash.menu,
        h("textarea", {
          "aria-label": "Message",
          value: draft,
          ...slash.inputProps,
          onKeyDown: slash.handleKeyDown,
        }),
      );
    }

    renderWithIntl(
      h(QueryClientProvider, { client: queryClient }, h(SlashHarness)),
    );
    const textarea = screen.getByRole("textbox", { name: "Message" });
    textarea.focus();
    fireEvent.change(textarea, { target: { value: "/", selectionStart: 1 } });

    await waitFor(() => expect(screen.getByRole("listbox")).not.toBeNull());
    expect(document.activeElement).toBe(textarea);
    expect(hasOpenOverlay()).toBe(true);

    act(() => {
      expect(dismissTopOverlay()).toBe(true);
    });
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(hasOpenOverlay()).toBe(false);
  });

  it("closes a nested ShareSelectionBar menu before cancelling share selection", async () => {
    const queryClient = new QueryClient();
    const onCancel = vi.fn();
    renderWithIntl(
      h(
        QueryClientProvider,
        { client: queryClient },
        h(ShareSelectionBar, {
          messages: [
            {
              id: "m1",
              role: "user",
              parts: [{ type: "text", text: "Hello" }],
            },
          ],
          topicId: "t1",
          title: "Chat",
          assistantName: "Assistant",
          assistantIcon: "🤖",
          includeAttachments: false,
          onIncludeAttachmentsChange: vi.fn(),
          onCancel,
        }),
      ),
    );

    expect(hasOpenOverlay()).toBe(true);

    // Open the nested Export dropdown inside ShareSelectionBar
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => {
      expect(
        document.querySelector('[data-open][data-slot="dropdown-menu-content"]'),
      ).not.toBeNull();
    });

    // First Back/Escape closes only the dropdown, not share selection
    act(() => {
      expect(dismissTopOverlay()).toBe(true);
    });
    await waitFor(() => {
      expect(
        document.querySelector('[data-open][data-slot="dropdown-menu-content"]'),
      ).toBeNull();
    });
    expect(onCancel).not.toHaveBeenCalled();

    // Second Back/Escape cancels share selection
    act(() => {
      expect(dismissTopOverlay()).toBe(true);
    });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("closes CreateShareLinkDialog inside ShareSelectionBar before cancelling share selection", async () => {
    const queryClient = new QueryClient();
    const onCancel = vi.fn();
    renderWithIntl(
      h(
        QueryClientProvider,
        { client: queryClient },
        h(ShareSelectionBar, {
          messages: [
            {
              id: "m1",
              role: "user",
              parts: [{ type: "text", text: "Hello" }],
            },
          ],
          topicId: "t1",
          title: "Chat",
          assistantName: "Assistant",
          assistantIcon: "🤖",
          includeAttachments: false,
          onIncludeAttachmentsChange: vi.fn(),
          onCancel,
        }),
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Create link" }));
    await waitFor(() => {
      expect(
        document.querySelector('[data-open][role="dialog"]'),
      ).not.toBeNull();
    });

    // First Back/Escape closes only CreateShareLinkDialog, not share selection
    act(() => {
      expect(dismissTopOverlay()).toBe(true);
    });
    await waitFor(() => {
      expect(document.querySelector('[data-open][role="dialog"]')).toBeNull();
    });
    expect(onCancel).not.toHaveBeenCalled();

    // Second Back/Escape cancels share selection
    act(() => {
      expect(dismissTopOverlay()).toBe(true);
    });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
