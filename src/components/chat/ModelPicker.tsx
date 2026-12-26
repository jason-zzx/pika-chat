"use client";

import { BrainIcon, ChevronDownIcon, EyeIcon, ImageIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { useAvailableModels } from "@/components/provider/use-available-models";
import ModelVendorIcon from "@/components/provider/ModelVendorIcon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverTrigger,
} from "@/components/ui/popover";
import { SharedTooltip } from "@/components/ui/tooltip";
import { usePikaNative } from "@/hooks/use-pika-native";
import { isImageGenerationModel } from "@/lib/image-capabilities";
import {
  formatContextTokens,
  modelHasVision,
  resolvedVendorKey,
} from "@/lib/model-vendor";
import { cn } from "@/lib/utils";
import type { ComposerModelPick } from "@/stores/composer-store";

import ComposerPickerContent from "./ComposerPickerContent";
import {
  findAvailableModel,
  groupAvailableModels,
  modelGroupHeading,
  modelMatchesQuery,
  sameModelPick,
} from "./model-pick";

type ModelPickerProps = {
  value: ComposerModelPick | null;
  onChange: (value: ComposerModelPick | null) => void;
  disabled?: boolean;
  allowClear?: boolean;
  localOnly?: boolean;
  id?: string;
  /** Show only the vendor icon in the collapsed trigger. */
  iconOnly?: boolean;
};

