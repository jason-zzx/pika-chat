import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { addKnowledgeSchema } from "@/lib/schemas/knowledge";
import { requireActor } from "@/server/auth/actor";
import { addKnowledge, listKnowledge } from "@/server/services/knowledge.service";

const headers = { "Cache-Control": "private, no-store" };

export const GET = withErrorHandling(async (request, context) => {
  const actor = await requireActor(request.headers);
  const id = await requireParam(context, "id", "assistant.notFound");
  return Response.json(listKnowledge(id, actor), { headers });
});

export const POST = withErrorHandling(async (request, context) => {
  const actor = await requireActor(request.headers);
  const id = await requireParam(context, "id", "assistant.notFound");
  return Response.json(await addKnowledge(id, addKnowledgeSchema.parse(await request.json()), actor), { headers });
});
