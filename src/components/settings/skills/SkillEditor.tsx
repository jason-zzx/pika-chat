"use client";

import { useMutation } from "@tanstack/react-query";
import { DownloadIcon, Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useImperativeHandle, useRef, useState, type ReactNode, type RefObject } from "react";

import SettingsBadge from "@/components/settings/SettingsBadge";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogFooter, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { useAssistantTree } from "@/hooks/use-assistant-tree";
import { useSkill, useSkillChange, useSkillPreview, useSkills } from "@/hooks/use-skills";
import { apiErrorMessage } from "@/lib/api/error-message";
import { exportSkill } from "@/lib/api/skills";
import {
  SKILL_BODY_LIMIT, SKILL_DESCRIPTION_LIMIT, SKILL_NAME_LIMIT, SKILL_NON_TEXT, skillFieldsSchema, type Skill, type SkillSummary,
} from "@/lib/schemas/skill";
import { cn } from "@/lib/utils";
import { useComposerStore } from "@/stores/composer-store";

/** A skill written in a chat; without a name, its front matter was unreadable. */
export type SkillDraft = Pick<Skill, "name" | "description" | "body">;
type EditorProps = {
  id?: string; importing?: boolean; draft?: SkillDraft; onClose: () => void; onDelete?: (skill: SkillSummary) => void;
};
type FormProps = { assistantId?: string; draft?: SkillDraft; onClose: () => void; children?: ReactNode };

export default function SkillEditor(props: EditorProps) {
  const dirty = useRef(false);
  if (props.importing) return <NewSkill {...props} />;
  const mode = props.id ? "edit" : props.draft ? "draft" : "create";
  return (
    <EditorDialog mode={mode} onClose={props.onClose} dirty={dirty}>
      {props.id ? <EditSkill {...props} id={props.id} dirtyRef={dirty} /> : <NewSkill {...props} />}
    </EditorDialog>
  );
}

function EditorDialog({ mode, onClose, children, dirty }: {
  mode: "edit" | "create" | "draft" | "import" | "update"; onClose: () => void; children: ReactNode; dirty?: RefObject<boolean>;
}) {
  const t = useTranslations("Settings.Skills");
  const tCommon = useTranslations("Common");
  const [discard, setDiscard] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => {
      if (open) return;
      if (dirty?.current) return setDiscard(true);
      onClose();
    }}>
      <DialogContent className={cn(
        "max-h-[min(85dvh,calc(100dvh-2rem-2*max(env(safe-area-inset-top),env(safe-area-inset-bottom))))] overflow-y-auto",
        mode === "edit" ? "sm:max-w-3xl" : "sm:max-w-xl",
      )}>
        <DialogHeader>
          <DialogTitle>{t(mode === "import" ? "importZip" : mode)}</DialogTitle>
          <DialogDescription>{t(`${mode}Hint`)}</DialogDescription>
        </DialogHeader>
        {children}
        <AlertDialog open={discard} onOpenChange={setDiscard}>
          <AlertDialogContent>
            <AlertDialogTitle>{t("discard")}</AlertDialogTitle>
            <AlertDialogFooter>
              <AlertDialogCancel>{tCommon("cancel")}</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={onClose}>{t("discardAction")}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}

function EditSkill({ id, onClose, onDelete, dirtyRef }: EditorProps & { id: string; dirtyRef: RefObject<boolean> }) {
  const t = useTranslations("Settings.Skills");
  const tErrors = useTranslations("Errors");
  const detail = useSkill(id);
  if (detail.data) return <SkillForm skill={detail.data} onClose={onClose} onDelete={onDelete} dirtyRef={dirtyRef} />;
  if (detail.isError) return (
    <div role="alert" className="flex items-center justify-between gap-2 text-sm text-destructive">
      <p>{apiErrorMessage(detail.error, tErrors, "actions.loadSkills")}</p>
      <Button variant="outline" size="sm" onClick={() => void detail.refetch()}>{t("retry")}</Button>
    </div>
  );
  return (
    <div role="status" aria-label={t("loading")} className="space-y-4">
      <Skeleton className="h-12" />
      <Skeleton className="h-20" />
      <Skeleton className="h-[clamp(12rem,32dvh,24rem)]" />
      <Skeleton className="ml-auto h-9 w-36" />
    </div>
  );
}

function NewSkill({ importing, draft, onClose }: Omit<EditorProps, "id">) {
  const t = useTranslations("Settings.Skills");
  const tree = useAssistantTree();
  const recent = useComposerStore((state) => state.recentAssistantId);
  const [enableFor, setEnableFor] = useState<string>();
  const assistants = tree.data?.assistants;
  const current = assistants?.find(({ id }) => id === recent) ?? assistants?.[0];
  const Form = importing ? ImportSkill : SkillForm;
  return (
    <Form draft={draft} assistantId={current?.id === enableFor ? enableFor : undefined} onClose={onClose}>
      {current && (
        <Label className="cursor-pointer leading-snug wrap-anywhere">
          <Checkbox checked={enableFor === current.id} onCheckedChange={(checked) => setEnableFor(checked ? current.id : undefined)} />
          {t("enableFor", { name: current.name })}
        </Label>
      )}
    </Form>
  );
}

