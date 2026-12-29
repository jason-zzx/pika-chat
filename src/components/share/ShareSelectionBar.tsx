"use client";

import { ChevronDownIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { useInstanceMode } from "@/hooks/use-instance-mode";
import { copyTextToClipboard } from "@/lib/clipboard";
import type { ChatUIMessage } from "@/lib/schemas/chat";
import {
  absoluteFileHref,
  buildShareMessages,
  shareKeyOf,
  sharesToMarkdown,
} from "@/lib/share/content";
import { canShareFile, saveBlob } from "@/lib/share/delivery";

import CreateShareLinkDialog from "./CreateShareLinkDialog";
import { exportFilename, inlineImages } from "./export-html";
import { buildShareZip } from "./export-zip";
import ExportResultDialog from "./ExportResultDialog";
import ImageCardHost from "./ImageCardHost";
import HtmlExportHost, { type HtmlExportJob } from "./HtmlExportHost";

type ShareSelectionBarProps = {
  /** The effective selection, resolved to current selected versions in topic
   * order. */
  messages: ChatUIMessage[];
  topicId: string;
  title: string;
  assistantName: string;
  assistantIcon: string;
  includeAttachments: boolean;
  onIncludeAttachmentsChange: (value: boolean) => void;
  onCancel: () => void;
};

/** Replaces the composer while sharing: count, attachments switch, copy,
 * export, create link, cancel. */
export default function ShareSelectionBar({
  messages,
  topicId,
  title,
  assistantName,
  assistantIcon,
  includeAttachments,
  onIncludeAttachmentsChange,
  onCancel,
}: ShareSelectionBarProps) {
  const t = useTranslations("Chat.Share");
  const { local } = useInstanceMode();
  const [copied, setCopied] = useState<"idle" | "success" | "failed">("idle");
  const [htmlJob, setHtmlJob] = useState<HtmlExportJob | null>(null);
  // Covers the image fetches before the job exists as well as the render.
  const [exporting, setExporting] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [cardJob, setCardJob] = useState<HtmlExportJob | null>(null);
  const [card, setCard] = useState<{ file: File; url: string } | null>(null);
  const empty = messages.length === 0;

  const labels = {
    you: t("you"),
    sources: t("sources"),
    attachmentOmitted: t("attachmentOmitted"),
  };

  function markdown() {
    return sharesToMarkdown({
      title,
      assistantName,
      messages: buildShareMessages(messages, { includeAttachments }),
      fileHref: absoluteFileHref(window.location.origin),
      labels,
    });
  }

  async function handleCopy() {
    const ok = await copyTextToClipboard(markdown());
    setCopied(ok ? "success" : "failed");
    window.setTimeout(() => setCopied("idle"), 2_000);
  }

  function handleMarkdown() {
    void saveBlob(
      exportFilename(title, "md"),
      new Blob([markdown()], { type: "text/markdown;charset=utf-8" }),
    );
  }

  function handleHtmlReady(html: string) {
    void saveBlob(
      exportFilename(title, "html"),
      new Blob([html], { type: "text/html;charset=utf-8" }),
    );
    setHtmlJob(null);
    setExporting(false);
  }

  function handleExportError() {
    setHtmlJob(null);
    setExporting(false);
    toast.add({ type: "error", title: t("exportFailed") });
  }

  async function handleHtml() {
    setExporting(true);
    try {
      setHtmlJob({
        title,
        assistantName,
        assistantIcon,
        messages: await inlineImages(
          buildShareMessages(messages, { includeAttachments }),
        ),
      });
    } catch {
      handleExportError();
    }
  }

  function handleCardBlob(blob: Blob) {
    const file = new File([blob], exportFilename(title, "png"), {
      type: "image/png",
    });
    setCard({ file, url: URL.createObjectURL(file) });
    setCardJob(null);
    setExporting(false);
  }

  function handleCardTooLong() {
    setCardJob(null);
    setExporting(false);
    toast.add({ type: "error", title: t("imageTooLong") });
  }

  function handleCardError() {
    setCardJob(null);
    handleExportError();
  }

  async function handleImage() {
    setExporting(true);
    try {
      setCardJob({
        title,
        assistantName,
        assistantIcon,
        messages: await inlineImages(
          buildShareMessages(messages, { includeAttachments }),
        ),
      });
    } catch {
      handleExportError();
    }
  }

  async function handleZip() {
    setExporting(true);
    try {
      const blob = await buildShareZip({
        title,
        assistantName,
        messages,
        includeAttachments,
        labels,
      });
      const file = new File([blob], exportFilename(title, "zip"), {
        type: "application/zip",
      });
      if (canShareFile(file)) {
        setZipFile(file);
      } else {
        await saveBlob(file.name, file);
      }
    } catch {
      toast.add({ type: "error", title: t("exportFailed") });
    } finally {
      setExporting(false);
    }
  }

  return (
    <div
      role="toolbar"
      tabIndex={-1}
      data-slot="share-selection-bar"
      data-pika-overlay="open"
      aria-label={t("barLabel")}
      className="flex shrink-0 flex-col gap-3 border-t border-border bg-background p-3"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <div className="mx-auto flex w-full max-w-[52.5rem] flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex items-center gap-4">
          <span className="text-base font-medium md:text-sm">
            {t("selectedCount", { count: messages.length })}
          </span>
          <Label className="gap-2 text-base md:text-sm">
            <Switch
              checked={includeAttachments}
              onCheckedChange={onIncludeAttachmentsChange}
            />
            {t("includeAttachments")}
          </Label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={empty}
            onClick={() => void handleCopy()}
          >
            {copied === "success"
              ? t("copied")
              : copied === "failed"
                ? t("copyFailed")
                : t("copy")}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  disabled={empty || exporting}
                />
              }
            >
              {exporting ? t("exporting") : t("export")}
              <ChevronDownIcon aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="top" className="w-auto">
              <DropdownMenuItem
                className="whitespace-nowrap"
                onClick={handleMarkdown}
              >
                {t("exportMarkdown")}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="whitespace-nowrap"
                onClick={() => void handleHtml()}
              >
                {t("exportHtml")}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="whitespace-nowrap"
                onClick={() => void handleZip()}
              >
                {t("exportZip")}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="whitespace-nowrap"
                onClick={() => void handleImage()}
              >
                {t("exportImage")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {local ? null : (
            <Button
              type="button"
              disabled={empty}
              onClick={() => setLinkOpen(true)}
            >
              {t("createLink")}
            </Button>
          )}
          <Button type="button" variant="ghost" onClick={onCancel}>
            {t("cancel")}
          </Button>
        </div>
      </div>
      <CreateShareLinkDialog
        open={linkOpen}
        onOpenChange={setLinkOpen}
        topicId={topicId}
        groupIds={messages.map((message) => shareKeyOf(message))}
        includeAttachments={includeAttachments}
      />
      {zipFile ? (
        <ExportResultDialog file={zipFile} onClose={() => setZipFile(null)} />
      ) : null}
      {card ? (
        <ExportResultDialog
          file={card.file}
          previewUrl={card.url}
          onClose={() => {
            URL.revokeObjectURL(card.url);
            setCard(null);
          }}
        />
      ) : null}
      {cardJob ? (
        <ImageCardHost
          job={cardJob}
          onBlob={handleCardBlob}
          onTooLong={handleCardTooLong}
          onError={handleCardError}
        />
      ) : null}
      {htmlJob ? (
        <HtmlExportHost
          job={htmlJob}
          onHtml={handleHtmlReady}
          onError={handleExportError}
        />
      ) : null}
    </div>
  );
}
