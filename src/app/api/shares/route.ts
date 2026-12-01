import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { createShareSchema } from "@/lib/schemas/share";
import { requireActor } from "@/server/auth/actor";
import { createShare, listShares } from "@/server/services/share.service";

export const POST = withErrorHandling(async (request) => {
  const actor = await requireActor(request.headers);
  const input = createShareSchema.parse(await request.json());
  return Response.json(
    { share: await createShare(input, actor) },
    { status: 201 },
  );
});

export const GET = withErrorHandling(async (request) => {
  const actor = await requireActor(request.headers);
  return Response.json({ shares: await listShares(actor) });
});
