"use client";

import type { ToolUIPart } from "ai";
import {
  BookPlusIcon,
  BrainIcon,
  Loader2Icon,
  PaperclipIcon,
  PencilIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  memo,
  use,
  useState,
  type MouseEvent as ReactMouseEvent,
  type Ref,
} from "react";

import ImagePreviewDialog from "@/components/common/ImagePreviewDialog";
import { Button } from "@/components/ui/button";
import { SharedTooltip } from "@/components/ui/tooltip";
import { toast } from "@/components/ui/toast";
import { useKnowledgeMutation } from "@/hooks/use-knowledge";
import { apiErrorMessage } from "@/lib/api/error-message";
import { classifyFile, fileIdFromUrl } from "@/lib/files/media-types";
import { formatBytes } from "@/lib/files/format";
import { isShareable } from "@/lib/share/content";
import { DEFAULT_ASSISTANT_ICON } from "@/lib/schemas/assistant";
import type {
  ChatFilePart,
  ChatQuote,
  ChatRequestPart,
  ChatUIMessage,
} from "@/lib/schemas/chat";
import { isExtensionPart, type ExtensionPart } from "@/lib/schemas/extension-tools";
import { isKnowledgePart } from "@/lib/schemas/knowledge";
import { isMemoryPart, memoryResultSchema } from "@/lib/schemas/memory";
import {
  translateLanguageNativeName,
  type TranslateTargetLanguageCode,
} from "@/lib/translate/languages";
import { cn } from "@/lib/utils";

import AttachmentIcon from "./AttachmentIcon";
import CollapseBlock from "./CollapseBlock";
import ErrorBlock from "./ErrorBlock";
import Markdown from "./Markdown";

/** Search-result deep-link flash (PRD R4/R7a): the matching row carries a
 * faint `--primary` fill plus an inset `--primary` ring — NO dedicated color;
 * each preset's own primary is its attention hue (mono themes: ink), so the
 * flash is theme-fitted everywhere. The outlined ring, not the fill, is the
 * visual handle in monochrome themes. It fades back out when the highlight
 * clears. Negative margin + padding and the transparent ring in the off
 * state keep the bubble layout identical in both states, so the flash never
 * shifts the content. */
const HIGHLIGHT_CLASS = {
  on: "-mx-2 rounded-lg bg-primary/8 px-2 ring-2 ring-inset ring-primary/50 transition-[background-color,box-shadow] duration-700 motion-reduce:transition-none",
  off: "-mx-2 rounded-lg bg-transparent px-2 ring-2 ring-inset ring-transparent transition-[background-color,box-shadow] duration-700 motion-reduce:transition-none",
} as const;
const SKIP_OFFSCREEN_CLASS =
  "[content-visibility:auto] [contain-intrinsic-block-size:auto_400px]";
import ExtensionToolCall from "./ExtensionToolCall";
import FetchToolCall, { type FetchPageToolPart } from "./FetchToolCall";
import KnowledgeToolCall from "./KnowledgeToolCall";
import MemoryToolCall from "./MemoryToolCall";
import MessageActions from "./MessageActions";
import { MessageAvailabilityContext } from "./message-availability";
import MessageTimestamp from "./MessageTimestamp";
import MessageUsage from "./MessageUsage";
import QuoteCard from "./QuoteCard";
import ReasoningBlock from "./ReasoningBlock";
import SearchToolCall, { type SearchWebToolPart } from "./SearchToolCall";
import UserMessageEditor from "./UserMessageEditor";
import { SHIMMER_TEXT_CLASS } from "./shimmer";
import { outputOf, toolPartFinished } from "./tool-part";
import {
  collectCitationSources,
  type CitationSource,
} from "@/lib/citation-sources";

type ContentBlock =
  | {
      kind: "reasoning";
      key: string;
      text: string;
      /** 0-based position among the message's reasoning blocks — indexes
       * the per-phase duration lists (metadata / persisted parts). */
      order: number;
      /** Per-phase duration persisted on the reasoning part (reloaded
       * history); the live stream announces durations via metadata instead. */
      durationMs?: number;
    }
  | { kind: "text"; key: string; text: string }
  | { kind: "files"; key: string; parts: ChatFilePart[] }
  | { kind: "extension"; key: string; part: ExtensionPart }
  | { kind: "memory"; key: string; part: ToolUIPart }
  | { kind: "knowledge"; key: string; parts: ToolUIPart[] }
  | { kind: "tool-searchWeb"; key: string; part: SearchWebToolPart }
  | { kind: "tool-fetchPage"; key: string; part: FetchPageToolPart };

type FilePart = ChatFilePart;

// Non-copy wire values for attachment links; hoisted so the i18next guard does
// not read them as rendered copy.
const EXTERNAL_LINK_TARGET = "_blank";
const EXTERNAL_LINK_REL = "noreferrer noopener";

