"use client";

import {
  ChevronDownIcon,
  CircleAlertIcon,
  CirclePauseIcon,
  type LucideIcon,
} from "lucide-react";
import { useId, type ReactNode, type Ref } from "react";

import { cn } from "@/lib/utils";

import { SHIMMER_TEXT_CLASS } from "./shimmer";
import type { ToolStatus } from "./tool-part";

type MessageStepProps = {
  icon: LucideIcon;
  status: ToolStatus;
  label: ReactNode;
  middle?: ReactNode;
  /** Use a separate full-row toggle when the header contains a link button. */
  overlayLabel?: string;
  open: boolean;
  panelRef?: Ref<HTMLDivElement>;
  onToggle: () => void;
  children: ReactNode;
};

export default function MessageStep({
  icon,
  status,
  label,
  middle,
  overlayLabel,
  open,
  panelRef,
  onToggle,
  children,
}: MessageStepProps) {
  const contentId = useId();
  const failed = status === "failed" || status === "limited";
  const Icon = failed
    ? CircleAlertIcon
    : status === "interrupted" ? CirclePauseIcon : icon;
  const header = (
    <>
      <Icon aria-hidden="true" className={failed ? "text-destructive" : undefined} />
      <span className="max-w-full flex-wrap items-baseline gap-x-2 has-[.truncate]:inline-flex has-[.truncate]:align-bottom">
        <span
          className={cn(
            "font-medium motion-safe:group-has-[.step-loading]/step:animate-pulse",
            status === "running" && SHIMMER_TEXT_CLASS,
            failed && "text-destructive",
          )}
        >
          {label}
        </span>
        {middle && <> {middle}</>}
      </span>
      <ChevronDownIcon
        aria-hidden="true"
        className={cn(
          "pointer-events-none -mr-5 ml-1 inline-block size-4 transition-transform duration-200 motion-reduce:transition-none",
          open && "rotate-180",
        )}
      />
    </>
  );

  return (
    <div className="chat-step group/step">
      <div className="relative -mx-1.5 rounded-md transition-colors hover:bg-accent/50 active:bg-accent/70">
        <button
          type="button"
          aria-label={overlayLabel}
          aria-expanded={open}
          aria-controls={contentId}
          onClick={onToggle}
          className={cn(
            "rounded-md focus-visible:ring-3 focus-visible:ring-ring/50",
            overlayLabel ? "absolute inset-0" : "chat-step-row w-full pr-6.5 pl-8",
          )}
        >
          {overlayLabel ? null : header}
        </button>
        {overlayLabel && <div className="chat-step-row pointer-events-none pr-6.5 pl-8">{header}</div>}
      </div>
      <div
        id={contentId}
        ref={panelRef}
        className={cn(
          "grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none",
          open ? "grid-rows-[1fr] motion-safe:has-[.step-loading]:grid-rows-[0fr]" : "grid-rows-[0fr]",
        )}
        aria-hidden={!open}
        inert={!open}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="pt-1 pb-2 pl-6.5 text-sm leading-normal wrap-anywhere text-muted-foreground">{children}</div>
        </div>
      </div>
    </div>
  );
}
