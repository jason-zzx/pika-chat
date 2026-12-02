"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { canShareFile, saveBlob, shareFile } from "@/lib/share/delivery";

/** Shown after generation so `navigator.share` runs from a fresh click. With
 * `previewUrl` it is the image card (preview + copy); without, the ZIP. */
export default function ExportResultDialog({
  file,
  previewUrl,
  onClose,
}: {
  file: File;
  previewUrl?: string;
  onClose: () => void;
}) {
  const t = useTranslations("Chat.Share");
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ [file.type]: file }),
      ]);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1_500);
    } catch {
      toast.add({ type: "error", title: t("exportFailed") });
    }
  }

  async function handleShare() {
    try {
      await shareFile(file);
    } catch {
      toast.add({ type: "error", title: t("exportFailed") });
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t(previewUrl ? "Result.imageTitle" : "Result.zipTitle")}
          </DialogTitle>
          <DialogDescription>
            {t(previewUrl ? "Result.imageDescription" : "Result.zipDescription")}
          </DialogDescription>
        </DialogHeader>
        {previewUrl ? (
          <div className="max-h-[60vh] overflow-y-auto rounded-md border border-border">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previewUrl} alt={file.name} className="w-full" />
          </div>
        ) : (
          <p className="truncate text-sm font-medium">{file.name}</p>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("Result.close")}
          </Button>
          {canShareFile(file) ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleShare()}
            >
              {t("Result.share")}
            </Button>
          ) : null}
          {previewUrl && typeof ClipboardItem !== "undefined" ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleCopy()}
            >
              {copied ? t("Result.copied") : t("Result.copy")}
            </Button>
          ) : null}
          <Button type="button" onClick={() => void saveBlob(file.name, file)}>
            {t("Result.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
