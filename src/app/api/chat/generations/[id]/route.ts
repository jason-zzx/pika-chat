import { liveGenerationSummary } from "@/app/api/chat/_lib/live-generation-summary";
import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { generationResponseSchema } from "@/lib/schemas/generation";
import { requireActor } from "@/server/auth/actor";
import { AppError } from "@/server/errors";
import { findGenerationForActor } from "@/server/services/generation.service";

/**
 * One turn's status, for a native shell that follows it without a page: the
 * active list drops a turn when it ends, so it cannot tell how it ended.
 */
export const GET = withErrorHandling(async (request, context) => {
  const actor = await requireActor(request.headers);
  const id = await requireParam(context, "id", "generation.notFound");
  const row = await findGenerationForActor(id, actor);
  if (!row) {
    throw new AppError("NOT_FOUND", 404, "generation.notFound");
  }
  return Response.json(
    generationResponseSchema.parse({ generation: liveGenerationSummary(row) }),
  );
});
