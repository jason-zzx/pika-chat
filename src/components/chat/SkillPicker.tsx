"use client";

import { CheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Switch } from "@/components/ui/switch";
import { useAssistantSkills } from "@/hooks/use-skills";
import { apiErrorMessage } from "@/lib/api/error-message";
import type { SkillBinding, SkillSummary } from "@/lib/schemas/skill";
import { cn } from "@/lib/utils";

export type SkillChoice = Pick<SkillSummary, "id" | "name">;
export type SkillMenu = {
  assistantId: string;
  selected?: SkillChoice;
  onSelect: (skill?: SkillChoice) => void;
  onToggle?: (binding: SkillBinding) => void;
};

type SkillPickerProps = {
  menu: SkillMenu;
  onClose: () => void;
};

export default function SkillPicker({ menu, onClose }: SkillPickerProps) {
  const t = useTranslations("Chat.Skills");
  const tSettings = useTranslations("Settings.Skills");
  const tErrors = useTranslations("Errors");
  const list = useAssistantSkills(menu.assistantId);
  const selected = menu.selected;
  const unavailable = selected && list.isSuccess && !list.data.some((row) => row.id === selected.id && row.enabled);

  function select(choice?: SkillChoice) {
    menu.onSelect(choice);
    onClose();
  }

  return (
    <div className="flex flex-col gap-1 px-1 text-sm md:text-xs">
      <p className="px-1 text-muted-foreground">{t("hint")}</p>
      <button
        type="button"
        aria-pressed={!selected}
        onClick={() => select()}
        className={cn(
          "flex min-h-9 items-center gap-2 rounded-md px-2 text-left text-base font-medium hover:bg-accent hover:text-accent-foreground md:min-h-8 md:text-sm",
          !selected && "bg-accent/70 text-accent-foreground",
        )}
      >
        <span className="min-w-0 flex-1 truncate">{t("autoLabel")}</span>
        {!selected && <CheckIcon aria-hidden="true" className="size-4 shrink-0" />}
      </button>
      {unavailable && <p role="alert" className="px-1 text-destructive">{tErrors("skill.unavailable")}</p>}
      {list.isError ? (
        <p role="alert" className="px-1 py-1 text-destructive">
          {apiErrorMessage(list.error, tErrors, "actions.loadSkills")}{" "}
          <button type="button" className="underline" onClick={() => void list.refetch()}>{tSettings("retry")}</button>
        </p>
      ) : list.data?.length ? (
        <div className="thin-scrollbar max-h-60 divide-y divide-border overflow-y-auto">
          {list.data.map(({ id, name, description, enabled }) => (
            <div key={id} className="flex items-center gap-2 py-1.5">
              <button
                type="button"
                disabled={!enabled || !menu.onToggle}
                aria-pressed={id === selected?.id}
                aria-label={t("choose", { name })}
                onClick={() => select({ id, name })}
                className={cn(
                  "flex min-w-0 flex-1 flex-col gap-0.5 rounded-md px-1.5 py-1 text-left wrap-anywhere hover:enabled:bg-accent disabled:opacity-60",
                  id === selected?.id && "bg-accent/70",
                )}
              >
                <span className="flex w-full items-center gap-1.5 text-base font-medium md:text-sm">
                  <span className="truncate">{name}</span>
                  {id === selected?.id && <CheckIcon aria-hidden="true" className="size-4 shrink-0" />}
                </span>
                <span className="line-clamp-2 text-sm text-muted-foreground md:text-xs">{description}</span>
              </button>
              <Switch
                checked={enabled}
                disabled={!menu.onToggle}
                aria-label={t("enable", { name })}
                onCheckedChange={(checked) => menu.onToggle?.({ skillId: id, enabled: checked })}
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
