import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { SKILL_ZIP_BYTES, skillImportSchema } from "@/lib/schemas/skill";
import { requireMember } from "@/server/auth/actor";
import { AppError } from "@/server/errors";
import { parseSkillArchive } from "@/server/files/skill-archive";
import { saveSkill, skillImportTarget } from "@/server/services/skill.service";

const headers = { "Cache-Control": "private, no-store" };
const tooLarge = () => new AppError("QUOTA_EXCEEDED", 413, "skill.packageLimit");

// A raw ZIP lets us bound chunked uploads before buffering, without a
// multipart parser or a temporary upload in the user's file library.
async function readArchive(request: Request) {
  if (!request.body || request.headers.get("content-type") !== "application/zip") {
    throw new AppError("VALIDATION_FAILED", 400, "skill.invalidArchive");
  }
  if (Number(request.headers.get("content-length")) > SKILL_ZIP_BYTES) throw tooLarge();
  const chunks: Uint8Array[] = [];
  let total = 0;
  await request.body.pipeTo(new WritableStream({
    write(chunk) {
      total += chunk.byteLength;
      if (total > SKILL_ZIP_BYTES) throw tooLarge();
      chunks.push(chunk);
    },
  }));
  return Buffer.concat(chunks);
}

export const POST = withErrorHandling(async (request) => {
  const actor = await requireMember(request.headers);
  const input = skillImportSchema.parse(Object.fromEntries(new URL(request.url).searchParams));
  const { skill, resources, preview } = await parseSkillArchive(await readArchive(request));
  if (input.mode === "preview") {
    return Response.json({ ...preview, target: skillImportTarget(skill.name, actor) }, { headers });
  }
  if (input.mode === "update") {
    return Response.json(saveSkill(skill, actor, resources, input), { headers });
  }
  const row = saveSkill({ ...skill, assistantId: input.assistantId }, actor, resources);
  return Response.json(row, { status: 201, headers });
});
