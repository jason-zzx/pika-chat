import "server-only";

import { eq } from "drizzle-orm";

import {
  parseModelPreferences,
  type ModelPair,
  type ModelPreferencePurpose,
  type ModelPreferences,
} from "@/lib/schemas/model-preferences";
import { resolveAvailableModels } from "@/server/ai/model-resolution";
import type { Actor } from "@/server/auth/actor";
import { getDb } from "@/server/db/client";
import { users } from "@/server/db/schema";
import { AppError } from "@/server/errors";
import { resolveOperatorId } from "@/server/services/operator.service";

const PURPOSES: ModelPreferencePurpose[] = [
  "chat",
  "title",
  "compression",
  "translation",
];

function pairIsAvailable(
  available: readonly { configId: string; modelId: string }[],
  pair: ModelPair,
): boolean {
  return available.some(
    (model) =>
      model.configId === pair.providerConfigId && model.modelId === pair.modelId,
  );
}

/** Reads one user's model preferences; dirty JSON degrades to empty prefs. */
export async function getModelPreferences(
  userId: string,
): Promise<ModelPreferences> {
  const row = (
    await getDb()
      .select({ modelPreferences: users.modelPreferences })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
  )[0];
  if (!row) {
    throw new AppError("NOT_FOUND", 404, "auth.userNotFound");
  }
  return parseModelPreferences(row.modelPreferences);
}

/**
 * Self-service replacement of all four slots. Every pair that differs from
 * the stored one is validated against the caller's available models; an
 * unusable pair fails the whole write with `model.notAvailable` (availability
 * is enforced only here — a preference that later goes stale silently falls
 * back at use time). The client re-sends every slot, so an unchanged stale
 * pair is kept as is instead of blocking the save of another slot.
 */
export async function updateModelPreferences(
  input: ModelPreferences,
  actor: Actor,
): Promise<ModelPreferences> {
  if (
    actor.isGuest &&
    (input.title !== undefined ||
      input.compression !== undefined ||
      input.translation !== undefined)
  ) {
    throw new AppError("FORBIDDEN", 403, "auth.guestForbidden");
  }
  const stored = await getModelPreferences(actor.userId);
  const available = await resolveAvailableModels(actor);
  for (const purpose of PURPOSES) {
    const pair = input[purpose];
    const storedPair = stored[purpose];
    if (
      pair &&
      !(
        storedPair?.providerConfigId === pair.providerConfigId &&
        storedPair.modelId === pair.modelId
      ) &&
      !pairIsAvailable(available, pair)
    ) {
      throw new AppError("VALIDATION_FAILED", 400, "model.notAvailable");
    }
  }
  const updated = await getDb()
    .update(users)
    .set({ modelPreferences: input, updatedAt: new Date() })
    .where(eq(users.id, actor.userId))
    .returning({ id: users.id });
  if (!updated[0]) {
    throw new AppError("NOT_FOUND", 404, "auth.userNotFound");
  }
  return input;
}

/**
 * Resolves one preference slot to a still-usable pair. Unset or stale
 * (provider/model deleted) resolves to null so callers take their existing
 * fallback path — never throws.
 */
export async function resolveModelPreference(
  actor: Actor,
  purpose: ModelPreferencePurpose,
): Promise<ModelPair | null> {
  // Guests use the operator's non-chat slots, but the pair is still checked
  // against the guest's own (shared-only) availability: callers resolve the
  // handle as the guest, so an operator-private model must fall back.
  const ownerId =
    actor.isGuest && purpose !== "chat"
      ? await resolveOperatorId()
      : actor.userId;
  const pair = (await getModelPreferences(ownerId))[purpose];
  if (!pair) {
    return null;
  }
  const available = await resolveAvailableModels(actor);
  return pairIsAvailable(available, pair) ? pair : null;
}
