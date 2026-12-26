"use client";

import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  LanguagesIcon,
  MoreHorizontalIcon,
  PencilIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { use, useEffect, useRef, useState } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SharedTooltip } from "@/components/ui/tooltip";
import { usePikaNative } from "@/hooks/use-pika-native";
import { copyTextToClipboard } from "@/lib/clipboard";
import type { ChatMetadata } from "@/lib/schemas/chat";
import {
  TRANSLATE_TARGET_LANGUAGES,
  type TranslateTargetLanguageCode,
} from "@/lib/translate/languages";

import { MessageAvailabilityContext } from "./message-availability";

const COPY_RESET_MS = 2_000;

type CopyState = "idle" | "success" | "failed";

/**
 * Derived from ChatMetadata so the component contract can never drift from
 * the schema. `versionIndex` is the 1-based position of the shown version
 * within its group; `versionIds` lists all version ids in the group, oldest
 * first.
 */
export type MessageVersionInfo = Required<
  Pick<ChatMetadata, "versionIndex" | "versionCount" | "versionIds">
>;

type MessageActionsProps = {
  text: string;
  messageRole: "user" | "assistant";
  version?: MessageVersionInfo;
  onSelectVersion?: (versionId: string) => void;
  onRegenerate?: () => void;
  /** User-only: enter the in-place message editor (edit-and-regenerate).
   * Rendered right of the version switcher (leftmost when no switcher shows)
   * and as the top menu item. */
  onEdit?: () => void;
  onDelete?: () => void;
  /** Enter share selection mode with this message preselected. */
  onShare?: () => void;
  /** Assistant-only menu item: delete the shown version, then regenerate. */
  onDeleteRegenerate?: () => void;
  /** Menu open state, lifted so the parent can keep the actions row visible
   * while the portaled menu has focus (B2). */
  onMenuOpenChange?: (open: boolean) => void;
  /** Translate the message into the chosen target language (user and
   * assistant messages alike). Undefined hides the translate entry. */
  onTranslate?: (targetLang: TranslateTargetLanguageCode) => void;
  /** Languages this message version is already translated into (cached
   * server-side); those menu items show a check mark. */
  translatedLangs?: readonly string[];
  /** Hide both copy entries (icon button and more-menu item) — used for
   * generated-image messages whose text is not worth copying. */
  hideCopy?: boolean;
  /** True while the transient copy feedback (check icon) is showing, so the
   * parent can keep the row visible for the whole feedback window (B4). */
  onCopyFeedbackChange?: (active: boolean) => void;
};

const ACTION_BUTTON_CLASS =
  "rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 md:p-1";
const ACTION_ICON_CLASS = "size-4 md:size-3.5";

