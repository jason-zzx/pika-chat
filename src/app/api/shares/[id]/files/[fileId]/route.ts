import {
  contentHeaders,
  presignedDownloadResponse,
} from "@/app/api/_lib/file-response";
import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { AppError } from "@/server/errors";
import { isS3DirectAccessEnabled } from "@/server/files/limits";
import { getFileStorage } from "@/server/files/storage";
import { canViewShare, getSharedFile } from "@/server/services/share.service";

// Public: the share link is the capability, and only files the live share
// itself references are served.
export const GET = withErrorHandling(async (request, context) => {
  const shared = getSharedFile(
    await requireParam(context, "id", "share.notFound"),
    await requireParam(context, "fileId", "share.notFound"),
  );
  if (!shared) {
    throw new AppError("NOT_FOUND", 404, "share.notFound");
  }
  if (!(await canViewShare(shared.visibility, request.headers))) {
    throw new AppError("UNAUTHENTICATED", 401, "share.signInRequired");
  }
  const file = shared.file;
  // Revoking a share cannot recall a URL already signed, so it lives briefly.
  const response = isS3DirectAccessEnabled()
    ? await presignedDownloadResponse(file, {
        expiresSec: 300,
        cacheMaxAgeSec: 60,
      })
    : new Response(
        new Uint8Array(await getFileStorage().get(file.storageKey)),
        { headers: contentHeaders(file) },
      );
  response.headers.set("X-Robots-Tag", "noindex");
  return response;
});
