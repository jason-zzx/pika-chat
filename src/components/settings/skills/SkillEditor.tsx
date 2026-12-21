"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAssistantTree } from "@/hooks/use-assistant-tree";
import { useSkill, useSkillChange, useSkillPreview } from "@/hooks/use-skills";
import { apiErrorMessage } from "@/lib/api/error-message";
import {
  SKILL_BODY_LIMIT, SKILL_DESCRIPTION_LIMIT, SKILL_NAME_LIMIT, skillFieldsSchema, type Skill,
} from "@/lib/schemas/skill";
import { useComposerStore } from "@/stores/composer-store";

type EditorProps = { id?: string; importing?: boolean; onClose: () => void };
type FormProps = { assistantId?: string; onClose: () => void; children?: ReactNode };

export default function SkillEditor({ id, importing, onClose }: EditorProps) {
  const t = useTranslations("Settings.Skills");
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[min(85dvh,calc(100dvh-2rem-2*max(env(safe-area-inset-top),env(safe-area-inset-bottom))))] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t(id ? "edit" : importing ? "importZip" : "create")}</DialogTitle>
          <DialogDescription>{t(id ? "editHint" : importing ? "importHint" : "createHint")}</DialogDescription>
        </DialogHeader>
        {id ? <EditSkill id={id} onClose={onClose} /> : <NewSkill importing={importing} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function EditSkill({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations("Settings.Skills");
  const tErrors = useTranslations("Errors");
  const detail = useSkill(id);
  if (detail.data) return <SkillForm skill={detail.data} onClose={onClose} />;
  if (detail.isError) return (
    <div role="alert">
      <p>{apiErrorMessage(detail.error, tErrors, "actions.loadSkills")}</p>
      <Button variant="outline" onClick={() => void detail.refetch()}>{t("retry")}</Button>
    </div>
  );
  return <p>{t("loading")}</p>;
}

function NewSkill({ importing, onClose }: Omit<EditorProps, "id">) {
  const t = useTranslations("Settings.Skills");
  const tree = useAssistantTree();
  const recent = useComposerStore((state) => state.recentAssistantId);
  const [enableFor, setEnableFor] = useState<string>();
  const assistants = tree.data?.assistants;
  const current = assistants?.find(({ id }) => id === recent) ?? assistants?.[0];
  const Form = importing ? ImportSkill : SkillForm;
  return (
    <Form assistantId={current?.id === enableFor ? enableFor : undefined} onClose={onClose}>
      {current && (
        <Label className="cursor-pointer leading-snug wrap-anywhere">
          <Checkbox checked={enableFor === current.id} onCheckedChange={(checked) => setEnableFor(checked ? current.id : undefined)} />
          {t("enableFor", { name: current.name })}
        </Label>
      )}
    </Form>
  );
}

function SkillForm({ skill, assistantId, onClose, children }: FormProps & { skill?: Skill }) {
  const t = useTranslations("Settings.Skills");
  const tCommon = useTranslations("Common");
  const tErrors = useTranslations("Errors");
  const save = useSkillChange();
  const [name, setName] = useState(skill?.name ?? "");
  const [description, setDescription] = useState(skill?.description ?? "");
  const [body, setBody] = useState(skill?.body ?? "");
  const fields = skillFieldsSchema.safeParse({ name, description, body });
  return (
    <form className="flex min-w-0 flex-col gap-4" onSubmit={(event) => {
      event.preventDefault();
      if (!fields.success || save.isPending) return;
      save.mutate(skill ? { id: skill.id, update: fields.data } : { create: { ...fields.data, assistantId } },
        { onSuccess: onClose });
    }}>
      <Label className="flex-col items-start">
        {t("name")}
        <Input required maxLength={SKILL_NAME_LIMIT} value={name} onChange={(event) => setName(event.target.value)} />
      </Label>
      <Label className="flex-col items-start">
        {t("scenario")}
        <Textarea required maxLength={SKILL_DESCRIPTION_LIMIT} className="max-h-28" placeholder={t("scenarioExample")}
          value={description} onChange={(event) => setDescription(event.target.value)} />
      </Label>
      <Label className="flex-col items-start">
        {t("body")}
        <Textarea required maxLength={SKILL_BODY_LIMIT} className="h-48 field-sizing-fixed font-mono" placeholder={t("bodyExample")}
          value={body} onChange={(event) => setBody(event.target.value)} />
      </Label>
      {children}
      {save.isError && <p role="alert" className="text-destructive">{apiErrorMessage(save.error, tErrors, "actions.saveSkill")}</p>}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>{tCommon("cancel")}</DialogClose>
        <Button type="submit" disabled={save.isPending || !fields.success}>{t(save.isPending ? "saving" : "save")}</Button>
      </DialogFooter>
    </form>
  );
}

function ImportSkill({ assistantId, onClose, children }: FormProps) {
  const t = useTranslations("Settings.Skills");
  const tCommon = useTranslations("Common");
  const tErrors = useTranslations("Errors");
  const picker = useRef<HTMLInputElement>(null);
  const preview = useSkillPreview();
  const save = useSkillChange();
  return (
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
        <span className="min-w-0 truncate text-muted-foreground">{preview.variables?.name}</span>
      </div>
      {preview.isPending && <p role="status">{t("previewing")}</p>}
      {preview.data && (
        <div className="space-y-2 wrap-anywhere">
          <p className="font-medium">{preview.data.name}</p>
          <p className="whitespace-pre-wrap text-muted-foreground">{preview.data.description}</p>
          <ul className="max-h-[35dvh] divide-y overflow-y-auto rounded-lg border px-3">
            {preview.data.files.map(({ path, kind }) => (
              <li key={path} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                <span className="min-w-0 font-mono">{path}</span>
                <span className="text-muted-foreground">{t(`files.${kind}`)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {children}
      {(preview.isError || save.isError) && (
        <p role="alert" className="text-destructive">{apiErrorMessage(preview.error ?? save.error, tErrors, "actions.importSkill")}</p>
      )}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>{tCommon("cancel")}</DialogClose>
        <Button disabled={!preview.isSuccess || save.isPending} onClick={() => {
          if (preview.isSuccess) save.mutate({ archive: preview.variables, assistantId }, { onSuccess: onClose });
        }}>{t(save.isPending ? "saving" : "confirmImport")}</Button>
      </DialogFooter>
    </div>
  );
}
