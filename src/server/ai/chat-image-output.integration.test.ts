import "server-only";

import type { TextStreamPart, ToolSet } from "ai";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  ensureGenerationRunning,
  stopGenerationById,
} from "@/server/ai/generation-runner";
import { prepareSendTurn } from "@/server/ai/generation-turn";
import { openAiCompatibleImagesTransform } from "@/server/ai/chat-image-output";
import { getDb } from "@/server/db/client";
import {
  files,
  messageFileRefs,
  providerConfigs,
  providerModels,
  users,
} from "@/server/db/schema";
import { getFileStorage } from "@/server/files/storage";
import type { GenerationRow } from "@/server/services/generation.service";
import { listTopicMessages } from "@/server/services/message.service";
import {
  admitPrepared,
  generationRow,
  resetRunner,
  resetState,
  seedChat,
  startFakeProvider,
  TEST_PNG,
  TEST_PNG_DATA_URL,
  waitFor,
} from "@/test-utils/generation-harness";

const db = getDb();
const provider = await startFakeProvider();

afterAll(() => provider.close());

beforeEach(async () => {
  provider.reset();
  await resetRunner();
});

afterEach(async () => {
  provider.release();
  await resetRunner();
  const stored = await db.select({ key: files.storageKey }).from(files);
  const storage = getFileStorage();
  for (const row of stored) {
    await storage.delete(row.key).catch(() => undefined);
  }
  await resetState();
});

type Seed = Awaited<ReturnType<typeof seedChat>>;

function send(
  seed: Seed,
  text: string,
  files: { url: string; mediaType: string }[] = [],
  modelId = "gpt-4o",
): Parameters<typeof prepareSendTurn>[0] {
  return {
    request: {
      assistantId: seed.assistantId,
      topicId: seed.topicId,
      providerConfigId: "cfg-local",
      modelId,
      message: {
        id: `u-${Math.random().toString(36).slice(2)}`,
        role: "user",
        parts: [
          ...files.map((file) => ({ type: "file" as const, ...file })),
          { type: "text" as const, text },
        ],
      },
    },
    defaultTopicTitle: "New topic",
    actorRole: "user",
    locale: "en",
  };
}

async function admit(seed: Seed, text: string, files?: { url: string; mediaType: string }[]) {
  const prepared = await prepareSendTurn(send(seed, text, files), seed.actor);
  return (await admitPrepared(prepared, seed.actor)).generation;
}

async function finish(generation: GenerationRow) {
  await ensureGenerationRunning(generation.id);
  await waitFor(async () => {
    const row = await generationRow(generation.id);
    return row && row.status !== "queued" && row.status !== "running";
  });
}

async function assistantMessage(seed: Seed) {
  const messages = await listTopicMessages({ topicId: seed.topicId }, seed.actor);
  return messages.filter((message) => message.role === "assistant").at(-1);
}

async function useGoogle() {
  await db
    .update(providerConfigs)
    .set({ apiFormat: "google", encryptedApiKey: null })
    .where(eq(providerConfigs.id, "cfg-local"));
}

const textImage = { outputModalities: ["text", "image"] };

describe("chat image output: request switch", () => {
  it("adds modalities only for text+image models on the chat call", async () => {
    const withImage = await seedChat(provider.baseUrl, { model: textImage });
    await finish(await admit(withImage, "draw"));
    const call = provider.calls.find((entry) => entry.stream === true);
    expect(call?.modalities).toEqual(["image", "text"]);

    provider.reset();
    await resetRunner();
    const textOnly = await seedChat(provider.baseUrl);
    await finish(await admit(textOnly, "hi"));
    expect(provider.calls.every((entry) => entry.modalities === undefined)).toBe(true);
  });

  it("never asks for images on the title call of a text+image model", async () => {
    const seed = await seedChat(provider.baseUrl, { model: textImage });
    await finish(await admit(seed, "draw a cat"));
    // The runner titles a fresh topic after the turn, on its own handle.
    await waitFor(() => provider.calls.some((entry) => entry.stream !== true));
    const titleCall = provider.calls.find((entry) => entry.stream !== true);
    expect(titleCall?.modalities).toBeUndefined();
  });

  it("requests TEXT and IMAGE from google only for text+image models", async () => {
    const seed = await seedChat(provider.baseUrl, { model: textImage });
    await useGoogle();
    await finish(await admit(seed, "draw"));
    expect(provider.googleCalls[0]?.generationConfig?.responseModalities).toEqual([
      "TEXT",
      "IMAGE",
    ]);

    provider.reset();
    await resetRunner();
    await db
      .update(providerModels)
      .set({ outputModalities: ["text"] })
      .where(eq(providerModels.id, "pm-local"));
    await finish(await admit(seed, "again"));
    expect(provider.googleCalls[0]?.generationConfig?.responseModalities).toBeUndefined();
  });
});

