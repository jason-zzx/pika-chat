"use client";

import type { LucideIcon } from "lucide-react";
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import MessageStep from "./MessageStep";
import type { ToolStatus } from "./tool-part";

type ToolCallShellProps = {
  icon: LucideIcon;
  status: ToolStatus;
  label: string;
  overlayLabel?: string;
  middle?: ReactNode;
  /** Resolve private details only while expanded. */
  lazy?: boolean;
  /** Keep a new actionable result open until manually dismissed. */
  initiallyOpen?: boolean;
  children: ReactNode;
};

export default function ToolCallShell({
  icon,
  status,
  label,
  overlayLabel,
  middle,
  lazy,
  initiallyOpen,
  children,
}: ToolCallShellProps) {
  // A manual toggle wins over automatic expansion while running.
  const [userOpen, setUserOpen] = useState<boolean | null>(initiallyOpen ? true : null);
  const open = userOpen ?? (status === "running");
  const panelRef = useRef<HTMLDivElement>(null);
  const [session, setSession] = useState(0);
  const [details, setDetails] = useState<ReactNode>(null);
  // Retain the last open view, not a new result arriving on auto-collapse.
  if (lazy && open && details !== children) setDetails(children);

  useLayoutEffect(() => {
    if (open || !details) return;
    const exit = panelRef.current?.getAnimations?.()[0];
    if (!exit) {
      setDetails(null);
      return;
    }
    exit.onfinish = exit.oncancel = () => setDetails(null);
    return () => {
      exit.onfinish = exit.oncancel = null;
    };
  }, [open, details]);

  return (
    <MessageStep
      icon={icon}
      status={status}
      label={label}
      middle={middle}
      overlayLabel={overlayLabel}
      open={open}
      panelRef={panelRef}
      onToggle={() => {
        // Reopening during exit must mount a fresh query observer.
        if (!open && details) setSession((value) => value + 1);
        setUserOpen(!open);
      }}
    >
      {lazy ? <Fragment key={session}>{details}</Fragment> : children}
    </MessageStep>
  );
}
