"use client";

import type { ComponentProps } from "react";

import { SidebarProvider } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";
import { usePikaNative } from "@/hooks/use-pika-native";

export default function AppSidebarProvider(
  props: ComponentProps<typeof SidebarProvider>,
) {
  const isDesktop = Boolean(usePikaNative()?.desktop);

  return (
    <SidebarProvider
      {...props}
      className={cn("bg-sidebar", props.className)}
      data-chrome={isDesktop ? "desktop" : undefined}
    />
  );
}
