"use client";

import { BrainIcon, ImageIcon, TypeIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, type ReactNode, type SubmitEvent } from "react";

import ModelVendorIcon from "@/components/provider/ModelVendorIcon";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { apiErrorMessage } from "@/lib/api/error-message";
import {
  isModelVendorKey,
  MODEL_VENDOR_KEYS,
  MODEL_VENDOR_LABELS,
} from "@/lib/model-vendor";
import {
  DEFAULT_MODEL_CONTEXT_TOKENS,
  DEFAULT_MODEL_OUTPUT_TOKENS,
  isReasoningEffortChoice,
  REASONING_EFFORT_CHOICES,
  SEEDED_REASONING_OPTIONS,
  type AddProviderModelInput,
  type ProviderModel,
  type ReasoningEffortChoice,
} from "@/lib/schemas/provider";
import { cn } from "@/lib/utils";

import { ModalityIcon } from "./model-capabilities";
import {
  useAddProviderModel,
  useUpdateProviderModel,
} from "./use-provider-configs";

const INPUT_MODALITIES = ["text", "image", "audio", "video", "pdf"] as const;
const OUTPUT_MODALITIES = ["text", "image"] as const;
// Not ModalityIcon: its image glyph is the vision-input eye.
const OUTPUT_MODALITY_ICONS = { text: TypeIcon, image: ImageIcon };

// Hoisted wire tokens (i18next/no-literal-string): dirty-field keys.
const FIELD_CONTEXT_TOKENS = "contextTokens";
const FIELD_OUTPUT_TOKENS = "outputTokens";
const FIELD_OUTPUT_MODALITIES = "outputModalities";
const FIELD_REASONING = "reasoning";
const FIELD_VENDOR_KEY = "vendorKey";

type ModelEditorDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  configId: string;
  /** Omit to switch into create mode with an editable model id. */
  model?: ProviderModel;
};