export default function MessageActions({
  text,
  messageRole,
  version,
  onSelectVersion,
  onRegenerate,
  onEdit,
  onDelete,
  onShare: onShareProp,
  onDeleteRegenerate,
  onMenuOpenChange,
  onTranslate: onTranslateProp,
  translatedLangs,
  hideCopy = false,
  onCopyFeedbackChange,
}: MessageActionsProps) {
  const t = useTranslations("Chat.Actions");
  const native = usePikaNative();
  const availability = use(MessageAvailabilityContext);
  const onShare = availability.canShare ? onShareProp : undefined;
  const onTranslate = availability.canTranslate ? onTranslateProp : undefined;
  const [copyState, setCopyState] = useState<CopyState>("idle");
  const resetTimeoutRef = useRef<number | null>(null);

  const copyFeedbackActive = copyState !== "idle";
  useEffect(() => {
    onCopyFeedbackChange?.(copyFeedbackActive);
  }, [copyFeedbackActive, onCopyFeedbackChange]);

  async function handleCopy() {
    // B9: navigator.clipboard is unavailable on insecure contexts (http over
    // LAN); copyTextToClipboard falls back to execCommand there.
    const copied = await copyTextToClipboard(text);
    setCopyState(copied ? "success" : "failed");
    if (resetTimeoutRef.current !== null) {
      window.clearTimeout(resetTimeoutRef.current);
    }
    resetTimeoutRef.current = window.setTimeout(() => {
      resetTimeoutRef.current = null;
      setCopyState("idle");
    }, COPY_RESET_MS);
  }

  const showVersionSwitcher =
    version !== undefined &&
    version.versionCount > 1 &&
    onSelectVersion !== undefined;
  // Edit is a user-message operation (the server rejects assistant targets);
  // the prop is only ever passed for user rows, but the role gate keeps the
  // component contract honest on its own.
  const showEdit =
    messageRole === "user" && onEdit !== undefined && availability.canEdit;
  const hasPrevious = version !== undefined && version.versionIndex > 1;
  const hasNext =
    version !== undefined && version.versionIndex < version.versionCount;
  const copyTitle =
    copyState === "idle"
      ? t("copyMessage")
      : copyState === "success"
        ? t("copied")
        : t("copyFailed");

  async function openNativeTranslateSheet() {
    const mobile = native?.mobile;
    if (!mobile || !onTranslate) return;
    onMenuOpenChange?.(true);
    try {
      const result = await mobile.openListSheet({
        kind: "select",
        title: t("translate"),
        selectedValue: null,
        items: TRANSLATE_TARGET_LANGUAGES.map((language) => ({
          value: language.code,
          label: language.nativeName,
          checked: Boolean(translatedLangs?.includes(language.code)),
        })),
      });
      if (!result?.value) return;
      const matched = TRANSLATE_TARGET_LANGUAGES.find(
        (language) => language.code === result.value,
      );
      if (matched) {
        onTranslate(matched.code);
      }
    } finally {
      onMenuOpenChange?.(false);
    }
  }

  return (
    <div className="flex h-8 shrink-0 select-none items-center gap-1 md:h-6">
      {/* The version switcher is part of the same reveal group as the other
          actions (R9): hidden until hover/focus/tap, not always visible. */}
      <div className="flex items-center gap-0.5 opacity-0 transition-opacity duration-150 motion-reduce:transition-none group-hover/message:opacity-100 group-focus-within/message:opacity-100 group-data-[revealed=true]/message:opacity-100">
        {showVersionSwitcher && version ? (
          <div
            className="flex items-center gap-0.5"
            role="group"
            aria-label={t("versionOf", {
              index: version.versionIndex,
              count: version.versionCount,
            })}
          >
            <SharedTooltip
              payload={t("previousVersion")}
              render={
                <button
                  type="button"
                  aria-label={t("previousVersion")}
                  disabled={!hasPrevious}
                  onClick={() => {
                    const target = version.versionIds[version.versionIndex - 2];
                    if (target !== undefined) {
                      onSelectVersion(target);
                    }
                  }}
                  className={ACTION_BUTTON_CLASS}
                />
              }
            >
              <ChevronLeftIcon aria-hidden="true" className={ACTION_ICON_CLASS} />
            </SharedTooltip>
            <span
              className="min-w-7 text-center text-sm text-muted-foreground tabular-nums md:text-xs"
              aria-hidden="true"
            >
              {version.versionIndex}/{version.versionCount}
            </span>
            <SharedTooltip
              payload={t("nextVersion")}
              render={
                <button
                  type="button"
                  aria-label={t("nextVersion")}
                  disabled={!hasNext}
                  onClick={() => {
                    const target = version.versionIds[version.versionIndex];
                    if (target !== undefined) {
                      onSelectVersion(target);
                    }
                  }}
                  className={ACTION_BUTTON_CLASS}
                />
              }
            >
              <ChevronRightIcon aria-hidden="true" className={ACTION_ICON_CLASS} />
            </SharedTooltip>
          </div>
        ) : null}
        {/* The pencil sits right of the version switcher (R1); without a
            switcher it is naturally the leftmost action. */}
        {showEdit ? (
          <SharedTooltip
            payload={t("editMessage")}
            render={
              <button
                type="button"
                aria-label={t("editMessage")}
                onClick={onEdit}
                className={ACTION_BUTTON_CLASS}
              />
            }
          >
            <PencilIcon aria-hidden="true" className={ACTION_ICON_CLASS} />
          </SharedTooltip>
        ) : null}
        {onRegenerate ? (
          <SharedTooltip
            payload={t("regenerateResponse")}
            render={
              <button
                type="button"
                aria-label={t("regenerateResponse")}
                onClick={onRegenerate}
                className={ACTION_BUTTON_CLASS}
              />
            }
          >
            <RefreshCwIcon aria-hidden="true" className={ACTION_ICON_CLASS} />
          </SharedTooltip>
        ) : null}
        {hideCopy ? null : (
          <SharedTooltip
            payload={copyTitle}
            render={
              <button
                type="button"
                aria-label={t("copyMessage")}
                onClick={() => {
                  void handleCopy();
                }}
                className={ACTION_BUTTON_CLASS}
              />
            }
          >
            {copyState === "success" ? (
              <CheckIcon aria-hidden="true" className={ACTION_ICON_CLASS} />
            ) : (
              <CopyIcon aria-hidden="true" className={ACTION_ICON_CLASS} />
            )}
          </SharedTooltip>
        )}
        {onTranslate ? (
          native?.mobile ? (
            <SharedTooltip
              payload={t("translate")}
              render={
                <button
                  type="button"
                  aria-label={t("translate")}
                  onClick={() => {
                    void openNativeTranslateSheet();
                  }}
                  className={ACTION_BUTTON_CLASS}
                />
              }
            >
              <LanguagesIcon aria-hidden="true" className={ACTION_ICON_CLASS} />
            </SharedTooltip>
          ) : (
            <DropdownMenu onOpenChange={onMenuOpenChange}>
              <SharedTooltip
                payload={t("translate")}
                render={
                  <DropdownMenuTrigger
                    render={
                      <button
                        type="button"
                        aria-label={t("translate")}
                        className={ACTION_BUTTON_CLASS}
                      />
                    }
                  />
                }
              >
                <LanguagesIcon aria-hidden="true" className={ACTION_ICON_CLASS} />
              </SharedTooltip>
              <DropdownMenuContent align="start" side="top" className="w-auto">
                {TRANSLATE_TARGET_LANGUAGES.map((language) => {
                  const translated = translatedLangs?.includes(language.code);
                  return (
                    <DropdownMenuItem
                      key={language.code}
                      className="whitespace-nowrap"
                      onClick={() => onTranslate(language.code)}
                    >
                      {/* Fixed-width slot keeps the labels aligned whether or
                          not the language is already translated. */}
                      <CheckIcon
                        aria-hidden="true"
                        className={
                          translated
                            ? "size-4 text-muted-foreground md:size-3.5"
                            : "invisible size-4 md:size-3.5"
                        }
                      />
                      {language.nativeName}
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          )
        ) : null}
        <DropdownMenu onOpenChange={onMenuOpenChange}>
          <SharedTooltip
            payload={t("more")}
            render={
              <DropdownMenuTrigger
                render={
                  <button
                    type="button"
                    aria-label={t("more")}
                    className={ACTION_BUTTON_CLASS}
                  />
                }
              />
            }
          >
            <MoreHorizontalIcon aria-hidden="true" className={ACTION_ICON_CLASS} />
          </SharedTooltip>
          <DropdownMenuContent align="start" side="top" className="w-auto">
            {showEdit ? (
              <DropdownMenuItem
                className="whitespace-nowrap"
                onClick={onEdit}
              >
                {t("edit")}
              </DropdownMenuItem>
            ) : null}
            {hideCopy ? null : (
              <DropdownMenuItem
                className="whitespace-nowrap"
                onClick={() => {
                  void handleCopy();
                }}
              >
                {t("copy")}
              </DropdownMenuItem>
            )}
            {onRegenerate ? (
              <DropdownMenuItem
                className="whitespace-nowrap"
                onClick={onRegenerate}
              >
                {t("regenerate")}
              </DropdownMenuItem>
            ) : null}
            {messageRole === "assistant" && onDeleteRegenerate ? (
              <DropdownMenuItem
                className="whitespace-nowrap"
                onClick={onDeleteRegenerate}
              >
                {t("deleteAndRegenerate")}
              </DropdownMenuItem>
            ) : null}
            {onShare ? (
              <DropdownMenuItem
                className="whitespace-nowrap"
                onClick={onShare}
              >
                {t("share")}
              </DropdownMenuItem>
            ) : null}
            {onDelete ? (
              <DropdownMenuItem
                variant="destructive"
                className="whitespace-nowrap"
                onClick={onDelete}
              >
                {t("delete")}
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="sr-only" aria-live="polite">
          {copyState === "success"
            ? t("copied")
            : copyState === "failed"
              ? t("copyFailed")
              : ""}
        </span>
      </div>
    </div>
  );
}
