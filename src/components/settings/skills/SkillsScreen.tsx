"use client";

import { FileArchiveIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import SettingsCard from "@/components/settings/SettingsCard";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useSkillChange, useSkills } from "@/hooks/use-skills";
import { apiErrorMessage } from "@/lib/api/error-message";
import type { SkillSummary } from "@/lib/schemas/skill";
import SkillEditor from "./SkillEditor";

export default function SkillsScreen() {
  const t = useTranslations("Settings.Skills");
  const tCommon = useTranslations("Common");
  const tErrors = useTranslations("Errors");
  const list = useSkills();
  const remove = useSkillChange();
  const [editor, setEditor] = useState<{ id?: string; importing?: boolean } | null>(null);
  const [deleting, setDeleting] = useState<SkillSummary | null>(null);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setEditor({})}>
          <PlusIcon aria-hidden="true" />{t("create")}
        </Button>
        <Button variant="outline" onClick={() => setEditor({ importing: true })}>
          <FileArchiveIcon aria-hidden="true" />{t("importZip")}
        </Button>
      </div>
      <SettingsCard className="divide-y">
        {list.isError ? (
          <div className="flex items-center justify-between gap-2 p-4">
            <p role="alert">{apiErrorMessage(list.error, tErrors, "actions.loadSkills")}</p>
            <Button variant="outline" onClick={() => void list.refetch()}>{t("retry")}</Button>
          </div>
        ) : list.data?.length ? list.data.map((skill) => (
          <div key={skill.id} className="flex items-center gap-2 p-4">
            <div className="min-w-0 flex-1 wrap-anywhere">
              <p className="font-medium">{skill.name}</p>
              <p className="mt-1 text-sm whitespace-pre-wrap text-muted-foreground">{skill.description}</p>
            </div>
            <Button variant="ghost" size="icon-lg" aria-label={t("editNamed", { name: skill.name })}
              onClick={() => setEditor({ id: skill.id })}>
              <PencilIcon aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="icon-lg" aria-label={t("deleteNamed", { name: skill.name })}
              onClick={() => { remove.reset(); setDeleting(skill); }}>
              <Trash2Icon aria-hidden="true" />
            </Button>
          </div>
        )) : <p className="p-5 text-sm text-muted-foreground">{t(list.isPending ? "loading" : "empty")}</p>}
      </SettingsCard>
      {editor && <SkillEditor id={editor.id} importing={editor.importing} onClose={() => setEditor(null)} />}
      <AlertDialog open={deleting !== null} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="wrap-anywhere">{t("deleteTitle", { name: deleting?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>{t("deleteHint")}</AlertDialogDescription>
          </AlertDialogHeader>
          {remove.isError && <p role="alert" className="text-destructive">{apiErrorMessage(remove.error, tErrors, "actions.deleteSkill")}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>{tCommon("cancel")}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={remove.isPending} onClick={() => {
              if (deleting) remove.mutate({ remove: deleting.id }, { onSuccess: () => setDeleting(null) });
            }}>{t("delete")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
