"use client";

import { BookOpenIcon, ChevronRightIcon, FileArchiveIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import EmptyState from "@/components/common/EmptyState";
import SettingsCard from "@/components/settings/SettingsCard";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useSkillChange, useSkills } from "@/hooks/use-skills";
import { apiErrorMessage } from "@/lib/api/error-message";
import type { SkillSummary } from "@/lib/schemas/skill";
import SkillEditor from "./SkillEditor";

const LOADING_ROWS = [0, 1, 2];

export default function SkillsScreen() {
  const t = useTranslations("Settings.Skills");
  const tCommon = useTranslations("Common");
  const tErrors = useTranslations("Errors");
  const list = useSkills();
  const remove = useSkillChange();
  const [editor, setEditor] = useState<{ id?: string; importing?: boolean } | null>(null);
  const [deleting, setDeleting] = useState<SkillSummary | null>(null);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setEditor({})}>
          <PlusIcon aria-hidden="true" />{t("create")}
        </Button>
        <Button variant="outline" onClick={() => setEditor({ importing: true })}>
          <FileArchiveIcon aria-hidden="true" />{t("importZip")}
        </Button>
      </div>
      {list.isError ? (
        <SettingsCard className="flex items-center justify-between gap-3 p-4">
          <p role="alert" className="text-sm text-destructive">
            {apiErrorMessage(list.error, tErrors, "actions.loadSkills")}
          </p>
          <Button variant="outline" onClick={() => void list.refetch()}>{t("retry")}</Button>
        </SettingsCard>
      ) : list.isPending ? (
        <SettingsCard>
          <div aria-busy className="divide-y divide-border">
            {LOADING_ROWS.map((row) => (
              <div key={row} className="flex items-center gap-3 p-4">
                <Skeleton className="size-9 shrink-0 rounded-lg" />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-3.5 w-2/3" />
                </div>
              </div>
            ))}
          </div>
        </SettingsCard>
      ) : list.data.length === 0 ? (
        <EmptyState title={t("emptyTitle")} description={t("empty")} />
      ) : (
        <SettingsCard className="divide-y divide-border overflow-hidden">
          {list.data.map((skill) => (
            <button
              key={skill.id}
              type="button"
              onClick={() => setEditor({ id: skill.id })}
              className="flex w-full items-center gap-3 p-4 text-left transition-colors hover:bg-accent/50"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/40">
                <BookOpenIcon aria-hidden="true" className="size-4 text-icon" />
              </span>
              <span className="min-w-0 flex-1 wrap-anywhere">
                <span className="block font-medium text-foreground">{skill.name}</span>
                <span className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{skill.description}</span>
              </span>
              <ChevronRightIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            </button>
          ))}
        </SettingsCard>
      )}
      {editor && !deleting && (
        <SkillEditor
          id={editor.id}
          importing={editor.importing}
          onClose={() => setEditor(null)}
          onDelete={(skill) => {
            remove.reset();
            setDeleting(skill);
          }}
        />
      )}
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
              if (deleting) {
                remove.mutate({ remove: deleting.id }, {
                  onSuccess: () => {
                    setDeleting(null);
                    setEditor(null);
                  },
                });
              }
            }}>{t("delete")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
