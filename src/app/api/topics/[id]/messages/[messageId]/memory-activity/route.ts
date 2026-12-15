import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { requireActor } from "@/server/auth/actor";
import { memoryActivity } from "@/server/services/memory.service";

export const GET = withErrorHandling(async (request, context) => {
  const actor = await requireActor(request.headers);
  const topicId = await requireParam(context, "id", "topic.notFound");
  const messageId = await requireParam(context, "messageId", "message.notFound");
  return Response.json(memoryActivity(topicId, messageId, actor), { headers: { "Cache-Control": "private, no-store" } });
});
