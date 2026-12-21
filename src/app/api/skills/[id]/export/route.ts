import { contentDisposition } from "@/app/api/_lib/file-response";
import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { skillArchiveName } from "@/lib/schemas/skill";
import { requireMember } from "@/server/auth/actor";
import { exportSkillArchive } from "@/server/files/skill-archive";
import { getSkill } from "@/server/services/skill.service";

export const GET = withErrorHandling(async (request, context) => {
  const actor = await requireMember(request.headers);
  const skill = getSkill(await requireParam(context, "id", "skill.notFound"), actor);
  return new Response(await exportSkillArchive(skill), {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "application/zip",
      "Content-Disposition": contentDisposition(skillArchiveName(skill.name), false),
    },
  });
});
