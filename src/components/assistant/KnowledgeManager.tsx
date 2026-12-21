"use client";

import { LibraryIcon, Trash2Icon, UploadIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useRef, useState } from "react";

import KnowledgeOriginal from "@/components/common/KnowledgeOriginal";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { SidebarMenuButton } from "@/components/ui/sidebar";
import { SharedTooltip } from "@/components/ui/tooltip";
import { useFileLimits } from "@/hooks/use-file-limits";
import { useKnowledge, useKnowledgeMutation } from "@/hooks/use-knowledge";
import { apiErrorMessage } from "@/lib/api/error-message";
import { DEFAULT_FILE_LIMITS } from "@/lib/api/files";
import { formatBytes } from "@/lib/files/format";
import { DOCUMENT_FILE_ACCEPT } from "@/lib/files/media-types";
import type { KnowledgeDocument } from "@/lib/schemas/knowledge";
import { displayTimeZone } from "@/lib/time-zone";

export default function KnowledgeManager({ assistantId }: { assistantId: string }) {
  const t = useTranslations("Chat.Knowledge");
  return (
    <Dialog>
      <SidebarMenuButton render={<DialogTrigger />} tooltip={t("title")} aria-label={t("title")}>
        <LibraryIcon aria-hidden="true" className="text-icon" />
        <span className="group-data-[collapsible=icon]:hidden">{t("title")}</span>
      </SidebarMenuButton>
      <DialogContent className="flex h-[min(85dvh,36rem)] max-h-[calc(100dvh-2rem-2*max(env(safe-area-inset-top),env(safe-area-inset-bottom)))] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="mx-5 shrink-0 border-b pt-5 pb-4 sm:mx-6">
          <DialogTitle className="pr-6">{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <Documents assistantId={assistantId} />
      </DialogContent>
    </Dialog>
  );
}

function Documents({ assistantId }: { assistantId: string }) {
  const t = useTranslations("Chat.Knowledge");
  const tCommon = useTranslations("Common");
  const tErrors = useTranslations("Errors");
  const format = useFormatter();
  const picker = useRef<HTMLInputElement>(null);
  const [selection, setSelection] = useState<KnowledgeDocument | null>(null);
  const limits = useFileLimits();
  const list = useKnowledge(assistantId);
  const mutation = useKnowledgeMutation(assistantId);
  const removing = mutation.variables && "remove" in mutation.variables;
  const failure = mutation.isError ? (
    <p role="alert" className="wrap-anywhere text-destructive">
      {apiErrorMessage(mutation.error, tErrors, removing ? "actions.removeKnowledge" : "actions.addKnowledge")}
    </p>
  ) : null;

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-5 pt-4 text-sm sm:px-6">
        <input type="file" ref={picker} hidden accept={DOCUMENT_FILE_ACCEPT} aria-label={t("upload")}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) mutation.mutate({ file, limits: limits.data ?? DEFAULT_FILE_LIMITS });
          }} />
        <Button type="button" className="h-10 md:h-8" disabled={mutation.isPending || limits.isPending}
          onClick={() => picker.current?.click()}>
          <UploadIcon aria-hidden="true" />{t("upload")}
        </Button>
        {mutation.isPending && !removing ? <span role="status">{t(mutation.uploading ? "uploading" : "parsing")}</span> : null}
        {mutation.isSuccess ? <span role="status">{t(removing ? "removed" : "added")}</span> : null}
        {!selection ? failure : null}
      </div>
      {list.isError ? (
        <div role="alert" className="m-auto px-5">
          {apiErrorMessage(list.error, tErrors, "actions.loadKnowledge")}
          <Button type="button" variant="ghost" onClick={() => void list.refetch()}>{t("retry")}</Button>
        </div>
      ) : !list.data?.length ? (
        <p role="status" className="m-auto px-5 text-center text-muted-foreground">
          {t(list.data ? "emptyList" : "loading")}
        </p>
      ) : (
        <ul className="thin-scrollbar min-h-0 flex-1 divide-y divide-border/70 overflow-y-auto overscroll-contain px-5 pb-2 sm:px-6">
          {list.data.map((entry) => (
            <li key={entry.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-1.5 wrap-anywhere md:py-2">
              <div>
                <p className="text-base font-medium md:text-sm">{entry.filename}</p>
                <p className="text-xs text-muted-foreground">{t("addedAt", {
                  size: formatBytes(entry.sizeBytes),
                  date: format.dateTime(entry.createdAt, { dateStyle: "short", timeStyle: "short", timeZone: displayTimeZone() }),
                })}</p>
              </div>
              <div className="-mr-2 flex gap-0.5 text-muted-foreground md:-mr-1">
                <KnowledgeOriginal assistantId={assistantId} documentId={entry.id} iconOnly />
                <SharedTooltip
                  payload={t("remove")}
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-11 hover:text-destructive focus-visible:text-destructive md:size-8"
                      aria-label={t("remove")}
                      disabled={mutation.isPending}
                      onClick={() => { mutation.reset(); setSelection(entry); }}
                    />
                  }
                >
                  <Trash2Icon aria-hidden="true" />
                </SharedTooltip>
              </div>
              {entry.coverage !== "text" ? (
                <p className="col-span-full text-sm font-medium">{t(entry.coverage)}</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {selection ? (
        <Dialog open onOpenChange={(open) => { if (!open) setSelection(null); }}>
          <DialogContent className="max-h-[calc(100dvh-2rem-2*max(env(safe-area-inset-top),env(safe-area-inset-bottom)))] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="pr-6 wrap-anywhere">{t("removeTitle", { filename: selection.filename })}</DialogTitle>
              <DialogDescription>{t("removeHint")}</DialogDescription>
            </DialogHeader>
            {failure}
            <DialogFooter className="flex-row justify-end">
              <Button type="button" variant="outline" onClick={() => setSelection(null)}>{tCommon("cancel")}</Button>
              <Button type="button" variant="destructive" disabled={mutation.isPending}
                onClick={() => mutation.mutate({ remove: selection.id }, { onSuccess: () => setSelection(null) })}>
                {t("remove")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}
