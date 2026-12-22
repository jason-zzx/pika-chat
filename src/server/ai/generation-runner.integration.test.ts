import "server-only";

import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, onTestFinished } from "vitest";

import { GET as getApproval, POST as decideApproval } from "@/app/api/chat/generations/[id]/approvals/[approvalId]/route";
import { authPost, cookiesFrom, jsonRequest, userCredentials } from "@/server/auth/auth-test-helpers";
import { errorsTranslatorFor } from "@/i18n/server-translator";
import {
  checkpointContentOf,
  ensureGenerationRunning,
  runPostTurnTask,
  waitForPostTurnTasks,
  startGenerationRunner,
  stopGenerationById,
  subscribeToGeneration,
} from "@/server/ai/generation-runner";
import {
  applyChunk,
  createLiveStreamState,
  type ChatChunk,
} from "@/server/ai/generation-stream";
import { prepareRegenerateTurn, prepareSendTurn, runGenerationTurn } from "@/server/ai/generation-turn";
import { addLiveGeneration, createLiveGeneration, getLiveGeneration, removeLiveGeneration } from "@/server/ai/generation-registry";
import { getDb } from "@/server/db/client";
import { chatGenerations, chatMessages, files, topics } from "@/server/db/schema";
import { getFileStorage } from "@/server/files/storage";
import { uploadFile } from "@/server/files/file.service";
import { createAssistant, deleteAssistant } from "@/server/services/assistant.service";
import {
  admitTurn,
  checkpointGeneration,
  claimGeneration,
  markGenerationStopping,
} from "@/server/services/generation.service";
import { saveMcpServer, setMcpGrants } from "@/server/services/mcp.service";
import {
  listTopicMessages,
  writeAssistantTurnRow,
} from "@/server/services/message.service";
import { createTopicForChat, deleteTopic } from "@/server/services/topic.service";
import { deleteUserAccount } from "@/server/services/user-delete.service";
import {
  admitPrepared,
  assistantText,
  drainStream,
  generationRow,
  preparedTurn,
  resetRunner,
  seedChat,
  startFakeProvider,
  waitFor,
} from "@/test-utils/generation-harness";
import { call, mcpTool, search, startMcpServer } from "@/test-utils/mcp-harness";

/**
 * Real executor behaviour (chat task §3/§5/R8/R9).
 *
 * These tests run the actual producer against a local OpenAI-compatible HTTP
 * endpoint (no paid provider, no mocking of the turn/runner): what is asserted
 * is that the server — not a browser request — completes, saves and closes a
 * turn, and what happens to the in-memory content, the subscriptions and the
 * provider connection when the topic is deleted, the user stops the answer or
 * the process restarts.
 */

const db = getDb();
const provider = await startFakeProvider();

afterAll(() => provider.close());

beforeEach(async () => {
  provider.reset();
  await resetRunner();
});

afterEach(resetRunner);

/**
 * Attaches a client and reads until a text delta containing `marker` arrives —
 * the observable "the answer is streaming" point, without waiting for the
 * checkpoint cadence (the DB is not the live path).
 */
async function readUntilText(
  reader: ReadableStreamDefaultReader<ChatChunk>,
  marker: string,
): Promise<ChatChunk[]> {
  const seen: ChatChunk[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      throw new Error("subscription ended before the expected text arrived");
    }
    seen.push(value);
    if (value.type === "text-delta" && value.delta.includes(marker)) {
      return seen;
    }
  }
}

