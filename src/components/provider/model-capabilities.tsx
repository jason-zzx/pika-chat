"use client";

import {
  AudioLinesIcon,
  BrainIcon,
  FileTextIcon,
  EyeIcon,
  ImageIcon,
  TypeIcon,
  VideoIcon,
} from "lucide-react";
import type { ComponentType } from "react";

import { SharedTooltip } from "@/components/ui/tooltip";
import { isImageGenerationModel } from "@/lib/image-capabilities";
import type { ProviderModel } from "@/lib/schemas/provider";
import { cn } from "@/lib/utils";

// Hoisted maps: modality tokens are data values, not copy.
const REASONING_LABEL = "reasoning";
const IMAGE_OUTPUT_LABEL = "image output";

// Same vision cue as the chat ModelPicker: an eye icon for image input.
const MODALITY_ICONS: Record<string, ComponentType<{ className?: string }>> = {
  text: TypeIcon,
  image: EyeIcon,
  audio: AudioLinesIcon,
  video: VideoIcon,
  pdf: FileTextIcon,
};

export function ModalityIcon({
  modality,
  className,
}: {
  modality: string;
  className?: string;
}) {
  const Icon = MODALITY_ICONS[modality];
  if (!Icon) {
    return null;
  }
  return <Icon className={className} />;
}

/**
 * Read-only capability glyphs for a model row: reasoning plus every non-text
 * input modality. Each icon carries its token as a tooltip/accessible label.
 */
export function ModelCapabilityIcons({
  model,
  className,
}: {
  model: ProviderModel;
  className?: string;
}) {
  const extras = model.inputModalities.filter(
    (modality) => modality !== "text",
  );
  const generatesImages = isImageGenerationModel(model.outputModalities);
  if (!model.reasoning && extras.length === 0 && !generatesImages) {
    return null;
  }
  return (
    <span
      className={cn(
        "flex shrink-0 items-center gap-1.5 text-muted-foreground",
        className,
      )}
    >
      {model.reasoning ? (
        <SharedTooltip
          payload={REASONING_LABEL}
          render={<span aria-label={REASONING_LABEL} />}
        >
          <BrainIcon aria-hidden="true" className="size-3.5" />
        </SharedTooltip>
      ) : null}
      {generatesImages ? (
        <SharedTooltip
          payload={IMAGE_OUTPUT_LABEL}
          render={<span aria-label={IMAGE_OUTPUT_LABEL} />}
        >
          <ImageIcon aria-hidden="true" className="size-3.5" />
        </SharedTooltip>
      ) : null}
      {extras.map((modality) => (
        <SharedTooltip
          key={modality}
          payload={modality}
          render={<span aria-label={modality} />}
        >
          <ModalityIcon
            modality={modality}
            className="size-3.5"
          />
        </SharedTooltip>
      ))}
    </span>
  );
}
