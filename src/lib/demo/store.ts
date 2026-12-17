import { z } from "zod";

import { AppError } from "@/lib/api/app-error";
import type { AssistantTree } from "@/lib/schemas/assistant";
import { modelPairSchema, modelPreferencesSchema, type ModelPair, type ModelPreferences } from "@/lib/schemas/model-preferences";
import { ownProviderConfigSchema, type AvailableModel } from "@/lib/schemas/provider";
import { searchProviderSettingSchema } from "@/lib/schemas/search-provider";

const providers = ownProviderConfigSchema.extend({ apiKey: z.string().nullable() }).array().default([]);
const search = searchProviderSettingSchema.extend({ apiKey: z.string() }).array().default([]);
export type LocalProvider = z.infer<typeof providers>[number];
export type LocalSearch = z.infer<typeof search>;

// One atomic read/modify/write per setting, including reorders from another tab.
// Keys are origin-local, deliberately independent of the short-lived guest id.
function setting<T, R>(key: string, schema: z.ZodType<T>, read: (value: T) => R, write = false): Promise<R> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("pika-demo", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("settings");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("settings", write ? "readwrite" : "readonly");
      db.close();
      const store = tx.objectStore("settings");
      const lookup = store.get(key);
      let result: R;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
      lookup.onsuccess = () => {
        try {
          const value = schema.parse(lookup.result);
          result = read(value);
          if (write) store.put(value, key);
        } catch (error) {
          reject(error);
          tx.abort();
        }
      };
    };
  });
}

export function editProviders<R>(edit: (rows: LocalProvider[]) => R) {
  return setting("models", providers, edit, true);
}
export function editSearch<R>(edit: (rows: LocalSearch) => R) {
  return setting("search", search, edit, true);
}
export function readProviders() {
  return setting("models", providers, (rows) => rows);
}
export function readSearch() {
  return setting("search", search, (rows) => rows);
}
export function readPreferences() {
  return setting("defaults", modelPreferencesSchema.optional(), (prefs) => prefs);
}
export function savePreferences(next: ModelPreferences) {
  return setting("defaults", modelPreferencesSchema.default({}), (prefs) => {
    for (const slot of ["chat", "title", "translation", "compression"] as const) {
      prefs[slot] = next[slot] ?? null;
    }
    return prefs;
  }, true);
}

export function requireProvider(rows: LocalProvider[], id: string) {
  const config = rows.find((row) => row.id === id);
  if (!config) throw new AppError("NOT_FOUND", 404, "provider.notFound");
  return config;
}

export async function localModels(): Promise<AvailableModel[]> {
  return (await readProviders()).filter((row) => row.enabled).flatMap((row) =>
    row.models.map((model) => ({
      ...model, configId: row.id, configName: row.name, provenance: "own" as const, ownerName: null,
    })),
  );
}

const bindings = z.record(z.string(), modelPairSchema).default({});
export function bindAssistantModel(id: string, pair: ModelPair | null) {
  return setting("assistants", bindings, (pairs) => {
    if (pair) pairs[id] = pair;
    else delete pairs[id];
  }, true);
}

export function localAssistantTree(tree: AssistantTree) {
  return setting("assistants", bindings, (pairs) => ({
    assistants: tree.assistants.map((row) => {
      const pair = pairs[row.id];
      return pair ? { ...row, defaultProviderConfigId: pair.providerConfigId, defaultModelId: pair.modelId } : row;
    }),
  }));
}
