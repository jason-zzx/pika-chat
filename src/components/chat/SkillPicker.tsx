"use client";

import { useTranslations } from "next-intl";

import { Switch } from "@/components/ui/switch";
import { useAssistantSkills } from "@/hooks/use-skills";
import { apiErrorMessage } from "@/lib/api/error-message";
import type { SkillBinding, SkillSummary } from "@/lib/schemas/skill";

export type SkillChoice = Pick<SkillSummary, "id" | "name">;
export type SkillMenu = {
  assistantId: string;
  selected?: SkillChoice;
  onSelect: (skill?: SkillChoice) => void;
  onToggle?: (binding: SkillBinding) => void;
};

export default function SkillPicker({ assistantId, onToggle }: Pick<SkillMenu, "assistantId" | "onToggle">) {
  const t = useTranslations("Chat.Skills");
  const tSettings = useTranslations("Settings.Skills");
  const tErrors = useTranslations("Errors");
  const list = useAssistantSkills(assistantId);

  return (
    <div className="flex flex-col gap-1 px-1 text-sm md:text-xs">
      <p className="px-1 text-muted-foreground">{t("hint")}</p>
      {list.isError ? (
        <p role="alert" className="px-1 py-1 text-destructive">
          {apiErrorMessage(list.error, tErrors, "actions.loadSkills")}{" "}
          <button type="button" className="underline" onClick={() => void list.refetch()}>{tSettings("retry")}</button>
        </p>
      ) : list.data?.length ? (
        <div className="thin-scrollbar max-h-60 divide-y divide-border overflow-y-auto">
          {list.data.map(({ id, name, description, enabled }) => (
            <div key={id} className="flex items-center gap-2 py-1.5">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5 px-1.5 py-1 wrap-anywhere">
                <span className="truncate text-base font-medium md:text-sm">{name}</span>
                <span className="line-clamp-2 text-sm text-muted-foreground md:text-xs">{description}</span>
              </div>
              <Switch
                checked={enabled}
                disabled={!onToggle}
                aria-label={t("enable", { name })}
                onCheckedChange={(checked) => onToggle?.({ skillId: id, enabled: checked })}
              />
            </div>
          ))}
        </div>
      ) : (
        <p className="px-1 py-3 text-center text-muted-foreground">
          {list.isPending ? tSettings("loading") : t("empty")}
        </p>
      )}
    </div>
  );
}