/** Icon button on the top-right corner of an attachment. */
const CORNER_BUTTON_CLASS =
  "absolute right-1.5 top-1.5 border border-border/60 bg-background/85 text-foreground shadow-xs backdrop-blur-xs hover:bg-background";

type AttachmentCardProps = {
  part: FilePart;
  messageId?: string;
  /** "Edit this image" (image parts only): stage the file as a composer
   * reference. Rendered as a thumbnail overlay button plus a preview-dialog
   * button, both invoking this handler. */
  onEdit?: (part: FilePart) => void;
  /** Set inside UserAttachments' grid, where the card fills its cell: as a
   * square (images are cropped) or as a name card of the full cell width.
   * Without it the card sizes to its content. */
  layout?: "square" | "row";
};

/**
 * Shrink the image button to the image's *rendered* width once loaded. The
 * button's fit-content uses the image's intrinsic width — a child's
 * max-w/max-h caps never feed into it — so without this the button stays
 * bubble-wide while the image renders capped, and the invisible surplus
 * reads as a stray gap beside the preview. Synchronous DOM write (no state),
 * same pattern as the MessageList scroll reserve. `max-w-full` on the button
 * still wins on narrow bubbles, so this only ever tightens the click target.
 */
function shrinkLinkToRenderedImage(img: HTMLImageElement | null) {
  if (!img) {
    return;
  }
  const apply = () => {
    img.parentElement?.style.setProperty("width", `${img.offsetWidth}px`);
  };
  if (img.complete && img.naturalWidth > 0) {
    apply();
  } else {
    img.addEventListener("load", apply, { once: true });
  }
}

/** Attachment card: a thumbnail for images, a name card that opens the file
 * for everything else. Shared by user attachments and generated images on
 * assistant messages. */
