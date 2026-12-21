"use client";

import {
  ArrowUpIcon,
  BookOpenIcon,
  BrainIcon,
  ListCollapseIcon,
  MapIcon,
  Maximize2Icon,
  Minimize2Icon,
  PaperclipIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type SubmitEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { useAvailableModels } from "@/components/provider/use-available-models";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectItem,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SharedTooltip } from "@/components/ui/tooltip";
import { attachmentLimitFor } from "@/lib/files/constants";
import { SUPPORTED_FILE_ACCEPT } from "@/lib/files/media-types";
import {
  imageCapabilityFor,
  isImageGenerationModel,
} from "@/lib/image-capabilities";
import type { ChatQuote } from "@/lib/schemas/chat";
import { cn } from "@/lib/utils";
import {
  useComposerStore,
  type ComposerImageParams,
  type ComposerModelPick,
  type StagedAttachment,
} from "@/stores/composer-store";

import AttachmentChip from "./AttachmentChip";
import AssistantPicker from "./AssistantPicker";
import ComposerPickerContent from "./ComposerPickerContent";
import { stagedAttachmentSlotCount } from "./use-composer-attachments";
import ComposerSelectTrigger from "./ComposerSelectTrigger";
import ImageParamsPicker from "./ImageParamsPicker";
import { findAvailableModel } from "./model-pick";
import ModelPicker from "./ModelPicker";
import QuoteCard from "./QuoteCard";
import type { SkillMenu } from "./SkillPicker";
import SearchModePicker, { type AssistantToolToggle } from "./SearchModePicker";
import { shouldSendOnEnter } from "./enter-to-send";

const AUTO_EFFORT = "__auto";

const MIN_ROWS = 2;

// Shared mobile-friendly hit target and icon size for composer toolbar buttons.
const TOOLBAR_ICON_BUTTON_CLASS = "size-9 md:size-7 [&_svg]:size-5 md:[&_svg]:size-4";

// Image-editing mode restricts the picker to reference images. Hoisted
// (non-copy wire value) so the i18next guard does not read it as text.
const IMAGE_ACCEPT = "image/*";

type ComposerProps = {
  /** Composer-store key of the draft this composer edits. The composer reads
   * and writes it itself so typing re-renders only this subtree. */
  draftKey: string;
  model: ComposerModelPick | null;
  onModelChange: (value: ComposerModelPick | null) => void;
  assistantId?: string;
  memory?: AssistantToolToggle;
  knowledge?: AssistantToolToggle;
  skills?: SkillMenu;
  mcp?: { assistantId: string };
  onAssistantChange?: (assistantId: string) => void;
  showAssistantPicker: boolean;
  inFlight: boolean;
  locked: boolean;
  modelPickerDisabled?: boolean;
  canSend: boolean;
  onSend: () => void;
  onStop: () => void;
  reasoningEffort: string | null;
  onReasoningEffortChange: (value: string | null) => void;
  /** Opens the chat map overview listing every message; omitted on empty
   * drafts where there is nothing to jump to. */
  onOpenChatMap?: () => void;
  /** Manual history compression (PRD R2). Omitted on empty drafts; disabled
   * while a turn is streaming, compressing, or no model is picked. */
  onCompress?: () => void;
  compressDisabled?: boolean;
  /** Attachments staged for the active draft (upload-on-selection). */
  attachments?: StagedAttachment[];
  onAddFiles?: (files: File[]) => void;
  onRemoveAttachment?: (id: string) => void;
  onRetryAttachment?: (id: string) => void;
  /** Image-generation params for the active draft (image models only). */
  imageParams?: ComposerImageParams;
  onImageParamsChange?: (next: ComposerImageParams) => void;
  /** Bumped by the parent to focus the textarea (e.g. "edit this image"). */
  focusSignal?: number;
  /** The draft's quote (at most one); it never makes the draft sendable. */
  quote?: ChatQuote | null;
  onRemoveQuote?: () => void;
  onQuoteJump?: (quote: ChatQuote) => void;
};

