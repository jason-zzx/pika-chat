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
  embedded?: boolean;
  themePreference: ThemePreference;
};

export default function AppShell({
  children,
  defaultSidebarOpen,
  user,
  local = false,
  demo = false,
  embedded = false,
  themePreference,
}: AppShellProps) {
  if (embedded) {
    return (
      <IsGuestProvider value={user.isGuest}>
        <InstanceModeProvider value={{ local, demo, embedded: true }}>
          <main className="relative flex h-svh w-full flex-col overflow-hidden bg-background">
            {user.isGuest ? <DemoBanner /> : null}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              {children}
            </div>
          </main>
        </InstanceModeProvider>
      </IsGuestProvider>
    );
  }

  return (
    <IsGuestProvider value={user.isGuest}>
      <InstanceModeProvider value={{ local, demo, embedded: false }}>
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
            the left inset itself; only the mobile layout pads it here. Below md
            the top inset is a --sidebar border so InsetHeader's band runs under
            the status bar; from md up the inset floats with an m-2 margin, whose
            top grows by the inset so the --sidebar wrapper fills the status bar
            like the sidebar panel does. The desktop shell has no inset (mt-0!). */}
          <SidebarInset className="min-h-0 overflow-hidden border-t-[length:env(safe-area-inset-top)] border-t-sidebar pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] md:pl-0 md:group-data-[chrome=desktop]/sidebar-wrapper:mt-0! md:peer-data-[variant=inset]:mt-[calc(env(safe-area-inset-top)+0.5rem)] md:peer-data-[variant=inset]:border md:peer-data-[variant=inset]:border-sidebar-border md:peer-data-[variant=inset]:peer-data-[state=collapsed]:ml-0">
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
