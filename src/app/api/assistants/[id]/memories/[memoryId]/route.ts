import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { editMemorySchema, memoryVersionSchema } from "@/lib/schemas/memory";
import { requireActor } from "@/server/auth/actor";
import { manageMemory } from "@/server/services/memory.service";

export const PATCH = withErrorHandling(async (request, context) => {
  const actor = await requireActor(request.headers);
  const assistantId = await requireParam(context, "id", "assistant.notFound");
  const memoryId = await requireParam(context, "memoryId", "memory.notFound");
  manageMemory(assistantId, memoryId, editMemorySchema.parse(await request.json()), actor);
  return new Response(null, { status: 204 });
});

export const DELETE = withErrorHandling(async (request, context) => {
  const actor = await requireActor(request.headers);
  const assistantId = await requireParam(context, "id", "assistant.notFound");
  const memoryId = await requireParam(context, "memoryId", "memory.notFound");
  manageMemory(assistantId, memoryId, memoryVersionSchema.parse(await request.json()), actor);
  return new Response(null, { status: 204 });
});
