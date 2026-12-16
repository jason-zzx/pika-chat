"use client";

import { BrainIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import MessageStep from "./MessageStep";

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
  // Open only while this block is the actively streaming phase; a finished
  // phase collapses as soon as the next step's content starts.
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const open = userOpen ?? (streaming && !ended);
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

  const status = ended ? "done" : "running";
  const label = !ended
    ? t("reasoningThinking")
    : reasoningMs === undefined
      ? t("reasoningThought")
      : t("reasoningThoughtDuration", {
          seconds: (reasoningMs / 1000).toFixed(1),
        });

  return (
    <MessageStep
      icon={BrainIcon}
      status={status}
      open={open}
      onToggle={() => setUserOpen(!open)}
      label={
        <>
          {label}
          {/* A 0.1s tick must not churn the button's accessible name. */}
          {!ended && (
            <span aria-hidden="true" className="text-muted-foreground tabular-nums">
              {t("reasoningElapsed", { seconds: (elapsedMs / 1000).toFixed(1) })}
            </span>
          )}
        </>
      }
    >
      <div
        ref={scrollRef}
        onScroll={({ currentTarget: el }) => {
          followingRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_THRESHOLD_PX;
        }}
        className="thin-scrollbar max-h-48 overflow-y-auto whitespace-pre-wrap"
      >
        {text}
      </div>
    </MessageStep>
  );
}
