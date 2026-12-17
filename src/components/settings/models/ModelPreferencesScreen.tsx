"use client";

import { useTranslations } from "next-intl";

import { pairFromIds } from "@/components/chat/model-pick";
import ModelPicker from "@/components/chat/ModelPicker";
import SettingsCard from "@/components/settings/SettingsCard";
import SettingsRow from "@/components/settings/SettingsRow";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { useIsGuest } from "@/hooks/use-is-guest";
import {
  useModelPreferences,
  useUpdateModelPreferences,
} from "@/hooks/use-model-preferences";
import { apiErrorMessage } from "@/lib/api/error-message";
import type {
  ModelPreferencePurpose,
  ModelPreferences,
} from "@/lib/schemas/model-preferences";
import type { ComposerModelPick } from "@/stores/composer-store";

const ROWS: readonly {
  purpose: ModelPreferencePurpose;
  labelKey: "chat" | "titleGeneration" | "compression" | "translation";
  descriptionKey:
    | "chatDescription"
    | "titleGenerationDescription"
    | "compressionDescription"
    | "translationDescription";
}[] = [
  { purpose: "chat", labelKey: "chat", descriptionKey: "chatDescription" },
  {
    purpose: "title",
    labelKey: "titleGeneration",
    descriptionKey: "titleGenerationDescription",
  },
  {
    purpose: "compression",
    labelKey: "compression",
    descriptionKey: "compressionDescription",
  },
  {
    purpose: "translation",
    labelKey: "translation",
    descriptionKey: "translationDescription",
  },
];

export default function ModelPreferencesScreen() {
  const t = useTranslations("Settings.Models");
  const tErrors = useTranslations("Errors");
  const preferences = useModelPreferences();
  const update = useUpdateModelPreferences();
  const isGuest = useIsGuest();
  const rows = ROWS;
  const hasAnyPreference = rows.some((row) =>
    Boolean(preferences.data?.[row.purpose]),
  );

  function save(next: ModelPreferences) {
    update.mutate(next, {
      onError: (error) => {
        toast.add({
          type: "error",
          title: apiErrorMessage(error, tErrors, "actions.saveDefaultModel"),
        });
      },
    });
  }

  function handleChange(purpose: ModelPreferencePurpose, pick: ComposerModelPick | null) {
    save({
      ...(preferences.data ?? {}),
      [purpose]: pick
        ? { providerConfigId: pick.configId, modelId: pick.modelId }
        : null,
    });
  }

  return (
    <>
      {isGuest && <p className="text-sm text-muted-foreground">{t("guestDescription")}</p>}
      <SettingsCard>
        <div className="flex flex-col divide-y divide-border">
          {rows.map((row) => (
            <SettingsRow
              key={row.purpose}
              label={t(row.labelKey)}
              description={isGuest && row.purpose !== "chat" ? undefined : t(row.descriptionKey)}
              control={
                <ModelPicker
                  value={pairFromIds(
                    preferences.data?.[row.purpose]?.providerConfigId,
                    preferences.data?.[row.purpose]?.modelId,
                  )}
                  onChange={(pick) => handleChange(row.purpose, pick)}
                  localOnly={isGuest && row.purpose !== "chat"}
                  allowClear
                  disabled={preferences.isPending || update.isPending}
                />
              }
            />
          ))}
        </div>
      </SettingsCard>
      <div className="mt-4 flex justify-end">
        <Button
          type="button"
          variant="outline"
          disabled={
            preferences.isPending || update.isPending || !hasAnyPreference
          }
          onClick={() => save({})}
        >
          {t("resetAll")}
        </Button>
      </div>
    </>
  );
}
