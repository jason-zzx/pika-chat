"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CopyPlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { useAppNavigation } from "@/components/providers/NavigationProvider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { useAssistantTree } from "@/hooks/use-assistant-tree";
import { assistantKeys } from "@/lib/api/assistant-keys";
import { apiErrorMessage } from "@/lib/api/error-message";
import { forkShare } from "@/lib/api/share";

/** Signed-in viewers only; the share page links signed-out ones to sign-in. */
export default function ForkShareButton({
  shareId,
  assistantName,
}: {
  shareId: string;
  assistantName: string;
}) {
  const t = useTranslations("SharePage");
  const tCommon = useTranslations("Common");
  const tErrors = useTranslations("Errors");
  const appNav = useAppNavigation();
  const queryClient = useQueryClient();
  const tree = useAssistantTree();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);

  const assistants = tree.data?.assistants ?? [];
  const selected =
    assistants.find((assistant) => assistant.id === chosen) ??
    assistants.find((assistant) => assistant.name === assistantName) ??
    assistants[0];

  const fork = useMutation({
    mutationFn: forkShare,
    onSuccess: (topic) => {
      void queryClient.invalidateQueries({ queryKey: assistantKeys.all });
      appNav.openTopic(topic.assistantId, topic.id);
    },
    onError: (error) =>
      toast.add({
        type: "error",
        title: apiErrorMessage(error, tErrors, "actions.forkShare"),
      }),
  });

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <CopyPlusIcon />
        {t("fork")}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("forkTitle")}</DialogTitle>
            <DialogDescription>{t("forkDescription")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label>{t("forkAssistant")}</Label>
            <Select
              value={selected?.id ?? null}
              onValueChange={(next) => {
                if (typeof next === "string") {
                  setChosen(next);
                }
              }}
            >
              <SelectTrigger aria-label={t("forkAssistant")}>
                <SelectValue>{selected?.name}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {assistants.map((assistant) => (
                  <SelectItem key={assistant.id} value={assistant.id}>
                    {assistant.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              {tCommon("cancel")}
            </Button>
            <Button
              disabled={!selected || fork.isPending}
              onClick={() =>
                selected && fork.mutate({ id: shareId, assistantId: selected.id })
              }
            >
              {fork.isPending ? t("forking") : t("forkConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
