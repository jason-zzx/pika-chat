import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { requireActor } from "@/server/auth/actor";
import { AppError } from "@/server/errors";
import { getPublicShare, revokeShare } from "@/server/services/share.service";

export const GET = withErrorHandling(async (_request, context) => {
  const share = getPublicShare(
    await requireParam(context, "id", "share.notFound"),
  );
  if (!share) {
    throw new AppError("NOT_FOUND", 404, "share.notFound");
  }
  return Response.json(
    { share },
    { headers: { "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" } },
  );
});

export const DELETE = withErrorHandling(async (request, context) => {
  const actor = await requireActor(request.headers);
  await revokeShare(await requireParam(context, "id", "share.notFound"), actor);
  return new Response(null, { status: 204 });
});