/** Chip-style toggle used for modalities, reasoning, and effort options. */
function ToggleChip({
  pressed,
  onToggle,
  children,
  disabled,
}: {
  pressed: boolean;
  onToggle: (next: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={() => onToggle(!pressed)}
      className={cn(
        "flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm leading-none transition-colors",
        pressed
          ? "border-primary/60 bg-primary/15 text-foreground"
          : "border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

/** Copy of `set` with `value` added (`on`) or removed. */
function toggled<T>(set: Set<T>, value: T, on: boolean): Set<T> {
  const next = new Set(set);
  next.delete(value);
  return on ? next.add(value) : next;
}

export default function ModelEditorDialog({
  open,
  onOpenChange,
  configId,
  model,
}: ModelEditorDialogProps) {
  const isCreate = model === undefined;
  const t = useTranslations("Provider");
  const tErrors = useTranslations("Errors");
  const updateModel = useUpdateProviderModel();
  const addModel = useAddProviderModel();
  const [modelId, setModelId] = useState("");
  const [contextTokens, setContextTokens] = useState(
    String(model?.contextTokens ?? DEFAULT_MODEL_CONTEXT_TOKENS),
  );
  const [outputTokens, setOutputTokens] = useState(
    String(model?.outputTokens ?? DEFAULT_MODEL_OUTPUT_TOKENS),
  );
  const [inputModalities, setInputModalities] = useState(
    () => new Set(model?.inputModalities ?? ["text"]),
  );
  const [outputModalities, setOutputModalities] = useState(
    () => new Set(model?.outputModalities ?? ["text"]),
  );
  const [reasoning, setReasoning] = useState(model?.reasoning ?? false);
  const [reasoningOptions, setReasoningOptions] = useState(
    () =>
      new Set(
        model?.reasoningOptions.filter(isReasoningEffortChoice) ??
          SEEDED_REASONING_OPTIONS,
      ),
  );
  const [vendorKey, setVendorKey] = useState(model?.vendorKey ?? "");
  // Create mode only sends fields the user touched, so catalog metadata for
  // the model id still wins for everything else.
  const [dirty, setDirty] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const pending = updateModel.isPending || addModel.isPending;

  function markDirty(field: string) {
    setDirty((current) => {
      if (current.has(field)) {
        return current;
      }
      const next = new Set(current);
      next.add(field);
      return next;
    });
  }

  function toggleModality(modality: string, checked: boolean) {
    markDirty("inputModalities");
    setInputModalities((current) => toggled(current, modality, checked));
  }

  function toggleOutputModality(modality: string, checked: boolean) {
    markDirty(FIELD_OUTPUT_MODALITIES);
    setOutputModalities((current) => toggled(current, modality, checked));
  }

  function toggleEffort(option: ReasoningEffortChoice, checked: boolean) {
    markDirty("reasoning");
    setReasoningOptions((current) => toggled(current, option, checked));
  }

  // Accepts "128000", "128,000", "1 048 576", "128k", "1.5M". k/m are
  // decimal (128k = 128000), matching how vendors advertise limits. The
  // fraction is shifted as digits, not multiplied, so 1.1k is exactly 1100.
  function parsePositiveTokens(value: string): number | null {
    const match = /^(\d+)(?:\.(\d+))?([km])?$/.exec(
      value.toLowerCase().replace(/[\s,，_]/g, ""),
    );
    if (!match) {
      return null;
    }
    const scale = match[3] === "k" ? 3 : match[3] === "m" ? 6 : 0;
    const fraction = match[2] ?? "";
    if (fraction.length > scale) {
      return null;
    }
    const parsed = Number(`${match[1]}${fraction.padEnd(scale, "0")}`);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }

  function orderedModalities(): string[] {
    return INPUT_MODALITIES.filter((modality) => inputModalities.has(modality));
  }

  function orderedEfforts(): ReasoningEffortChoice[] {
    return REASONING_EFFORT_CHOICES.filter((option) =>
      reasoningOptions.has(option),
    );
  }

  async function handleCreate(
    parsedContext: number,
    parsedOutput: number,
    modalities: string[],
    outputs: string[],
  ) {
    const trimmedId = modelId.trim();
    if (trimmedId.length === 0) {
      return;
    }
    const input: AddProviderModelInput = { modelId: trimmedId };
    if (dirty.has(FIELD_CONTEXT_TOKENS)) {
      input.contextTokens = parsedContext;
    }
    if (dirty.has(FIELD_OUTPUT_TOKENS)) {
      input.outputTokens = parsedOutput;
    }
    if (dirty.has("inputModalities")) {
      input.inputModalities = modalities;
    }
    if (dirty.has(FIELD_OUTPUT_MODALITIES)) {
      input.outputModalities = outputs;
    }
    if (dirty.has("reasoning")) {
      input.reasoning = reasoning;
      input.reasoningOptions = reasoning
        ? orderedEfforts()
        : [];
    }
    if (dirty.has("vendorKey")) {
      input.vendorKey = isModelVendorKey(vendorKey) ? vendorKey : null;
    }
    await addModel.mutateAsync({ configId, input });
  }

  async function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsedContext = parsePositiveTokens(contextTokens);
    if (parsedContext === null) {
      setError(t("invalidContext"));
      return;
    }
    const parsedOutput = parsePositiveTokens(outputTokens);
    if (parsedOutput === null) {
      setError(t("invalidOutputTokens"));
      return;
    }
    const modalities = orderedModalities();
    if (modalities.length === 0) {
      setError(t("invalidModalities"));
      return;
    }
    const outputs = OUTPUT_MODALITIES.filter((modality) =>
      outputModalities.has(modality),
    );
    if (outputs.length === 0) {
      setError(t("invalidOutputModalities"));
      return;
    }
    setError(null);
    try {
      if (isCreate) {
        await handleCreate(parsedContext, parsedOutput, modalities, outputs);
      } else {
        const options = reasoning
          ? orderedEfforts()
          : (model?.reasoningOptions ?? []);
        await updateModel.mutateAsync({
          configId,
          modelId: model?.modelId ?? "",
          input: {
            contextTokens: parsedContext,
            outputTokens: parsedOutput,
            inputModalities: modalities,
            outputModalities: outputs,
            reasoning,
            reasoningOptions: reasoning
              ? options.length > 0
                ? options
                : [...SEEDED_REASONING_OPTIONS]
              : undefined,
            vendorKey: isModelVendorKey(vendorKey) ? vendorKey : null,
          },
        });
      }
      onOpenChange(false);
    } catch (caught) {
      setError(
        apiErrorMessage(
          caught,
          tErrors,
          isCreate ? "actions.addModel" : "actions.saveModel",
        ),
      );
    }
  }

  async function handleReset() {
    if (!model) {
      return;
    }
    setError(null);
    try {
      const next = await updateModel.mutateAsync({
        configId,
        modelId: model.modelId,
        input: { resetFromCatalog: true },
      });
      setContextTokens(String(next.contextTokens));
      setOutputTokens(String(next.outputTokens));
      setInputModalities(new Set(next.inputModalities));
      setOutputModalities(new Set(next.outputModalities));
      setReasoning(next.reasoning);
      setReasoningOptions(
        new Set(next.reasoningOptions.filter(isReasoningEffortChoice)),
      );
      setVendorKey(next.vendorKey ?? "");
    } catch (caught) {
      setError(apiErrorMessage(caught, tErrors, "actions.resetFromCatalog"));
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => void handleSubmit(event)}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {isCreate ? (
                t("addModel")
              ) : (
                <>
                  <ModelVendorIcon
                    modelId={model.modelId}
                    vendorKey={vendorKey.length > 0 ? vendorKey : model.vendorKey}
                  />
                  {model.modelId}
                </>
              )}
            </DialogTitle>
            <DialogDescription>
              {isCreate ? t("addModelDescription") : t("contextDescription")}
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-4">
            {isCreate ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="model-id">{t("modelIdLabel")}</Label>
                <Input
                  id="model-id"
                  required
                  value={modelId}
                  placeholder={t("modelIdPlaceholder")}
                  onChange={(event) => setModelId(event.currentTarget.value)}
                />
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="model-context">{t("contextTokensLabel")}</Label>
                <Input
                  id="model-context"
                  value={contextTokens}
                  onChange={(event) => {
                    markDirty(FIELD_CONTEXT_TOKENS);
                    setContextTokens(event.currentTarget.value);
                  }}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="model-output">{t("outputTokensLabel")}</Label>
                <Input
                  id="model-output"
                  value={outputTokens}
                  onChange={(event) => {
                    markDirty(FIELD_OUTPUT_TOKENS);
                    setOutputTokens(event.currentTarget.value);
                  }}
                />
              </div>
            </div>

            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium">
                {t("inputModalitiesLabel")}
              </legend>
              <div className="flex flex-wrap gap-1.5">
                {INPUT_MODALITIES.map((modality) => (
                  <ToggleChip
                    key={modality}
                    pressed={inputModalities.has(modality)}
                    onToggle={(next) => toggleModality(modality, next)}
                  >
                    <ModalityIcon modality={modality} className="size-3.5" />
                    {modality}
                  </ToggleChip>
                ))}
              </div>
            </fieldset>

            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium">
                {t("outputModalitiesLabel")}
              </legend>
              <div className="flex flex-wrap gap-1.5">
                {OUTPUT_MODALITIES.map((modality) => {
                  const Icon = OUTPUT_MODALITY_ICONS[modality];
                  return (
                    <ToggleChip
                      key={modality}
                      pressed={outputModalities.has(modality)}
                      onToggle={(next) => toggleOutputModality(modality, next)}
                    >
                      <Icon className="size-3.5" />
                      {modality}
                    </ToggleChip>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">
                {t("outputModalitiesHint")}
              </p>
            </fieldset>

            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium">
                {t("supportsReasoning")}
              </legend>
              <div className="flex flex-wrap gap-1.5">
                <ToggleChip
                  pressed={reasoning}
                  onToggle={(next) => {
                    markDirty(FIELD_REASONING);
                    setReasoning(next);
                  }}
                >
                  <BrainIcon className="size-3.5" />
                  {reasoning ? t("reasoningOn") : t("reasoningOff")}
                </ToggleChip>
              </div>
              {reasoning ? (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {REASONING_EFFORT_CHOICES.map((option) => (
                    <ToggleChip
                      key={option}
                      pressed={reasoningOptions.has(option)}
                      onToggle={(next) => toggleEffort(option, next)}
                    >
                      {option}
                    </ToggleChip>
                  ))}
                </div>
              ) : null}
            </fieldset>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="model-vendor">{t("vendorIconLabel")}</Label>
              <Select
                // eslint-disable-next-line i18next/no-literal-string -- "auto" vendor wire sentinel, not copy
                value={vendorKey.length > 0 ? vendorKey : "auto"}
                onValueChange={(next) => {
                  if (typeof next !== "string") {
                    return;
                  }
                  markDirty(FIELD_VENDOR_KEY);
                  setVendorKey(next === "auto" ? "" : next);
                }}
              >
                <SelectTrigger id="model-vendor" className="w-full">
                  <SelectValue placeholder={t("auto")}>
                    {isModelVendorKey(vendorKey)
                      ? MODEL_VENDOR_LABELS[vendorKey]
                      : t("auto")}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {/* eslint-disable-next-line i18next/no-literal-string -- select wire value, not copy */}
                  <SelectItem value="auto">{t("auto")}</SelectItem>
                  {MODEL_VENDOR_KEYS.map((key) => (
                    <SelectItem key={key} value={key}>
                      <span className="flex items-center gap-2">
                        <ModelVendorIcon
                          modelId={isCreate ? modelId : model.modelId}
                          vendorKey={key}
                        />
                        {MODEL_VENDOR_LABELS[key]}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {error ? <p className="text-sm text-destructive">{error}</p> : null}

          <DialogFooter>
            {isCreate ? null : (
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => {
                  void handleReset();
                }}
              >
                {t("resetFromCatalog")}
              </Button>
            )}
            <Button type="submit" disabled={pending}>
              {pending ? t("saving") : isCreate ? t("add") : t("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