describe("chat image output: persistence", () => {
  it("stores openai-compatible images in place between the text parts", async () => {
    const seed = await seedChat(provider.baseUrl, { model: textImage });
    provider.deltas = ["A", { images: [TEST_PNG_DATA_URL] }, "B"];
    const generation = await admit(seed, "draw");
    await finish(generation);

    expect((await generationRow(generation.id))?.status).toBe("completed");
    const message = await assistantMessage(seed);
    const [stepStart, first, image, last] = message?.parts ?? [];
    expect(stepStart).toEqual({ type: "step-start" });
    expect(first).toMatchObject({ type: "text", text: "A" });
    expect(image).toMatchObject({ type: "file", mediaType: "image/png" });
    expect(last).toMatchObject({ type: "text", text: "B" });
    expect(message?.parts).toHaveLength(4);
    const part = image as { url: string; filename: string };
    expect(part.url).toMatch(/^\/api\/files\/[\w-]+$/);
    expect(part.filename).toMatch(/^gpt-4o-.*-1\.png$/);
    const rows = await db.select().from(files);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.userId).toBe(seed.actor.userId);
    expect((await db.select().from(messageFileRefs)).map((ref) => ref.fileId)).toEqual([
      rows[0]?.id,
    ]);
    expect(JSON.stringify(message?.parts)).not.toContain("data:");
    expect(await getFileStorage().get(rows[0]!.storageKey)).toEqual(TEST_PNG);
  });

  it("stores google inline images and drops thought images", async () => {
    const seed = await seedChat(provider.baseUrl, { model: textImage });
    await useGoogle();
    const data = TEST_PNG.toString("base64");
    provider.googleParts = [
      { text: "A" },
      { inlineData: { mimeType: "image/png", data }, thought: true },
      { inlineData: { mimeType: "image/png", data } },
      { text: "B" },
    ];
    const generation = await admit(seed, "draw");
    await finish(generation);

    expect((await generationRow(generation.id))?.status).toBe("completed");
    const message = await assistantMessage(seed);
    expect(message?.parts.map((part) => part.type)).toEqual([
      "step-start",
      "text",
      "file",
      "text",
    ]);
    expect(await db.select().from(files)).toHaveLength(1);
    expect(JSON.stringify(message?.parts)).not.toContain("data:");
  });

  it("fails the turn and aborts the provider when the quota is full", async () => {
    const seed = await seedChat(provider.baseUrl, { model: textImage });
    await db.update(users).set({ fileQuotaBytes: 0 }).where(eq(users.id, seed.actor.userId));
    provider.deltas = ["before", { images: [TEST_PNG_DATA_URL] }, "after"];
    provider.holdOpen = true;
    const generation = await admit(seed, "draw");
    await finish(generation);

    const row = await generationRow(generation.id);
    expect(row?.status).toBe("failed");
    const message = await assistantMessage(seed);
    expect(message?.metadata?.errorMessage).toMatch(/^Storage quota exceeded/);
    expect(message?.metadata?.outcome).toBe("failed");
    expect(message?.parts).toEqual([
      { type: "step-start" },
      expect.objectContaining({ type: "text", text: "before" }),
    ]);
    expect(await db.select().from(files)).toEqual([]);
    await waitFor(() => provider.aborted >= 1);
  });

  it("fails when the image bytes are not an image", async () => {
    const seed = await seedChat(provider.baseUrl, { model: textImage });
    provider.deltas = [
      "before",
      { images: [`data:image/png;base64,${Buffer.from("<html></html>").toString("base64")}`] },
    ];
    provider.holdOpen = true;
    const generation = await admit(seed, "draw");
    await finish(generation);

    expect((await generationRow(generation.id))?.status).toBe("failed");
    expect(await db.select().from(files)).toEqual([]);
    const message = await assistantMessage(seed);
    expect(message?.metadata?.errorMessage).toBe(
      "Provider returned an unexpected response",
    );
    expect(message?.parts).toEqual([
      { type: "step-start" },
      expect.objectContaining({ type: "text", text: "before" }),
    ]);
  });

  it("keeps a stored image when the turn is stopped", async () => {
    const seed = await seedChat(provider.baseUrl, { model: textImage });
    provider.deltas = ["A", { images: [TEST_PNG_DATA_URL] }];
    provider.holdOpen = true;
    const generation = await admit(seed, "draw");
    const entry = await ensureGenerationRunning(generation.id);
    await waitFor(async () => (await db.select().from(files)).length === 1);
    await stopGenerationById(generation.id, seed.actor);
    await entry?.settled;

    expect((await generationRow(generation.id))?.status).toBe("stopped");
    const message = await assistantMessage(seed);
    expect(message?.parts.some((part) => part.type === "file")).toBe(true);
    expect(await db.select().from(files)).toHaveLength(1);
  });
});

