import { checkEndpoint } from "@/lib/ai/provider-fetch";
import { fetchServedModelIds } from "@/lib/ai/discovery";
import { addedMetadata, editedMetadata, modelSyncIds } from "@/lib/ai/provider-metadata";
import { AppError } from "@/lib/api/app-error";
import { newId } from "@/lib/id";
import { requiresApiKey } from "@/lib/provider-format";
import {
  addProviderModelSchema, createProviderConfigSchema, defaultModelMetadata,
  syncProviderModelsSchema, updateProviderConfigSchema,
  updateProviderModelSchema, type AddProviderModelInput, type CreateProviderConfigInput,
  type SyncProviderModelsInput, type UpdateProviderConfigInput, type UpdateProviderModelInput,
} from "@/lib/schemas/provider";
import {
  upsertSearchProviderSchema, type ReorderSearchProvidersInput,
  type SearchProvider, type UpsertSearchProviderInput,
} from "@/lib/schemas/search-provider";
import { editProviders, editSearch, readProviders, readSearch, requireProvider, type LocalProvider } from "./store";

function withoutApiKey<T extends { apiKey: string | null }>({ apiKey, ...visible }: T) {
  void apiKey;
  return visible;
}

function saveConfig(rows: LocalProvider[], config: LocalProvider) {
  checkEndpoint(config.baseUrl);
  if (!config.apiKey && requiresApiKey(config.apiFormat)) {
    throw new AppError("VALIDATION_FAILED", 400, "provider.apiKeyRequired");
  }
  if (rows.some((row) => row.id !== config.id && row.name === config.name)) {
    throw new AppError("CONFLICT", 409, "provider.nameTaken");
  }
  config.visibility = "private";
  config.apiKeyLastFour = config.apiKey?.slice(-4) ?? null;
  return withoutApiKey(config);
}

export async function listProviderConfigs() {
  return { own: (await readProviders()).map(withoutApiKey), shared: [] };
}

export function createProviderConfig(input: CreateProviderConfigInput) {
  const value = createProviderConfigSchema.parse(input);
  return editProviders((rows) => {
    const config: LocalProvider = { ...value, id: newId(), enabled: true, models: [], apiKeyLastFour: null, apiKey: value.apiKey ?? null };
    rows.push(config);
    return saveConfig(rows, config);
  });
}

export function updateProviderConfig(id: string, input: UpdateProviderConfigInput) {
  const patch = updateProviderConfigSchema.parse(input);
  return editProviders((rows) => {
    const config = requireProvider(rows, id);
    Object.assign(config, patch, { apiKey: patch.apiKey === undefined ? config.apiKey : patch.apiKey });
    return saveConfig(rows, config);
  });
}

export function deleteProviderConfig(id: string) {
  return editProviders((rows) => { rows.splice(rows.indexOf(requireProvider(rows, id)), 1); });
}

export async function discoverProviderModels(id: string) {
  const config = requireProvider(await readProviders(), id);
  return { modelIds: await fetchServedModelIds(config) };
}

export async function addProviderModel(configId: string, input: AddProviderModelInput) {
  const value = addProviderModelSchema.parse(input);
  const { fillMetadataForModelId } = await import("@/lib/ai/model-catalog");
  const metadata = addedMetadata(value, await fillMetadataForModelId(value.modelId));
  return editProviders((rows) => {
    const { models } = requireProvider(rows, configId);
    if (models.some((item) => item.modelId === value.modelId)) {
      throw new AppError("CONFLICT", 409, "provider.modelExists");
    }
    const model = { ...metadata, id: newId(), modelId: value.modelId };
    models.push(model);
    return model;
  });
}

export async function updateProviderModel(configId: string, modelId: string, input: UpdateProviderModelInput) {
  const patch = updateProviderModelSchema.parse(input);
  const fill = patch.resetFromCatalog
    ? await (await import("@/lib/ai/model-catalog")).fillMetadataForModelId(modelId)
    : null;
  return editProviders((rows) => {
    const model = requireProvider(rows, configId).models.find((row) => row.modelId === modelId);
    if (!model) throw new AppError("NOT_FOUND", 404, "model.notFound");
    return Object.assign(model, fill ?? editedMetadata(patch, model));
  });
}

export function removeProviderModel(configId: string, modelId: string) {
  return editProviders((rows) => {
    const { models } = requireProvider(rows, configId);
    const index = models.findIndex((model) => model.modelId === modelId);
    if (index < 0) throw new AppError("NOT_FOUND", 404, "model.notFound");
    models.splice(index, 1);
  });
}

export async function syncProviderModels(configId: string, input: SyncProviderModelsInput) {
  const { addIds, removeIds } = modelSyncIds(syncProviderModelsSchema.parse(input));
  const { fillMetadataForModelIds } = await import("@/lib/ai/model-catalog");
  const metadata = await fillMetadataForModelIds(addIds);
  return editProviders((rows) => {
    const config = requireProvider(rows, configId);
    const models = config.models.filter((model) => !removeIds.includes(model.modelId));
    const removedCount = config.models.length - models.length;
    const added = addIds.filter((id) => !models.some((model) => model.modelId === id));
    config.models = models.concat(added.map((modelId) => ({
      ...(metadata.get(modelId) ?? defaultModelMetadata()), modelId, id: newId(),
    })));
    return { models: config.models, removedCount, addedCount: added.length };
  });
}

export async function listSearchProviders() {
  return { providers: (await readSearch()).map(withoutApiKey) };
}

export function upsertSearchProvider(provider: SearchProvider, input: UpsertSearchProviderInput) {
  const value = upsertSearchProviderSchema.parse(input);
  if (value.baseUrl) checkEndpoint(value.baseUrl);
  return editSearch((rows) => {
    const existing = rows.find((row) => row.provider === provider);
    const apiKey = value.apiKey ?? existing?.apiKey;
    if (!apiKey) throw new AppError("VALIDATION_FAILED", 400, "searchProvider.apiKeyRequired");
    const position = existing?.position ?? rows.length;
    const baseUrl = value.baseUrl === undefined ? existing?.baseUrl ?? null : value.baseUrl;
    const row = { provider, baseUrl, apiKey, apiKeyLastFour: apiKey.slice(-4), position, updatedAt: new Date().toISOString() };
    rows[position] = row;
    return withoutApiKey(row);
  });
}

export function deleteSearchProvider(provider: SearchProvider) {
  return editSearch((rows) => {
    const index = rows.findIndex((row) => row.provider === provider);
    if (index < 0) throw new AppError("NOT_FOUND", 404, "searchProvider.notConfigured");
    rows.splice(index, 1);
    rows.forEach((row, i) => { row.position = i; });
  });
}

export function reorderSearchProviders({ providers }: ReorderSearchProvidersInput) {
  return editSearch((rows) => {
    if (providers.length !== rows.length || new Set(providers).size !== rows.length || rows.some((row) => !providers.includes(row.provider))) {
      throw new AppError("VALIDATION_FAILED", 400, "searchProvider.invalidOrder");
    }
    rows.sort((a, b) => providers.indexOf(a.provider) - providers.indexOf(b.provider));
    rows.forEach((row, i) => { row.position = i; });
    return { providers: rows.map(withoutApiKey) };
  });
}
