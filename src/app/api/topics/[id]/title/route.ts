import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { waitForPostTurnTasks } from "@/server/ai/generation-runner";
import { z } from "zod";
import { titleTopicFromFirstMessage } from "@/server/services/title.service";
import { requireActor } from "@/server/auth/actor";
import { AppError } from "@/server/errors";
import {
  findTopicDetailForActor,
  findTopicForActor,
} from "@/server/services/topic.service";

/**
 * Waits for the topic's server-side title task, then returns the topic: the
 * title runs beside the answer and no stream carries it, so the client asks
 * here instead of guessing when to refetch.
 */
export const GET = withErrorHandling(async (request, context) => {
  const actor = await requireActor(request.headers);
  const topicId = await requireParam(context, "id", "topic.notFound");
  // Ownership first: waiting on someone else's topic would leak, by timing,
  // whether it is being named.
  if (!(await findTopicForActor(topicId, actor))) {
    throw new AppError("NOT_FOUND", 404, "topic.notFound");
  }
  await waitForPostTurnTasks(topicId);
  const topic = await findTopicDetailForActor(topicId, actor);
  if (!topic) {
    throw new AppError("NOT_FOUND", 404, "topic.notFound");
  }
  return Response.json(topic);
});

// Result-only. Never resolves a site model, even on invalid/empty output.
export const PATCH = withErrorHandling(async (request, context) => {
  const actor = await requireActor(request.headers);
  const topicId = await requireParam(context, "id", "topic.notFound");
  const { title } = z.strictObject({ title: z.string().max(200) }).parse(await request.json());
  return Response.json(await titleTopicFromFirstMessage({ topicId, browserResult: title }, actor));
});
