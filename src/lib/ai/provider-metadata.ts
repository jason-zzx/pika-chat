import {
  SEEDED_REASONING_OPTIONS,
  type AddProviderModelInput,
  type ModelMetadataFields,
  type SyncProviderModelsInput,
  type UpdateProviderModelInput,
} from "@/lib/schemas/provider";

export function addedMetadata(input: AddProviderModelInput, fill: ModelMetadataFields) {
  return Object.entries(input).some(([key, value]) => key !== "modelId" && value !== undefined)
    ? editedMetadata(input, fill)
    : fill;
}

export function editedMetadata(input: UpdateProviderModelInput, current: ModelMetadataFields): ModelMetadataFields {
  let next: ModelMetadataFields = {
    contextTokens: input.contextTokens ?? current.contextTokens,
    outputTokens: input.outputTokens ?? current.outputTokens,
    inputModalities: input.inputModalities ?? current.inputModalities,
    outputModalities: input.outputModalities ?? current.outputModalities,
    reasoning: input.reasoning ?? current.reasoning,
    reasoningOptions: input.reasoningOptions ?? current.reasoningOptions,
    vendorKey:
      input.vendorKey === undefined ? current.vendorKey : input.vendorKey,
    metadataSource: "user",
  };
  if (next.reasoning && next.reasoningOptions.length === 0) {
    next = { ...next, reasoningOptions: [...SEEDED_REASONING_OPTIONS] };
  }
  return next;
}

export function modelSyncIds(input: SyncProviderModelsInput) {
  const removeIds = Array.from(new Set(input.remove));
  const removeSet = new Set(removeIds);
  const addIds = Array.from(new Set(input.add)).filter(
    (id) => !removeSet.has(id),
  );
  return { addIds, removeIds };
}
