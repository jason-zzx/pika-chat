import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { browserReplySchema } from "@/lib/schemas/browser-work";
import { getLiveGeneration } from "@/server/ai/generation-registry";
import { assertGuest, requireActor } from "@/server/auth/actor";
import { AppError } from "@/server/errors";
import { findGenerationForActor } from "@/server/services/generation.service";

export const POST = withErrorHandling(async (request, context) => {
  const actor = await requireActor(request.headers);
  assertGuest(actor);
  const id = await requireParam(context, "id", "generation.notFound");
  const reply = browserReplySchema.parse(await request.json());
  const row = await findGenerationForActor(id, actor);
  const entry = getLiveGeneration(id);
  if (row?.status !== "running" || !row.input?.browser || !entry?.browser ||
      entry.state.userId !== actor.userId || entry.discarded || entry.controller.signal.aborted) {
    throw new AppError("NOT_FOUND", 404, "generation.notFound");
  }
  return Response.json(await entry.browser.receive(reply, request.signal));
});
