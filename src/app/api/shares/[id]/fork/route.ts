import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { forkShareSchema } from "@/lib/schemas/share";
import { requireActor } from "@/server/auth/actor";
import { forkShare } from "@/server/services/conversation-import.service";

export const POST = withErrorHandling(async (request, context) => {
  const actor = await requireActor(request.headers);
  const input = forkShareSchema.parse(await request.json());
  const written = await forkShare(
    await requireParam(context, "id", "share.notFound"),
    input.assistantId,
    actor,
    request.headers,
  );
  return Response.json(
    { topic: { id: written.topicId, assistantId: written.assistantId } },
    { status: 201 },
  );
});