function AttachmentCard({
  part,
  messageId,
  onEdit: onEditProp,
  layout,
}: AttachmentCardProps) {
  const t = useTranslations("Files");
  const { canEditImage, canAddKnowledge, assistantId } = use(MessageAvailabilityContext);
  const onEdit = canEditImage ? onEditProp : undefined;
  const [previewOpen, setPreviewOpen] = useState(false);
  const filename = part.filename ?? "";
  const category = classifyFile({ mediaType: part.mediaType, filename });
  if (category === "image") {
    const thumbnail = (
      <button
        type="button"
        onClick={() => setPreviewOpen(true)}
        className={cn(
          "cursor-zoom-in",
          layout ? "block w-full" : "inline-block max-w-full",
        )}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- attachment bytes are served by our own authenticated route; next/image would proxy and resize. The frame lives on the img itself so it always hugs the rendered size (see shrinkLinkToRenderedImage for the button's width). */}
        <img
          ref={layout ? undefined : shrinkLinkToRenderedImage}
          src={part.url}
          alt={part.filename ?? ""}
          className={cn(
            "block rounded-lg border border-border",
            layout
              ? "aspect-square w-full bg-muted object-cover"
              : "h-auto max-h-[28rem] w-auto max-w-[min(100%,28rem)]",
          )}
        />
      </button>
    );
    const editImage = () => onEdit?.(part);
    return (
      <>
        {onEdit ? (
          // The wrapper shrink-wraps the thumbnail so the overlay button
          // tracks the rendered image corner. Hover reveals it on pointer
          // devices; touch (hover: none) keeps it always visible — hover-only
          // entries are banned, and the preview dialog button is the
          // always-visible fallback path.
          <div
            className={cn(
              "group/edit relative max-w-full",
              layout ? "block" : "inline-block",
            )}
          >
            {thumbnail}
            <SharedTooltip
              payload={t("editImage")}
              render={
                <Button
                  type="button"
                  variant="secondary"
                  size="icon-sm"
                  className={cn(
                    CORNER_BUTTON_CLASS,
                    "opacity-0 transition-opacity focus-visible:opacity-100 group-hover/edit:opacity-100 [@media(hover:none)]:opacity-100",
                  )}
                  aria-label={t("editImage")}
                  onClick={editImage}
                />
              }
            >
              <PencilIcon aria-hidden="true" />
            </SharedTooltip>
          </div>
        ) : (
          thumbnail
        )}
        {previewOpen ? (
          <ImagePreviewDialog
            src={part.url}
            filename={filename}
            onOpenChange={(open) => {
              if (!open) {
                setPreviewOpen(false);
              }
            }}
            onEdit={
              onEdit
                ? () => {
                    setPreviewOpen(false);
                    editImage();
                  }
                : undefined
            }
          />
        ) : null}
      </>
    );
  }
  const square = layout === "square";
  // Audio and video are plain cards too: the browser or the system player that
  // opens the link does the playing.
  const card = (
    <a
      href={part.url}
      target={EXTERNAL_LINK_TARGET}
      rel={EXTERNAL_LINK_REL}
      className={cn(
        "flex rounded-lg border border-border bg-muted text-foreground",
        square
          ? "aspect-square w-full flex-col justify-between p-2 text-xs leading-tight"
          : "items-center gap-2 px-3 py-2 text-base md:text-sm",
        layout === "row" && "w-full",
        layout === undefined && "max-w-[16rem]",
      )}
    >
      <AttachmentIcon
        mediaType={part.mediaType}
        filename={filename}
        className={cn(square && "size-5")}
      />
      <span className="flex min-w-0 flex-col">
        <span
          className={square ? "line-clamp-3 font-medium wrap-anywhere" : "truncate"}
        >
          {part.filename}
        </span>
        {part.sizeBytes !== undefined ? (
          <span
            className={cn("text-muted-foreground", !square && "text-sm md:text-xs")}
          >
            {formatBytes(part.sizeBytes)}
          </span>
        ) : null}
      </span>
    </a>
  );
  const fileId = fileIdFromUrl(part.url);
  if (
    !category ||
    category === "audio" ||
    category === "video" ||
    !messageId ||
    !canAddKnowledge ||
    !assistantId ||
    !fileId
  ) {
    return card;
  }
  return (
    <div
      className={
        square ? "relative" : "flex min-w-0 max-w-full flex-col items-end"
      }
    >
      {card}
      <AddAttachment
        assistantId={assistantId}
        messageId={messageId}
        fileId={fileId}
        iconOnly={square}
      />
    </div>
  );
}

/**
 * A user message's attachments, always in the order they were added: people
 * refer to them by position ("the second file"). Several tile into one even
 * grid — squares as soon as an image is among them, name cards otherwise — and
 * a single one keeps its natural size.
 */
function UserAttachments({
  parts,
  messageId,
  onEdit,
}: Pick<AttachmentCardProps, "messageId" | "onEdit"> & { parts: FilePart[] }) {
  const hasImage = parts.some(
    (part) =>
      classifyFile({ mediaType: part.mediaType, filename: part.filename ?? "" }) ===
      "image",
  );
  const layout =
    parts.length === 1 ? undefined : hasImage ? "square" : "row";
  // Two or four squares fill two columns, at about the cell size of three.
  const twoSquareColumns =
    layout === "square" && (parts.length === 2 || parts.length === 4);
  return (
    <div
      className={cn(
        layout
          ? "grid items-start gap-2"
          : "flex w-full max-w-[min(100%,42rem)] justify-end",
        layout && (twoSquareColumns ? "w-[min(66%,16rem)]" : "w-[min(100%,24rem)]"),
        layout &&
          (twoSquareColumns || layout === "row" ? "grid-cols-2" : "grid-cols-3"),
      )}
    >
      {parts.map((part, index) => (
        <AttachmentCard
          key={`${part.url}-${index}`}
          part={part}
          messageId={messageId}
          onEdit={onEdit}
          layout={layout}
        />
      ))}
    </div>
  );
}

function AddAttachment({ assistantId, messageId, fileId, iconOnly }: {
  assistantId: string; messageId: string; fileId: string;
  /** On a square card, which has no room for the label below it. */
  iconOnly: boolean;
}) {
  const t = useTranslations("Chat.Knowledge");
  const tErrors = useTranslations("Errors");
  const add = useKnowledgeMutation(assistantId);
  function handleAdd() {
    add.mutate({ messageId, fileId }, {
      onSuccess: (entry) => toast.add({ type: "success", title: t("added"), description: entry ? t(entry.coverage) : undefined }),
      onError: (error) => toast.add({ type: "error", title: apiErrorMessage(error, tErrors, "actions.addKnowledge") }),
    });
  }
  const label = t(add.isPending ? "parsing" : "add");
  if (iconOnly) {
    return (
      <SharedTooltip
        payload={label}
        render={
          <Button
            type="button"
            variant="secondary"
            size="icon-sm"
            className={CORNER_BUTTON_CLASS}
            aria-label={label}
            disabled={add.isPending}
            onClick={handleAdd}
          />
        }
      >
        {add.isPending ? (
          <Loader2Icon aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
        ) : (
          <BookPlusIcon aria-hidden="true" />
        )}
      </SharedTooltip>
    );
  }
  return (
    <Button type="button" size="sm" variant="link" disabled={add.isPending} className="h-10 md:h-7" onClick={handleAdd}>
      {label}
    </Button>
  );
}

/** Neutral placeholder for a user attachment the sharer withheld. */
function OmittedAttachmentChip() {
  const t = useTranslations("Chat.Share");
  return (
    <div className="flex items-center gap-2 rounded-lg border border-dashed border-border bg-muted/50 px-3 py-2 text-base text-muted-foreground md:text-sm">
      <PaperclipIcon aria-hidden="true" className="size-4 shrink-0" />
      <span>{t("attachmentOmitted")}</span>
    </div>
  );
}

/** Reads the persisted per-phase duration off a reasoning part (the field
 * lives in the stored-part schema, outside the SDK's UIMessage part type). */
function durationMsOf(part: object): number | undefined {
  if ("durationMs" in part && typeof part.durationMs === "number") {
    return part.durationMs;
  }
  return undefined;
}

/**
 * Folds message parts into renderable blocks in part order: adjacent
 * reasoning parts collapse into one block (the previous single-block
 * behavior), adjacent images share one wrapping row, and adjacent knowledge
 * searches/reads share one step. Text renders as Markdown, other tools as
 * individual steps; step-start and unknown parts render nothing.
 */
function buildContentBlocks(parts: ChatUIMessage["parts"]): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  let reasoningStart = -1;
  let reasoningTexts: string[] = [];
  let reasoningDurationMs: number | undefined;
  const flushReasoning = () => {
    if (reasoningStart < 0) {
      return;
    }
    blocks.push({
      kind: "reasoning",
      key: `reasoning-${reasoningStart}`,
      text: reasoningTexts.join(""),
      order: blocks.filter((block) => block.kind === "reasoning").length,
      durationMs: reasoningDurationMs,
    });
    reasoningStart = -1;
    reasoningTexts = [];
    reasoningDurationMs = undefined;
  };
  parts.forEach((part, index) => {
    if (part.type === "reasoning") {
      if (reasoningStart < 0) {
        reasoningStart = index;
        reasoningDurationMs = durationMsOf(part);
      }
      reasoningTexts.push(part.text);
      return;
    }
    flushReasoning();
    if (part.type === "text") {
      blocks.push({ kind: "text", key: `text-${index}`, text: part.text });
    } else if (part.type === "file") {
      const last = blocks[blocks.length - 1];
      if (last?.kind === "files") {
        last.parts.push(part);
      } else {
        blocks.push({ kind: "files", key: `files-${index}`, parts: [part] });
      }
    } else if (isExtensionPart(part)) {
      blocks.push({ kind: "extension", key: part.toolCallId, part });
    } else if (isKnowledgePart(part)) {
      const last = blocks.at(-1);
      if (last?.kind === "knowledge") {
        last.parts.push(part);
      } else {
        blocks.push({ kind: "knowledge", key: part.toolCallId, parts: [part] });
      }
    } else if (isMemoryPart(part)) {
      // A running tool auto-expands. Learning should first appear as a
      // collapsed receipt, never as a pending or unsuccessful operation.
      if (part.type === "tool-learnMemory") {
        const result = outputOf(part, memoryResultSchema);
        if (result?.status !== "changed" || result.action === "delete") return;
      }
      blocks.push({ kind: "memory", key: part.toolCallId, part });
    } else if (part.type === "tool-searchWeb") {
      blocks.push({
        kind: "tool-searchWeb",
        key: part.toolCallId,
        part,
      });
    } else if (part.type === "tool-fetchPage") {
      blocks.push({
        kind: "tool-fetchPage",
        key: part.toolCallId,
        part,
      });
    }
  });
  flushReasoning();
  return blocks;
}

