"use client";

import { MenuIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { useInstanceMode } from "@/hooks/use-instance-mode";
import { cn } from "@/lib/utils";

type InsetHeaderProps = {
  title?: string | null;
  subtitle?: string | null;
  actions?: ReactNode;
  className?: string;
};

export default function InsetHeader({
  title,
  subtitle,
  actions,
  className,
}: InsetHeaderProps) {
  const { embedded } = useInstanceMode();
  const t = useTranslations("Layout");

  return (
    <header
      className={cn(
        // Mobile carries the preset on a sidebar-colored band (the sidebar is
        // off-canvas there); AppShell extends it under the status bar.
        embedded
          ? "flex min-h-15 shrink-0 items-center gap-2 border-b border-sidebar-border bg-sidebar px-3 py-1"
          : "flex min-h-13 shrink-0 items-center gap-2 border-b border-border px-3 py-1 max-md:border-sidebar-border max-md:bg-sidebar md:min-h-12 md:px-5",
        className,
      )}
    >
      {embedded ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="-ml-1.5 size-12 shrink-0 hover:bg-sidebar-accent dark:hover:bg-sidebar-accent [&_svg]:size-5"
          aria-label={t("sidebar.toggle")}
          onClick={() => window.pikaNative?.mobile?.openHub()}
        >
          <MenuIcon aria-hidden="true" />
        </Button>
      ) : (
        <SidebarTrigger className="size-9 hover:bg-sidebar-accent md:hidden dark:hover:bg-sidebar-accent [&_svg]:size-5" />
      )}
      {title ? (
        <div className="flex min-w-0 flex-col justify-center">
          <h1 className="min-w-0 truncate text-[17px] font-semibold tracking-tight md:text-base">
            {title}
          </h1>
          {subtitle ? (
            <p className="min-w-0 truncate text-[13px] text-muted-foreground md:text-xs">
              {subtitle}
            </p>
          ) : null}
        </div>
      ) : null}
      {actions ? (
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {actions}
        </div>
      ) : null}
    </header>
  );
}