function SkillForm({ skill: initial, draft, assistantId, onClose, onDelete, children, dirtyRef }: FormProps & {
  skill?: Skill; onDelete?: (skill: SkillSummary) => void; dirtyRef?: RefObject<boolean>;
}) {
  const t = useTranslations("Settings.Skills");
  const tCommon = useTranslations("Common");
  const tErrors = useTranslations("Errors");
  const save = useSkillChange();
  const download = useMutation({ mutationFn: exportSkill, gcTime: 0 });
  const [skill] = useState(initial);
  const source = skill ?? draft;
  const [name, setName] = useState(source?.name ?? "");
  const [description, setDescription] = useState(source?.description ?? "");
  const [body, setBody] = useState(source?.body ?? "");
  const [resources, setResources] = useState(skill?.resources ?? []);
  const [active, setActive] = useState(0);
  const file = resources[active - 1];
  const modified = resources.map((file, i) => file.text !== skill?.resources?.[i]?.text);
  const changes = resources.filter((_, i) => modified[i]);
  const dirty = !!skill && (name !== skill.name || description !== skill.description || body !== skill.body || changes.length > 0);
  useImperativeHandle(dirtyRef, () => dirty, [dirty]);
  const fields = skillFieldsSchema.safeParse({ name, description, body });
  const owned = useSkills(!!draft);
  const target = draft && owned.data?.find((item) => item.name === name.trim());
  const saved = skill ?? target;
  return (
    <form className="flex min-w-0 flex-col gap-4" onSubmit={(event) => {
      event.preventDefault();
      if (!fields.success || save.isPending) return;
      save.mutate(saved
        ? { id: saved.id, update: { ...fields.data, revision: saved.revision, resources: changes } }
        : { create: { ...fields.data, assistantId } }, {
        onSuccess: () => {
          // The chat has no list that would show the saved skill.
          if (draft) toast.add({ type: "success", title: t("saved", { name }) });
          onClose();
        },
      });
    }}>
      {draft && !draft.name && <p role="alert" className="text-sm text-destructive">{t("draftUnread")}</p>}
      <Label className="flex-col items-start gap-1.5">{t("name")}
        <Input required maxLength={SKILL_NAME_LIMIT} value={name} onChange={(event) => setName(event.target.value)} />
      </Label>
      <Label className="flex-col items-start gap-1.5">{t("scenario")}
        <Textarea required maxLength={SKILL_DESCRIPTION_LIMIT} className="max-h-28" placeholder={t("scenarioExample")}
          value={description} onChange={(event) => setDescription(event.target.value)} />
      </Label>
      <div className={cn("grid min-w-0 gap-3", resources.length && "sm:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]")}>
        {resources.length > 0 && (
          <SkillFiles resources={resources} active={active} onSelect={setActive}
            modified={[body !== skill?.body, ...modified]} />
        )}
        <Label className="min-w-0 flex-col items-start gap-1.5 wrap-anywhere">{file?.path ?? t("body")}
          <Textarea key={active} required={!file} maxLength={file ? undefined : SKILL_BODY_LIMIT}
            className="h-[clamp(12rem,32dvh,24rem)] field-sizing-fixed font-mono text-xs" placeholder={file ? undefined : t("bodyExample")}
            value={file?.text ?? body} onChange={(event) => {
              const text = event.target.value;
              if (!file) return setBody(text);
              setResources(resources.with(active - 1, { ...file, text }));
            }} />
        </Label>
      </div>
      {target ? <p className="text-sm font-medium">{t("draftOverwrite")}</p> : children}
      {!fields.success && SKILL_NON_TEXT.test(body) && <p role="alert" className="text-sm text-destructive">{tErrors("skill.invalidText")}</p>}
      {(save.isError || download.isError) && <p role="alert" className="text-sm text-destructive">{apiErrorMessage(save.error ?? download.error, tErrors, save.isError ? "actions.saveSkill" : "actions.exportSkill")}</p>}
      <DialogFooter>
        {skill && onDelete && (
          <Button
            type="button"
            variant="destructive"
            className="sm:mr-auto"
            disabled={save.isPending}
            aria-label={t("deleteNamed", { name: skill.name })}
            onClick={() => onDelete({ id: skill.id, name: skill.name, description: skill.description })}
          >
            <Trash2Icon aria-hidden="true" />{t("delete")}
          </Button>
        )}
        {skill && <Button type="button" variant="outline" title={dirty ? t("saveBeforeExport") : undefined}
          disabled={dirty || download.isPending || save.isPending} onClick={() => download.mutate(skill)}>
          <DownloadIcon aria-hidden="true" />{t("export")}
        </Button>}
        <DialogClose render={<Button type="button" variant="outline" />}>{tCommon("cancel")}</DialogClose>
        <Button type="submit" disabled={save.isPending || !fields.success}>{t(save.isPending ? "saving" : target ? "confirmUpdate" : "save")}</Button>
      </DialogFooter>
    </form>
  );
}

