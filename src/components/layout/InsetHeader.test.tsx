import { fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SidebarProvider } from "@/components/ui/sidebar";
import { InstanceModeProvider } from "@/hooks/use-instance-mode";
import { renderWithIntl } from "@/test-utils/render-with-intl";

import InsetHeader from "./InsetHeader";

vi.mock("@/hooks/use-mobile", () => ({
  useIsMobile: () => false,
}));

function renderHeader(title?: string | null, subtitle?: string | null) {
  return renderWithIntl(
    <SidebarProvider>
      <InsetHeader title={title} subtitle={subtitle} />
    </SidebarProvider>,
  );
}

describe("InsetHeader", () => {
  it("renders the mobile-only sidebar trigger", () => {
    renderHeader();
    const trigger = screen.getByRole("button", { name: "Toggle Sidebar" });
    expect(trigger).toBeInTheDocument();
    expect(trigger).toHaveClass("md:hidden");
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });

  it("puts the conversation title on the same row as the trigger", () => {
    renderHeader("Why the Sky Appears Blue");
    const heading = screen.getByRole("heading", {
      name: "Why the Sky Appears Blue",
    });
    const trigger = screen.getByRole("button", { name: "Toggle Sidebar" });
    expect(heading.compareDocumentPosition(trigger)).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
    expect(heading.closest("header")).toContainElement(trigger);
  });

  it("renders the subtitle under the title", () => {
    renderHeader("Why the Sky Appears Blue", "gpt-4o · my-keys");
    const heading = screen.getByRole("heading", {
      name: "Why the Sky Appears Blue",
    });
    const subtitle = screen.getByText("gpt-4o · my-keys");
    expect(heading.compareDocumentPosition(subtitle)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(heading.parentElement).toContainElement(subtitle);
  });

  afterEach(() => {
    delete window.pikaNative;
  });

  it("renders a 48dp hub button in mobile embedded mode without SidebarProvider", () => {
    const openHub = vi.fn();
    window.pikaNative = {
      serverName: "Home",
      notify: vi.fn(),
      showServerMenu: vi.fn(),
      openServers: vi.fn(),
      mobile: {
        openHub,
        openNativeRoute: vi.fn(),
        onHostEvent: vi.fn(() => () => {}),
        reportChatState: vi.fn(),
        reportDraftKeys: vi.fn(),
        openListSheet: vi.fn(),
        openToolsSheet: vi.fn(),
        openImageParamsSheet: vi.fn(),
        previewImage: vi.fn(),
      },
    };
    renderWithIntl(
      <InstanceModeProvider value={{ local: false, demo: false, embedded: true }}>
        <InsetHeader title="Chat" />
      </InstanceModeProvider>,
    );
    const button = screen.getByRole("button", { name: "Toggle Sidebar" });
    expect(button).toHaveClass("size-12");
    fireEvent.click(button);
    expect(openHub).toHaveBeenCalledTimes(1);
  });
});
