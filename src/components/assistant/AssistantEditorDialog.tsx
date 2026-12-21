"use client";

import { useTranslations } from "next-intl";
import { useState, type SubmitEvent } from "react";

import ModelPicker from "@/components/chat/ModelPicker";
import { findAvailableModel, pairFromIds, sameModelPick } from "@/components/chat/model-pick";
import { useAvailableModels } from "@/components/provider/use-available-models";
import { useIsGuest } from "@/hooks/use-is-guest";
import { useModelPreferences } from "@/hooks/use-model-preferences";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { apiErrorMessage } from "@/lib/api/error-message";
import {
  DEFAULT_ASSISTANT_ICON,
  type Assistant,
  type CreateAssistantInput,
} from "@/lib/schemas/assistant";
import type { ComposerModelPick } from "@/stores/composer-store";

import AssistantEmojiPicker from "./AssistantEmojiPicker";
import {
  useCreateAssistant,
  useUpdateAssistant,
} from "./use-assistants";

function optionalNumber(value: string): number | null {
  return value.trim() === "" ? null : Number(value);
}

type AssistantEditorDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  assistant: Assistant | null;
};

export default function AssistantEditorDialog({
  open,
  onOpenChange,
  assistant,
}: AssistantEditorDialogProps) {
  const t = useTranslations("Assistant");
  const tErrors = useTranslations("Errors");
  const guest = useIsGuest();
  const isEdit = assistant !== null;
  const models = useAvailableModels();
  const modelPreferences = useModelPreferences();
  const create = useCreateAssistant();
  const update = useUpdateAssistant();
  const pair = pairFromIds(
    assistant?.defaultProviderConfigId,
    assistant?.defaultModelId,
  );
  const storedIsAvailable =
    !pair ||
    !models.data ||
    models.data.some((model) => sameModelPick(model, pair));
  // Create mode only: prefill from the user's `chat` default-model
  // preference (skipped when the preferred model is no longer available).
  const preferencePair = !isEdit
    ? pairFromIds(
        modelPreferences.data?.chat?.providerConfigId,
        modelPreferences.data?.chat?.modelId,
      )
    : null;
  const derivedPick =
    pair && storedIsAvailable
      ? pair
      : preferencePair &&
          models.data?.some((model) => sameModelPick(model, preferencePair))
        ? preferencePair
        : null;

  const [name, setName] = useState(assistant?.name ?? "");
  const [icon, setIcon] = useState(assistant?.icon ?? DEFAULT_ASSISTANT_ICON);
  const [systemPrompt, setSystemPrompt] = useState(
    assistant?.systemPrompt ?? "",
  );
  const [temperature, setTemperature] = useState(
    assistant?.temperature?.toString() ?? "",
  );
  const [topP, setTopP] = useState(assistant?.topP?.toString() ?? "");
  const [contextMessageLimit, setContextMessageLimit] = useState(
    assistant?.contextMessageLimit?.toString() ?? "",
  );
  const [modelOverride, setModelOverride] = useState<
    ComposerModelPick | null | undefined
  >(undefined);
  const [error, setError] = useState<string | null>(null);
  const modelValue = modelOverride === undefined ? derivedPick : modelOverride;

  const pending = create.isPending || update.isPending;

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const saveModel = !guest || !isEdit || !sameModelPick(pair, modelValue);
    const selected = guest && saveModel ? findAvailableModel(models.data, modelValue) : undefined;
    if (guest && saveModel && modelValue && !selected) {
      setError(tErrors("model.notAvailable"));
      return;
    }
    const localModel = selected?.provenance === "own"
      ? { providerConfigId: selected.configId, modelId: selected.modelId } : null;
    const trimmedPrompt = systemPrompt.trim();
    const input: CreateAssistantInput = {
      name: name.trim(),
      icon: icon.trim(),
      systemPrompt: trimmedPrompt.length > 0 ? trimmedPrompt : null,
      ...(saveModel && {
        defaultProviderConfigId: localModel ? null : modelValue?.configId ?? null,
        defaultModelId: localModel ? null : modelValue?.modelId ?? null,
      }),
      temperature: optionalNumber(temperature),
      topP: optionalNumber(topP),
      contextMessageLimit: optionalNumber(contextMessageLimit),
    };
    setError(null);
    try {
      if (isEdit) {
        await update.mutateAsync({ id: assistant.id, input, ...(guest && saveModel && { localModel }) });
      } else {
        await create.mutateAsync({ ...input, ...(guest && { localModel }) });
      }
      onOpenChange(false);
    } catch (caught) {
      setError(apiErrorMessage(caught, tErrors, "actions.saveAssistant"));
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem-2*max(env(safe-area-inset-top),env(safe-area-inset-bottom)))] overflow-y-auto sm:max-w-md">
        <form
          className="grid gap-4"
          onSubmit={(event) => void handleSubmit(event)}
        >
          <DialogHeader>
            <DialogTitle>
              {isEdit ? t("editTitle") : t("newTitle")}
            </DialogTitle>
            <DialogDescription>{t("description")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1">
            <Label htmlFor="assistant-name">{t("nameLabel")}</Label>
            <Input
              id="assistant-name"
              name="name"
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="assistant-icon">{t("emojiLabel")}</Label>
            <AssistantEmojiPicker
              id="assistant-icon"
              value={icon}
              onChange={setIcon}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="assistant-prompt">{t("systemPromptLabel")}</Label>
            <Textarea
              id="assistant-prompt"
              name="systemPrompt"
              value={systemPrompt}
              onChange={(event) => setSystemPrompt(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="assistant-model">{t("defaultModelLabel")}</Label>
            <ModelPicker
              id="assistant-model"
              value={modelValue}
              onChange={setModelOverride}
              allowClear
            />
            {models.data && pair && !storedIsAvailable ? (
              <p className="text-sm text-muted-foreground">
                {t("staleModel")}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1">
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor="assistant-temperature">
                  {t("temperatureLabel")}
                </Label>
                <Input
                  id="assistant-temperature"
                  name="temperature"
                  type="number"
                  min={0}
                  max={2}
                  step={0.01}
                  placeholder={t("defaultPlaceholder")}
                  value={temperature}
                  onChange={(event) => setTemperature(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="assistant-top-p">{t("topPLabel")}</Label>
                <Input
                  id="assistant-top-p"
                  name="topP"
                  type="number"
                  min={0}
                  max={1}
                  step={0.01}
                  placeholder={t("defaultPlaceholder")}
                  value={topP}
                  onChange={(event) => setTopP(event.target.value)}
                />
              </div>
            </div>
            <p className="text-sm text-muted-foreground">{t("samplingHint")}</p>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="assistant-context-limit">
              {t("contextMessageLimitLabel")}
            </Label>
            <Input
              id="assistant-context-limit"
              name="contextMessageLimit"
              type="number"
              min={0}
              placeholder={t("unlimitedPlaceholder")}
              value={contextMessageLimit}
              onChange={(event) => setContextMessageLimit(event.target.value)}
            />
            <p className="text-sm text-muted-foreground">
              {t("contextMessageLimitHint")}
            </p>
          </div>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? t("saving") : t("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
