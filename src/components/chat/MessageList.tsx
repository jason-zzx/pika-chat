"use client";

import { ArrowDownIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type Ref,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { createPortal, flushSync } from "react-dom";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useInstanceMode } from "@/hooks/use-instance-mode";
import type {
  ChatFilePart,
  ChatQuote,
  ChatRequestPart,
  ChatUIMessage,
} from "@/lib/schemas/chat";
import type { TranslateTargetLanguageCode } from "@/lib/translate/languages";
import { cn } from "@/lib/utils";

import CollapseBlock from "./CollapseBlock";
import Markdown from "./Markdown";
import MessageItem from "./MessageItem";
import QuoteSelectionButton from "./QuoteSelectionButton";
import { findQuoteRanges } from "./quote-range";
import { SHIMMER_TEXT_CLASS } from "./shimmer";

/** Distance to the bottom (px) that still counts as "at the bottom". Shares
 * the existing re-pin threshold in `handleScroll` so the pin and the
 * scroll-to-latest button can never disagree. */
const BOTTOM_THRESHOLD = 32;

/** Gap left above a jumped-to message; matches the send positioning. */
const JUMP_OFFSET = 16;

/** Messages mounted when a topic opens (the newest ones); older messages are
 * added above in batches as the user scrolls up, never removed again. */
const INITIAL_RENDER_COUNT = 40;
const RENDER_BATCH_COUNT = 20;

/** A jump lands on layout where rows above the target are still estimated
 * (`content-visibility`); once the scroll settles the target is re-measured
 * and corrected when it drifted by more than this. */
const JUMP_SETTLE_TOLERANCE = 4;
const JUMP_SETTLE_FALLBACK_MS = 1500;
const SCROLL_KEYS = new Set([
  "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " ",
]);

/** Version-group key: the React key and the scroll anchor of a row. */
function messageKeyOf(message: ChatUIMessage) {
  return message.metadata?.groupId ?? message.id;
}

/** Runs `run` once the in-flight scroll ends (`scrollend`), or after a
 * fallback delay where the event is missing or no scroll happened. */
function whenScrollSettles(container: HTMLElement, run: () => void) {
  const settle = () => {
    container.removeEventListener("scrollend", settle);
    clearTimeout(timer);
    run();
  };
  const timer = setTimeout(settle, JUMP_SETTLE_FALLBACK_MS);
  container.addEventListener("scrollend", settle);
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const COMPRESSION_TOGGLE_CLASS =
  "flex w-full items-center gap-3 rounded-sm focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const COMPRESSION_CHEVRON_CLASS = "size-3.5";
const COMPRESSION_CONTENT_CLASS =
  "mt-2 rounded-lg border border-border bg-muted/50 px-3.5 py-2.5 text-base md:px-3 md:py-2 md:text-sm";

/**
 * Compression boundary marker (PRD R3/R9). With no persisted summary it is a
 * plain divider; with one it becomes a real toggle button (`aria-expanded` +
 * `aria-controls`) revealing the summary text inside the same grid-rows
 * collapse container the translation / tool-call blocks use — touch and
 * keyboard both reach it (constraint #15). Purely presentational: it takes no
 * part in the scroll/pin/reserve logic.
 */
function CompressionSummary({ summaryText }: { summaryText?: string | null }) {
  const t = useTranslations("Chat.Compression");
  const hasSummary =
    summaryText !== undefined && summaryText !== null && summaryText.length > 0;

  if (!hasSummary) {
    return (
      <div className="flex items-center gap-3">
        <div aria-hidden="true" className="h-px flex-1 bg-border" />
        <span className="shrink-0 text-sm text-muted-foreground md:text-xs">
          {t("marker")}
        </span>
        <div aria-hidden="true" className="h-px flex-1 bg-border" />
      </div>
    );
  }

  return (
    <CollapseBlock
      className="w-full"
      buttonClassName={COMPRESSION_TOGGLE_CLASS}
      chevronClassName={COMPRESSION_CHEVRON_CLASS}
      ariaLabel={(open) => (open ? t("hideSummary") : t("showSummary"))}
      label={({ chevron }) => (
        <>
          <div aria-hidden="true" className="h-px flex-1 bg-border" />
          <span className="flex shrink-0 items-center gap-1 text-sm text-muted-foreground md:text-xs">
            {t("marker")}
            {chevron}
          </span>
          <div aria-hidden="true" className="h-px flex-1 bg-border" />
        </>
      )}
      contentClassName={COMPRESSION_CONTENT_CLASS}
    >
      <Markdown text={summaryText ?? ""} />
    </CollapseBlock>
  );
}

type MessageListSelection = {
  selectedKeys: ReadonlySet<string>;
  selectableKeys: ReadonlySet<string>;
  onToggle: (key: string) => void;
};

/** How long a quote jump keeps its highlight; matches the CSS fade. */
const QUOTE_FLASH_MS = 2000;

/** Share selection withholds every message-level interaction. */
const SELECTING_OVERRIDES = {
  onReveal: undefined,
  onRegenerate: undefined,
  onDelete: undefined,
  onDeleteRegenerate: undefined,
  onSelectVersion: undefined,
  onTranslate: undefined,
  onEditImage: undefined,
  onEditSubmit: undefined,
  onShare: undefined,
  hideActions: true,
};

type MessageRowProps = ComponentProps<typeof MessageItem> & {
  itemKey: string;
  /** Share selection mode: the row gets a checkbox and tap-toggle. */
  selecting: boolean;
  selected: boolean;
  selectable: boolean;
  onToggle: ((key: string) => void) | undefined;
};

/** Message row wrapper. Always rendered so toggling share selection mode never
 * changes the element type above `MessageItem` (a remount would reset markdown
 * plugins, highlighting and expanded blocks). In selection mode it adds a
 * leading checkbox, and a tap anywhere on the row toggles it (links, media and
 * text selections keep their own behavior). No pointer cursor on the row: it
 * would poison text-selection gestures. Outside selection mode it is inert.
 *
 * Memoized, and every prop is a primitive, the message object, a ref or a
 * stable callback: a stream flush replaces only the streaming message, so all
 * other rows skip rendering. Never pass an element or a per-render object. */
const MessageRow = memo(function MessageRow({
  selecting,
  selected,
  selectable,
  onToggle,
  ...item
}: MessageRowProps) {
  const t = useTranslations("Chat.Share");
  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events -- the checkbox is the keyboard path; the row tap is a pointer convenience
    <div
      className={
        selecting
          ? cn("flex items-start gap-3 rounded-lg", !selectable && "opacity-60")
          : undefined
      }
      onClick={(event) => {
        if (
          !selecting ||
          !selectable ||
          window.getSelection()?.isCollapsed === false ||
          (event.target instanceof Element &&
            event.target.closest("a, audio, video, button, [role=checkbox]"))
        ) {
          return;
        }
        onToggle?.(item.itemKey);
      }}
    >
      {selecting ? (
        <Checkbox
          className="mt-1.5 size-5 md:size-4"
          aria-label={t("selectMessage")}
          checked={selected}
          disabled={!selectable}
          onCheckedChange={() => onToggle?.(item.itemKey)}
        />
      ) : null}
      <div className="min-w-0 flex-1">
        <MessageItem {...item} {...(selecting ? SELECTING_OVERRIDES : {})} />
      </div>
    </div>
  );
});

