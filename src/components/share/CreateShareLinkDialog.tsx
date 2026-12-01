"use client";

import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { useIsGuest } from "@/hooks/use-is-guest";
import { createShare } from "@/lib/api/share";
import { apiErrorMessage } from "@/lib/api/error-message";
import { copyTextToClipboard } from "@/lib/clipboard";
import {
  SHARE_EXPIRY_OPTIONS,
  type CreateShareInput,
} from "@/lib/schemas/share";

type CreateShareLinkDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  topicId: string;
  groupIds: string[];
  includeAttachments: boolean;
};

export default function CreateShareLinkDialog({
  open,
  onOpenChange,
  topicId,
  groupIds,
  includeAttachments,
}: CreateShareLinkDialogProps) {
  const t = useTranslations("Chat.Share.Link");
  const tCommon = useTranslations("Common");
  const tErrors = useTranslations("Errors");
  const isGuest = useIsGuest();
  const [expiresIn, setExpiresIn] =
    useState<CreateShareInput["expiresIn"]>("never");
  const [shareId, setShareId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const expiryLabels = {
    "7d": t("expiry7d"),
    "30d": t("expiry30d"),
    never: t("expiryNever"),
  };
  const link = shareId ? `${window.location.origin}/s/${shareId}` : "";

  function handleOpenChange(next: boolean) {
    if (!next) {
      setShareId(null);
      setCopied(false);
    }
    onOpenChange(next);
  }

  const create = useMutation({
    mutationFn: createShare,
    onSuccess: (share) => setShareId(share.id),
    onError: (error) => {
      toast.add({
        type: "error",
        title: apiErrorMessage(error, tErrors, "actions.createShare"),
      });
      // Selection mode stays open behind the dialog (PRD R4: `share.empty`
      // keeps the user selecting).
      onOpenChange(false);
    },
  });

  function handleExpiryChange(value: string | null) {
    const option = SHARE_EXPIRY_OPTIONS.find(
      (candidate) => candidate === value,
    );
    if (option) {
      setExpiresIn(option);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {shareId ? t("snapshotNote") : t("description")}
          </DialogDescription>
        </DialogHeader>
        {shareId ? (
          <Input
            readOnly
            value={link}
            aria-label={t("linkLabel")}
            onFocus={(event) => event.currentTarget.select()}
          />
        ) : (
          <div className="flex flex-col gap-2">
            {isGuest ? (
              <>
                <p className="text-sm font-medium">{t("expiryLabel")}</p>
                <p className="text-sm">{t("guestExpiry")}</p>
                <p className="text-xs text-muted-foreground">
                  {t("guestNote")}
                </p>
              </>
            ) : (
              <>
                <Label htmlFor="share-expiry">{t("expiryLabel")}</Label>
                <Select
                  value={expiresIn}
                  onValueChange={handleExpiryChange}
                  items={expiryLabels}
                >
                  <SelectTrigger id="share-expiry" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SHARE_EXPIRY_OPTIONS.map((option) => (
                      <SelectItem key={option} value={option}>
                        {expiryLabels[option]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </>
            )}
          </div>
        )}
        <DialogFooter>
          {shareId ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={async () => setCopied(await copyTextToClipboard(link))}
              >
                {copied ? t("copied") : t("copy")}
              </Button>
              <a
                href={link}
                target="_blank"
                rel="noreferrer"
                className={buttonVariants()}
              >
                {t("open")}
              </a>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="ghost"
                onClick={() => handleOpenChange(false)}
              >
                {tCommon("cancel")}
              </Button>
              <Button
                type="button"
                disabled={create.isPending}
                onClick={() =>
                  create.mutate({
                    topicId,
                    groupIds,
                    includeAttachments,
                    expiresIn,
                  })
                }
              >
                {create.isPending ? t("creating") : t("create")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
