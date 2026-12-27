import { getMessages } from "../i18n";
import type { AvailableModel, ModelPair } from "./api";

const KNOWN_VENDORS = new Set([
  "openai",
  "anthropic",
  "google",
  "deepseek",
  "alibaba",
  "zhipuai",
  "moonshotai",
  "meta",
  "mistral",
  "xai",
  "sensenova",
]);

const VENDOR_RULES: ReadonlyArray<{ test: RegExp; vendor: string }> = [
  { test: /claude/i, vendor: "anthropic" },
  { test: /gemini|gemma/i, vendor: "google" },
  { test: /deepseek/i, vendor: "deepseek" },
  { test: /qwen|qwq|tongyi/i, vendor: "alibaba" },
  { test: /glm|chatglm/i, vendor: "zhipuai" },
  { test: /kimi|moonshot/i, vendor: "moonshotai" },
  { test: /sensenova|sensetime|sensecore/i, vendor: "sensenova" },
  { test: /llama/i, vendor: "meta" },
  { test: /mistral|mixtral|codestral/i, vendor: "mistral" },
  { test: /grok/i, vendor: "xai" },
  { test: /gpt-|chatgpt|^o[1-9]|davinci/i, vendor: "openai" },
];

export function resolvedVendorKey(
  stored: string | null,
  modelId: string,
): string | null {
  if (stored && KNOWN_VENDORS.has(stored)) {
    return stored;
  }
  for (const rule of VENDOR_RULES) {
    if (rule.test.test(modelId)) return rule.vendor;
  }
  return null;
}

export function encodeModelPick(pair: ModelPair): string {
  return JSON.stringify([pair.providerConfigId, pair.modelId]);
}

export function decodeModelPick(value: string | null): ModelPair | null {
  if (!value) return null;
  const [providerConfigId, modelId] = JSON.parse(value) as [string, string];
  return { providerConfigId, modelId };
}

export function findAvailableModel(
  models: readonly AvailableModel[],
  pair: ModelPair | null | undefined,
): AvailableModel | undefined {
  if (!pair) return undefined;
  return models.find(
    (m) => m.configId === pair.providerConfigId && m.modelId === pair.modelId,
  );
}

export function buildModelListSheetRequest(
  models: readonly AvailableModel[],
  options: {
    title: string;
    selected: ModelPair | null | undefined;
  },
): Extract<MobileListSheetRequest, { kind: "models" }> {
  const m = getMessages();
  const groupMap = new Map<
    string,
    { configId: string; heading: string; items: MobileModelListItem[] }
  >();

  for (const model of models) {
    let group = groupMap.get(model.configId);
    if (!group) {
      group = {
        configId: model.configId,
        heading:
          model.provenance === "shared"
            ? m.sheets.sharedConfig(model.configName)
            : model.configName,
        items: [],
      };
      groupMap.set(model.configId, group);
    }
    group.items.push({
      value: encodeModelPick({
        providerConfigId: model.configId,
        modelId: model.modelId,
      }),
      modelId: model.modelId,
      vendorKey: resolvedVendorKey(model.vendorKey, model.modelId),
      contextLabel:
        model.contextTokens >= 1_000_000
          ? `${Math.round(model.contextTokens / 1_000_000)}M`
          : null,
      hasVision: model.inputModalities.some(
        (modality) => modality === "image" || modality === "vision",
      ),
      reasoning: model.reasoning,
      generatesImages: model.outputModalities.includes("image"),
    });
  }

  return {
    kind: "models",
    title: options.title,
    searchPlaceholder: m.sheets.searchModels,
    allowClear: true,
    clearLabel: m.settings.modelsScreen.clearOption,
    selectedValue: options.selected ? encodeModelPick(options.selected) : null,
    emptyLabel: m.sheets.noModelsAvailable,
    noMatchLabel: m.sheets.noModelsMatch,
    groups: [...groupMap.values()],
  };
}
