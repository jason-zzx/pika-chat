"use client";

import { BrainIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import type { z } from "zod";

import MemorySourceLink from "@/components/common/MemorySourceLink";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { SidebarMenuButton } from "@/components/ui/sidebar";
import { Textarea } from "@/components/ui/textarea";
import { SharedTooltip } from "@/components/ui/tooltip";
import { useMemories, useMemoryMutation } from "@/hooks/use-memories";
import { apiErrorMessage } from "@/lib/api/error-message";
import {
  MEMORY_CONTENT_LIMIT, MEMORY_CONTEXT_CHARS, serializeMemories, type memoryListSchema,
} from "@/lib/schemas/memory";

type MemoryListEntry = z.infer<typeof memoryListSchema>[number];
type ManagerProps = { assistantId: string; onNavigate: () => void };

export default function MemoryManager({ assistantId, onNavigate }: ManagerProps) {
  const t = useTranslations("Chat.Memory");
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <SidebarMenuButton render={<DialogTrigger />} tooltip={t("memory")} aria-label={t("memory")}>
        <BrainIcon aria-hidden="true" className="text-icon" />
        <span className="group-data-[collapsible=icon]:hidden">{t("memory")}</span>
      </SidebarMenuButton>
      <DialogContent className="flex h-[min(80dvh,32rem)] max-h-[calc(100dvh-2rem-2*max(env(safe-area-inset-top),env(safe-area-inset-bottom)))] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="mx-5 shrink-0 border-b pt-5 pb-4 sm:mx-6">
          <DialogTitle className="pr-6">{t("manage")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <Entries assistantId={assistantId} onNavigate={() => {
          setOpen(false);
          onNavigate();
        }} />
      </DialogContent>
    </Dialog>
  );
}

function Entries({ assistantId, onNavigate }: ManagerProps) {
  const t = useTranslations("Chat.Memory");
  const tAssistant = useTranslations("Assistant");
  const tErrors = useTranslations("Errors");
  const list = useMemories(assistantId);
  const [deleted, setDeleted] = useState(false);
  const [selection, setSelection] = useState<{ entry: MemoryListEntry; deleting: boolean } | null>(null);

  // A failed source recheck must not unmount the editor and discard its draft.
  if (list.isError && (!list.data || !selection)) {
    return (
      <div role="alert" className="flex flex-1 items-center justify-between gap-3 p-5 sm:px-6">
        {apiErrorMessage(list.error, tErrors, "actions.loadMemories")}
        <Button type="button" variant="ghost" onClick={() => void list.refetch()}>{t("retry")}</Button>
      </div>
    );
  }
  const used = list.data?.length ? serializeMemories(list.data).length : 0;
  const percent = used * 100 / MEMORY_CONTEXT_CHARS;
  const editSource = selection?.entry.source;
  const actions = [
    { label: t("edit"), Icon: PencilIcon, deleting: false },
    { label: tAssistant("delete"), Icon: Trash2Icon, deleting: true },
  ];
  return (
    <>
      {list.data ? (
        <div className="shrink-0 space-y-2 px-5 pt-4 text-sm text-muted-foreground sm:px-6">
          <div className="flex items-center gap-3">
            <span className="tabular-nums">
              {t("usage", { percent: percent > 0 && percent < 1 ? "<1" : Math.floor(percent) })}
            </span>
            <div aria-hidden="true" className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
            </div>
          </div>
          {serializeMemories([...list.data, { content: "x" }]).length > MEMORY_CONTEXT_CHARS ? (
            <p role="status" className="text-destructive">{t("noSpace")}</p>
          ) : null}
        </div>
      ) : null}
      {deleted ? <p role="status" className="px-5 pt-4 sm:px-6">{t("deleted")}</p> : null}
      {!list.data?.length ? (
        <p role="status" className="m-auto px-5 text-center text-muted-foreground">
          {t(list.data ? "emptyList" : "loading")}
        </p>
      ) : (
        <ul className="thin-scrollbar min-h-0 flex-1 divide-y divide-border/70 overflow-y-auto overscroll-contain px-5 pb-2 sm:px-6">
          {list.data.map((entry) => (
            <li key={entry.id} className="flex items-start gap-3 py-4 md:py-3.5">
              <p className="min-w-0 flex-1 text-base/6 wrap-anywhere whitespace-pre-wrap md:text-sm/6">
                {entry.content}
              </p>
              <div className="-my-2.5 -mr-2 flex shrink-0 gap-0.5 text-muted-foreground md:-my-1 md:-mr-1">
                {actions.map(({ label, Icon, deleting }) => (
                  <SharedTooltip
                    key={label}
                    payload={label}
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className={deleting
                          ? "size-11 hover:text-destructive focus-visible:text-destructive md:size-8"
                          : "size-11 md:size-8"}
                        aria-label={label}
                        onClick={() => setSelection({ entry, deleting })}
                      />
                    }
                  >
                    <Icon aria-hidden="true" />
                  </SharedTooltip>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
      {selection ? (
        <Dialog open onOpenChange={(open) => { if (!open) setSelection(null); }}>
          <DialogContent className="flex max-h-[calc(100dvh-2rem-2*max(env(safe-area-inset-top),env(safe-area-inset-bottom)))] flex-col overflow-hidden sm:max-w-lg">
            <ChangeEntry
              entry={selection.entry}
              deleting={selection.deleting}
              assistantId={assistantId}
              onCancel={() => setSelection(null)}
              onSaved={() => { setDeleted(selection.deleting); setSelection(null); }}
            >
              {editSource ? (
                <MemorySourceLink
                  assistantId={assistantId}
                  source={editSource}
                  onNavigate={onNavigate}
                  verify={async () => {
                    const fresh = await list.refetch();
                    return fresh.isSuccess && fresh.data.some(
                      (row) => row.id === selection.entry.id && row.source?.messageId === editSource.messageId,
                    );
                  }}
                />
              ) : null}
            </ChangeEntry>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

function ChangeEntry({ assistantId, entry, deleting, onSaved, onCancel, children }: {
  assistantId: string;
  entry: MemoryListEntry;
  deleting: boolean;
  onSaved: () => void;
  onCancel: () => void;
  children: ReactNode;
}) {
  const t = useTranslations("Chat.Memory");
  const tAssistant = useTranslations("Assistant");
  const tCommon = useTranslations("Common");
  const tErrors = useTranslations("Errors");
  const [content, setContent] = useState(entry.content);
  const mutation = useMemoryMutation(assistantId);
  const { id, version } = entry;
  return (
    <>
      <DialogHeader className="shrink-0">
        <DialogTitle className="pr-6">{t(deleting ? "deleteTitle" : "edit")}</DialogTitle>
        {deleting ? <DialogDescription>{t("deleteHint")}</DialogDescription> : null}
      </DialogHeader>
      <div className="thin-scrollbar -m-1 min-h-0 space-y-2 overflow-y-auto overscroll-contain p-1 wrap-anywhere">
        {deleting ? (
          <p className="text-base/6 whitespace-pre-wrap md:text-sm/6">{entry.content}</p>
        ) : (
          <>
            <Textarea
              className="thin-scrollbar max-h-[40dvh] min-h-24 resize-none leading-relaxed"
              aria-label={t("edit")}
              value={content}
              maxLength={MEMORY_CONTENT_LIMIT}
              onChange={(event) => setContent(event.target.value)}
            />
            {children}
          </>
        )}
      </div>
      {mutation.isError ? <p role="alert">{apiErrorMessage(mutation.error, tErrors, "actions.changeMemory")}</p> : null}
      <DialogFooter className="shrink-0 flex-row justify-end">
        <Button type="button" variant="outline" onClick={onCancel}>{tCommon("cancel")}</Button>
        <Button type="button" variant={deleting ? "destructive" : "default"}
          disabled={mutation.isPending || (!deleting && (!content.trim() || content.trim() === entry.content))}
          onClick={() => mutation.mutate(deleting ? { id, version } : { id, version, content }, { onSuccess: onSaved })}>
          {tAssistant(deleting ? "delete" : "save")}
        </Button>
      </DialogFooter>
    </>
  );
}
