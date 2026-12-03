import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { conversationFileSchema } from "@/lib/schemas/conversation-file";
import { requireActor } from "@/server/auth/actor";
import { AppError } from "@/server/errors";
import { importConversation } from "@/server/services/conversation-import.service";

const invalidFile = () =>
  new AppError("VALIDATION_FAILED", 400, "import.invalidFile");

export const POST = withErrorHandling(async (request, context) => {
  const actor = await requireActor(request.headers);
  const assistantId = await requireParam(context, "id", "assistant.notFound");
  const form = await request.formData();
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
