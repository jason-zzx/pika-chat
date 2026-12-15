"use client";

import {
  CheckIcon,
  CircleAlertIcon,
  ChevronDownIcon,
  LoaderCircleIcon,
} from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

import type { ToolStatus } from "./tool-part";

type ToolCallShellProps = {
  status: ToolStatus;
  labels: Record<ToolStatus, string>;
  /** "button" wraps the whole header row in one toggle button.
   * "overlay" places an absolute full-row toggle button under a
   * pointer-events-none content row, so tapping anywhere toggles
   * expand/collapse except row content that re-enables pointer events
   * (e.g. a title that opens a dialog). No nested interactive elements. */
  headerMode: "button" | "overlay";
  /** Overlay mode only: accessible name of the full-row toggle. */
  toggleAriaLabel?: string;
  /** Header content between the status label and the chevron. */
  middle?: ReactNode;
  /** Rendered after the collapse container (e.g. a portaled dialog). */
  footer?: ReactNode;
  /** Resolve private details only while expanded. */
  lazy?: boolean;
  /** Keep a new actionable result open until manually dismissed. */
  initiallyOpen?: boolean;
  /** The collapsible body. */
  children: ReactNode;
};

export default function ToolCallShell({
  status,
  labels,
  headerMode,
  toggleAriaLabel,
  middle,
  footer,
  lazy,
  initiallyOpen,
  children,
}: ToolCallShellProps) {
  const contentId = useId();
  // Expanded while running; auto-collapses once the output lands. A manual
  // toggle wins over the automatic state (same pattern as ReasoningBlock).
  const [userOpen, setUserOpen] = useState<boolean | null>(initiallyOpen ? true : null);
  const open = userOpen ?? (status === "running");
  const label = labels[status];

  const icon = status === "running" ? (
    <LoaderCircleIcon
      aria-hidden="true"
      className="size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
    />
  ) : status === "failed" || status === "limited" ? (
    <CircleAlertIcon
      aria-hidden="true"
      className="size-4 shrink-0 text-destructive"
    />
  ) : status === "interrupted" ? (
    <CircleAlertIcon
      aria-hidden="true"
      className="size-4 shrink-0 text-muted-foreground"
    />
  ) : (
    <CheckIcon
      aria-hidden="true"
      className="size-4 shrink-0 text-muted-foreground"
    />
  );

  const chevron = (
    <ChevronDownIcon
      aria-hidden="true"
      className={cn(
        "size-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none",
        open ? "rotate-180" : "rotate-0",
      )}
    />
  );

  const toggle = () => setUserOpen(!open);

  return (
    <div className="w-full rounded-lg border border-border bg-muted/40 text-base md:text-sm">
      {headerMode === "button" ? (
        <button
          type="button"
          className={cn(
            "flex w-full items-center gap-2 px-3 py-2.5 text-left transition-colors hover:bg-accent/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:py-2",
            open ? "rounded-t-lg" : "rounded-lg",
          )}
          aria-expanded={open}
          aria-controls={contentId}
          onClick={toggle}
        >
          {icon}
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
            <span className="font-medium">{label}</span>{" "}
            {middle}
          </span>
          {chevron}
        </button>
      ) : (
        <div className="group/header relative">
          <button
            type="button"
            className={cn(
              "absolute inset-0 transition-colors hover:bg-accent/50 group-hover/header:bg-accent/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
              open ? "rounded-t-lg" : "rounded-lg",
            )}
            aria-expanded={open}
            aria-controls={contentId}
            aria-label={toggleAriaLabel}
            onClick={toggle}
          />
          <div className="pointer-events-none relative flex items-center gap-2 px-3 py-2.5 md:py-2">
            {icon}
            <span className="shrink-0 font-medium">{label}</span>
            {middle}
            {chevron}
          </div>
        </div>
      )}
      <div
        id={contentId}
        className={cn(
          "grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none",
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
        aria-hidden={!open}
        inert={!open}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="border-t border-border px-3 py-2">{open || !lazy ? children : null}</div>
        </div>
      </div>
      {footer}
    </div>
  );
}
