import { contentHeaders, presignedDownloadResponse } from "@/app/api/_lib/file-response";
import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { requireActor } from "@/server/auth/actor";
import { isS3DirectAccessEnabled } from "@/server/files/limits";
import { getFileStorage } from "@/server/files/storage";
import { knowledgeFile } from "@/server/services/knowledge.service";

export const GET = withErrorHandling(async (request, context) => {
  const actor = await requireActor(request.headers);
  const id = await requireParam(context, "id", "assistant.notFound");
  const documentId = await requireParam(context, "documentId", "knowledge.notFound");
  const file = knowledgeFile(id, documentId, actor);
  if (isS3DirectAccessEnabled()) return presignedDownloadResponse(file, { expiresSec: 300, cacheMaxAgeSec: 0 });
  const headers = contentHeaders(file);
  headers.set("Cache-Control", "private, no-store");
  return new Response(new Uint8Array(await getFileStorage().get(file.storageKey)), { headers });
});
