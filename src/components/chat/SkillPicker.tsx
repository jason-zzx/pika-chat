"use client";

import { CheckIcon, ChevronDownIcon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { Switch } from "@/components/ui/switch";
import { usePikaNative } from "@/hooks/use-pika-native";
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

type Props = { menu: SkillMenu; onClose: () => void };

export default function SkillPicker({ menu, onClose }: Props) {
  const t = useTranslations("Chat.Skills");
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="border-b pb-1">
      <button type="button" className="flex w-full items-center gap-2 rounded-md p-2 text-base hover:bg-accent md:text-sm"
        aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <span className="font-medium">{t("title")}</span>
        <span className="ml-auto truncate text-muted-foreground">{menu.selected?.name ?? t("automatic")}</span>
        <ChevronDownIcon aria-hidden="true" className={cn("size-4 shrink-0", expanded && "rotate-180")} />
      </button>
      {expanded && <SkillOptions menu={menu} onClose={onClose} />}
    </div>
  );
}

function SkillOptions({ menu, onClose }: Props) {
  const t = useTranslations("Chat.Skills");
  const tSettings = useTranslations("Settings.Skills");
  const tErrors = useTranslations("Errors");
  const isNative = usePikaNative() !== null;
  const list = useAssistantSkills(menu.assistantId);
  const selected = menu.selected;
  const unavailable = selected && list.isSuccess && !list.data.some((row) => row.id === selected.id && row.enabled);
  function select(choice?: SkillChoice) {
    menu.onSelect(choice);
    onClose();
  }
  return (
    <div className="flex flex-col gap-1 px-2 py-1 text-sm md:text-xs">
      <p className="text-muted-foreground">{t("hint")}</p>
      <button type="button" aria-pressed={!selected} onClick={() => select()}
        className="flex min-h-9 items-center gap-2 rounded-md px-1 text-left font-medium hover:bg-accent md:text-sm">
        {t("autoLabel")}{!selected && <CheckIcon aria-hidden="true" className="size-4" />}
      </button>
      {unavailable && <p role="alert" className="text-destructive">{tErrors("skill.unavailable")}</p>}
      {list.isError ? (
        <p role="alert" className="text-destructive">
          {apiErrorMessage(list.error, tErrors, "actions.loadSkills")}{" "}
          <button type="button" className="underline" onClick={() => void list.refetch()}>{tSettings("retry")}</button>
        </p>
      ) : list.data?.length ? (
        <div className="thin-scrollbar max-h-60 divide-y overflow-y-auto">
          {list.data.map(({ id, name, description, enabled }) => (
            <div key={id} className="flex items-center gap-2 py-1">
              <button type="button" disabled={!enabled || !menu.onToggle} aria-pressed={id === selected?.id}
                aria-label={t("choose", { name })} onClick={() => select({ id, name })}
                className="flex min-w-0 flex-1 flex-col gap-1 rounded-md p-1 text-left wrap-anywhere hover:enabled:bg-accent disabled:opacity-60">
                <span className="flex w-full items-center gap-1 text-base font-medium md:text-sm">
                  {name}{id === selected?.id && <CheckIcon aria-hidden="true" className="size-4 shrink-0" />}
                </span>
                <span className="text-muted-foreground">{description}</span>
              </button>
              <Switch checked={enabled} disabled={!menu.onToggle} aria-label={t("enable", { name })}
                onCheckedChange={(checked) => menu.onToggle?.({ skillId: id, enabled: checked })} />
            </div>
          ))}
        </div>
      ) : <p>{list.isPending ? tSettings("loading") : t("empty")}</p>}
      <Link href="/settings/skills" replace={isNative} className="py-2 font-medium underline underline-offset-2" onClick={onClose}>
        {t("manage")}
      </Link>
    </div>
  );
}
