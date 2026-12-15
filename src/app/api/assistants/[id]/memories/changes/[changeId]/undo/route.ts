import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { requireActor } from "@/server/auth/actor";
import { undoMemory } from "@/server/services/memory.service";

export const POST = withErrorHandling(async (request, context) => {
  const actor = await requireActor(request.headers);
  const assistantId = await requireParam(context, "id", "assistant.notFound");
  const changeId = await requireParam(context, "changeId", "memory.notFound");
  undoMemory(assistantId, changeId, actor);
  return new Response(null, { status: 204 });
});