/**
 * Persisted translation of the message body (PRD 消息翻译): muted card with
 * the target language's native name as the tag and a collapse toggle (R6).
 * Same chevron + grid-rows mechanics as `MessageStep` (no `ui/collapsible`
 * primitive); each language owns its own open state. The Markdown remount key
 * carries the language code — Streamdown's memoization does not track prop
 * changes, so each language gets its own parse (constraint #40). `citations`
 * is forwarded so `[n]` markers inside a translation resolve to the turn's
 * source chips exactly as they do in the body (R7).
 */
const TRANSLATION_TOGGLE_CLASS =
  "flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left hover:bg-accent/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:py-2";
const TRANSLATION_CHEVRON_CLASS = "size-4";
const TRANSLATION_CONTENT_CLASS = "px-3 pb-2.5 md:pb-2";

function TranslationBlock({
  messageId,
  lang,
  text,
  citations,
}: {
  messageId: string;
  lang: string;
  text: string;
  citations?: readonly CitationSource[];
}) {
  const t = useTranslations("Chat.Translation");
  const label = translateLanguageNativeName(lang);
  return (
    <CollapseBlock
      defaultOpen
      className="w-full rounded-lg border border-border bg-muted/50 text-base md:text-sm"
      buttonClassName={TRANSLATION_TOGGLE_CLASS}
      chevronClassName={TRANSLATION_CHEVRON_CLASS}
      ariaLabel={(open) =>
        open
          ? t("collapse", { language: label })
          : t("expand", { language: label })
      }
      label={({ chevron }) => (
        <>
          <span className="shrink-0 text-sm font-medium text-muted-foreground md:text-xs">
            {label}
          </span>
          {chevron}
        </>
      )}
      contentClassName={TRANSLATION_CONTENT_CLASS}
    >
      <Markdown
        key={`translation-${lang}-${messageId}`}
        text={text}
        citations={citations}
      />
    </CollapseBlock>
  );
}

