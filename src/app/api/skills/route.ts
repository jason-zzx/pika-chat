import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { createSkillSchema } from "@/lib/schemas/skill";
import { requireMember } from "@/server/auth/actor";
import { listSkills, saveSkill } from "@/server/services/skill.service";

const headers = { "Cache-Control": "private, no-store" };

export const GET = withErrorHandling(async (request) => {
  const actor = await requireMember(request.headers);
  return Response.json(listSkills(actor), { headers });
});

export const POST = withErrorHandling(async (request) => {
  const actor = await requireMember(request.headers);
  return Response.json(saveSkill(createSkillSchema.parse(await request.json()), actor), { status: 201, headers });
});
