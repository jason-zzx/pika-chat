import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { skillBindingSchema } from "@/lib/schemas/skill";
import { requireMember } from "@/server/auth/actor";
import { listAssistantSkills, setSkillBinding } from "@/server/services/skill.service";

export const GET = withErrorHandling(async (request, context) => {
  const actor = await requireMember(request.headers);
  const id = await requireParam(context, "id", "assistant.notFound");
  return Response.json(listAssistantSkills(id, actor), { headers: { "Cache-Control": "private, no-store" } });
});

export const PATCH = withErrorHandling(async (request, context) => {
  const actor = await requireMember(request.headers);
  const id = await requireParam(context, "id", "assistant.notFound");
  setSkillBinding(id, skillBindingSchema.parse(await request.json()), actor);
  return new Response(null, { status: 204 });
});