/**
 * In-flight translation placeholder (R5): shimmering "Translating to {lang}"
 * where the finished translation will land. `role="status"` announces it to
 * assistive tech; the same shimmer classes as the body's "Thinking…"
 * indicator keep the two consistent.
 */
function TranslationPendingBlock({
  lang,
}: {
  lang: TranslateTargetLanguageCode;
}) {
  const t = useTranslations("Chat.Translation");
  return (
    <div
      role="status"
      className="w-full rounded-lg border border-border bg-muted/50 px-3 py-2.5 text-base md:py-2 md:text-sm"
    >
      <span className={cn("inline-block font-medium", SHIMMER_TEXT_CLASS)}>
        {t("translating", { language: translateLanguageNativeName(lang) })}
      </span>
    </div>
  );
}

type MessageItemProps = {
  message: ChatUIMessage;
  streaming?: boolean;
  assistantName?: string;
  assistantIcon?: string;
  /** Single-active tap reveal (R9/B7): owned by the parent list, which keeps
   * at most one message revealed. Undefined behaves as not revealed. */
  revealed?: boolean;
  /** The message body was tapped; the parent decides which message reveals.
   * Receives the row's version-group key so the parent callback can stay
   * referentially stable (memoization depends on it). */
  onReveal?: (itemKey: string) => void;
  onRegenerate?: (message: ChatUIMessage) => void;
  onDelete?: (message: ChatUIMessage) => void;
  onDeleteRegenerate?: (message: ChatUIMessage) => void;
  onSelectVersion?: (message: ChatUIMessage, versionId: string) => void;
  /** Translate this message version into the chosen target language. */
  onTranslate?: (
    message: ChatUIMessage,
    targetLang: TranslateTargetLanguageCode,
  ) => void;
  /** Target language of an in-flight translation for this message (R5); an
   * in-progress placeholder renders where the finished block will land. */
  translatingTargetLang?: TranslateTargetLanguageCode | null;
  /** "Edit this image": stage an image file part as a composer reference. */
  onEditImage?: (part: FilePart) => void;
  /** Edit-and-regenerate (user messages): submit the edited parts as a new
   * version of this message's group and regenerate the answer. Gated by the
   * parent (undefined while a turn is in flight or no model is picked), so
   * its presence also unlocks the edit entry. */
  onEditSubmit?: (message: ChatUIMessage, parts: ChatRequestPart[]) => void;
  /** Ref attached to the root article element (used by the list to locate
   * the latest user message for scroll positioning). */
  articleRef?: Ref<HTMLElement>;
  /** Reserved minimum height for the article (the list applies the
   * viewport-minus-sent-message reserve to the streaming reply so the sent
   * message stays pinned to the viewport top while the reply grows inside
   * the reserved area). */
  minHeight?: number;
  /** True for messages inside the persisted compression boundary (PRD R10):
   * their delete / regenerate entries are withheld entirely (hidden, not
   * disabled). Copy, translate, and version switching stay available, and
   * the server returns 409 if the operation is invoked anyway. */
  compressedLocked?: boolean;
  /** Scroll anchor for this row, rendered as `data-message-key`. Handed down
   * the version-group key (`groupId ?? id`) by the list, which already uses it
   * as the React key — the item must not derive it itself. */
  itemKey?: string;
  /** Search-result deep link target (PRD R4): flash a `--primary` tint
   * while the parent's ~2s highlight window is open. */
  highlighted?: boolean;
  /** Jump to the source of this message's quote (user rows). */
  onQuoteJump?: (quote: ChatQuote) => void;
  /** Enter share selection mode from this message. */
  onShare?: (message: ChatUIMessage) => void;
  /** Share selection mode: the row is a selectable item, not an interactive
   * message, so the actions row is not rendered. */
  hideActions?: boolean;
  /** Let the browser skip rendering this row while it is off-screen
   * (`content-visibility: auto`, remembering its last rendered height).
   * Set on the article itself: a wrapper's paint containment would clip the
   * bleed of the `-mx-2 px-2` highlight. Omit for rows the list measures or
   * resizes, and for export renders (nothing may be skipped there). */
  skipOffscreen?: boolean;
};