describe("chat image output: replay and editing", () => {
  it("never sends a previous assistant image back, and accepts it as an attachment", async () => {
    const seed = await seedChat(provider.baseUrl, { model: textImage });
    provider.deltas = ["A", { images: [TEST_PNG_DATA_URL] }];
    await finish(await admit(seed, "draw"));
    const image = (await assistantMessage(seed))?.parts.find((part) => part.type === "file");
    expect(image).toBeDefined();

    provider.deltas = ["next"];
    await finish(await admit(seed, "again"));
    const second = provider.calls.filter((entry) => entry.stream === true).at(-1);
    expect(JSON.stringify(second?.messages)).not.toContain("image_url");

    const attachment = image as { url: string; mediaType: string };
    await finish(await admit(seed, "edit this", [attachment]));
    const third = provider.calls.filter((entry) => entry.stream === true).at(-1);
    expect(JSON.stringify(third?.messages)).toContain("image_url");
  });
});

describe("chat image output: openai-compatible transform", () => {
  it("closes the text around an image and keeps later text blocks balanced", async () => {
    const input: TextStreamPart<ToolSet>[] = [
      { type: "text-start", id: "a" },
      { type: "text-delta", id: "a", text: "x" },
      {
        type: "raw",
        rawValue: {
          choices: [{ delta: { images: [{ image_url: { url: TEST_PNG_DATA_URL } }] } }],
        },
      },
      // The provider closes the block the transform already closed (for
      // example before reasoning or at the end of a tool-loop step) …
      { type: "text-end", id: "a" },
      // … and a later block must open and close on its own id.
      { type: "text-start", id: "b" },
      { type: "text-delta", id: "b", text: "y" },
      { type: "text-end", id: "b" },
    ];
    const transform = openAiCompatibleImagesTransform<ToolSet>(
      new AbortController().signal,
    )({ tools: {}, stopStream: () => {} });
    const reader = new ReadableStream<TextStreamPart<ToolSet>>({
      start(controller) {
        for (const part of input) {
          controller.enqueue(part);
        }
        controller.close();
      },
    })
      .pipeThrough(transform)
      .getReader();
    const output: string[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      output.push(
        value.type === "file"
          ? `file:${value.file.mediaType}`
          : "id" in value
            ? `${value.type}:${value.id}`
            : value.type,
      );
    }
    expect(output).toEqual([
      "text-start:a",
      "text-delta:a",
      "text-end:a",
      "file:image/png",
      "text-start:b",
      "text-delta:b",
      "text-end:b",
    ]);
  });
});