describe("generation executor", () => {
  it("completes a turn with no browser attached and stores the answer once", async () => {
    const { actor, assistantId, topicId } = await seedChat(provider.baseUrl);
    provider.deltas = ["Hel", "lo"];
    const { generation } = await admitPrepared(preparedTurn({ assistantId, topicId }), actor);

    await ensureGenerationRunning(generation.id);
    await waitFor(async () => (await generationRow(generation.id))?.status === "completed");

    // One provider call, one stored answer — no subscription involved.
    expect(provider.calls).toHaveLength(1);
    expect(await assistantText(topicId, actor)).toBe("Hello");
    const messages = await listTopicMessages({ topicId }, actor);
    const answer = messages.find((message) => message.role === "assistant");
    expect(answer?.id).toBe(generation.assistantMessageId);
    expect(answer?.metadata?.outcome).toBe("completed");
    expect(answer?.metadata?.modelId).toBe("gpt-4o");
    expect(getLiveGeneration(generation.id)).toBeUndefined();
  });

  it("evicts a slow subscriber and ends a leaving one without cancelling the generation or stalling a healthy subscriber", async () => {
    const { actor, assistantId, topicId } = await seedChat(provider.baseUrl);
    const deltas = Array.from({ length: 1200 }, (_, i) => `c${i}-`);
    provider.deltas = deltas;
    const { generation } = await admitPrepared(preparedTurn({ assistantId, topicId }), actor);
    const entry = await ensureGenerationRunning(generation.id);
    if (!entry) throw new Error("missing live generation");

    // Unread subscriber: opens the stream and never reads from it.
    const slowSub = subscribeToGeneration(entry);
    // Healthy subscriber: drains every chunk as it arrives.
    const healthy = drainStream(subscribeToGeneration(entry).getReader());
    // Leaving subscriber: reads one chunk, then walks away like a closed tab.
    const leaving = subscribeToGeneration(entry).getReader();
    expect((await leaving.read()).done).toBe(false);
    await leaving.cancel();
    expect(entry.controller.signal.aborted).toBe(false);

    const healthyChunks = await healthy;
    await waitFor(async () => (await generationRow(generation.id))?.status === "completed");
    expect(healthyChunks.some((chunk) => chunk.type === "finish")).toBe(true);
    expect(await assistantText(topicId, actor)).toBe(deltas.join(""));
    const slowChunks = await drainStream(slowSub.getReader());
    expect(slowChunks.length).toBeLessThan(healthyChunks.length);
    expect(slowChunks.some((chunk) => chunk.type === "finish")).toBe(false);
    expect(provider.calls).toHaveLength(1);
    expect(provider.aborted).toBe(0);
  });

  it("does not call the model twice for duplicate wake-ups", async () => {
    const { actor, assistantId, topicId } = await seedChat(provider.baseUrl);
    provider.deltas = ["once"];
    provider.deltaDelayMs = 100;
    const { generation } = await admitPrepared(preparedTurn({ assistantId, topicId }), actor);

    const [first, second] = await Promise.all([
      ensureGenerationRunning(generation.id),
      ensureGenerationRunning(generation.id),
    ]);
    expect(first).toBe(second);
    // A later sweep/tick finding the same live turn must reuse it as well.
    expect(await ensureGenerationRunning(generation.id)).toBe(first);

    await waitFor(async () => (await generationRow(generation.id))?.status === "completed");
    expect(provider.calls).toHaveLength(1);
    expect(await assistantText(topicId, actor)).toBe("once");
  });

  it("tells subscribers the answer finished only after it is saved", async () => {
    const { actor, assistantId, topicId } = await seedChat(provider.baseUrl);
    provider.deltas = ["saved"];
    const { generation } = await admitPrepared(preparedTurn({ assistantId, topicId }), actor);
    const entry = await ensureGenerationRunning(generation.id);

    const reader = subscribeToGeneration(entry!).getReader();
    const chunks: ChatChunk[] = [];
    let outcomeWhenFinishArrived: string | null | undefined;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      chunks.push(value);
      if (value.type === "finish") {
        const rows = await db
          .select({ outcome: chatMessages.outcome })
          .from(chatMessages)
          .where(eq(chatMessages.id, generation.assistantMessageId!));
        outcomeWhenFinishArrived = rows[0]?.outcome;
      }
    }

    // The finish chunk is the client's "done" signal: by then the terminal
    // transaction must already be committed, otherwise a failed save would
    // look like a completed answer.
    expect(outcomeWhenFinishArrived).toBe("completed");
    expect(chunks.some((chunk) => chunk.type === "finish")).toBe(true);
    expect(
      chunks.some((chunk) => chunk.type === "text-delta" && chunk.delta === "saved"),
    ).toBe(true);
  });

  it("stops a running turn, keeps the partial answer and aborts the provider", async () => {
    const { actor, assistantId, topicId } = await seedChat(provider.baseUrl);
    provider.deltas = ["partial"];
    provider.deltaDelayMs = 40;
    provider.holdOpen = true;
    const { generation } = await admitPrepared(preparedTurn({ assistantId, topicId }), actor);
    const entry = await ensureGenerationRunning(generation.id);
    if (!entry) throw new Error("missing live generation");

    await readUntilText(subscribeToGeneration(entry).getReader(), "partial");
    await stopGenerationById(generation.id, actor);
    await entry.settled;

    expect((await generationRow(generation.id))?.status).toBe("stopped");
    const messages = await listTopicMessages({ topicId }, actor);
    expect(messages.find((message) => message.role === "assistant")?.metadata?.outcome).toBe(
      "stopped",
    );
    expect(await assistantText(topicId, actor)).toContain("partial");
    await waitFor(() => provider.aborted === 1);
    expect(getLiveGeneration(generation.id)).toBeUndefined();
    expect(provider.calls).toHaveLength(1);
  });

  it("stops a queued turn without ever reaching the model", async () => {
    const { actor, assistantId, topicId } = await seedChat(provider.baseUrl);
    const { generation } = await admitPrepared(preparedTurn({ assistantId, topicId }), actor);

    await stopGenerationById(generation.id, actor);

    expect(provider.calls).toHaveLength(0);
    expect((await generationRow(generation.id))?.status).toBe("stopped");
    const messages = await listTopicMessages({ topicId }, actor);
    const answer = messages.find((message) => message.role === "assistant");
    // The placeholder is settled: history cannot keep an empty row that looks
    // like it is still generating.
    expect(answer?.metadata?.outcome).toBe("stopped");
    expect(answer?.parts).toEqual([]);
  });

  it("drops a deleted topic's live content and closes its subscribers", async () => {
    const { actor, assistantId, topicId } = await seedChat(provider.baseUrl);
    provider.deltas = ["keep?", "late"];
    provider.deltaDelayMs = 600;
    provider.holdOpen = true;
    const { generation } = await admitPrepared(preparedTurn({ assistantId, topicId }), actor);
    const entry = await ensureGenerationRunning(generation.id);
    if (!entry) throw new Error("missing live generation");

    const reader = subscribeToGeneration(entry).getReader();
    const delivered = await readUntilText(reader, "keep?");

    await deleteTopic(topicId, actor);
    // The already-authorized connection is closed, and the chunk produced after
    // the delete is never delivered.
    delivered.push(...(await drainStream(reader)));
    await entry.settled;

    expect(
      delivered.some(
        (chunk) => chunk.type === "text-delta" && chunk.delta.includes("late"),
      ),
    ).toBe(false);
    expect(entry.discarded).toBe(true);
    // A deleted topic must not keep its answer in memory for a late resume.
    expect(entry.state.message.parts).toEqual([]);
    expect((await generationRow(generation.id))?.status).toBe("stopped");
    expect(
      await db.select().from(chatMessages).where(eq(chatMessages.topicId, topicId)),
    ).toHaveLength(0);
    // The upstream request is really severed, not just ignored (the socket
    // close can land a tick after the abort).
    await waitFor(() => provider.aborted === 1);
  });

  it("stops a deleted user's running turn and closes its subscribers", async () => {
    const { actor, assistantId, topicId } = await seedChat(provider.baseUrl);
    provider.deltas = ["keep?", "late"];
    provider.deltaDelayMs = 600;
    provider.holdOpen = true;
    const { generation } = await admitPrepared(preparedTurn({ assistantId, topicId }), actor);
    const entry = await ensureGenerationRunning(generation.id);
    if (!entry) throw new Error("missing live generation");
    const reader = subscribeToGeneration(entry).getReader();
    const delivered = await readUntilText(reader, "keep?");

    expect(await deleteUserAccount(actor.userId)).toBe(true);
    delivered.push(...(await drainStream(reader)));
    await entry.settled;

    expect(
      delivered.some(
        (chunk) => chunk.type === "text-delta" && chunk.delta.includes("late"),
      ),
    ).toBe(false);
    expect(entry.discarded).toBe(true);
    expect(getLiveGeneration(generation.id)).toBeUndefined();
    expect(await generationRow(generation.id)).toBeUndefined();
    await waitFor(() => provider.aborted === 1);
  });

  it.each(["waiting", "completed"])("boots once without repeating a write after its %s checkpoint, then runs the queued turn", async (snapshot) => {
    const { actor, assistantId, topicId } = await seedChat(provider.baseUrl);
    const remote = await startMcpServer();
    onTestFinished(() => { remote.close(); });
    remote.pages = [[mcpTool("create", false)]];
    const server = await saveMcpServer({ name: "Issues", url: remote.url }, actor);
    setMcpGrants(assistantId, { serverId: server.id, revision: server.revision, names: ["create"] }, actor);
    // A turn the previous process claimed and never finished.
    const { generation: leftover } = await admitPrepared(
      preparedTurn({ assistantId, topicId, userMessageId: "u-leftover" }),
      actor,
    );
    const claimed = await claimGeneration(leftover.id);
    if (!claimed?.assistantMessageId) throw new Error("missing running generation");
    const state = createLiveStreamState({
      generationId: claimed.id, topicId, userId: actor.userId, assistantMessageId: claimed.assistantMessageId,
    });
    provider.steps = [[search("create")], [call("mcp_issues_create", { title: "demo" })]];
    provider.deltas = ["saved before crash"];
    const live = createLiveGeneration({ state });
    addLiveGeneration(live);
    const executing = runGenerationTurn(claimed, {
      signal: live.controller.signal, t: await errorsTranslatorFor("en"),
      onContextSent() {}, onChunk: (chunk) => applyChunk(state, chunk),
      // Simulate process loss after a real write, before the terminal commit.
      async finalize() {},
    });
    const approvalId = await waitFor(() => live.approvals.keys().next().value);
    // An old checkpoint can still say "waiting" after a real dispatch. Freeze
    // it before approval: the live reducer mutates the tools in place.
    const waiting = structuredClone(checkpointContentOf(state, true));
    const cookie = cookiesFrom(await authPost(jsonRequest("/api/auth/sign-in/email", { body: userCredentials })));
    const path = `/api/chat/generations/${claimed.id}/approvals/${approvalId}`;
    const context = { params: Promise.resolve({ id: claimed.id, approvalId }) };
    expect(await (await getApproval(jsonRequest(path, { cookie }), context)).json()).toMatchObject({ arguments: { title: "demo" } });
    expect((await decideApproval(jsonRequest(path, { cookie, body: { decision: "approve" } }), context)).status).toBe(204);
    await executing;
    removeLiveGeneration(claimed.id);
    expect(remote.calls).toHaveLength(1);
    const checkpoint = snapshot === "waiting" ? waiting : checkpointContentOf(state, true);
    await checkpointGeneration({ topicId, messageId: claimed.assistantMessageId, ...checkpoint });
    provider.reset();
    // One topic may only have one active turn, so each case gets its own.
    const stoppingTopic = await createTopicForChat({ assistantId }, actor, "New topic");
    const { generation: stopping } = await admitPrepared(
      preparedTurn({ assistantId, topicId: stoppingTopic.id, userMessageId: "u-stopping" }),
      actor,
    );
    await markGenerationStopping(stopping.id, actor);
    const queuedTopic = await createTopicForChat({ assistantId }, actor, "New topic");
    const { generation: queued } = await admitPrepared(
      preparedTurn({ assistantId, topicId: queuedTopic.id, userMessageId: "u-queued" }),
      actor,
    );
    provider.deltas = ["after boot"];

    // Concurrent starters share one boot: a second recovery sweep would
    // interrupt rows the first sweep already handed to fresh turns.
    const boot = startGenerationRunner();
    expect(startGenerationRunner()).toBe(boot);
    await boot;

    // Boot recovery ran first: the leftover turn is closed, not re-run, and
    // keeps the content the previous process already saved.
    expect((await generationRow(leftover.id))?.status).toBe("interrupted");
    const recoveredAnswer = (await listTopicMessages({ topicId }, actor)).find(
      (message) => message.id === leftover.assistantMessageId,
    );
    expect(recoveredAnswer?.parts).toEqual(checkpoint.parts);
    if (snapshot === "completed") {
      expect(recoveredAnswer?.parts).toContainEqual({ type: "text", text: "saved before crash" });
    } else {
      expect(recoveredAnswer?.parts).toContainEqual(expect.objectContaining({
        output: { status: "awaiting-approval", generationId: claimed.id, approvalId },
      }));
      expect((await getApproval(jsonRequest(path, { cookie }), context)).status).toBe(404);
      expect((await decideApproval(jsonRequest(path, { cookie, body: { decision: "approve" } }), context)).status).toBe(404);
    }
    expect(recoveredAnswer?.parts).toContainEqual(expect.objectContaining({ type: "tool-mcpCall", state: "output-available" }));
    expect(recoveredAnswer?.metadata?.outcome).toBe("failed");
    expect(recoveredAnswer?.metadata?.errorMessage).toContain("interrupted");
    expect((await generationRow(stopping.id))?.status).toBe("stopped");
    const stoppedAnswer = (await listTopicMessages({ topicId: stoppingTopic.id }, actor)).find(
      (message) => message.role === "assistant",
    );
    expect(stoppedAnswer?.metadata?.outcome).toBe("stopped");
    expect(stoppedAnswer?.metadata?.errorMessage).toBeUndefined();

    // The queued row is claimed by the boot sweep and completes, and the
    // provider was called exactly once (for the queued turn, not the leftover).
    await waitFor(async () => (await generationRow(queued.id))?.status === "completed");
    expect(provider.calls).toHaveLength(1);
    expect(remote.calls).toHaveLength(1);
  });

  it("settles a stop that races the claim without leaving a live turn", async () => {
    const { actor, assistantId, topicId } = await seedChat(provider.baseUrl);
    provider.deltas = ["racy"];
    provider.deltaDelayMs = 200;
    provider.holdOpen = true;
    const { generation } = await admitPrepared(preparedTurn({ assistantId, topicId }), actor);

    const [entry] = await Promise.all([
      ensureGenerationRunning(generation.id),
      stopGenerationById(generation.id, actor),
    ]);
    if (entry) {
      // The claim won the race: the entry it produced must be aborted rather
      // than left generating (the old code returned without aborting it).
      await entry.settled;
    } else {
      // The stop committed first: claim only wins from `queued`, so no entry
      // was created and the model is never called.
      expect(provider.calls).toHaveLength(0);
    }

    // Either ordering ends in the same durable state: stopped, placeholder
    // settled, nothing left running.
    expect((await generationRow(generation.id))?.status).toBe("stopped");
    expect(getLiveGeneration(generation.id)).toBeUndefined();
    const messages = await listTopicMessages({ topicId }, actor);
    expect(
      messages.find((message) => message.role === "assistant")?.metadata?.outcome,
    ).toBe("stopped");
    // A racing stop may reach the provider before the abort arrives, but never
    // more than once, and no call outlives the turn.
    expect(provider.calls.length).toBeLessThanOrEqual(1);
    expect(provider.aborted).toBeLessThanOrEqual(provider.calls.length);
  });

  it("cancels post-turn side effects when the topic is deleted", async () => {
    const { actor, topicId } = await seedChat(provider.baseUrl);
    let aborted = false;
    const done = runPostTurnTask(
      topicId,
      (signal) =>
        new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 5_000);
          timer.unref?.();
          signal.addEventListener("abort", () => {
            aborted = true;
            resolve();
          });
        }),
    );

    await deleteTopic(topicId, actor);
    await done;

    // Title naming (and, in the next phase, search cleanup) must not keep
    // working on a topic the user already deleted.
    expect(aborted).toBe(true);
  });

  it("lets a client wait for a topic's post-turn tasks to settle", async () => {
    const { topicId } = await seedChat(provider.baseUrl);
    await waitForPostTurnTasks(topicId);

    let release = () => {};
    let settled = false;
    void runPostTurnTask(
      topicId,
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const waiting = waitForPostTurnTasks(topicId).then(() => {
      settled = true;
    });

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    release();
    await waiting;
    expect(settled).toBe(true);
  });

  it("names the topic beside the answer, before the answer finishes", async () => {
    const { actor, assistantId, topicId } = await seedChat(provider.baseUrl);
    provider.deltas = ["Greeting"];
    provider.holdOpen = true;
    const { generation } = await admitPrepared(
      preparedTurn({ assistantId, topicId, titleCandidate: true }),
      actor,
    );
    const entry = await ensureGenerationRunning(generation.id);
    if (!entry) throw new Error("missing live generation");

    await waitForPostTurnTasks(topicId);
    const [topic] = await db
      .select({ title: topics.title })
      .from(topics)
      .where(eq(topics.id, topicId));
    expect(topic?.title).toBe("Greeting");
    expect((await generationRow(generation.id))?.status).toBe("running");

    provider.release();
    await entry.settled;
    expect((await generationRow(generation.id))?.status).toBe("completed");
  });

  it("carries usage/reasoning metadata into the crash-retention checkpoint and filters markup in tool mode only", () => {
    const state = createLiveStreamState({
      generationId: "gen",
      userId: "user",
      topicId: "topic",
      assistantMessageId: "answer",
    });
    applyChunk(state, { type: "start", messageId: "answer" });
    applyChunk(state, { type: "start-step" });
    applyChunk(state, { type: "text-start", id: "t1" });
    applyChunk(state, { type: "text-delta", id: "t1", delta: "par<tool_call>leaked</tool_call>" });
    applyChunk(state, {
      type: "message-metadata",
      messageMetadata: {
        reasoningMs: 1_234,
        usage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 },
        finishReason: "length",
      },
    });

    // Step boundaries persist, and the feedback the answer already earned
    // survives a crash instead of only its text.
    expect(checkpointContentOf(state)).toEqual({
      parts: [
        { type: "step-start" },
        { type: "text", text: "par<tool_call>leaked</tool_call>" },
      ],
      reasoningMs: 1_234,
      usage: { inputTokens: 3, outputTokens: 4, totalTokens: 7 },
      finishReason: "length",
    });
    // The persistence markup safety net applies to tool-mode turns only.
    expect(checkpointContentOf(state, true).parts).toEqual([
      { type: "step-start" },
      { type: "text", text: "par" },
    ]);
  });

  it.each(["topic", "assistant"] as const)("cleans a finalized generated image when %s is deleted", async (target) => {
    const { actor, assistantId, topicId } = await seedChat(provider.baseUrl);
    await createAssistant({ name: "Spare", icon: "✨" }, actor);
    const { generation } = await admitPrepared(preparedTurn({ assistantId, topicId }), actor);
    await claimGeneration(generation.id);
    const uploaded = await uploadFile(
      {
        filename: "generated.png",
        mediaType: "image/png",
        data: Buffer.from([1, 2, 3]),
      },
      actor,
      { skipSizeLimit: true },
    );

    db.transaction(
      (tx) => {
        writeAssistantTurnRow(tx, {
          topicId,
          messageId: generation.assistantMessageId!,
          parts: [
            {
              type: "file",
              url: uploaded.url,
              mediaType: uploaded.mediaType,
              filename: uploaded.filename,
            },
            { type: "text", text: "here it is" },
          ],
          outcome: "completed",
        });
        tx.update(chatGenerations)
          .set({ status: "completed", finishedAt: new Date() })
          .where(eq(chatGenerations.id, generation.id))
          .run();
      },
      { behavior: "immediate" },
    );

    if (target === "topic") {
      await deleteTopic(topicId, actor);
    } else {
      await deleteAssistant(assistantId, actor);
    }

    expect(
      await db.select({ id: files.id }).from(files).where(eq(files.id, uploaded.id)),
    ).toEqual([]);
    await expect(
      getFileStorage().get(`${actor.userId}/${uploaded.id}.png`),
    ).rejects.toThrow();
  });

  it("never auto-titles a temporary chat on initial send, follow-up send, or regenerate", async () => {
    const { actor, assistantId } = await seedChat(provider.baseUrl);
    provider.deltas = ["Hello"];

    const sendPrep = await prepareSendTurn(
      {
        request: {
          assistantId,
          temporary: true,
          providerConfigId: "cfg-local",
          modelId: "gpt-4o",
          message: {
            id: "u-temp-1",
            role: "user",
            parts: [{ type: "text", text: "tell me a joke" }],
          },
        },
        defaultTopicTitle: "New topic",
        actorRole: "user",
      },
      actor,
    );
    expect(sendPrep.titleCandidate).toBe(false);
    expect(sendPrep.temporary).toBe(true);

    const { generation: firstGen } = await admitTurn(
      { requestHash: sendPrep.requestHash },
      async () => sendPrep,
      actor,
    );
    const topicId = firstGen.topicId;
    const assistantMessageId = firstGen.assistantMessageId;
    if (!topicId || !assistantMessageId) {
      throw new Error("expected admitted generation to create topic and assistant message");
    }
    const firstEntry = await ensureGenerationRunning(firstGen.id);
    await firstEntry?.settled;
    await waitForPostTurnTasks(topicId);

    const [created] = await db
      .select({ title: topics.title, temporary: topics.temporary })
      .from(topics)
      .where(eq(topics.id, topicId));
    expect(created).toEqual({ title: "New topic", temporary: true });
    // Only the answer call ran — no title generation call.
    expect(provider.calls).toHaveLength(1);

    const followUpPrep = await prepareSendTurn(
      {
        request: {
          assistantId,
          topicId,
          providerConfigId: "cfg-local",
          modelId: "gpt-4o",
          message: {
            id: "u-temp-2",
            role: "user",
            parts: [{ type: "text", text: "another one" }],
          },
        },
        defaultTopicTitle: "New topic",
        actorRole: "user",
      },
      actor,
    );
    expect(followUpPrep.titleCandidate).toBe(false);

    const regenPrep = await prepareRegenerateTurn(
      {
        topicId,
        messageId: assistantMessageId,
        request: {
          providerConfigId: "cfg-local",
          modelId: "gpt-4o",
        },
        defaultTopicTitle: "New topic",
        actorRole: "user",
      },
      actor,
    );
    expect(regenPrep.titleCandidate).toBe(false);
  });
});
