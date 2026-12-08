"use client";

import { Select as SelectPrimitive } from "@base-ui/react/select";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { SharedTooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** On-state for chat toggles (composer search mode and explicit reasoning
 * effort, header temporary chat): primary icon on a light primary wash. Off
 * states stay neutral. */
export const TOGGLE_ACTIVE_CLASS =
  "border-primary/40 bg-primary/12 text-primary hover:bg-primary/20 hover:text-primary aria-expanded:bg-primary/20 aria-expanded:text-primary dark:border-primary/40 dark:bg-primary/15 dark:hover:bg-primary/25";

type ComposerSelectTriggerProps = {
  children: ReactNode;
  label: string;
  tooltip: string;
  active?: boolean;
};

export default function ComposerSelectTrigger({
  children,
  label,
  tooltip,
  active,
}: ComposerSelectTriggerProps) {
  return (
    <SharedTooltip
      payload={tooltip}
      render={
        <SelectPrimitive.Trigger
          aria-label={label}
          render={
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              className={cn(
                "size-9 bg-transparent text-base md:size-7 md:text-sm [&_svg]:size-5 md:[&_svg]:size-4",
                active && TOGGLE_ACTIVE_CLASS,
              )}
            />
          }
        />
      }
    >
      {children}
    </SharedTooltip>
  );
}
