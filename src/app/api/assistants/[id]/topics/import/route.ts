import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { conversationFileSchema } from "@/lib/schemas/conversation-file";
import { requireMember } from "@/server/auth/actor";
import { AppError } from "@/server/errors";
import { assertUploadQuota } from "@/server/files/quota";
import { importConversation } from "@/server/services/conversation-import.service";

const invalidFile = () =>
  new AppError("VALIDATION_FAILED", 400, "import.invalidFile");

export const POST = withErrorHandling(async (request, context) => {
  // Guests cannot import: it would bring in messages and files no counted
  // turn or upload produced.
  const actor = await requireMember(request.headers);
  const assistantId = await requireParam(context, "id", "assistant.notFound");
  // The quota check in `importConversation` runs on bytes already in memory:
  // refuse a body that cannot fit before reading it. 64 MiB is room for the
  // conversation JSON, which is read but not stored.
  const contentLength = request.headers.get("content-length");
  if (contentLength === null) {
    throw invalidFile();
  }
  await assertUploadQuota(
    actor,
    Math.max(0, Number(contentLength) - 64 * 1024 * 1024),
  );
  // A non-multipart or malformed body rejects `formData()` with a TypeError.
  const form = await request.formData().catch(() => {
    throw invalidFile();
  });
  const text = form.get("conversation");
  if (typeof text !== "string") {
    throw invalidFile();
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw invalidFile();
  }
  const parsed = conversationFileSchema.safeParse(json);
  if (!parsed.success) {
    throw invalidFile();
  }

  const written = await importConversation(
    assistantId,
    parsed.data,
    new Map<string, File>(
      form
        .getAll("files")
        .flatMap((entry) => (entry instanceof File ? [[entry.name, entry]] : [])),
    ),
    actor,
  );
  return Response.json(
    { topic: { id: written.topicId, assistantId: written.assistantId } },
    { status: 201 },
  );
});