export default function Composer({
  draftKey,
  model,
  onModelChange,
  assistantId,
  memory,
  knowledge,
  skills,
  mcp,
  onAssistantChange,
  showAssistantPicker,
  inFlight,
  locked,
  modelPickerDisabled = false,
  canSend,
  onSend,
  onStop,
  reasoningEffort,
  onReasoningEffortChange,
  onOpenChatMap,
  onCompress,
  compressDisabled = false,
  attachments = [],
  onAddFiles,
  onRemoveAttachment,
  onRetryAttachment,
  imageParams = {},
  onImageParamsChange,
  focusSignal,
  quote,
  onRemoveQuote,
  onQuoteJump,
}: ComposerProps) {
  const draft = useComposerStore((state) => state.drafts[draftKey] ?? "");
  const setDraft = useComposerStore((state) => state.setDraft);
  const t = useTranslations("Chat.Composer");
  const tCompression = useTranslations("Chat.Compression");
  const tFiles = useTranslations("Files");
  const tErrors = useTranslations("Errors");
  const tSkills = useTranslations("Chat.Skills");
  const models = useAvailableModels();
  const selected = findAvailableModel(models.data, model);
  // Image mode: the picked model generates images instead of chatting —
  // web search and reasoning effort do not apply (design §4). Attachments
  // stay available when the model accepts reference images (imageInput).
  const imageMode = selected ? isImageGenerationModel(selected.outputModalities) : false;
  const imageInputMax = selected && imageMode
    ?(imageCapabilityFor(selected.modelId).imageInput?.max ?? 0)
    : 0;
  const attachmentsEnabled = !imageMode || imageInputMax > 0;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflowsCollapsed, setOverflowsCollapsed] = useState(false);
  const showExpandToggle = expanded || overflowsCollapsed;

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) {
      return;
    }
    setOverflowsCollapsed(el.scrollHeight > el.clientHeight + 1);
  }, [draft, expanded]);

  useEffect(() => {
    if (focusSignal !== undefined && focusSignal > 0) {
      textareaRef.current?.focus();
    }
  }, [focusSignal]);

  function collapseAndSend() {
    setExpanded(false);
    onSend();
  }

  function handleDraftChange(value: string) {
    if (value.length === 0) {
      setExpanded(false);
    }
    setDraft(draftKey, value);
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight) {
      onStop();
      return;
    }
    if (canSend) {
      collapseAndSend();
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (shouldSendOnEnter(event)) {
      event.preventDefault();
      if (canSend && !inFlight) {
        collapseAndSend();
      }
    }
  }

  function addFiles(files: FileList | null) {
    if (locked || !files || files.length === 0 || !onAddFiles) {
      return;
    }
    onAddFiles(Array.from(files));
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = event.clipboardData?.files;
    if (attachmentsEnabled && files && files.length > 0 && onAddFiles) {
      event.preventDefault();
      addFiles(files);
    }
  }

  const attachmentLimit = attachmentLimitFor(imageMode ? imageInputMax : 0);
  const attachmentSlots = stagedAttachmentSlotCount(attachments);

  return (
    <form
      className={cn(
        "flex min-h-0 w-full shrink-0 flex-col p-3",
        expanded && "max-h-[max(50%,18rem)]",
      )}
      onSubmit={handleSubmit}
    >
      <div className="mx-auto flex min-h-0 w-full max-w-[52.5rem] flex-1 flex-col">
        <div className="relative flex min-h-0 flex-1 flex-col rounded-2xl border border-border bg-muted/40 transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/20">
          {attachments.length > 0 && attachmentsEnabled ? (
            <div className="flex flex-wrap gap-2 px-3 pt-2">
              {attachments.map((attachment) => (
                <AttachmentChip
                  key={attachment.id}
                  attachment={attachment}
                  disabled={locked}
                  onRemove={() => onRemoveAttachment?.(attachment.id)}
                  onRetry={() => onRetryAttachment?.(attachment.id)}
                />
              ))}
              {/* Restored or model-switched chips can exceed the cap, which
                  holds the send; say why. */}
              {attachmentSlots > attachmentLimit ? (
                <p role="alert" className="w-full text-xs text-destructive">
                  {tErrors("file.tooMany", { max: attachmentLimit })}
                </p>
              ) : null}
            </div>
          ) : null}
          {skills?.selected && (
            <div className="mx-3 mt-2 flex max-w-[calc(100%-1.5rem)] items-center gap-1.5 self-start rounded-lg border border-border bg-background/60 py-1 pr-1 pl-2.5 text-sm md:text-xs">
              <BookOpenIcon aria-hidden="true" className="size-3.5 shrink-0 text-icon" />
              <span className="truncate font-medium">{tSkills("selected", { name: skills.selected.name })}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                disabled={locked}
                aria-label={tSkills("cancel", { name: skills.selected.name })}
                onClick={() => skills.onSelect()}
              >
                <XIcon aria-hidden="true" />
              </Button>
            </div>
          )}
          {quote ? (
            <QuoteCard
              text={quote.text}
              onJump={() => onQuoteJump?.(quote)}
              onRemove={onRemoveQuote}
              disabled={locked}
              className="mx-3 mt-2"
            />
          ) : null}
          <div className="relative flex min-h-0 flex-1 flex-col">
            <Textarea
              ref={textareaRef}
              aria-label={t("messageLabel")}
              placeholder={t("messageLabel")}
              value={draft}
              onChange={(event) => handleDraftChange(event.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              disabled={locked}
              rows={MIN_ROWS}
              className={cn(
                "chat-text thin-scrollbar min-h-[3rem] flex-1 resize-none overflow-y-auto border-0 pl-3 shadow-none focus-visible:ring-0 dark:bg-transparent",
                "disabled:bg-transparent dark:disabled:bg-transparent",
                showExpandToggle ? "pr-12 md:pr-10" : "pr-3",
                expanded ? "min-h-[18rem] max-h-full" : "max-h-[9rem]",
              )}
            />
            {showExpandToggle ? (
              <SharedTooltip
                payload={expanded ? t("collapse") : t("expand")}
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className={cn(
                      TOOLBAR_ICON_BUTTON_CLASS,
                      "absolute top-1.5 right-2 z-10",
                    )}
                    aria-label={expanded ? t("collapse") : t("expand")}
                    onClick={() => setExpanded((current) => !current)}
                  />
                }
              >
                {expanded ? (
                  <Minimize2Icon aria-hidden="true" />
                ) : (
                  <Maximize2Icon aria-hidden="true" />
                )}
              </SharedTooltip>
            ) : null}
          </div>
          <div className="relative flex items-end justify-between gap-1.5 p-1.5 md:gap-2">
            <button
              type="button"
              tabIndex={-1}
              aria-hidden="true"
              disabled={locked}
              className="absolute inset-0 cursor-text rounded-b-2xl focus:outline-none disabled:cursor-default"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => textareaRef.current?.focus()}
            />
            <div className="pointer-events-none relative -m-1 flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:gap-2 [&>*]:pointer-events-auto">
              {showAssistantPicker && onAssistantChange ? (
                <AssistantPicker
                  value={assistantId}
                  onChange={onAssistantChange}
                  disabled={locked}
                />
              ) : null}
              <ModelPicker
                value={model}
                onChange={onModelChange}
                disabled={locked || modelPickerDisabled}
                iconOnly
              />
              {onAddFiles && attachmentsEnabled ? (
                <>
                  <SharedTooltip
                    payload={tFiles("attach")}
                    render={
                      <Button
                        // Composer root is a <form>: without an explicit type
                        // this would submit the draft.
                        type="button"
                        variant="outline"
                        size="icon-sm"
                        // bg-transparent matches the Select-based pickers on the
                        // muted composer container (outline variant defaults to
                        // bg-background).
                        className={cn(TOOLBAR_ICON_BUTTON_CLASS, "bg-transparent")}
                        aria-label={tFiles("attach")}
                        disabled={locked || attachmentSlots >= attachmentLimit}
                        onClick={() => fileInputRef.current?.click()}
                      />
                    }
                  >
                    <PaperclipIcon aria-hidden="true" className="text-icon" />
                  </SharedTooltip>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept={imageMode ? IMAGE_ACCEPT : SUPPORTED_FILE_ACCEPT}
                    className="hidden"
                    onChange={(event) => {
                      addFiles(event.target.files);
                      // Allow re-selecting the same file after removing it.
                      event.target.value = "";
                    }}
                  />
                </>
              ) : null}
              {imageMode ? null : <SearchModePicker disabled={locked} memory={memory} knowledge={knowledge} skills={skills} mcp={mcp} />}
              {!imageMode && selected?.reasoning ? (
                <ReasoningEffortSelect
                  options={selected.reasoningOptions}
                  value={reasoningEffort}
                  onChange={onReasoningEffortChange}
                  disabled={locked}
                />
              ) : null}
            </div>
            <div className="pointer-events-none relative flex shrink-0 items-center gap-1 [&>*]:pointer-events-auto">
              {imageMode && selected && onImageParamsChange ? (
                <ImageParamsPicker
                  capability={imageCapabilityFor(selected.modelId)}
                  value={imageParams}
                  onChange={onImageParamsChange}
                  disabled={locked}
                />
              ) : null}
              {onCompress ? (
                <SharedTooltip
                  payload={tCompression("compress")}
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className={TOOLBAR_ICON_BUTTON_CLASS}
                      aria-label={tCompression("compress")}
                      disabled={compressDisabled}
                      onClick={onCompress}
                    />
                  }
                >
                  <ListCollapseIcon aria-hidden="true" className="text-icon" />
                </SharedTooltip>
              ) : null}
              {onOpenChatMap ? (
                <SharedTooltip
                  payload={t("chatMap")}
                  render={
                    <Button
                      // Composer root is a <form>: without an explicit type this
                      // would submit the draft.
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className={TOOLBAR_ICON_BUTTON_CLASS}
                      aria-label={t("chatMap")}
                      onClick={onOpenChatMap}
                    />
                  }
                >
                  <MapIcon aria-hidden="true" className="text-icon" />
                </SharedTooltip>
              ) : null}
              {inFlight ? (
                <SharedTooltip
                  payload={t("stop")}
                  render={
                    <Button
                      type="button"
                      size="icon-sm"
                      className={cn(TOOLBAR_ICON_BUTTON_CLASS, "ml-1 rounded-full")}
                      aria-label={t("stop")}
                      onClick={onStop}
                    />
                  }
                >
                  <SquareIcon aria-hidden="true" />
                </SharedTooltip>
              ) : (
                <SharedTooltip
                  payload={t("send")}
                  render={
                    <Button
                      type="submit"
                      size="icon-sm"
                      className={cn(TOOLBAR_ICON_BUTTON_CLASS, "ml-1 rounded-full")}
                      aria-label={t("send")}
                      disabled={!canSend}
                    />
                  }
                >
                  <ArrowUpIcon aria-hidden="true" />
                </SharedTooltip>
              )}
            </div>
          </div>
        </div>
      </div>
    </form>
  );
}

function ReasoningEffortSelect({
  options,
  value,
  onChange,
  disabled,
}: {
  options: string[];
  value: string | null;
  onChange: (value: string | null) => void;
  disabled: boolean;
}) {
  const t = useTranslations("Chat.Composer");
  return (
    <Select
      // Non-modal: an outside tap closes this popup and activates the tapped
      // picker in one gesture; modal selects swallow the first press.
      modal={false}
      value={value ?? AUTO_EFFORT}
      onValueChange={(next) => {
        if (typeof next !== "string") {
          return;
        }
        onChange(next === AUTO_EFFORT ? null : next);
      }}
      disabled={disabled}
    >
      <ComposerSelectTrigger
        label={t("reasoningEffort")}
        tooltip={value ?? t("auto")}
        active={value !== null && value !== "none"}
      >
        <BrainIcon aria-hidden="true" />
      </ComposerSelectTrigger>
      <ComposerPickerContent variant="select">
        <SelectItem value={AUTO_EFFORT}>{t("auto")}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option} value={option}>
            {option}
          </SelectItem>
        ))}
      </ComposerPickerContent>
    </Select>
  );
}