function SkillFiles({ resources, active, modified, onSelect }: {
  resources: NonNullable<Skill["resources"]>; active: number; modified: boolean[]; onSelect: (index: number) => void;
}) {
  const paths = ["SKILL.md", ...resources.map(({ path }) => path)];
  const t = useTranslations("Settings.Skills");
  return (
    <>
      <select aria-label={t("chooseFile")} value={active} onChange={(event) => onSelect(Number(event.target.value))}
        className="h-11 w-full min-w-0 rounded-lg border bg-background px-2 font-mono text-xs sm:hidden">
        {paths.map((path, i) => <option key={path} value={i}>{modified[i] ? `● ${path}` : path}</option>)}
      </select>
      <div className="thin-scrollbar hidden h-[clamp(12rem,32dvh,24rem)] overflow-y-auto rounded-lg border p-1 sm:block sm:self-end">
        {paths.map((path, i) => (
          <button key={path} type="button" aria-pressed={i === active} onClick={() => onSelect(i)}
            className="block w-full rounded-md px-2 py-2 text-left font-mono text-xs wrap-anywhere hover:bg-muted aria-pressed:bg-accent aria-pressed:text-accent-foreground">
            {modified[i] && <span className="mr-1 inline-block size-1.5 rounded-full bg-primary" />}{path}
          </button>
        ))}
      </div>
    </>
  );
}

function ImportSkill({ assistantId, onClose, children }: FormProps) {
  const t = useTranslations("Settings.Skills");
  const tCommon = useTranslations("Common");
  const tErrors = useTranslations("Errors");
  const picker = useRef<HTMLInputElement>(null);
  const preview = useSkillPreview();
  const save = useSkillChange();
  const target = preview.data?.target;
  const removed = new Set(target?.paths);
  const rows = preview.data?.files.map(({ path, kind }) => {
    const existing = removed.delete(path);
    const skipped = kind !== "entry" && kind !== "resource";
    const label = target && !skipped ? t(kind === "entry" || existing ? "updated" : "added") : t(`files.${kind}`);
    return { path, label, className: skipped ? "opacity-65" : "" };
  }) ?? [];
  for (const path of removed) rows.push({ path, label: t("removed"), className: "text-destructive" });
  const mode = target ? "update" : "import";
  return <EditorDialog mode={mode} onClose={onClose}>
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex items-center gap-2">
        <input ref={picker} type="file" hidden accept=".zip,application/zip" aria-label={t("chooseZip")}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            save.reset();
            preview.mutate(file);
          }} />
        <Button variant="outline" disabled={save.isPending} onClick={() => picker.current?.click()}>{t("chooseZip")}</Button>
        <span className="min-w-0 truncate text-sm text-muted-foreground">{preview.variables?.name}</span>
      </div>
      {preview.isPending && <p role="status" className="text-sm text-muted-foreground">{t("previewing")}</p>}
      {preview.data && (
        <div className="space-y-2 wrap-anywhere">
          <div className="rounded-lg border border-border bg-muted/30 px-3 py-2.5">
            <p className="font-medium">{preview.data.name}</p>
            <p className="mt-1 text-sm whitespace-pre-wrap text-muted-foreground">{preview.data.description}</p>
          </div>
          {target && <p className="text-sm font-medium">{t("overwrite")}</p>}
          <ul className="thin-scrollbar max-h-[35dvh] divide-y divide-border overflow-y-auto rounded-lg border border-border px-3">
            {rows.map(({ path, label, className }) => (
              <li key={path} className={cn("flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2", className)}>
                <span className="min-w-0 font-mono text-xs">{path}</span>
                <SettingsBadge dot={false}>{label}</SettingsBadge>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!target && children}
      {(preview.isError || save.isError) && (
        <p role="alert" className="text-sm text-destructive">{apiErrorMessage(preview.error ?? save.error, tErrors, "actions.importSkill")}</p>
      )}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>{tCommon("cancel")}</DialogClose>
        <Button disabled={!preview.isSuccess || save.isPending} onClick={() => {
          if (preview.isSuccess) save.mutate({ archive: preview.variables, ...(target ? { target } : { assistantId }) }, { onSuccess: onClose });
        }}>{t(save.isPending ? "saving" : target ? "confirmUpdate" : "confirmImport")}</Button>
      </DialogFooter>
    </div>
  </EditorDialog>;
}
