import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { requireActor } from "@/server/auth/actor";
import { removeKnowledge } from "@/server/services/knowledge.service";

export const DELETE = withErrorHandling(async (request, context) => {
  const actor = await requireActor(request.headers);
  const id = await requireParam(context, "id", "assistant.notFound");
  const documentId = await requireParam(context, "documentId", "knowledge.notFound");
  await removeKnowledge(id, documentId, actor);
  return new Response(null, { status: 204 });
});
