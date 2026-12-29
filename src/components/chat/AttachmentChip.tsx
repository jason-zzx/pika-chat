"use client";

import {
  AlertTriangleIcon,
  Loader2Icon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef } from "react";

import { Button } from "@/components/ui/button";
import {
  SharedTooltip,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatBytes } from "@/lib/files/format";
import { cn } from "@/lib/utils";
import type { StagedAttachment } from "@/stores/composer-store";

import AttachmentIcon from "./AttachmentIcon";

type AttachmentChipProps = {
  attachment: StagedAttachment;
  /** Marks the chip as the one a problem line below the row is about
   * (AttachmentStrip renders the text; it does not fit in here). */
  flagged: boolean;
  onRemove: () => void;
  onRetry: () => void;
  disabled?: boolean;
};

/**
 * One staged attachment at a fixed size, so a row of them stays even: a square
 * thumbnail for images, a small name + size card for everything else. A failed
 * upload always takes the card form, which has room for retry next to remove.
 */
export default function AttachmentChip({
  attachment,
  flagged,
  onRemove,
  onRetry,
  disabled = false,
}: AttachmentChipProps) {
  const t = useTranslations("Files");
  const filenameRef = useRef<HTMLSpanElement>(null);
  const failed = attachment.status === "error";
  const uploading = attachment.status === "uploading";
  const isThumbnail = attachment.mediaType.startsWith("image/") && !failed;

  return (
    <div
      className={cn(
        "relative h-14 shrink-0 rounded-lg border",
        isThumbnail ? "w-14" : "flex w-30 flex-col justify-center px-2",
        flagged ? "border-destructive/50" : "border-border bg-background/60",
      )}
    >
      {isThumbnail && uploading ? (
        <span className="flex size-full items-center justify-center text-muted-foreground">
          <Loader2Icon
            aria-hidden="true"
            className="size-5 animate-spin motion-reduce:animate-none"
          />
          <span className="sr-only">{t("uploading")}</span>
        </span>
      ) : null}
      {/* The thumbnail is served by our own authenticated route once the
          upload is ready. A local object URL (useMemo + revoke-on-unmount)
          tears under StrictMode's double-effect — the URL is revoked right
          after mount — so the chip never creates one. */}
      {isThumbnail && !uploading ? (
        <SharedTooltip
          payload={attachment.filename}
          render={
            // eslint-disable-next-line @next/next/no-img-element -- attachment bytes are served by our own authenticated route; next/image would proxy and resize
            <img
              src={attachment.url}
              alt={attachment.filename}
              className="size-full rounded-[inherit] object-cover"
            />
          }
        />
      ) : null}
      {!isThumbnail ? (
        <>
          <div className="flex h-5 items-center gap-1 pr-6 text-xs text-muted-foreground">
            {uploading ? (
              <Loader2Icon
                aria-hidden="true"
                className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
              />
            ) : flagged ? (
              <AlertTriangleIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-destructive"
              />
            ) : (
              <AttachmentIcon
                mediaType={attachment.mediaType}
                filename={attachment.filename}
              />
            )}
            {uploading ? (
              <span className="truncate">{t("uploading")}</span>
            ) : !failed && attachment.sizeBytes !== undefined ? (
              <span className="truncate">
                {formatBytes(attachment.sizeBytes)}
              </span>
            ) : null}
          </div>
          <Tooltip
            onOpenChange={(open, details) => {
              const label = filenameRef.current;
              if (open && label && label.scrollWidth <= label.clientWidth) {
                details.cancel();
              }
            }}
          >
            <TooltipTrigger
              render={
                <span
                  ref={filenameRef}
                  className="truncate text-sm font-medium md:text-xs"
                />
              }
            >
              {attachment.filename}
            </TooltipTrigger>
            <TooltipContent>{attachment.filename}</TooltipContent>
          </Tooltip>
        </>
      ) : null}
      <div
        className={cn(
          "absolute flex",
          isThumbnail ? "top-0 right-0" : "top-1 right-0.5",
        )}
      >
        {failed ? (
          <SharedTooltip
            payload={t("retry")}
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={t("retry")}
                disabled={disabled}
                onClick={onRetry}
              />
            }
          >
            <RotateCcwIcon aria-hidden="true" />
          </SharedTooltip>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className={cn(
            isThumbnail && "hover:bg-transparent dark:hover:bg-transparent",
          )}
          aria-label={t("remove", { filename: attachment.filename })}
          disabled={disabled}
          onClick={onRemove}
        >
          <XIcon
            aria-hidden="true"
            // Over a thumbnail only this small disc is painted; the button
            // around it keeps the full tap size.
            className={cn(
              isThumbnail &&
                "size-4 rounded-full bg-background/85 p-0.5 text-foreground group-hover/button:bg-background",
            )}
          />
        </Button>
      </div>
    </div>
  );
}
