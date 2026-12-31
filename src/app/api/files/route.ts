import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { formatBytes } from "@/lib/files/format";
import { fileListQuerySchema } from "@/lib/schemas/file";
import { requireActor } from "@/server/auth/actor";
import { AppError } from "@/server/errors";
import {
  listFilesForActor,
  sweepOrphanFiles,
  uploadFile,
} from "@/server/files/file.service";
import { maxFileBytes } from "@/server/files/limits";

/** Room for the multipart boundaries and part headers around the one file. */
const MAX_FORM_BYTES = 64 * 1024;

/**
 * Reads the file, which must be the first part. `formData()` on the whole body
 * would allocate about six copies of it, too much for parallel uploads in a
 * small container. So the file is cut out as a view, and the platform parses
 * only what is left. It finds the file empty if the cut was right.
 */
async function readUpload(request: Request, contentLength: number) {
  // Zero-filled, so that an incomplete body never exposes old memory.
  const body = Buffer.alloc(contentLength);
  let received = 0;
  for await (const chunk of request.body ?? []) {
    body.set(chunk, received);
    received += chunk.byteLength;
  }

  const start = body.indexOf("\r\n\r\n") + 4;
  // The first line is `--` and the boundary, at most 70 characters (RFC 2046).
  // Searching for a longer one could block the server for hours.
  const delimiter = body.toString("latin1", 0, Math.min(72, body.indexOf("\r\n")));
  const end = body.indexOf(`\r\n${delimiter}`, start);
  // The platform copies what is left several times, and searching it for the
  // boundary in the header, up to 16 KB long, takes seconds per MB.
  if (start + body.length - end > MAX_FORM_BYTES) return null;
  const rest = new Response(
    Buffer.concat([body.subarray(0, start), body.subarray(end)]),
    { headers: { "content-type": request.headers.get("content-type") ?? "" } },
  );
  const [name, file] = (await rest.formData()).entries().next().value ?? [];
  return name === "file" && file instanceof File && file.size === 0
    ? { filename: file.name, mediaType: file.type, data: body.subarray(start, end) }
    : null;
}

export const POST = withErrorHandling(async (request) => {
  const actor = await requireActor(request.headers);
  // `uploadFile` checks the size of bytes already in memory: refuse an
  // oversized or unannounced (chunked) body before reading it. Node's parser
  // never delivers more than the declared Content-Length.
  const contentLength = request.headers.get("content-length");
  if (
    contentLength === null ||
    Number(contentLength) > maxFileBytes() + MAX_FORM_BYTES
  ) {
    throw new AppError("VALIDATION_FAILED", 400, "file.tooLarge", {
      limit: formatBytes(maxFileBytes()),
    });
  }
  // Rejects for a non-multipart, malformed or aborted body.
  const upload = await readUpload(request, Number(contentLength)).catch(() => null);
  if (!upload) {
    throw new AppError("VALIDATION_FAILED", 400, "file.unsupportedType");
  }

  const uploaded = await uploadFile(upload, actor);

  // Best-effort, never throws — reclaims this user's old unreferenced uploads.
  await sweepOrphanFiles(actor);

  return Response.json(uploaded, { status: 201 });
});

/**
 * The authenticated user's own attachment list, newest first. Scoped strictly
 * to the actor — there is no administrator view over other users' files; an
 * operator manages storage through the quota, not by reading content.
 */
export const GET = withErrorHandling(async (request) => {
  const actor = await requireActor(request.headers);
  const params = new URL(request.url).searchParams;
  const query = fileListQuerySchema.parse({
    offset: params.get("offset") ?? undefined,
    limit: params.get("limit") ?? undefined,
    category: params.get("category") ?? undefined,
  });

  const result = await listFilesForActor(actor, query);
  return Response.json(result);
});
