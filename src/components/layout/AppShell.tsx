import type { ReactNode } from "react";

import SearchDialog from "@/components/assistant/SearchDialog";
import AppSidebar from "@/components/layout/AppSidebar";
import AppSidebarProvider from "@/components/layout/AppSidebarProvider";
import DemoBanner from "@/components/layout/DemoBanner";
import { SidebarInset } from "@/components/ui/sidebar";
import { InstanceModeProvider } from "@/hooks/use-instance-mode";
import { IsGuestProvider } from "@/hooks/use-is-guest";
import type { ActorRole } from "@/lib/auth-hierarchy";
import type { ThemePreference } from "@/lib/theme";

type AppShellProps = {
  children: ReactNode;
  defaultSidebarOpen: boolean;
  user: {
    name: string;
    role: ActorRole;
    isGuest: boolean;
  };
  local?: boolean;
  demo?: boolean;
  themePreference: ThemePreference;
};

export default function AppShell({
  children,
  defaultSidebarOpen,
  user,
  local = false,
  demo = false,
  themePreference,
}: AppShellProps) {
  return (
    <IsGuestProvider value={user.isGuest}>
      <InstanceModeProvider value={{ local, demo }}>
        <AppSidebarProvider
          defaultOpen={defaultSidebarOpen}
          className="h-svh overflow-hidden"
        >
          <AppSidebar
            name={user.name}
            role={user.role}
            local={local}
            themePreference={themePreference}
          />
          {/* The desktop sidebar is always visible (collapsible="icon") and pads
            the left inset itself; only the mobile layout pads it here. The top
            inset is a --sidebar border so InsetHeader's band runs under the status bar. */}
          <SidebarInset className="min-h-0 overflow-hidden border-t-[length:env(safe-area-inset-top)] border-t-sidebar pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] md:pl-0 md:group-data-[chrome=desktop]/sidebar-wrapper:mt-0! md:peer-data-[variant=inset]:border md:peer-data-[variant=inset]:border-sidebar-border md:peer-data-[variant=inset]:peer-data-[state=collapsed]:ml-0">
            {user.isGuest ? <DemoBanner /> : null}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              {children}
            </div>
          </SidebarInset>
          {/* Globally mounted so Ctrl/Cmd+K works on every page, including
            routes where the sidebar tree is not rendered. */}
          <SearchDialog />
        </AppSidebarProvider>
      </InstanceModeProvider>
    </IsGuestProvider>
  );
}
