"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAssistantTree } from "@/hooks/use-assistant-tree";
import { useSkill, useSkillChange } from "@/hooks/use-skills";
import { apiErrorMessage } from "@/lib/api/error-message";
import {
  SKILL_BODY_LIMIT, SKILL_DESCRIPTION_LIMIT, SKILL_NAME_LIMIT, skillFieldsSchema, type Skill,
} from "@/lib/schemas/skill";
import { useComposerStore } from "@/stores/composer-store";

type EditorProps = { id?: string; onClose: () => void };

export default function SkillEditor({ id, onClose }: EditorProps) {
  const t = useTranslations("Settings.Skills");
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t(id ? "edit" : "create")}</DialogTitle>
          <DialogDescription>{t(id ? "editHint" : "createHint")}</DialogDescription>
        </DialogHeader>
        {id ? <EditSkill id={id} onClose={onClose} /> : <NewSkill onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function EditSkill({ id, onClose }: Required<EditorProps>) {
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

function NewSkill({ onClose }: Pick<EditorProps, "onClose">) {
  const tree = useAssistantTree();
  const recent = useComposerStore((state) => state.recentAssistantId);
  const assistants = tree.data?.assistants;
  const current = assistants?.find(({ id }) => id === recent) ?? assistants?.[0];
  return <SkillForm assistant={current} onClose={onClose} />;
}

function SkillForm({ skill, assistant, onClose }: {
  skill?: Skill; assistant?: { id: string; name: string }; onClose: () => void;
}) {
  const t = useTranslations("Settings.Skills");
  const tCommon = useTranslations("Common");
  const tErrors = useTranslations("Errors");
  const save = useSkillChange();
  const [name, setName] = useState(skill?.name ?? "");
  const [description, setDescription] = useState(skill?.description ?? "");
  const [body, setBody] = useState(skill?.body ?? "");
  const [enableFor, setEnableFor] = useState<string>();
  const fields = skillFieldsSchema.safeParse({ name, description, body });
  return (
    <form className="flex min-w-0 flex-col gap-4" onSubmit={(event) => {
      event.preventDefault();
      if (!fields.success || save.isPending) return;
      const assistantId = assistant?.id === enableFor ? enableFor : undefined;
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
      {assistant && (
        <Label className="cursor-pointer leading-snug wrap-anywhere">
          <Checkbox checked={enableFor === assistant.id} onCheckedChange={(checked) => setEnableFor(checked ? assistant.id : undefined)} />
          {t("enableFor", { name: assistant.name })}
        </Label>
      )}
      {save.isError && <p role="alert" className="text-destructive">{apiErrorMessage(save.error, tErrors, "actions.saveSkill")}</p>}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>{tCommon("cancel")}</DialogClose>
        <Button type="submit" disabled={save.isPending || !fields.success}>{t(save.isPending ? "saving" : "save")}</Button>
      </DialogFooter>
    </form>
  );
}
