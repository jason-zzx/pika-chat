import "server-only";

import type { AvailableModel } from "@/lib/schemas/provider";
import {
  createChatModelHandle,
  type ChatModelHandle,
} from "@/server/ai/chat-model";
import { resolveAvailableModels } from "@/server/ai/model-resolution";
import type { Actor } from "@/server/auth/actor";
import { AppError } from "@/server/errors";

export type SelectedChatModel = {
  /** The resolved catalog entry (context window, modalities, output budget). */
  selected: AvailableModel;
  handle: ChatModelHandle;
};

/**
 * The single availability gate for a caller-supplied (config, model) pair:
 * resolves it against the models the caller may actually use and builds the
 * handle, throwing `model.notAvailable` otherwise. Shared by /api/chat, the
 * regenerate route, and manual compression so the three agree on what "usable
 * model" means. The compression summary model is the caller's `compression`
 * model preference when set, else the session's own model (PRD R6) — this
 * gate validates whichever pair was chosen.
 */
export async function requireModelForActor(
  pair: { providerConfigId: string; modelId: string },
  actor: Actor,
  options?: { builtinSearch?: boolean; imageOutput?: boolean },
): Promise<SelectedChatModel> {
  const available = await resolveAvailableModels(actor);
  const selected = available.find(
    (model) =>
      model.configId === pair.providerConfigId && model.modelId === pair.modelId,
  );
  if (!selected) {
    throw new AppError("VALIDATION_FAILED", 400, "model.notAvailable");
  }
  const handle = await createChatModelHandle(pair, actor, {
    builtinSearch: options?.builtinSearch,
    imageOutput:
      options?.imageOutput === true &&
      selected.outputModalities.includes("image"),
  });
  return { selected, handle };
}
