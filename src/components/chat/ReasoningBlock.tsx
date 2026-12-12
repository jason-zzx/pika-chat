"use client";

import { ChevronDownIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";

import { cn } from "@/lib/utils";

import { SHIMMER_TEXT_CLASS } from "./shimmer";

type ReasoningBlockProps = {
  text: string;
  streaming: boolean;
  /** True once this thinking phase has ended — a later content block exists
   * or the stream finished. An ended phase collapses to its "Thought" label
   * (with its own duration when known) even while the turn keeps streaming. */
  ended: boolean;
  reasoningMs?: number;
  /** With `blockIndex`, keys the phase start so the live timer continues
   * when the block remounts mid-phase (switching topics and back). */
  messageId: string;
  blockIndex: number;
};

// Phase start times by `${messageId}:${blockIndex}`, outliving remounts.
const phaseStarts = new Map<string, number>();

// Distance from the bottom (px) within which the view still counts as
// pinned; beyond it the user scrolled up to read and must not be yanked
// back down.
const FOLLOW_THRESHOLD_PX = 24;

export default function ReasoningBlock({
  text,
  streaming,
  ended,
  reasoningMs,
  messageId,
  blockIndex,
}: ReasoningBlockProps) {
  const t = useTranslations("Chat.MessageItem");
  const contentId = useId();
  // Open only while this block is the actively streaming phase; a finished
  // phase collapses as soon as the next step's content starts.
  const autoOpen = streaming && !ended;
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const open = userOpen ?? autoOpen;
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const followingRef = useRef(true);
  const phaseKey = `${messageId}:${blockIndex}`;
  const [elapsedMs, setElapsedMs] = useState(
    () => Date.now() - (phaseStarts.get(phaseKey) ?? Date.now()),
  );

  // Live timer from the moment this phase's first reasoning arrives until the
  // phase ends; the ended label shows the server duration.
  useEffect(() => {
    if (ended) {
      phaseStarts.delete(phaseKey);
      return;
    }
    const startMs = phaseStarts.get(phaseKey) ?? Date.now();
    phaseStarts.set(phaseKey, startMs);
    const id = setInterval(() => setElapsedMs(Date.now() - startMs), 100);
    return () => clearInterval(id);
  }, [ended, phaseKey]);

  // Re-arm following when a new stream starts or the block re-opens, so
  // the view pins to the latest output again.
  useEffect(() => {
    if (streaming || open) {
      followingRef.current = true;
    }
  }, [streaming, open]);

  // While the block is open and streaming, keep the newest output in view.
  // Instant assignment (no smooth scrolling) keeps motion-reduce safe.
  useEffect(() => {
    if (!open || !streaming || !followingRef.current) {
      return;
    }
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [text, open, streaming]);

  function handleScroll() {
    const el = scrollRef.current;
    if (!el) {
      return;
    }
    const distanceFromBottom =
      el.scrollHeight - el.scrollTop - el.clientHeight;
    followingRef.current = distanceFromBottom <= FOLLOW_THRESHOLD_PX;
  }

  const label = !ended
    ? t("reasoningThinking")
    : reasoningMs === undefined
      ? t("reasoningThought")
      : t("reasoningThoughtDuration", {
          seconds: (reasoningMs / 1000).toFixed(1),
        });

  return (
    <div className="w-full text-base text-muted-foreground md:text-sm">
      <button
        type="button"
        className="-mx-1.5 flex w-full items-center justify-between gap-2 rounded-sm px-1.5 py-1.5 font-medium hover:bg-accent/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:-mx-1 md:px-1 md:py-0.5"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setUserOpen(!open)}
      >
        <span>
          <span className={cn("inline-block", !ended && SHIMMER_TEXT_CLASS)}>
            {label}
          </span>
          {/* Hidden from assistive tech: a 0.1s tick would churn the
              button's accessible name. The locale string carries its own
              leading space, matching reasoningThoughtDuration. */}
          {!ended && (
            <span aria-hidden="true" className="tabular-nums">
              {t("reasoningElapsed", {
                seconds: (elapsedMs / 1000).toFixed(1),
              })}
            </span>
          )}
        </span>
        <ChevronDownIcon
          aria-hidden="true"
          className={cn(
            "size-4 shrink-0 transition-transform duration-200 motion-reduce:transition-none",
            open ? "rotate-180" : "rotate-0",
          )}
        />
      </button>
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
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="thin-scrollbar mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap leading-relaxed md:leading-5"
          >
            {text}
          </div>
        </div>
      </div>
    </div>
  );
}
