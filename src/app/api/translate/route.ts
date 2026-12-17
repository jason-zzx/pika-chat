import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { translateMessageRequestSchema } from "@/lib/schemas/chat";
import { z } from "zod";
import { requireActor } from "@/server/auth/actor";
import { browserTranslation, translateMessage } from "@/server/services/translation.service";

export const POST = withErrorHandling(async (request) => {
  const actor = await requireActor(request.headers);
  const input = translateMessageRequestSchema.parse(await request.json());
  if (input.browser) return Response.json(await browserTranslation(input, actor));
  const result = await translateMessage(input, actor);
  return Response.json(result);
});

export const PUT = withErrorHandling(async (request) => {
  const actor = await requireActor(request.headers);
  const input = translateMessageRequestSchema.pick({ messageId: true, targetLang: true })
    .extend({ translation: z.string().trim().min(1) }).strict().parse(await request.json());
  return Response.json(await browserTranslation(input, actor));
});