export default function ModelPicker({
  value,
  onChange,
  disabled = false,
  allowClear = false,
  localOnly = false,
  id,
  iconOnly = false,
}: ModelPickerProps) {
  const t = useTranslations("Chat.Pickers");
  const native = usePikaNative();
  const models = useAvailableModels();
  const available = localOnly
    ? (models.data ?? []).filter((model) => model.provenance === "own")
    : models.data ?? [];
  const selected = findAvailableModel(available, value);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const filtered = available.filter((model) => modelMatchesQuery(model, query));
  const groups = groupAvailableModels(filtered);
  const pickerDisabled = disabled || models.isPending;
  const triggerLabel = selected?.modelId ?? t(localOnly ? "automatic" : "selectModel");

  const mobile = native?.mobile;

  function closeAndSelect(next: ComposerModelPick | null) {
    onChange(next);
    setOpen(false);
    setQuery("");
  }

  const triggerContent = (
    <>
      {iconOnly ? (
        <ModelVendorIcon
          modelId={selected?.modelId ?? ""}
          vendorKey={selected?.vendorKey ?? null}
        />
      ) : (
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          {selected ? (
            <>
              <ModelVendorIcon
                modelId={selected.modelId}
                vendorKey={selected.vendorKey}
              />
              <span className="truncate">{selected.modelId}</span>
            </>
          ) : (
            triggerLabel
          )}
        </span>
      )}
      {!iconOnly ? (
        <ChevronDownIcon
          aria-hidden="true"
          className="size-4 text-muted-foreground"
        />
      ) : null}
    </>
  );

  const triggerClassName = cn(
    "max-w-full bg-transparent font-normal",
    iconOnly
      ? "size-9 md:size-7 [&_svg]:size-5 md:[&_svg]:size-4"
      : "justify-between gap-1.5",
  );

  const tooltipPayload = iconOnly
    ? selected
      ? `${selected.modelId} · ${selected.configName}`
      : triggerLabel
    : undefined;

  if (mobile) {
    const handleClick = () => {
      void mobile
        .openListSheet({
          kind: "models",
          title: t("selectModel"),
          searchPlaceholder: t("searchModels"),
          allowClear,
          clearLabel: allowClear
            ? t(localOnly ? "automatic" : "noDefaultModel")
            : undefined,
          selectedValue: selected
            ? `${selected.configId}\0${selected.modelId}`
            : null,
          emptyLabel: t("noModelsAvailable"),
          noMatchLabel: t("noMatchingModels"),
          groups: groups.map((group) => {
            const heading = modelGroupHeading(group);
            return {
              configId: group.configId,
              heading:
                heading.kind === "shared"
                  ? t("sharedConfig", { configName: heading.configName })
                  : heading.configName,
              items: group.models.map((model) => ({
                value: `${model.configId}\0${model.modelId}`,
                modelId: model.modelId,
                vendorKey: resolvedVendorKey(model.vendorKey, model.modelId),
                contextLabel: formatContextTokens(model.contextTokens),
                hasVision: modelHasVision(model.inputModalities),
                reasoning: model.reasoning,
                generatesImages: isImageGenerationModel(model.outputModalities),
              })),
            };
          }),
        })
        .then((result) => {
          if (!result) return;
          if (result.value === null) {
            onChange(null);
            return;
          }
          const picked = available.find(
            (model) => `${model.configId}\0${model.modelId}` === result.value,
          );
          if (picked) {
            onChange({ configId: picked.configId, modelId: picked.modelId });
          }
        });
    };
    return (
      <SharedTooltip
        id={id}
        disabled={!iconOnly}
        payload={tooltipPayload}
        render={
          <Button
            type="button"
            variant="outline"
            size={iconOnly ? "icon-sm" : "sm"}
            disabled={pickerDisabled}
            aria-label={iconOnly ? triggerLabel : undefined}
            className={triggerClassName}
            onClick={handleClick}
          />
        }
      >
        {triggerContent}
      </SharedTooltip>
    );
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setQuery("");
        }
      }}
    >
      <SharedTooltip
        id={id}
        disabled={!iconOnly}
        payload={tooltipPayload}
        render={
          <PopoverTrigger
            disabled={pickerDisabled}
            aria-label={iconOnly ? triggerLabel : undefined}
            render={
              <Button
                type="button"
                variant="outline"
                size={iconOnly ? "icon-sm" : "sm"}
                // bg-transparent matches the Select-based pickers on the muted
                // composer container (outline variant defaults to bg-background).
                className={triggerClassName}
              />
            }
          />
        }
      >
        {triggerContent}
      </SharedTooltip>
      <ComposerPickerContent
        side={iconOnly ? "top" : "bottom"}
        className="w-80 gap-2"
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            event.target instanceof HTMLInputElement
          ) {
            event.preventDefault();
          }
        }}
      >
        <Input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("searchModels")}
          aria-label={t("searchModels")}
          autoComplete="off"
        />
        {/* relative: popup enter/exit animations apply a transform, making
            the popup the containing block of this list's sr-only icons and
            flashing a second scrollbar. Keep them inside this scroller. */}
        <div className="relative max-h-64 overflow-y-auto">
          {allowClear ? (
            <button
              type="button"
              className={cn(
                "mb-1 w-full rounded-md px-2.5 py-2 text-left text-base hover:bg-accent hover:text-accent-foreground md:px-2 md:py-1.5 md:text-sm",
                value === null && "bg-primary/12 hover:bg-primary/20",
              )}
              onClick={() => closeAndSelect(null)}
            >
              {t(localOnly ? "automatic" : "noDefaultModel")}
            </button>
          ) : null}
          {available.length === 0 ? (
            <p className="px-2.5 py-3 text-base text-muted-foreground md:px-2 md:text-sm">
              {t("noModelsAvailable")}
            </p>
          ) : groups.length === 0 ? (
            <p className="px-2.5 py-3 text-base text-muted-foreground md:px-2 md:text-sm">
              {t("noMatchingModels")}
            </p>
          ) : (
            groups.map((group) => {
              const heading = modelGroupHeading(group);
              return (
                <div key={group.configId} className="mb-1.5 md:mb-1">
                  <p className="px-2.5 py-1.5 text-sm font-medium text-muted-foreground md:px-2 md:py-1 md:text-xs">
                    {heading.kind === "shared"
                      ? t("sharedConfig", { configName: heading.configName })
                      : heading.configName}
                  </p>
                  {group.models.map((model) => {
                    const pick = {
                      configId: model.configId,
                      modelId: model.modelId,
                    };
                    const isSelected = sameModelPick(value, pick);
                    const contextLabel = formatContextTokens(model.contextTokens);
                    const hasVision = modelHasVision(model.inputModalities);
                    const generatesImages =
                      isImageGenerationModel(model.outputModalities);
                    const hasCues =
                      contextLabel !== null ||
                      hasVision ||
                      model.reasoning ||
                      generatesImages;
                    return (
                      <button
                        key={`${model.configId}::${model.modelId}`}
                        type="button"
                        className={cn(
                          "flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-base hover:bg-accent hover:text-accent-foreground md:px-2 md:py-1.5 md:text-sm",
                          isSelected && "bg-primary/12 hover:bg-primary/20",
                        )}
                        onClick={() => closeAndSelect(pick)}
                      >
                        <ModelVendorIcon
                          modelId={model.modelId}
                          vendorKey={model.vendorKey}
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {model.modelId}
                        </span>
                        {hasCues ? (
                          <span className="flex shrink-0 items-center gap-1 text-sm text-muted-foreground md:text-xs">
                            {contextLabel !== null ? (
                              <span>{contextLabel}</span>
                            ) : null}
                            {[
                              hasVision && { label: t("vision"), Icon: EyeIcon },
                              model.reasoning && {
                                label: t("reasoning"),
                                Icon: BrainIcon,
                              },
                              generatesImages && {
                                label: t("imageGeneration"),
                                Icon: ImageIcon,
                              },
                            ].map((cue) =>
                              cue ? (
                                <SharedTooltip
                                  key={cue.label}
                                  payload={cue.label}
                                  render={<span className="flex items-center" />}
                                >
                                  <cue.Icon
                                    aria-hidden="true"
                                    className="size-3.5"
                                  />
                                  <span className="sr-only">{cue.label}</span>
                                </SharedTooltip>
                              ) : null,
                            )}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>
      </ComposerPickerContent>
    </Popover>
  );
}
