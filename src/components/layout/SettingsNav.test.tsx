import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Sidebar, SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { IsGuestContext } from "@/hooks/use-is-guest";
import { renderWithIntl } from "@/test-utils/render-with-intl";

import SettingsNav from "./SettingsNav";

vi.mock("next/navigation", () => ({
  usePathname: () => "/settings/general",
}));

vi.mock("@/hooks/use-mobile", () => ({
  useIsMobile: () => false,
}));

function renderNav(showUsers: boolean, local = false) {
  return renderWithIntl(
    <TooltipProvider>
      <SidebarProvider>
        <Sidebar>
          <SettingsNav showUsers={showUsers} local={local} />
        </Sidebar>
      </SidebarProvider>
    </TooltipProvider>,
  );
}

describe("SettingsNav", () => {
  it("hides the users tab for a user-role actor", () => {
    renderNav(false);
    expect(screen.queryByRole("link", { name: "Users" })).toBeNull();
    expect(screen.getByRole("link", { name: "General" })).toHaveAttribute(
      "href",
      "/settings/general",
    );
    expect(
      screen.getByRole("link", { name: "Default models" }),
    ).toHaveAttribute("href", "/settings/models");
    expect(screen.getByRole("link", { name: "Account" })).toHaveAttribute(
      "href",
      "/settings/account",
    );
    expect(screen.getByRole("link", { name: "Files" })).toHaveAttribute(
      "href",
      "/settings/files",
    );
    expect(screen.getByRole("link", { name: "Providers" })).toHaveAttribute(
      "href",
      "/settings/providers",
    );
    expect(screen.getByRole("link", { name: "About" })).toHaveAttribute(
      "href",
      "/settings/about",
    );
  });

  it("shows the search tab for everyone and the users tab only for staff", () => {
    renderNav(false);
    expect(screen.getByRole("link", { name: "Search" })).toHaveAttribute(
      "href",
      "/settings/search",
    );
  });

  it("shows the users tab for staff and renders tabs in the configured order", () => {
    renderNav(true);
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual([
      "General",
      "Default models",
      "Providers",
      "Search",
      "Skills & MCP",
      "Files",
      "Shared links",
      "Users",
      "Account",
      "About",
    ]);
    expect(screen.getByRole("link", { name: "Users" })).toHaveAttribute(
      "href",
      "/settings/users",
    );
    expect(screen.getByRole("link", { name: "Providers" })).toHaveAttribute(
      "href",
      "/settings/providers",
    );
    expect(screen.getByRole("link", { name: "Search" })).toHaveAttribute(
      "href",
      "/settings/search",
    );
  });

  it("marks the active tab", () => {
    renderNav(true);
    expect(screen.getByRole("link", { name: "General" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("shows local provider and search settings but not account or users for demo guests", () => {
    renderWithIntl(
      <TooltipProvider>
        <SidebarProvider>
          <Sidebar>
            <IsGuestContext.Provider value>
              <SettingsNav showUsers={false} />
            </IsGuestContext.Provider>
          </Sidebar>
        </SidebarProvider>
      </TooltipProvider>,
    );

    expect(screen.getByRole("link", { name: "General" })).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Default models" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Files" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "About" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Account" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Skills & MCP" })).toBeNull();
    expect(screen.getByRole("link", { name: "Providers" })).toHaveAttribute("href", "/settings/providers");
    expect(screen.getByRole("link", { name: "Search" })).toHaveAttribute("href", "/settings/search");
    expect(screen.queryByRole("link", { name: "Users" })).toBeNull();
  });

  it("hides the account tab in local mode", () => {
    renderNav(false, true);
    expect(screen.getByRole("link", { name: "Skills & MCP" })).toHaveAttribute("href", "/settings/extensions");
    expect(screen.getByRole("link", { name: "General" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Providers" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "About" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Account" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Users" })).toBeNull();
  });

  it("renders icons, hides labels, and shows tooltips when collapsed", async () => {
    renderWithIntl(
      <TooltipProvider delay={0}>
        <SidebarProvider defaultOpen={false}>
          <Sidebar collapsible="icon">
            <SettingsNav showUsers={false} />
          </Sidebar>
        </SidebarProvider>
      </TooltipProvider>,
    );

    const general = screen.getByRole("link", { name: "General" });
    expect(general.querySelector("svg")).not.toBeNull();
    expect(screen.getByText("General")).toHaveClass(
      "group-data-[collapsible=icon]:hidden",
    );

    fireEvent.focus(general);
    expect(
      await screen.findByText("General", {
        selector: "[data-slot=tooltip-content]",
      }),
    ).toBeInTheDocument();
  });
});