/** Compare dataset values instead of building an attribute selector: ids are
 * arbitrary strings and would need escaping. */
function findMessageElement(
  container: HTMLDivElement,
  key: string,
): HTMLElement | undefined {
  return Array.from(
    container.querySelectorAll<HTMLElement>("[data-message-key]"),
  ).find((node) => node.dataset.messageKey === key);
}

/** Scrolls the container to `top`, clamped to the scrollable range. */
function scrollToPosition(container: HTMLDivElement, top: number) {
  const max = Math.max(0, container.scrollHeight - container.clientHeight);
  container.scrollTo({
    top: Math.min(Math.max(0, top), max),
    behavior: prefersReducedMotion() ? "auto" : "smooth",
  });
}

export type MessageListHandle = {
  scrollToBottom: () => void;
  scrollToMessage: (key: string) => void;
  /** Centers and highlights a quote's source text. False when the source
   * message is gone or the text no longer matches (callers fall back to the
   * whole-message flash). */
  scrollToQuote: (quote: ChatQuote) => boolean;
};

/** History-compression view state (PRD R3/R7/R9/R10). */
export type MessageListCompression = {
  /** Selected-version row id of the boundary message; null when the topic has
   * never been compressed. */
  upToMessageId: string | null;
  /** Version group of the boundary row. Matching by group keeps the marker
   * and lock stable when the boundary group's selected version is switched
   * (falls back to `upToMessageId` for pre-grouping data). */
  upToGroupId?: string | null;
  /** Persisted summary of the compressed region (PRD R9), rendered inside
   * the boundary marker's collapsible panel. */
  summaryText?: string | null;
  /** Manual compression in flight (PRD R7): a shimmering "compressing
   * context" divider renders at the end of the list until the request
   * resolves. */
  inProgress?: boolean;
};

type MessageListProps = {
  messages: ChatUIMessage[];
  streaming: boolean;
  /** Id of the message currently streaming outside the last-message default
   * (e.g. an in-place regeneration). */
  streamingMessageId?: string;
  /** Bumped by the parent each time the user sends a message. On each bump
   * the list scrolls the newly sent message to the top of the viewport and
   * pins follow-output auto-scroll for the streamed reply. */
  sendSignal?: number;
  assistantName?: string;
  assistantIcon?: string;
  onRegenerate?: (message: ChatUIMessage) => void;
  onDelete?: (message: ChatUIMessage) => void;
  onDeleteRegenerate?: (message: ChatUIMessage) => void;
  onSelectVersion?: (message: ChatUIMessage, versionId: string) => void;
  /** Translate a message version into the chosen target language. */
  onTranslate?: (
    message: ChatUIMessage,
    targetLang: TranslateTargetLanguageCode,
  ) => void;
  /** In-flight translation (R5): the message being translated and its target
   * language, so the matching item can show a progress placeholder. */
  translating?: {
    messageId: string;
    targetLang: TranslateTargetLanguageCode;
  } | null;
  /** "Edit this image": stage the part's file as a composer reference. */
  onEditImage?: (part: ChatFilePart) => void;
  /** Edit-and-regenerate (user messages): submit the edited parts as a new
   * version of the message's group and regenerate the answer. Undefined
   * hides the edit entry (no model picked, or a turn is in flight). */
  onEditSubmit?: (message: ChatUIMessage, parts: ChatRequestPart[]) => void;
  /** History-compression boundary: an "earlier conversation
   * compressed" marker renders right after this message (PRD R3/R9). With a
   * persisted `summaryText` the marker is a toggle revealing the summary;
   * without one it stays a static divider. Purely presentational — it takes
   * no part in scroll/pin logic. */
  compression?: MessageListCompression | null;
  /** Search-result deep link (PRD R4): the row whose `data-message-key`
   * matches flashes an accent background while the parent clears it (~2s).
   * Pure presentation, like the compression marker. */
  highlightKey?: string | null;
  /** Quote a text selection inside one message body (floating button). */
  onQuote?: (quote: ChatQuote) => void;
  /** A sent message's quote card was clicked. */
  onQuoteJump?: (quote: ChatQuote) => void;
  /** Enter share selection mode from a message's menu. */
  onShare?: (message: ChatUIMessage) => void;
  /** Share selection mode: rows get a checkbox and tap-toggle, and every
   * message-level interaction is withheld. Keys are version-group keys. */
  selection?: MessageListSelection | null;
  /** Imperative scroll handle (chat map jumps, scroll-to-latest). */
  ref?: Ref<MessageListHandle>;
};

