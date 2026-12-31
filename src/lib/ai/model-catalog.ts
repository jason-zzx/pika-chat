import { z } from "zod";

import { matchImageFamily } from "@/lib/image-capabilities";
import {
  catalogProviderVendor,
  isCatalogFirstPartyProvider,
  vendorKeyFromCatalogProvider,
  vendorKeyFromModelId,
  type ModelVendorKey,
} from "@/lib/model-vendor";
import {
  DEFAULT_MODEL_CONTEXT_TOKENS,
  DEFAULT_MODEL_OUTPUT_TOKENS,
  defaultModelMetadata,
  type ModelMetadataFields,
} from "@/lib/schemas/provider";

let warn: ((info: { timedOut?: boolean; status?: number }) => void) | undefined;
export function onCatalogFailure(handler: NonNullable<typeof warn>): void {
  warn = handler;
}

const MODELS_DEV_URL = "https://models.dev/api.json";
const FETCH_TIMEOUT_MS = 20_000;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CATALOG_RETRY_MS = 15 * 60 * 1000;

const catalogModelSchema = z.object({
  reasoning: z.boolean().optional(),
  reasoning_options: z.array(z.unknown()).optional(),
  modalities: z
    .object({
      input: z.array(z.string()).optional(),
      output: z.array(z.string()).optional(),
    })
    .optional(),
  limit: z
    .object({
      context: z.number().optional(),
      output: z.number().optional(),
    })
    .optional(),
});

/** What a match returns. Models share equal arrays, so callers only get copies. */
type CatalogModel = Omit<ModelMetadataFields, "vendorKey" | "metadataSource">;

type CatalogProvider = {
  id: string;
  models: Record<string, CatalogModel>;
};

type Catalog = Record<string, CatalogProvider>;

type CatalogCache = {
  fetchedAt: number;
  /** `null` records a failed fetch, kept for `CATALOG_RETRY_MS`. */
  catalog: Catalog | null;
};

let cache: CatalogCache | null = null;
let inflight: Promise<Catalog | null> | null = null;

export function resetModelCatalogCache(): void {
  cache = null;
  inflight = null;
}

function isTimeoutError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("name" in error)) {
    return false;
  }
  return error.name === "AbortError" || error.name === "TimeoutError";
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function lastSegment(id: string): string {
  const slash = id.lastIndexOf("/");
  return slash === -1 ? id : id.slice(slash + 1);
}

function positiveInt(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return Math.trunc(value);
}

function effortOptions(options: unknown[]): string[] {
  if (
    options.length > 0 &&
    options.every((item): item is string => typeof item === "string")
  ) {
    return options.filter((item) => item.length > 0);
  }
  for (const option of options) {
    const record = asRecord(option);
    if (!record || record.type !== "effort") {
      continue;
    }
    if (!Array.isArray(record.values)) {
      continue;
    }
    const values = record.values.filter(
      (item): item is string => typeof item === "string" && item.length > 0,
    );
    if (values.length > 0) {
      return values;
    }
  }
  return [];
}

function hitToMetadata(
  providerId: string,
  modelId: string,
  model: CatalogModel,
): ModelMetadataFields {
  return {
    ...model,
    inputModalities: [...model.inputModalities],
    outputModalities: [...model.outputModalities],
    reasoningOptions: [...model.reasoningOptions],
    vendorKey: vendorKeyFromCatalogProvider(providerId, modelId),
    metadataSource: "catalog",
  };
}

function matchScore(
  query: string,
  catalogId: string,
  providerId: string,
  queryVendor: ModelVendorKey | null,
): number | null {
  const queryLower = query.toLowerCase();
  const catalogLower = catalogId.toLowerCase();
  const catalogSeg = lastSegment(catalogId).toLowerCase();
  const querySeg = lastSegment(query).toLowerCase();
  if (catalogLower !== queryLower && catalogSeg !== querySeg) {
    return null;
  }
  let score = 100;
  if (catalogSeg === queryLower || catalogSeg === querySeg) {
    score += 50;
  }
  if (catalogId === query) {
    score += 20;
  }
  if (isCatalogFirstPartyProvider(providerId)) {
    score += 80;
  }
  if (queryVendor !== null && catalogProviderVendor(providerId) === queryVendor) {
    // Several first-party providers can host the same model id with equal
    // base scores (e.g. glm-5.2 on sensenova, zai, alibaba, zhipuai). Prefer
    // the model's own lab so its metadata wins regardless of JSON key order.
    score += 30;
  }
  if (!catalogId.includes("/")) {
    score += 10;
  }
  return score;
}

function matchModel(
  catalog: Catalog,
  modelId: string,
): { providerId: string; model: CatalogModel } | null {
  const queryVendor = vendorKeyFromModelId(modelId);
  let best: { providerId: string; model: CatalogModel; score: number } | null =
    null;
  for (const provider of Object.values(catalog)) {
    for (const [catalogId, model] of Object.entries(provider.models)) {
      const score = matchScore(modelId, catalogId, provider.id, queryVendor);
      if (score === null) {
        continue;
      }
      if (!best || score > best.score) {
        best = { providerId: provider.id, model, score };
      }
    }
  }
  if (!best) {
    return null;
  }
  return { providerId: best.providerId, model: best.model };
}

