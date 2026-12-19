import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { updateSkillSchema } from "@/lib/schemas/skill";
import { requireMember } from "@/server/auth/actor";
import { deleteSkill, getSkill, updateSkill } from "@/server/services/skill.service";

const headers = { "Cache-Control": "private, no-store" };

export const GET = withErrorHandling(async (request, context) => {
  const actor = await requireMember(request.headers);
  const id = await requireParam(context, "id", "skill.notFound");
  return Response.json(getSkill(id, actor), { headers });
});

export const PATCH = withErrorHandling(async (request, context) => {
  const actor = await requireMember(request.headers);
  const id = await requireParam(context, "id", "skill.notFound");
  return Response.json(updateSkill(id, updateSkillSchema.parse(await request.json()), actor), { headers });
});

export const DELETE = withErrorHandling(async (request, context) => {
  const actor = await requireMember(request.headers);
  deleteSkill(await requireParam(context, "id", "skill.notFound"), actor);
  return new Response(null, { status: 204 });
});