export default function MessageList({
  messages,
  streaming,
  streamingMessageId,
  sendSignal,
  assistantName,
  assistantIcon,
  onRegenerate,
  onDelete,
  onDeleteRegenerate,
  onSelectVersion,
  onTranslate,
  translating,
  onEditImage,
  onEditSubmit,
  compression,
  highlightKey,
  onQuote,
  onQuoteJump,
  onShare,
  selection,
  ref,
}: MessageListProps) {
  const t = useTranslations("Chat.MessageList");
  const tCompression = useTranslations("Chat.Compression");
  const { embedded } = useInstanceMode();
  const summaryUpToMessageId = compression?.upToMessageId ?? null;
  const summaryUpToGroupId = compression?.upToGroupId ?? null;
  const summaryText = compression?.summaryText ?? null;
  const compressingHistory = compression?.inProgress ?? false;
  // Single-active tap reveal (R9/B7): at most one message shows its meta /
  // actions / version switcher rows from tapping. Tapping a message reveals
  // it and it stays revealed until a different message is tapped; tapping the
  // same message again does NOT hide it. Keyed by version group (same rule
  // as the element key below) so the reveal survives a version switch,
  // delete, or regenerate of the revealed message (B1).
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  // Whether the view currently sits at the bottom; drives the scroll-to-latest
  // button. Starts true — a freshly opened conversation lands at the bottom.
  const [atBottom, setAtBottom] = useState(true);
  // Anchor the highlight inside the source row: rows above it can resize
  // even after scrollend as their estimated heights become real.
  const recenterQuoteRef = useRef<(() => void) | null>(null);
  const [quoteFlash, setQuoteFlash] = useState<{
    id: number;
    article: HTMLElement;
    rects: { top: number; left: number; width: number; height: number }[];
  } | null>(null);
  const quoteFlashTimeoutRef = useRef<number | undefined>(undefined);
  // Set while a smooth "back to latest" scroll is in flight. Intermediate
  // scroll events still measure far from the bottom, so without this the
  // button would flash back on for the whole animation and only disappear
  // once the scroll lands.
  const bottomPendingRef = useRef(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const lastUserElRef = useRef<HTMLElement | null>(null);
  // Follow-output pin: while true, streamed content keeps the view pinned to
  // the bottom. Scrolling up releases the pin; returning near the bottom or
  // sending a new message re-engages it.
  const pinnedRef = useRef(true);
  const handledSendSignalRef = useRef(sendSignal ?? 0);
  const seenTailUserIdRef = useRef<string | null>(null);
  // Active send-driven turn: the latest reply article gets a minimum
  // height of (viewport - sent message) so the sent message stays pinned to
  // the viewport top while the reply grows inside that reserved area; only
  // once the reply exceeds it does the view start following the tail. While
  // the reply has not appeared yet (submitted), a trailing spacer of the
  // same height reserves the space instead. The reserve stays after the
  // stream ends and is replaced on the next send; once the reply is
  // complete, upward user scrolling shrinks it by the scrolled distance
  // down to zero (ChatGPT/LobeHub style), so scrolling back down finds no
  // dead space below the reply.
  const [sendTurn, setSendTurn] = useState<{
    userId: string;
    spacer: number;
  } | null>(null);

  // Tail window: the number of messages above the rendered range. Frozen from
  // the first non-empty render (so appended messages never push rows out of
  // the top) and only ever shrinks afterwards. A draft starts empty and
  // freezes at 0.
  const [hiddenState, setHiddenState] = useState<number | null>(null);
  const hiddenCount =
    hiddenState ?? Math.max(0, messages.length - INITIAL_RENDER_COUNT);
  if (hiddenState === null && messages.length > 0) {
    setHiddenState(hiddenCount);
  }
  const firstIndex = Math.min(hiddenCount, messages.length);
  // Share selection must show every selected row (an adjacent partner
  // preselected from a message menu may sit in the hidden range).
  if (selection && firstIndex > 0) {
    const firstSelected = messages.findIndex((message) =>
      selection.selectedKeys.has(messageKeyOf(message)),
    );
    if (firstSelected >= 0 && firstSelected < firstIndex) {
      setHiddenState(firstSelected);
    }
  }
  const sentinelRef = useRef<HTMLDivElement>(null);
  // The first visible row and its offset from the container top, captured
  // right before older rows are added above it, to keep the reading position
  // (see the layout effect).
  const expansionRef = useRef<{ key: string; offset: number } | null>(null);
  // Identifies the latest jump; a user scroll gesture bumps it so a settling
  // jump never corrects against the user's own scrolling.
  const jumpIdRef = useRef(0);
  const cancelPendingScroll = useCallback(() => {
    bottomPendingRef.current = false;
    jumpIdRef.current += 1;
  }, []);
  // The jump whose scroll is still in flight. Older rows are not added while
  // one is: a browser compensates insertions above the viewport (scroll
  // anchoring) but the running smooth scroll keeps its old coordinates and
  // drags the view away from the target. Bumping `settleTick` re-arms the
  // top sentinel once the jump has landed.
  const jumpingRef = useRef<number | null>(null);
  const [settleTick, setSettleTick] = useState(0);

  let lastUserIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === "user") {
      lastUserIndex = index;
      break;
    }
  }
  const lastMessage = messages[messages.length - 1];
  const tailUser = lastUserIndex >= 0 ? messages[lastUserIndex] : undefined;
  const tailUserId = tailUser?.id;
  const tailStreaming =
    streaming &&
    lastMessage?.role === "assistant" &&
    (streamingMessageId === undefined || streamingMessageId === lastMessage.id);
  const sendTurnActive =
    sendTurn !== null && messages.some((m) => m.id === sendTurn.userId);
  // Reserve height for the tail reply article (or the trailing spacer while
  // the reply has not appeared); null when no send turn is active.
  const tailReserve =
    sendTurnActive && sendTurn !== null ? sendTurn.spacer : null;
  const followRef = useRef(false);
  const prevScrollTopRef = useRef(0);
  // The tail assistant article and the current (imperatively shrunk)
  // reserve height; see handleScroll.
  const lastAssistantElRef = useRef<HTMLElement | null>(null);
  const spacerLeftRef = useRef(0);
  // Last container height handled by the ResizeObserver.
  const containerHeightRef = useRef(0);
  // Mirror for the once-created ResizeObserver callback. Outside an active
  // stream (`!streaming`) a pinned view also follows growth, so a topic
  // opened at the bottom stays there while mermaid diagrams, math, and
  // images render asynchronously — but a mid-list regeneration (streaming
  // without tailStreaming or a send turn) must never yank the view down.
  useEffect(() => {
    followRef.current = tailStreaming || sendTurnActive || !streaming;
  }, [tailStreaming, sendTurnActive, streaming]);

  // Topic entry: open restored conversations at the bottom. Fires once when
  // messages first appear; a pending send claims that moment instead (the
  // send effect below positions the new message at the top), so this effect
  // is declared before it and yields while a send is unhandled, and while a
  // stream is already running (e.g. an in-flight draft send that just got
  // its server topic id).
  const enteredRef = useRef(false);
  useEffect(() => {
    if (enteredRef.current || messages.length === 0) {
      return;
    }
    enteredRef.current = true;
    if (
      streaming ||
      (sendSignal !== undefined && sendSignal !== handledSendSignalRef.current)
    ) {
      return;
    }
    const container = containerRef.current;
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }, [messages.length, sendSignal, streaming]);

  // Send signal: scroll the newly sent message to the top of the viewport
  // and open the spacer turn. Guards tolerate the signal and the appended
  // message landing in separate commits (only act on an unseen tail user
  // message). Declared before the tracking effect below so the tracking ref
  // still holds the pre-send tail id when this runs.
  useEffect(() => {
    if (
      sendSignal === undefined ||
      sendSignal === handledSendSignalRef.current
    ) {
      return;
    }
    if (!tailUserId || tailUserId === seenTailUserIdRef.current) {
      return;
    }
    handledSendSignalRef.current = sendSignal;
    cancelPendingScroll();
    const container = containerRef.current;
    const userEl = lastUserElRef.current;
    pinnedRef.current = true;
    if (!container || !userEl) {
      return;
    }
    const top =
      userEl.getBoundingClientRect().top -
      container.getBoundingClientRect().top +
      container.scrollTop;
    // Clamps to the scrollable maximum until the spacer renders; the
    // ResizeObserver below then lands the message at the top.
    container.scrollTop = Math.max(0, top - 16);
    // Account for an upward write (tall message), but don't advance the
    // baseline until the scroll event: a cancelled smooth jump can still
    // deliver one last upward step before the reserve renders.
    prevScrollTopRef.current = Math.min(
      prevScrollTopRef.current,
      container.scrollTop,
    );
    // 48 = container vertical padding (32) + row gap (16): with this
    // reserved height, scroll-to-bottom coincides with the sent message
    // pinned at the viewport top until the reply outgrows the reserve.
    // The ref keeps the unclamped value (negative when the sent message is
    // taller than the viewport) so container resizes stay exact.
    const spacer = container.clientHeight - userEl.offsetHeight - 48;
    spacerLeftRef.current = spacer;
    // The reserve is sized from this height, so a container change already
    // in this layout (the composer shrinking as the send clears its input)
    // must not reach the ResizeObserver as a Δ as well: added on top, it
    // pushes the sent message's top out of view by the composer shrink.
    containerHeightRef.current = container.clientHeight;
    setSendTurn({ userId: tailUserId, spacer: Math.max(0, spacer) });
  }, [cancelPendingScroll, sendSignal, tailUserId]);

  // Track the tail user message already seen so the send effect above only
  // fires for messages appended after its signal.
  useEffect(() => {
    seenTailUserIdRef.current = tailUserId ?? null;
  }, [tailUserId]);

  // Recompute "am I at the bottom" from the live container metrics. Called
  // from the scroll handler and from the ResizeObserver: content can grow or
  // shrink without firing a scroll event (e.g. deleting a message), and only
  // syncing on scroll would leave a stale button.
  const syncAtBottom = useCallback(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const distance =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    if (bottomPendingRef.current) {
      // Landed: hand tracking back to the measured distance. Until then the
      // button stays hidden even though the in-flight position is not at the
      // bottom yet.
      if (distance < BOTTOM_THRESHOLD) {
        bottomPendingRef.current = false;
      }
      setAtBottom(true);
      return;
    }
    setAtBottom(distance < BOTTOM_THRESHOLD);
  }, []);

  // Pin to the bottom while the tail reply (or the send reserve) grows:
  // streamed text and reasoning both expand the content node, so a
  // ResizeObserver catches every growth step regardless of source. Outside
  // an active stream a pinned view also follows growth, so a topic opened
  // at the bottom stays there while mermaid diagrams, math, and images
  // render asynchronously. The effect re-runs on the empty/non-empty
  // transition because MessageList mounts with messages still empty
  // (history seeds after mount, drafts start empty), so the scroll
  // container does not exist on first mount.
  const hasMessages = messages.length > 0;
  useEffect(() => {
    const container = containerRef.current;
    const content = contentRef.current;
    if (!container || !content || typeof ResizeObserver === "undefined") {
      return;
    }
    containerHeightRef.current = container.clientHeight;
    const observer = new ResizeObserver(() => {
      // Container resized (soft keyboard): the reserve follows Δ, then a view
      // that sat at the bottom re-lands there. Measured, not the pin: a
      // reserve drain releases the pin while the view stays at the bottom.
      // See spec chat-scroll-behavior.md.
      const delta = container.clientHeight - containerHeightRef.current;
      const wasAtBottom =
        container.scrollHeight -
          prevScrollTopRef.current -
          containerHeightRef.current <
        BOTTOM_THRESHOLD;
      containerHeightRef.current = container.clientHeight;
      if (delta !== 0) {
        spacerLeftRef.current += delta;
        const reserve = Math.max(0, spacerLeftRef.current);
        if (lastAssistantElRef.current) {
          lastAssistantElRef.current.style.minHeight = `${reserve}px`;
        }
        setSendTurn((turn) => turn && { ...turn, spacer: reserve });
      }
      if (
        (pinnedRef.current && followRef.current) ||
        (delta !== 0 && wasAtBottom)
      ) {
        container.scrollTop = container.scrollHeight;
      }
      recenterQuoteRef.current?.();
      prevScrollTopRef.current = container.scrollTop;
      syncAtBottom();
    });
    observer.observe(content);
    observer.observe(container);
    return () => observer.disconnect();
  }, [hasMessages, syncAtBottom]);

  // Add an older batch when the top sentinel comes within a screen of the
  // viewport. The effect re-runs after every batch, and a fresh observer
  // reports the sentinel's current state, so the list keeps extending (one
  // batch per frame) until the sentinel is out of range.
  const hasHidden = firstIndex > 0;
  useEffect(() => {
    const container = containerRef.current;
    const sentinel = sentinelRef.current;
    if (
      !hasHidden ||
      !container ||
      !sentinel ||
      typeof IntersectionObserver === "undefined"
    ) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (
          !entries.some((entry) => entry.isIntersecting) ||
          jumpingRef.current !== null
        ) {
          return;
        }
        const containerTop = container.getBoundingClientRect().top;
        const firstVisible = Array.from(
          container.querySelectorAll<HTMLElement>("[data-message-key]"),
        ).find((row) => row.getBoundingClientRect().bottom > containerTop);
        expansionRef.current = firstVisible?.dataset.messageKey
          ? {
              key: firstVisible.dataset.messageKey,
              offset: firstVisible.getBoundingClientRect().top - containerTop,
            }
          : null;
        setHiddenState((count) =>
          Math.max(0, (count ?? 0) - RENDER_BATCH_COUNT),
        );
      },
      { root: container, rootMargin: "100% 0px 0px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasHidden, firstIndex, settleTick]);

  // Rows added above the viewport must not move what the user is reading.
  // Measured against the row itself rather than the scroll offset: a scroll
  // may be in flight (a jump landing near the top), and a browser with scroll
  // anchoring has already compensated, in which case nothing is written.
  useLayoutEffect(() => {
    const before = expansionRef.current;
    const container = containerRef.current;
    if (!before || !container) {
      return;
    }
    expansionRef.current = null;
    const row = findMessageElement(container, before.key);
    if (!row) {
      return;
    }
    const shift =
      row.getBoundingClientRect().top -
      container.getBoundingClientRect().top -
      before.offset;
    if (Math.abs(shift) > 0.5) {
      container.scrollTop += shift;
    }
  }, [firstIndex]);

  // Re-engage the pin when the user returns to the bottom; release it when a
  // scroll moves up off the bottom, whatever moved it (wheel, touch,
  // scrollbar, keyboard, find-in-page, focus moves). Programmatic writes must
  // never look like that: see spec chat-scroll-behavior.md (pin model).
  function handleScroll() {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const top = container.scrollTop;
    // A scroll under a container height the ResizeObserver has not handled
    // yet is the clamp of a growing container (soft keyboard closing), not a
    // user scroll: it must not drain the reserve, and prevScrollTopRef keeps
    // the pre-resize offset the observer measures "was at the bottom" from.
    // When the observer runs first it resyncs prevScrollTopRef itself.
    const resized = container.clientHeight !== containerHeightRef.current;
    const movedUp = !resized && top < prevScrollTopRef.current;
    // Measured before the reserve drain below, which pulls it back to ~0.
    const distance = container.scrollHeight - top - container.clientHeight;
    // Over a pixel: a clamp at the bottom leaves subpixel rounding.
    const leftBottom = movedUp && distance > 1;
    // jumpIdRef is left alone: a jump's own smooth scroll moves up too.
    if (leftBottom) {
      pinnedRef.current = false;
      // Same hand-over as the wheel: the in-flight "back to latest" was
      // cancelled by the user's scroll.
      bottomPendingRef.current = false;
    }
    // Once the reply is complete, upward scrolling eats the reserved space
    // (matching ChatGPT/LobeHub), written straight to the article's style: a
    // React state round-trip renders a frame late and reads as jitter. It
    // takes the whole distance to the bottom (only space below the viewport,
    // so nothing visible moves), not the delta since the last event, which
    // misses keyboard smooth-scroll steps (see spec, send reserve).
    if (
      leftBottom &&
      sendTurnActive &&
      !streaming &&
      lastMessage?.role === "assistant" &&
      spacerLeftRef.current > 0
    ) {
      const next = Math.max(0, spacerLeftRef.current - distance);
      spacerLeftRef.current = next;
      const replyEl = lastAssistantElRef.current;
      if (replyEl) {
        replyEl.style.minHeight = `${next}px`;
      }
      if (next === 0) {
        // Reserve exhausted: drop the turn state so the min-height prop is
        // removed and follow-output disengages.
        setSendTurn(null);
      }
    }
    if (!resized) {
      prevScrollTopRef.current = top;
    }
    // Re-engage the pin only on downward scrolls that reach the bottom. An
    // upward scroll must never re-pin: while the reserve drains, the
    // distance-to-bottom stays near zero by design, and re-pinning here
    // would fight the unpin above and let the ResizeObserver scroll
    // write back every frame (visible jitter).
    if (
      !movedUp &&
      container.scrollHeight - top - container.clientHeight < BOTTOM_THRESHOLD
    ) {
      pinnedRef.current = true;
    }
    syncAtBottom();
  }

  // Hand over pending navigation on input. The pin itself is released
  // only by actual movement in handleScroll.
  function handleWheel(event: ReactWheelEvent<HTMLDivElement>) {
    if (event.deltaY !== 0) {
      cancelPendingScroll();
    }
  }

  // Scrollbar drags and track clicks fire neither wheel nor touch events. A
  // scrollbar press surfaces as a mousedown whose target is the scroll
  // container itself (content presses bubble up from children) landing in
  // the scrollbar gutter — hand over there. The listener is attached natively
  // (not via onMouseDown): the press is a passive scroll-ownership signal, not
  // an interactive control, and Chromium does not dispatch pointer events for
  // scrollbar interaction.
  // Re-runs on the empty/non-empty transition because the scroll container
  // does not exist on first mount (same gate as the ResizeObserver above).
  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const onMouseDown = (event: MouseEvent) => {
      if (event.target !== container) {
        return;
      }
      const gutter = container.offsetWidth - container.clientWidth;
      if (gutter <= 0) {
        return;
      }
      const rect = container.getBoundingClientRect();
      // LTR-only UI: the scrollbar gutter is the right-hand strip.
      if (rect.right - event.clientX <= gutter) {
        cancelPendingScroll();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        !SCROLL_KEYS.has(event.key) ||
        event.defaultPrevented ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLInputElement ||
        (event.key === " " && event.target instanceof HTMLButtonElement)
      ) {
        return;
      }
      cancelPendingScroll();
    };
    container.addEventListener("mousedown", onMouseDown);
    container.addEventListener("keydown", onKeyDown);
    return () => {
      container.removeEventListener("mousedown", onMouseDown);
      container.removeEventListener("keydown", onKeyDown);
    };
  }, [cancelPendingScroll, hasMessages]);

  // Drag-selecting past a message's last character puts the selection focus
  // in a non-selectable spot (the select-none action row, the gap under the
  // bubble); Chromium then resolves it forward to the start of the next
  // message, so the copied text ends in blank lines from the crossed block
  // boundaries. Trim that trailing whitespace for selections inside the list.
  // Listens on `document` because `copy` targets the focused element (usually
  // body), not the selection. Form fields (the in-place message editor) keep
  // the native copy.
  useEffect(() => {
    const content = contentRef.current;
    if (!content) {
      return;
    }
    const onCopy = (event: ClipboardEvent) => {
      const selection = window.getSelection();
      if (
        !selection ||
        selection.rangeCount === 0 ||
        !event.clipboardData ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLInputElement
      ) {
        return;
      }
      const range = selection.getRangeAt(0);
      if (!content.contains(range.commonAncestorContainer)) {
        return;
      }
      const text = selection.toString();
      const trimmed = text.trimEnd();
      if (trimmed === text) {
        return;
      }
      const holder = document.createElement("div");
      holder.append(range.cloneContents());
      event.clipboardData.setData("text/plain", trimmed);
      event.clipboardData.setData("text/html", holder.innerHTML);
      event.preventDefault();
    };
    document.addEventListener("copy", onCopy);
    return () => document.removeEventListener("copy", onCopy);
  }, [hasMessages]);

  function scrollToBottom() {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    // "Back to latest" means re-engaging follow-output, and it takes the
    // scroll over from a jump that has not settled yet (whose correction
    // would otherwise pull the view back to the jump target).
    pinnedRef.current = true;
    bottomPendingRef.current = true;
    jumpIdRef.current += 1;
    setAtBottom(true);
    scrollToPosition(container, container.scrollHeight);
  }

  /** Mount hidden rows synchronously so the returned article can be measured. */
  function revealMessage(container: HTMLDivElement, key: string, rowsAbove = 0) {
    const index = messages.findIndex((message) => messageKeyOf(message) === key);
    const start = Math.max(0, index - rowsAbove);
    if (index >= 0 && start < firstIndex) {
      // Scroll anchoring would answer thousands of px of new rows above the
      // viewport with a jump that keeps a bottom view at the bottom; its
      // scroll event reads as "returned to the bottom" and re-pins follow
      // mode, which then drags the jump back. Keep it off through the layout
      // that the commit triggers.
      container.style.overflowAnchor = "none";
      flushSync(() => setHiddenState(start));
      container.getBoundingClientRect();
      container.style.overflowAnchor = "";
    }
    return findMessageElement(container, key);
  }

  function endJump(jumpId: number) {
    if (jumpingRef.current === jumpId) {
      jumpingRef.current = null;
      setSettleTick((tick) => tick + 1);
    }
  }

  function scrollToMessage(key: string) {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    // Release the follow pin BEFORE scrolling. The ResizeObserver follows
    // growth while `pinned && (tailStreaming || sendTurnActive || !streaming)`,
    // and `!streaming` is true whenever idle — so with the pin still set, any
    // async content (mermaid, images, math) that grows after the jump
    // would yank the view back to the bottom and undo the jump.
    pinnedRef.current = false;
    // The message may have been deleted while the chat map was open.
    const target = revealMessage(container, key);
    if (!target) {
      return;
    }
    const targetTop = () =>
      target.getBoundingClientRect().top -
      container.getBoundingClientRect().top;
    scrollToPosition(container, container.scrollTop + targetTop() - JUMP_OFFSET);
    const jumpId = (jumpIdRef.current += 1);
    jumpingRef.current = jumpId;
    whenScrollSettles(container, () => {
      const drift = targetTop() - JUMP_OFFSET;
      if (jumpIdRef.current === jumpId && Math.abs(drift) > JUMP_SETTLE_TOLERANCE) {
        container.scrollTo({ top: container.scrollTop + drift, behavior: "auto" });
      }
      endJump(jumpId);
    });
  }

  function scrollToQuote(quote: ChatQuote) {
    const container = containerRef.current;
    if (!container) {
      return false;
    }
    // A quote at the window boundary needs room above it to be centered.
    const article = revealMessage(container, quote.messageKey, RENDER_BATCH_COUNT);
    const initialRanges = article ? findQuoteRanges(article, quote) : null;
    if (!article || !initialRanges) {
      return false;
    }
    // Same pin release as scrollToMessage, before scrolling.
    pinnedRef.current = false;
    // Per text node, so fully covered elements contribute their line boxes
    // rather than one block-sized rect.
    const measure = (ranges: Range[]) => {
      const lines = ranges.flatMap((range) =>
        Array.from(range.getClientRects()),
      );
      const top = Math.min(...lines.map((line) => line.top));
      const bottom = Math.max(...lines.map((line) => line.bottom));
      // Lines and origin are read in the same layout state, so the rects
      // are independent of the scroll position.
      const origin = article.getBoundingClientRect();
      return {
        center: (top + bottom) / 2 - origin.top,
        rects: lines.map((line) => ({
          top: line.top - origin.top,
          left: line.left - origin.left,
          width: line.width,
          height: line.height,
        })),
      };
    };
    const drift = (center: number) =>
      article.getBoundingClientRect().top +
      center -
      container.getBoundingClientRect().top -
      container.clientHeight / 2;
    const first = measure(initialRanges);
    scrollToPosition(container, container.scrollTop + drift(first.center));
    clearTimeout(quoteFlashTimeoutRef.current);
    const jumpId = (jumpIdRef.current += 1);
    jumpingRef.current = jumpId;
    setQuoteFlash({ id: jumpId, article, rects: first.rects });
    quoteFlashTimeoutRef.current = window.setTimeout(() => {
      recenterQuoteRef.current = null;
      setQuoteFlash(null);
      endJump(jumpId);
    }, QUOTE_FLASH_MS);
    whenScrollSettles(container, () => {
      if (jumpIdRef.current !== jumpId) {
        return;
      }
      // Idle highlighting can replace the source text nodes mid-scroll,
      // leaving their original Ranges collapsed to zero width.
      const ranges = findQuoteRanges(article, quote);
      if (!ranges) {
        setQuoteFlash(null);
        return;
      }
      const settled = measure(ranges);
      setQuoteFlash({ id: jumpId, article, rects: settled.rects });
      // Do not interrupt the smooth scroll. Once landed, compensate for
      // further layout shifts during the flash unless the user took over.
      recenterQuoteRef.current = () => {
        if (jumpIdRef.current !== jumpId) {
          return;
        }
        const shift = drift(settled.center);
        if (Math.abs(shift) > JUMP_SETTLE_TOLERANCE) {
          container.scrollTop += shift;
        }
      };
      recenterQuoteRef.current();
    });
    return true;
  }

  // No dependency list: the handle is rebuilt every render, so callers always
  // reach handlers that see the current messages and window.
  useImperativeHandle(ref, () => ({
    scrollToBottom,
    scrollToMessage,
    scrollToQuote,
  }));

  // Compression lock (PRD R10): every message at or before the persisted
  // boundary belongs to the summarized region, so its delete/regenerate
  // entries are withheld (hidden, not disabled). The server rejects those
  // operations with 409 as the backstop. Matching is by version group when
  // the server supplied one (so switching the boundary group's selected
  // version keeps the lock and marker in place), falling back to the raw
  // boundary row id otherwise — the same order the server's clip uses. An
  // unmatched boundary locks nothing.
  const matchesCompressionBoundary = (message: ChatUIMessage): boolean =>
    summaryUpToGroupId !== null
      ? messageKeyOf(message) === summaryUpToGroupId
      : message.id === summaryUpToMessageId;
  const compressedThroughIndex = messages.findIndex(
    matchesCompressionBoundary,
  );

  if (messages.length === 0) {
    if (embedded && assistantName) {
      return (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 p-6 text-center">
          <div
            aria-hidden="true"
            className="flex size-14 items-center justify-center rounded-2xl bg-secondary text-3xl"
          >
            {assistantIcon}
          </div>
          <p className="text-base font-semibold text-foreground">
            {assistantName}
          </p>
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        </div>
      );
    }
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        <p className="text-base text-muted-foreground md:text-sm">{t("empty")}</p>
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={containerRef}
        onScroll={handleScroll}
        onWheel={handleWheel}
        onTouchMove={cancelPendingScroll}
        className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-4"
      >
        <div
          ref={contentRef}
          className="relative mx-auto flex w-full max-w-[52.5rem] flex-col gap-5 md:gap-4"
        >
          <div className="sr-only" aria-live="polite">
            {streaming ? t("responding") : ""}
          </div>
          {hasHidden ? (
            // Absolute: a flow element would add a row gap above the list.
            <div
              ref={sentinelRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-px"
            />
          ) : null}
          {messages.slice(firstIndex).map((message, offset) => {
            const index = firstIndex + offset;
            // Key by version group, not the per-version message id: switching
            // versions, deleting a version, or regenerating swaps in a
            // different-id row, and keying by id would remount the item (B1).
            // User messages carry no groupId metadata and never change id, so
            // they fall back to id.
            const itemKey = messageKeyOf(message);
            const rowStreaming =
              streaming &&
              (streamingMessageId !== undefined
                ? message.id === streamingMessageId
                : index === messages.length - 1 &&
                  message.role === "assistant");
            const replyTail =
              tailReserve !== null &&
              index === messages.length - 1 &&
              message.role === "assistant";
            return (
              <Fragment key={itemKey}>
                <MessageRow
                  message={message}
                  itemKey={itemKey}
                  streaming={rowStreaming}
                  revealed={revealedKey === itemKey}
                  highlighted={highlightKey === itemKey}
                  compressedLocked={index <= compressedThroughIndex}
                  translatingTargetLang={
                    translating?.messageId === message.id
                      ? translating.targetLang
                      : null
                  }
                  articleRef={
                    index === lastUserIndex
                      ? lastUserElRef
                      : replyTail
                        ? lastAssistantElRef
                        : undefined
                  }
                  minHeight={replyTail ? tailReserve : undefined}
                  assistantName={assistantName}
                  assistantIcon={assistantIcon}
                  selecting={selection != null}
                  selected={selection?.selectedKeys.has(itemKey) ?? false}
                  selectable={selection?.selectableKeys.has(itemKey) ?? false}
                  // Keep visibility stable across stream completion: the tail
                  // stays rendered and in-place regenerations stay on auto.
                  // Switching to auto here can clamp scrollTop to a placeholder.
                  skipOffscreen={
                    index !== lastUserIndex && index !== messages.length - 1
                  }
                  onToggle={selection?.onToggle}
                  // setRevealedKey is referentially stable and its
                  // SetStateAction parameter accepts the itemKey string.
                  onReveal={setRevealedKey}
                  onRegenerate={onRegenerate}
                  // The version being generated cannot be deleted while it runs.
                  onDelete={rowStreaming ? undefined : onDelete}
                  onDeleteRegenerate={onDeleteRegenerate}
                  onSelectVersion={onSelectVersion}
                  onTranslate={onTranslate}
                  onEditImage={onEditImage}
                  onEditSubmit={onEditSubmit}
                  onQuoteJump={onQuoteJump}
                  onShare={onShare}
                />
                {matchesCompressionBoundary(message) ? (
                  <CompressionSummary summaryText={summaryText} />
                ) : null}
              </Fragment>
            );
          })}
          {compressingHistory ? (
            // Same divider language as the persisted compression marker, but
            // the label shimmers while the request is in flight. role="status"
            // announces it to assistive tech (AC8) — the feedback is not
            // hover-gated.
            <div role="status" className="flex items-center gap-3">
              <div aria-hidden="true" className="h-px flex-1 bg-border" />
              <span
                className={`shrink-0 text-sm font-medium md:text-xs ${SHIMMER_TEXT_CLASS}`}
              >
                {tCompression("compressing")}
              </span>
              <div aria-hidden="true" className="h-px flex-1 bg-border" />
            </div>
          ) : null}
          {tailReserve !== null && lastMessage?.role === "user" ? (
            <div aria-hidden="true" style={{ height: tailReserve }} />
          ) : null}
          {quoteFlash
            ? createPortal(
                quoteFlash.rects.map((rect, index) => (
                  <div
                    key={index}
                    aria-hidden="true"
                    className="pointer-events-none absolute animate-quote-flash rounded-sm bg-primary/20 motion-reduce:animate-none"
                    style={rect}
                  />
                )),
                quoteFlash.article,
                quoteFlash.id,
              )
            : null}
        </div>
      </div>
      {onQuote ? (
        <QuoteSelectionButton containerRef={containerRef} onQuote={onQuote} />
      ) : null}
      {!atBottom ? (
        // Overlay spans the whole message area but must not swallow taps on
        // the messages underneath (tap-to-reveal), so only the button itself
        // takes pointer events. The inner wrapper mirrors the content column
        // width so the button hugs the messages' right edge on wide screens
        // instead of the viewport edge.
        <div className="pointer-events-none absolute inset-x-0 bottom-4 px-4">
          <div className="mx-auto flex w-full max-w-[52.5rem] justify-end">
            <Button
              type="button"
              variant="secondary"
              size="icon-lg"
              className="pointer-events-auto rounded-full bg-bubble hover:bg-[color-mix(in_oklab,var(--bubble),var(--primary)_15%)]"
              aria-label={t("scrollToLatest")}
              onClick={scrollToBottom}
            >
              <ArrowDownIcon aria-hidden="true" className="size-5 text-icon" />
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
