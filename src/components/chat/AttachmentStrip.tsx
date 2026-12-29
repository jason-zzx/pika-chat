"use client";

import { AlertTriangleIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";

import { apiErrorMessage } from "@/lib/api/error-message";
import type { StagedAttachment } from "@/stores/composer-store";

import AttachmentChip from "./AttachmentChip";

type AttachmentStripProps = {
  attachments: StagedAttachment[];
  onRemove: (id: string) => void;
  onRetry: (id: string) => void;
  disabled?: boolean;
};

/**
 * The staged attachments of the composer and the message editor. Narrow
 * screens keep them on one sideways-scrolling row, so the height never grows
 * with the count; wider ones wrap. Problems (a failed upload, an unreadable,
 * empty or truncated file) are spelled out below the row, never hover-only,
 * with files that share one problem on a single line.
 */
export default function AttachmentStrip({
  attachments,
  onRemove,
  onRetry,
  disabled,
}: AttachmentStripProps) {
  const t = useTranslations("Files");
  const tErrors = useTranslations("Errors");
  const rowRef = useRef<HTMLDivElement>(null);
  const previousCountRef = useRef(attachments.length);

  // New chips are appended, so on the scrolling row they land out of view.
  useEffect(() => {
    if (rowRef.current && attachments.length > previousCountRef.current) {
      rowRef.current.scrollLeft = rowRef.current.scrollWidth;
    }
    previousCountRef.current = attachments.length;
  }, [attachments.length]);

  function problemsOf({ status, error, extraction }: StagedAttachment) {
    if (status === "error") {
      return [apiErrorMessage(error, tErrors, "file.uploadFailed")];
    }
    return [
      ...(extraction?.status === "empty" ? [t("warning.empty")] : []),
      ...(extraction?.status === "failed" ? [t("warning.failed")] : []),
      ...(extraction?.truncated ? [t("warning.truncated")] : []),
    ];
  }

  const filenamesByProblem = new Map<string, string[]>();
  for (const attachment of attachments) {
    for (const problem of problemsOf(attachment)) {
      filenamesByProblem.set(problem, [
        ...(filenamesByProblem.get(problem) ?? []),
        attachment.filename,
      ]);
    }
  }

  return (
    <div className="shrink-0">
      <div
        ref={rowRef}
        className="flex gap-2 overflow-x-auto scroll-smooth px-3 pt-2 pb-1 [scrollbar-width:none] motion-reduce:scroll-auto [&::-webkit-scrollbar]:hidden md:flex-wrap"
      >
        {attachments.map((attachment) => (
          <AttachmentChip
            key={attachment.id}
            attachment={attachment}
            flagged={problemsOf(attachment).length > 0}
            disabled={disabled}
            onRemove={() => onRemove(attachment.id)}
            onRetry={() => onRetry(attachment.id)}
          />
        ))}
      </div>
      {[...filenamesByProblem].map(([problem, filenames]) => (
        <p
          key={problem}
          className="flex items-start gap-1 px-3 pb-1 text-xs text-destructive"
        >
          <AlertTriangleIcon
            aria-hidden="true"
            className="mt-0.5 size-3 shrink-0"
          />
          <span className="max-w-[45%] shrink-0 truncate font-medium">
            {filenames.join(", ")}
          </span>
          <span className="min-w-0">{problem}</span>
        </p>
      ))}
    </div>
  );
}