function MessageItem({
  message,
  streaming = false,
  assistantName,
  assistantIcon,
  revealed = false,
  onReveal,
  onRegenerate,
  onDelete,
  onDeleteRegenerate,
  onSelectVersion,
  onTranslate,
  translatingTargetLang,
  onEditImage,
  onEditSubmit,
  articleRef,
  minHeight,
  compressedLocked = false,
  itemKey,
  highlighted = false,
  onQuoteJump,
  onShare,
  hideActions = false,
  skipOffscreen = false,
}: MessageItemProps) {
  const t = useTranslations("Chat.MessageItem");
  const tAssistant = useTranslations("Assistant");
  // Opening the dropdown moves focus into the portaled menu, dropping
  // hover/focus-within; keep the row visible while the menu is open (B2).
  const [menuOpen, setMenuOpen] = useState(false);
  // Keep the row visible for the whole copy-feedback window so the 2s check
  // icon is seen even when the pointer/focus has left the message (B4).
  const [copyFeedback, setCopyFeedback] = useState(false);
  // In-place message editor (edit-and-regenerate, user rows only).
  const [editing, setEditing] = useState(false);
  const revealedAny = revealed || menuOpen || copyFeedback;
  const isUser = message.role === "user";
  const metadata = message.metadata;
  const outcome = metadata?.outcome;
  const modelId = metadata?.modelId;
  const usage = metadata?.usage;
  const createdAt = metadata?.createdAt;
  const reasoningMs = metadata?.reasoningMs;
  const reasoningDurations = metadata?.reasoningDurations;
  const textParts = message.parts.filter((part) => part.type === "text");
  const fileParts = message.parts.filter(
    (part): part is FilePart => part.type === "file",
  );
  const reasoningParts = message.parts.filter(
    (part) => part.type === "reasoning",
  );
  const quote = message.parts.find((part) => part.type === "data-quote")?.data;
  const hasAnswer = textParts.some((part) => part.text.length > 0);
  const contentBlocks = buildContentBlocks(message.parts);
  // R14: the turn's numbered tool sources, walked in part order; text
  // blocks render `[n]` markers resolving to them as citation chips.
  const citations = collectCitationSources(message.parts);
  // Waiting indicator: while the tail message streams, show the shimmer
  // when nothing has arrived yet OR the last block is a finished tool call
  // (the model is composing the next step). A running tool block shows its
  // own progress instead, and the shimmer hides as soon as new reasoning or
  // text trails the tool result (R8).
  const lastBlock = contentBlocks[contentBlocks.length - 1];
  const showThinkingShimmer =
    streaming &&
    // Parallel calls settle independently; an earlier approval can still be open.
    !contentBlocks.some((block) => block.kind === "extension" && !toolPartFinished(block.part)) &&
    (lastBlock === undefined ||
      lastBlock.kind === "extension" ||
      (lastBlock.kind === "knowledge" && lastBlock.parts.every(toolPartFinished)) ||
      ((lastBlock.kind === "memory" || lastBlock.kind === "tool-searchWeb" || lastBlock.kind === "tool-fetchPage") &&
        toolPartFinished(lastBlock.part)));
  const finishReason = metadata?.finishReason;
  const plainText = textParts.map((part) => part.text).join("");
  const versionIndex = metadata?.versionIndex;
  const versionCount = metadata?.versionCount;
  const versionIds = metadata?.versionIds;
  const version =
    versionIndex !== undefined &&
    versionCount !== undefined &&
    versionIds !== undefined
      ? { versionIndex, versionCount, versionIds }
      : undefined;
  // Per-version persisted translations (PRD 消息翻译 R4), shown below the
  // message body in insertion order.
  const translationEntries = Object.entries(metadata?.translations ?? {});
  const translations = translationEntries.length > 0 || translatingTargetLang ? (
    <div
      className={cn("flex w-full flex-col gap-2", isUser && "max-w-[min(100%,42rem)]")}
    >
      {translationEntries.map(([lang, text]) => (
        <TranslationBlock
          key={lang}
          messageId={message.id}
          lang={lang}
          text={text}
          citations={citations}
        />
      ))}
      {translatingTargetLang ? (
        <TranslationPendingBlock lang={translatingTargetLang} />
      ) : null}
    </div>
  ) : null;

  function handleArticleClick(event: ReactMouseEvent<HTMLElement>) {
    // Buttons and links inside the message (actions, reasoning toggle,
    // streamdown copy buttons, anchors) handle their own clicks.
    if (
      event.target instanceof HTMLElement &&
      event.target.closest("button, a, textarea, input")
    ) {
      return;
    }
    // Don't flicker the rows when the click was a text selection.
    if (window.getSelection()?.isCollapsed === false) {
      return;
    }
    // Single-active semantics (R9): a tap only ever reveals; it never hides.
    onReveal?.(itemKey ?? message.id);
  }

  // Image-only assistant messages have no text to copy or translate.
  const hasGeneratedImages = !isUser && fileParts.length > 0 && !hasAnswer;
  // Edit entry: user rows only, never inside the compressed zone (a
  // regenerate there is rejected server-side), and only while the parent
  // exposes the submit path (no turn in flight, a model is picked).
  const canEdit = isUser && onEditSubmit !== undefined && !compressedLocked;
  const omittedCount = message.parts.filter(
    (part) => part.type === "data-attachment-omitted",
  ).length;
  const actions = hideActions ? null : (
    <MessageActions
      text={plainText}
      messageRole={isUser ? "user" : "assistant"}
      version={version}
      onSelectVersion={
        onSelectVersion
          ? (versionId) => onSelectVersion(message, versionId)
          : undefined
      }
      onEdit={canEdit ? () => setEditing(true) : undefined}
      onShare={
        onShare && isShareable(message) ? () => onShare(message) : undefined
      }
      onRegenerate={
        onRegenerate && !compressedLocked
          ? () => onRegenerate(message)
          : undefined
      }
      onDelete={
        onDelete && !compressedLocked ? () => onDelete(message) : undefined
      }
      onDeleteRegenerate={
        !isUser && onDeleteRegenerate && !compressedLocked
          ? () => onDeleteRegenerate(message)
          : undefined
      }
      onMenuOpenChange={setMenuOpen}
      onCopyFeedbackChange={setCopyFeedback}
      hideCopy={hasGeneratedImages}
      onTranslate={
        !hasGeneratedImages && onTranslate
          ? (lang) => onTranslate(message, lang)
          : undefined
      }
      translatedLangs={translationEntries.map(([lang]) => lang)}
    />
  );

  if (isUser) {
    return (
      <article
        ref={articleRef}
        className={cn(
          "group/message relative flex flex-col items-end gap-1",
          skipOffscreen && SKIP_OFFSCREEN_CLASS,
          HIGHLIGHT_CLASS[highlighted ? "on" : "off"],
        )}
        aria-label={t("you")}
        data-revealed={revealedAny ? "true" : "false"}
        data-message-key={itemKey}
        onClick={handleArticleClick}
      >
        <MessageTimestamp createdAt={createdAt} />
        {editing ? (
          <UserMessageEditor
            message={message}
            // The submit path vanishes while a turn is in flight (the entry
            // hides then); an editor already open keeps its draft and holds
            // the send button instead of dropping the edit silently.
            locked={onEditSubmit === undefined}
            onSubmit={(parts) => {
              setEditing(false);
              onEditSubmit?.(message, parts);
            }}
            onCancel={() => setEditing(false)}
            onQuoteJump={onQuoteJump}
          />
        ) : (
          <>
            {fileParts.length > 0 ? (
              <UserAttachments
                parts={fileParts}
                messageId={hideActions ? undefined : message.id}
                onEdit={onEditImage}
              />
            ) : null}
            {omittedCount > 0 ? (
              <div className="flex max-w-[min(100%,42rem)] flex-wrap justify-end gap-2">
                {Array.from({ length: omittedCount }, (_, index) => (
                  <OmittedAttachmentChip key={index} />
                ))}
              </div>
            ) : null}
            {quote ? (
              <QuoteCard
                text={quote.text}
                onJump={() => onQuoteJump?.(quote)}
                className="w-fit max-w-[min(100%,42rem)]"
              />
            ) : null}
            {hasAnswer ? (
              <div
                // Only body text is quotable (quote-range.ts).
                data-quote-body
                className="chat-text max-w-[min(100%,42rem)] rounded-lg bg-bubble px-3.5 py-2.5 text-foreground md:px-3 md:py-2"
              >
                {textParts.map((part, index) => (
                  <p key={index} className="whitespace-pre-wrap">
                    {part.text}
                  </p>
                ))}
              </div>
            ) : null}
            {translations}
            {actions}
          </>
        )}
      </article>
    );
  }

  return (
    <article
      ref={articleRef}
      style={minHeight !== undefined ? { minHeight } : undefined}
      className={cn(
        "group/message relative flex flex-col items-start gap-1",
        skipOffscreen && SKIP_OFFSCREEN_CLASS,
        HIGHLIGHT_CLASS[highlighted ? "on" : "off"],
      )}
      aria-label={t("assistant")}
      data-revealed={revealedAny ? "true" : "false"}
      data-message-key={itemKey}
      onClick={handleArticleClick}
    >
      <div className="flex items-center gap-2">
        <span className="text-base font-medium md:text-sm">
          {assistantIcon ?? DEFAULT_ASSISTANT_ICON}{" "}
          {assistantName ?? tAssistant("defaultName")}
        </span>
        <MessageTimestamp createdAt={createdAt} />
      </div>
      {contentBlocks.map((block, blockIndex) => {
        if (block.kind === "files") {
          // Generated images ride as regular file parts, rendered in part
          // order with the same cards user attachments get.
          return (
            <div key={block.key} className="flex max-w-full flex-wrap gap-2">
              {block.parts.map((part, index) => (
                <AttachmentCard
                  key={`${part.url}-${index}`}
                  part={part}
                  messageId={hideActions ? undefined : message.id}
                  onEdit={onEditImage}
                />
              ))}
            </div>
          );
        }
        if (block.kind === "reasoning") {
          // Block i shows phase duration i: live from the early-emitted
          // metadata list, reloaded from the persisted part, falling back
          // to the message-level reasoningMs total on the first block for
          // legacy rows (R6).
          const durationMs =
            reasoningDurations?.[block.order] ??
            block.durationMs ??
            (block.order === 0 ? reasoningMs : undefined);
          // A phase ends when a later block exists or the stream finished;
          // only the actively streaming last block stays open as "Thinking".
          const ended = !streaming || blockIndex < contentBlocks.length - 1;
          return (
            <ReasoningBlock
              key={block.key}
              text={block.text}
              streaming={streaming}
              ended={ended}
              reasoningMs={durationMs}
              messageId={message.id}
              blockIndex={blockIndex}
            />
          );
        }
        if (block.kind === "text") {
          return (
            <div key={block.key} data-quote-body className="w-full">
              {/* Reset Streamdown's previous tokens on version switches,
                  not the row's reveal or collapse state. */}
              <Markdown key={message.id} text={block.text} citations={citations} />
            </div>
          );
        }
        if (block.kind === "knowledge") {
          return hideActions ? null : (
            <KnowledgeToolCall
              key={`${message.id}:${block.key}`}
              messageId={message.id}
              parts={block.parts}
              streaming={streaming}
            />
          );
        }
        if (block.kind === "extension") {
          return hideActions ? null : (
            <ExtensionToolCall
              key={`${message.id}:${block.key}`}
              part={block.part}
              streaming={streaming}
            />
          );
        }
        if (block.kind === "memory") {
          return hideActions ? null : (
            <MemoryToolCall
              key={`${message.id}:${block.key}`}
              messageId={message.id}
              part={block.part}
              streaming={streaming}
            />
          );
        }
        if (block.kind === "tool-searchWeb") {
          return (
            <SearchToolCall
              key={block.key}
              part={block.part}
              streaming={streaming}
            />
          );
        }
        return (
          <FetchToolCall
            key={block.key}
            part={block.part}
            streaming={streaming}
          />
        );
      })}
      {showThinkingShimmer ? (
        <div className="chat-step">
          <div className="chat-step-row pl-6.5">
            <BrainIcon aria-hidden="true" />
            <span className={cn("font-medium", SHIMMER_TEXT_CLASS)}>
              {t("thinkingShimmer")}
            </span>
          </div>
        </div>
      ) : null}
      {!streaming && !hasAnswer && finishReason === "length" ? (
        <p className="text-sm text-muted-foreground md:text-xs">{t("tokenLimit")}</p>
      ) : null}
      {!streaming &&
      !hasAnswer &&
      finishReason !== "length" &&
      reasoningParts.length > 0 ? (
        <p className="text-sm text-muted-foreground md:text-xs">
          {t("stoppedBeforeAnswer")}
        </p>
      ) : null}
      {outcome === "stopped" ? (
        <p className="text-sm text-muted-foreground md:text-xs">{t("stopped")}</p>
      ) : null}
      {outcome === "failed" ? (
        metadata?.errorMessage ? (
          <ErrorBlock text={metadata.errorMessage} />
        ) : (
          <p className="text-sm text-destructive md:text-xs" role="alert">
            {t("failedFallback")}
          </p>
        )
      ) : null}
      {modelId || usage?.outputTokens !== undefined ? (
        <div className="flex w-full items-center gap-2 text-[13px] text-muted-foreground md:text-xs">
          {modelId ? <span className="truncate">{modelId}</span> : null}
          {usage ? <MessageUsage usage={usage} /> : null}
        </div>
      ) : null}
      {translations}
      {actions}
    </article>
  );
}

// Memoized so a stream update (throttled to ~20fps in ChatView) re-renders
// only the message that actually changed: the chat store snapshots only the
// mutated message object, so unchanged `message` references plus stable
// callback props let the default shallow compare skip every other row.
// When adding a prop, keep it referentially stable across parent renders
// (primitives, refs, or stable callbacks) — a fresh object or inline closure
// per render silently defeats the memo for the whole list.
export default memo(MessageItem);
