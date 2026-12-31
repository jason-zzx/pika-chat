import {
  baseHeaders,
  contentHeaders,
  presignedDownloadResponse,
} from "@/app/api/_lib/file-response";
import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { requireActor } from "@/server/auth/actor";
import {
  deleteFile,
  getFileForActor,
} from "@/server/files/file.service";
import { isS3DirectAccessEnabled } from "@/server/files/limits";
import { getFileStorage } from "@/server/files/storage";

function fileId(context: Parameters<typeof requireParam>[0]): Promise<string> {
  return requireParam(context, "id", "file.notFound");
}

export const GET = withErrorHandling(async (request, context) => {
  const actor = await requireActor(request.headers);
  // Ownership is checked before anything is signed: a foreign id is a 404 and
  // never produces a presigned URL.
  const file = await getFileForActor(await fileId(context), actor);
  const storage = getFileStorage();

  // `?thumb=1` serves a small downscaled webp for list rendering. It always
  // relays through the app, even under direct access: a presigned redirect
  // would hand back the full original. A resize failure (corrupt or exotic
  // payload) falls through to the normal response so the file stays reachable.
  const query = new URL(request.url).searchParams;
  const wantsRelay = query.get("relay") === "1";
  const wantsThumb =
    query.get("thumb") === "1" && file.mediaType.startsWith("image/");
  if (wantsThumb) {
    const data = await storage.get(file.storageKey);
    const { default: sharp } = await import("sharp");
    // Process-wide: libvips would cache up to 50 MB and, on Alpine, use a thread per CPU core.
    sharp.cache(false);
    sharp.concurrency(1);
    try {
      // 64px covers the 32px list slot at 2x DPR; cover matches the row's
      // object-cover rendering.
      const thumb = await sharp(data)
        .resize(64, 64, { fit: "cover" })
        .webp({ quality: 80 })
        .toBuffer();
      return new Response(new Uint8Array(thumb), {
        headers: baseHeaders("image/webp", thumb.byteLength),
      });
    } catch {
      return new Response(new Uint8Array(data), {
        headers: contentHeaders(file),
      });
    }
  }

  // `?relay=1` forces the byte stream even under direct access: the HTML
  // export needs a same-origin fetch, and the bucket CORS only allows POST.
  if (isS3DirectAccessEnabled() && !wantsRelay) {
    return presignedDownloadResponse(file);
  }

  const data = await storage.get(file.storageKey);
  return new Response(new Uint8Array(data), { headers: contentHeaders(file) });
});

export const DELETE = withErrorHandling(async (request, context) => {
  const actor = await requireActor(request.headers);
  await deleteFile(await fileId(context), actor);
  return new Response(null, { status: 204 });
});
