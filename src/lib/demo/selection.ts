import { assertImageGenerationSupported } from "@/lib/ai/image/params";
import { assertReasoningEffort } from "@/lib/ai/reasoning-effort";
import { hasFetchPage } from "@/lib/ai/search/providers";
import type { ProviderEndpoint } from "@/lib/ai/provider-factory";
import { AppError } from "@/lib/api/app-error";
import { imageCapabilityFor, isImageGenerationModel } from "@/lib/image-capabilities";
import type { BrowserWork, ImageGenerationParams } from "@/lib/schemas/chat";
import type { ModelPair } from "@/lib/schemas/model-preferences";
import type { AvailableModel, ProviderModel } from "@/lib/schemas/provider";
import { readPreferences, readProviders, readSearch, type LocalProvider, type LocalSearch } from "./store";

export type DirectModel = { endpoint: ProviderEndpoint; model: ProviderModel };
export type LocalTurn = {
  chat?: DirectModel;
  compression?: DirectModel;
  title?: DirectModel;
  search: LocalSearch;
  image?: ImageGenerationParams;
  reasoningEffort?: string;
  builtin: boolean;
  onTitle: (topicId: string) => void;
};

function lookup(rows: LocalProvider[], pair?: ModelPair | null): DirectModel | undefined {
  if (!pair) return;
  const config = rows.find((row) => row.id === pair.providerConfigId && row.enabled);
  const model = config?.models.find((row) => row.modelId === pair.modelId);
  if (!config || !model) return;
  const { apiFormat, name, baseUrl, apiKey } = config;
  return { model, endpoint: { apiFormat, name, baseUrl, apiKey: apiKey ?? "" } };
}

function current(rows: LocalProvider[], selected?: AvailableModel) {
  if (selected?.provenance === "shared") return;
  const chat = selected && lookup(rows, { providerConfigId: selected.configId, modelId: selected.modelId });
  // An invalidated selection is not a request to try the site with a local ID.
  if (!chat) throw new AppError("VALIDATION_FAILED", 400, "model.notAvailable");
  return chat;
}

export async function auxiliaryModel(purpose: "translation" | "compression", selected?: AvailableModel) {
  const [rows, defaults] = await Promise.all([readProviders(), readPreferences()]);
  return lookup(rows, defaults?.[purpose]) ?? current(rows, selected);
}

function directCapabilities({ endpoint, model }: DirectModel, image?: ImageGenerationParams): BrowserWork["chat"] {
  if (isImageGenerationModel(model.outputModalities)) {
    assertImageGenerationSupported(endpoint.apiFormat, model.modelId, image);
    return { kind: "image", localModelId: model.id, references: imageCapabilityFor(model.modelId).imageInput?.max ?? 0 };
  }
  const native: Extract<BrowserWork["chat"], { kind: "text" }>["native"] = [];
  for (const modality of ["image", "pdf"] as const) {
    if (model.inputModalities.includes(modality)) native.push(modality);
  }
  if (model.inputModalities.includes("audio") && endpoint.apiFormat !== "claude") {
    native.push(endpoint.apiFormat === "google" ? "audio" : "wav-mp3");
  }
  if (model.inputModalities.includes("video") && endpoint.apiFormat === "google") native.push("video");
  return { kind: "text", localModelId: model.id, contextTokens: model.contextTokens, native };
}

type ModelInput = {
  providerConfigId?: string; image?: ImageGenerationParams;
  reasoningEffort?: string; searchMode?: string;
};

/** Resolve once per user action. Only `body` crosses the site boundary. */
export async function prepareGuestTurn<T extends ModelInput>(
  input: T, selected: AvailableModel | undefined, onTitle: LocalTurn["onTitle"],
) {
  const [rows, defaults, search] = await Promise.all([
    readProviders(), readPreferences(), input.searchMode === "tool" ? readSearch() : [],
  ]);
  const chat = current(rows, selected);
  const compression = lookup(rows, defaults?.compression) ?? chat;
  const title = lookup(rows, defaults?.title) ?? chat;
  const browser: BrowserWork = {};
  const body: T & { browser?: BrowserWork } = { ...input };
  if (chat) {
    assertReasoningEffort(chat.model, chat.endpoint.apiFormat, input.reasoningEffort);
    browser.chat = directCapabilities(chat, input.image);
    delete body.providerConfigId;
    delete body.reasoningEffort;
    delete body.image;
  } else {
    if (title) browser.title = true;
    if (compression) browser.compression = true;
  }
  if (search.length) browser.search = hasFetchPage(search) ? "fetch" : "search";
  if (!Object.keys(browser).length) return { body };
  body.browser = browser;
  const local: LocalTurn = {
    chat, compression, title, search, onTitle,
    image: input.image, reasoningEffort: input.reasoningEffort, builtin: input.searchMode === "builtin",
  };
  return { body, local };
}
