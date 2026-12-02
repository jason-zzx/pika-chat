import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { updateShareVisibilitySchema } from "@/lib/schemas/share";
import { requireActor } from "@/server/auth/actor";
import { AppError } from "@/server/errors";
import {
  canViewShare,
  getPublicShare,
  revokeShare,
  setShareVisibility,
} from "@/server/services/share.service";

export const GET = withErrorHandling(async (request, context) => {
  const share = getPublicShare(
    await requireParam(context, "id", "share.notFound"),
  );
  if (!share) {
    throw new AppError("NOT_FOUND", 404, "share.notFound");
  }
  if (!(await canViewShare(share.visibility, request.headers))) {
    throw new AppError("UNAUTHENTICATED", 401, "share.signInRequired");
  }
  return Response.json(
    { share },
    { headers: { "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" } },
  );
});

export const PATCH = withErrorHandling(async (request, context) => {
  const actor = await requireActor(request.headers);
  const input = updateShareVisibilitySchema.parse(await request.json());
  return Response.json({
    share: await setShareVisibility(
      await requireParam(context, "id", "share.notFound"),
      input.visibility,
      actor,
    ),
  });
});

export const DELETE = withErrorHandling(async (request, context) => {
  const actor = await requireActor(request.headers);
  await revokeShare(await requireParam(context, "id", "share.notFound"), actor);
  return new Response(null, { status: 204 });
});