function catalogFromUnknown(parsed: unknown): Catalog | null {
  const root = asRecord(parsed);
  if (!root) {
    return null;
  }
  // Thousands of models repeat a few dozen distinct arrays.
  const arrays = new Map<string, string[]>();
  const shared = (array: string[]) => {
    const key = JSON.stringify(array);
    const known = arrays.get(key) ?? array;
    arrays.set(key, known);
    return known;
  };
  const catalog: Catalog = {};
  for (const [providerKey, providerValue] of Object.entries(root)) {
    const provider = asRecord(providerValue);
    if (!provider) {
      continue;
    }
    const modelsRecord = asRecord(provider.models);
    if (!modelsRecord) {
      continue;
    }
    const models: Record<string, CatalogModel> = {};
    for (const [id, modelValue] of Object.entries(modelsRecord)) {
      const { data: model } = catalogModelSchema.safeParse(modelValue);
      if (!model) {
        continue;
      }
      const input = model.modalities?.input;
      const output = model.modalities?.output;
      models[id] = {
        contextTokens: positiveInt(
          model.limit?.context,
          DEFAULT_MODEL_CONTEXT_TOKENS,
        ),
        outputTokens: positiveInt(
          model.limit?.output,
          DEFAULT_MODEL_OUTPUT_TOKENS,
        ),
        inputModalities: shared(input && input.length > 0 ? input : ["text"]),
        outputModalities: shared(
          output && output.length > 0 ? output : ["text"],
        ),
        reasoning: model.reasoning ?? false,
        reasoningOptions: shared(effortOptions(model.reasoning_options ?? [])),
      };
    }
    catalog[providerKey] = {
      id: typeof provider.id === "string" ? provider.id : providerKey,
      models,
    };
  }
  return catalog;
}

async function fetchCatalog(): Promise<Catalog | null> {
  let response: Response;
  try {
    response = await fetch(MODELS_DEV_URL, {
      method: "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    warn?.({ timedOut: isTimeoutError(error) });
    return null;
  }

  if (!response.ok) {
    if (response.body) {
      await response.body.cancel();
    }
    warn?.({ status: response.status });
    return null;
  }

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    warn?.({});
    return null;
  }

  const catalog = catalogFromUnknown(parsed);
  if (!catalog) {
    warn?.({});
    return null;
  }

  return catalog;
}

// A failure is memoized so an unreachable models.dev costs one fetch per
// window, not one stalled lookup per model resolution.
async function loadCatalog(): Promise<Catalog | null> {
  if (
    cache &&
    Date.now() - cache.fetchedAt <
      (cache.catalog ? CACHE_TTL_MS : CATALOG_RETRY_MS)
  ) {
    return cache.catalog;
  }
  inflight ??= fetchCatalog()
    .then((catalog) => {
      cache = { fetchedAt: Date.now(), catalog };
      return catalog;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

function lookupFromCatalog(
  catalog: Catalog | null,
  modelId: string,
): ModelMetadataFields | null {
  if (!catalog) {
    return null;
  }
  const matched = matchModel(catalog, modelId);
  return matched
    ? hitToMetadata(matched.providerId, modelId, matched.model)
    : null;
}

export async function lookupModelMetadata(
  modelId: string,
): Promise<ModelMetadataFields | null> {
  return lookupFromCatalog(await loadCatalog(), modelId);
}

// Known image families only work through the image endpoint, so they are
// stored image-only; a catalog entry without image output is trusted as-is.
function withImageFamilyOutput(
  modelId: string,
  hit: ModelMetadataFields | null,
): ModelMetadataFields {
  const family = matchImageFamily(modelId) !== null;
  if (!hit) {
    return defaultModelMetadata(family ? { outputModalities: ["image"] } : {});
  }
  return family && hit.outputModalities.includes("image")
    ? { ...hit, outputModalities: ["image"] }
    : hit;
}

export async function fillMetadataForModelId(
  modelId: string,
): Promise<ModelMetadataFields> {
  return withImageFamilyOutput(modelId, await lookupModelMetadata(modelId));
}

/**
 * Loads the catalog at most once for an entire batch so a cold or failing
 * upstream lookup never repeats N sequential timeouts.
 */
export async function fillMetadataForModelIds(
  modelIds: string[],
): Promise<Map<string, ModelMetadataFields>> {
  const uniqueIds = Array.from(new Set(modelIds));
  if (uniqueIds.length === 0) {
    return new Map();
  }
  const catalog = await loadCatalog();
  return new Map(
    uniqueIds.map((id) => [
      id,
      withImageFamilyOutput(id, lookupFromCatalog(catalog, id)),
    ]),
  );
}
