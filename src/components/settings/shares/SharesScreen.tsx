"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";

import EmptyState from "@/components/common/EmptyState";
import SettingsCard from "@/components/settings/SettingsCard";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { apiErrorMessage } from "@/lib/api/error-message";
import { listShares, revokeShare } from "@/lib/api/share";
import { copyTextToClipboard } from "@/lib/clipboard";
import type { ShareSummary } from "@/lib/schemas/share";

const sharesKey = ["shares"] as const;

export default function SharesScreen() {
  const t = useTranslations("Settings.Shares");
  const tErrors = useTranslations("Errors");
  const format = useFormatter();
  const queryClient = useQueryClient();
  const [revokeTarget, setRevokeTarget] = useState<ShareSummary | null>(null);
  const list = useQuery({ queryKey: sharesKey, queryFn: listShares });
  const revoke = useMutation({
    mutationFn: revokeShare,
    onSuccess: () => {
      setRevokeTarget(null);
      return queryClient.invalidateQueries({ queryKey: sharesKey });
    },
    onError: (error) =>
      toast.add({
        type: "error",
        title: apiErrorMessage(error, tErrors, "actions.revokeShare"),
      }),
  });

  async function handleCopy(id: string) {
    const ok = await copyTextToClipboard(`${window.location.origin}/s/${id}`);
    toast.add({
      type: ok ? "success" : "error",
      title: ok ? t("copied") : t("copyFailed"),
    });
  }

  if (list.isPending) {
    return <p className="text-sm text-muted-foreground">{t("loading")}</p>;
  }
  if (list.isError) {
    return (
      <p className="text-sm text-destructive">
        {apiErrorMessage(list.error, tErrors, "actions.loadShares")}
      </p>
    );
  }
  if (list.data.length === 0) {
    return (
      <EmptyState title={t("emptyTitle")} description={t("emptyDescription")} />
    );
  }

  return (
    <>
      <SettingsCard className="overflow-hidden">
        <ul className="flex flex-col divide-y divide-border">
          {list.data.map((share) => (
            <li
              key={share.id}
              className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <p className="truncate text-sm font-medium">{share.title}</p>
                <p className="text-xs text-muted-foreground">
                  {t("meta", {
                    count: share.messageCount,
                    created: format.dateTime(share.createdAt, {
                      dateStyle: "medium",
                    }),
                  })}
                  {" · "}
                  {share.expiresAt
                    ? t("expiresOn", {
                        date: format.dateTime(share.expiresAt, {
                          dateStyle: "medium",
                        }),
                      })
                    : t("neverExpires")}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleCopy(share.id)}
                >
                  {t("copyLink")}
                </Button>
                <a
                  href={`/s/${share.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonVariants({ variant: "outline" })}
                >
                  {t("open")}
                </a>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => setRevokeTarget(share)}
                >
                  {t("revoke")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </SettingsCard>
      <AlertDialog
        open={revokeTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setRevokeTarget(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("revokeTitle", { title: revokeTarget?.title ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("revokeDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
            {revokeTarget ? (
              <AlertDialogAction
                type="button"
                variant="destructive"
                disabled={revoke.isPending}
                onClick={() => revoke.mutate(revokeTarget.id)}
              >
                {revoke.isPending ? t("revoking") : t("revoke")}
              </AlertDialogAction>
            ) : null}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
