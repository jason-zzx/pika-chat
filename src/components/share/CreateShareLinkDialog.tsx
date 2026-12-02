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
import { useInstanceMode } from "@/hooks/use-instance-mode";
import { useIsGuest } from "@/hooks/use-is-guest";
import { createShare } from "@/lib/api/share";
import { apiErrorMessage } from "@/lib/api/error-message";
import { copyTextToClipboard } from "@/lib/clipboard";
import { canShareLink, shareLink } from "@/lib/share/delivery";
import {
  SHARE_EXPIRY_OPTIONS,
  SHARE_VISIBILITY,
  type CreateShareInput,
  type ShareSummary,
} from "@/lib/schemas/share";

import ShareQrCode from "./ShareQrCode";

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
  const { demo } = useInstanceMode();
  const [expiresIn, setExpiresIn] =
    useState<CreateShareInput["expiresIn"]>("never");
  const [visibility, setVisibility] =
    useState<CreateShareInput["visibility"]>("public");
  const [created, setCreated] = useState<ShareSummary | null>(null);
  const [copied, setCopied] = useState(false);
  const expiryLabels = {
    "7d": t("expiry7d"),
    "30d": t("expiry30d"),
    never: t("expiryNever"),
  };
  const visibilityLabels = {
    public: t("visibilityPublic"),
    instance: t("visibilityInstance"),
  };
  const link = created ? `${window.location.origin}/s/${created.id}` : "";

  function handleOpenChange(next: boolean) {
    if (!next) {
      setCreated(null);
      setCopied(false);
    }
    onOpenChange(next);
  }

  const create = useMutation({
    mutationFn: createShare,
    onSuccess: setCreated,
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

  function handleVisibilityChange(value: string | null) {
    const option = SHARE_VISIBILITY.find((candidate) => candidate === value);
    if (option) {
      setVisibility(option);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {created ? t("snapshotNote") : t("description")}
          </DialogDescription>
        </DialogHeader>
        {created ? (
          <div className="flex flex-col gap-3">
            <Input
              readOnly
              value={link}
              aria-label={t("linkLabel")}
              onFocus={(event) => event.currentTarget.select()}
            />
            <ShareQrCode url={link} label={t("qrLabel")} />
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {demo ? null : (
              <>
                <Label htmlFor="share-visibility">{t("visibilityLabel")}</Label>
                <Select
                  value={visibility}
                  onValueChange={handleVisibilityChange}
                  items={visibilityLabels}
                >
                  <SelectTrigger id="share-visibility" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SHARE_VISIBILITY.map((option) => (
                      <SelectItem key={option} value={option}>
                        {visibilityLabels[option]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </>
            )}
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
          {created ? (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={async () => setCopied(await copyTextToClipboard(link))}
              >
                {copied ? t("copied") : t("copy")}
              </Button>
              {canShareLink() ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    void shareLink({ title: created.title, url: link })
                  }
                >
                  {t("share")}
                </Button>
              ) : null}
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
                    visibility,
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
