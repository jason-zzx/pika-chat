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
import { copyTextToClipboard } from "@/lib/clipboard";
import type { ChatUIMessage } from "@/lib/schemas/chat";
import { buildShareMessages, sharesToMarkdown } from "@/lib/share/content";
import { shareKeyOf } from "@/lib/share/selection";

import CreateShareLinkDialog from "./CreateShareLinkDialog";
import { downloadFile, exportFilename, inlineImages } from "./export-html";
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
  const [copied, setCopied] = useState<"idle" | "success" | "failed">("idle");
  const [htmlJob, setHtmlJob] = useState<HtmlExportJob | null>(null);
  // Covers the image fetches before the job exists as well as the render.
  const [exporting, setExporting] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const empty = messages.length === 0;

  function markdown() {
    return sharesToMarkdown({
      title,
      assistantName,
      messages: buildShareMessages(messages, { includeAttachments }),
      origin: window.location.origin,
      labels: {
        you: t("you"),
        sources: t("sources"),
        attachmentOmitted: t("attachmentOmitted"),
      },
    });
  }

  async function handleCopy() {
    const ok = await copyTextToClipboard(markdown());
    setCopied(ok ? "success" : "failed");
    window.setTimeout(() => setCopied("idle"), 2_000);
  }

  function handleMarkdown() {
    downloadFile(
      exportFilename(title, "md"),
      markdown(),
      "text/markdown;charset=utf-8",
    );
  }

  function handleHtmlReady(html: string) {
    downloadFile(
      exportFilename(title, "html"),
      html,
      "text/html;charset=utf-8",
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

  return (
    <div
      role="toolbar"
      aria-label={t("barLabel")}
      className="flex shrink-0 flex-col gap-3 border-t border-border bg-background p-3"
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
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            type="button"
            disabled={empty}
            onClick={() => setLinkOpen(true)}
          >
            {t("createLink")}
          </Button>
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
