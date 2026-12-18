import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import messages from "../../../messages/en.json";
import { DEFAULT_FILE_LIMITS } from "@/lib/api/files";
import { generateAuxiliary } from "@/lib/demo/auxiliary";
import { auxiliaryModel, prepareGuestTurn } from "@/lib/demo/selection";
import * as store from "@/lib/demo/store";
import { stopDirectTurn, withBrowserWork } from "@/lib/demo/transport";
import { newId } from "@/lib/id";
import { browserEventSchema, browserReplySchema } from "@/lib/schemas/browser-work";
import { chatRequestSchema } from "@/lib/schemas/chat";
import { defaultModelMetadata } from "@/lib/schemas/provider";
import { getDb } from "@/server/db/client";
import { chatMessages, demoUsageCounters, files, providerConfigs } from "@/server/db/schema";
import { getEnv } from "@/server/env";
import { getFileForActor, uploadFile } from "@/server/files/file.service";
import { getFileStorage } from "@/server/files/storage";
import { prepareBrowserCompression, saveBrowserCompression } from "@/server/services/compression.service";
import { getGuestUsage, utcDayString } from "@/server/services/demo-usage.service";
import { recoverInterruptedGenerations } from "@/server/services/generation.service";
import { knowledgeSources } from "@/server/services/knowledge-search.service";
import { addKnowledge } from "@/server/services/knowledge.service";
import { listMemories, memoryActivity } from "@/server/services/memory.service";
import { appendUserMessage, listTopicMessages } from "@/server/services/message.service";
import { resolveOperatorId } from "@/server/services/operator.service";
import { upsertSearchProviderSetting } from "@/server/services/search-provider.service";
import { titleTopicFromFirstMessage } from "@/server/services/title.service";
import { createTopicForChat, renameTopic } from "@/server/services/topic.service";
import { browserTranslation } from "@/server/services/translation.service";
import {
  admitPrepared, drainStream, generationRow, resetRunner, resetState, seedChat, startFakeProvider, TEST_PNG, TEST_PNG_DATA_URL, waitFor,
} from "@/test-utils/generation-harness";
import { getLiveGeneration } from "./generation-registry";
import { ensureGenerationRunning, subscribeToGeneration } from "./generation-runner";
import { prepareSendTurn } from "./generation-turn";

const db = getDb();
const provider = await startFakeProvider();
const directModel = { id: newId(), ...defaultModelMetadata({ outputTokens: 32_000, contextTokens: 64_000 }),
  modelId: "local-model-gpt-image-1", configId: "local-config", configName: "local", provenance: "own" as const, ownerName: null };
const siteModel = { ...directModel, modelId: "gpt-4o", configId: "cfg-local", provenance: "shared" as const };
const privateData = /local-secret|local-config|127\.0\.0\.1|(?:local|site)-search\.test|search-key/;
const contacts: string[] = [];
const rpc: unknown[] = [];

beforeEach(async () => {
  await resetRunner();
  provider.reset();
  contacts.length = rpc.length = 0;
  // Substitute the IndexedDB boundary; run the actual selection and transport.
  vi.spyOn(store, "readProviders").mockResolvedValue([{
    id: directModel.configId, name: "local", apiFormat: "openai-compatible", baseUrl: provider.baseUrl,
    apiKey: "local-secret", apiKeyLastFour: "cret", enabled: true, visibility: "private",
    models: [directModel],
  }]);
  vi.spyOn(store, "readPreferences").mockResolvedValue({});
  vi.spyOn(store, "readSearch").mockResolvedValue([]);
});

afterEach(async () => {
  provider.release();
  await resetRunner();
  vi.restoreAllMocks();
  for (const { storageKey } of await db.select().from(files)) await getFileStorage().delete(storageKey);
  await db.delete(demoUsageCounters);
  await resetState();
});
afterAll(() => provider.close());

async function seedGuest() {
  const seed = await seedChat(provider.baseUrl);
  const operator = { userId: await resolveOperatorId(), role: "super_admin" as const, isGuest: false };
  await db.update(providerConfigs).set({ ownerId: operator.userId, visibility: "shared" });
  await upsertSearchProviderSetting("tavily", { apiKey: "site-search-key", baseUrl: "https://site-search.test" }, operator);
  const actor = { ...seed.actor, isGuest: true };
  const original = globalThis.fetch;
  // Real SDK and loopback HTTP model. Only the site's browser RPC and the
  // two deterministic, separately authenticated search endpoints are stubbed.
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const path = String(url);
    if (path.startsWith(provider.baseUrl + "/") || path.startsWith("data:image/")) return original(url, init);
    if (path === "/api/files/limits") return Response.json(DEFAULT_FILE_LIMITS);
    if (path === "/api/files" && init?.body instanceof FormData) {
      const file = init.body.get("file");
      if (!(file instanceof File)) throw new Error("missing generated image");
      return Response.json(await uploadFile({
        data: Buffer.from(await file.arrayBuffer()), filename: file.name, mediaType: file.type,
      }, actor));
    }
    const fileId = /^\/api\/files\/([\w-]+)\?relay=1$/.exec(path)?.[1];
    if (fileId) {
      const file = await getFileForActor(fileId, actor);
      return new Response(new Uint8Array(await getFileStorage().get(file.storageKey)));
    }
    const id = /^\/api\/chat\/generations\/([^/]+)\/browser$/.exec(path)?.[1];
    if (id) {
      const browser = getLiveGeneration(id)?.browser;
      if (!browser) throw new Error("missing browser handoff");
      const body: unknown = JSON.parse(String(init?.body));
      rpc.push(body);
      const signal = init?.signal ?? new AbortController().signal;
      return Response.json(await browser.receive(browserReplySchema.parse(body), signal));
    }
    if (!/^https:\/\/(site|local)-search\.test\/(search|extract)$/.test(path)) throw new Error("unexpected network request");
    contacts.push(`${path} ${new Headers(init?.headers).get("authorization")}`);
    return Response.json({ results: [{ url: "https://result.test/", title: "title", content: "public snippet", raw_content: "public page" }] });
  });
  return { ...seed, actor };
}

type Guest = Awaited<ReturnType<typeof seedGuest>>;
async function prepare(seed: Guest, direct: boolean, search = false, attachments: { url: string; mediaType: string }[] = [], text = "find something") {
  const selected = direct ? directModel : siteModel;
  const { local, body } = await prepareGuestTurn({
    assistantId: seed.assistantId, topicId: seed.topicId,
    providerConfigId: selected.configId, modelId: selected.modelId, searchMode: search ? "tool" : "off",
    message: { id: newId(), role: "user", parts: [
      ...attachments.map(({ url, mediaType }) => ({ type: "file", url, mediaType })),
      { type: "text", text },
    ] },
  }, selected, vi.fn());
  expect(JSON.stringify(body)).not.toMatch(privateData);
  const prepared = await prepareSendTurn({
    request: chatRequestSchema.parse(body), defaultTopicTitle: "New topic", actorRole: "user", locale: "en",
  }, seed.actor);
  return { prepared: { ...prepared, titleCandidate: false }, local };
}

async function start(seed: Guest, direct: boolean, search = false, attachments?: { url: string; mediaType: string }[], text?: string) {
  const { prepared, local } = await prepare(seed, direct, search, attachments, text);
  const { generation } = await admitPrepared(prepared, seed.actor);
  const entry = await ensureGenerationRunning(generation.id);
  if (!entry || !generation.assistantMessageId) throw new Error("missing generation");
  const controller = new AbortController();
  const [source, wire] = subscribeToGeneration(entry, { initiator: controller.signal }).tee();
  const frames = drainStream(wire.getReader());
  const stream = local ? withBrowserWork(source, local) : source;
  let preview = "";
  const cards: string[] = [];
  const done = stream.pipeTo(new WritableStream({ write(chunk) {
    if (chunk.type === "text-delta") preview += chunk.delta;
    if (chunk.type === "tool-input-available" || chunk.type === "tool-input-error") cards.push(chunk.toolName);
  } }));
  return { entry, controller, done, frames, cards, generation, messageId: generation.assistantMessageId, preview: () => preview };
}

function localSearch() {
  vi.mocked(store.readSearch).mockResolvedValue([{
    provider: "tavily", baseUrl: "https://local-search.test", apiKey: "local-search-key", apiKeyLastFour: "-key",
    position: 0, updatedAt: new Date().toISOString(),
  }]);
}

const webSteps = () => [
  [{ name: "searchWeb", arguments: '{"query":"example"}' }],
  [{ name: "fetchPage", arguments: '{"url":"https://result.test/"}' }],
];

describe("demo browser execution", () => {
  it.each([[false, false], [false, true], [true, false], [true, true]])(
    "charges only the site work (direct model: %s, direct search: %s)", async (direct, byok) => {
      const seed = await seedGuest();
      if (byok) localSearch();
      provider.steps = webSteps();
      const turn = await start(seed, direct, true);
      await turn.done;
      const origin = byok ? "local" : "site";
      expect(contacts).toEqual(["search", "extract"].map((path) =>
        `https://${origin}-search.test/${path} Bearer ${origin}-search-key`));
      const usage = await getGuestUsage(seed.actor.userId);
      expect([usage.model.used, usage.search.used]).toEqual([direct ? 0 : 1, byok ? 0 : 2]);
      expect((await db.select().from(demoUsageCounters).where(eq(demoUsageCounters.subject, "global")))[0]?.count ?? 0)
        .toBe(direct ? 0 : 1);
      expect(provider.calls).toHaveLength(3);
      if (direct) expect(provider.calls[0]).toMatchObject({ max_tokens: 32_000 });
      expect(JSON.stringify(provider.calls[2]?.messages)).toContain("public page");
      const reply = (await listTopicMessages({ topicId: seed.topicId }, seed.actor)).at(-1);
      expect(reply?.parts).toContainEqual(expect.objectContaining({ type: "tool-searchWeb", output: expect.objectContaining({
        provider: "tavily", results: [expect.objectContaining({ num: 1 })],
      }) }));
      expect(reply?.parts).toContainEqual(expect.objectContaining({ type: "tool-fetchPage", output: expect.objectContaining({
        provider: "tavily", num: 2,
      }) }));
      expect(JSON.stringify([turn.generation.input, rpc, reply])).not.toMatch(privateData);
    },
  );

  it.each([[false, false], [false, true], [true, false], [true, true]])(
    "serializes every topic but only one shared turn per guest (direct: %s → %s)", async (first, second) => {
      const seed = await seedGuest();
      const { prepared } = await prepare(seed, first);
      const requestId = newId();
      const { generation } = await admitPrepared(prepared, seed.actor, { requestId });
      if (first && second) {
        const retry = await admitPrepared(prepared, seed.actor, { requestId });
        expect(retry).toMatchObject({ duplicate: true, generation: { id: generation.id } });
      }
      const admitSecond = async (topicId: string) => {
        const { prepared } = await prepare({ ...seed, topicId }, second);
        return admitPrepared(prepared, seed.actor);
      };
      await expect(admitSecond(seed.topicId)).rejects.toMatchObject({ status: 409, messageKey: "generation.topicBusy" });
      expect(await db.select().from(chatMessages)).toHaveLength(2);
      expect((await getGuestUsage(seed.actor.userId)).model.used).toBe(first ? 0 : 1);
      const other = await createTopicForChat({ assistantId: seed.assistantId }, seed.actor, "New topic");
      if (!first && !second) {
        await expect(admitSecond(other.id)).rejects.toMatchObject({ status: 409, messageKey: "demo.busy" });
        expect(await db.select().from(chatMessages)).toHaveLength(2);
      } else {
        expect((await admitSecond(other.id)).duplicate).toBe(false);
        expect(await db.select().from(chatMessages)).toHaveLength(4);
      }
      expect((await getGuestUsage(seed.actor.userId)).model.used).toBe(first && second ? 0 : 1);
    },
  );

  it("still runs a fully direct turn at the site model and search ceilings", async () => {
    const seed = await seedGuest();
    const subject = seed.actor.userId;
    const day = utcDayString();
    const env = getEnv();
    await db.insert(demoUsageCounters).values([
      { subject: "global", day, kind: "model", count: env.DEMO_GLOBAL_DAILY_MODEL_CALLS },
      { subject, day, kind: "search", count: env.DEMO_DAILY_SEARCH_CALLS },
    ]);
    await expect(start(seed, false)).rejects.toMatchObject({ status: 429, messageKey: "demo.globalLimit" });
    await db.insert(demoUsageCounters).values({ subject, day, kind: "model", count: env.DEMO_DAILY_MODEL_CALLS });
    await expect(start(seed, false)).rejects.toMatchObject({ status: 429, messageKey: "demo.modelLimit" });
    const before = await db.select().from(demoUsageCounters);
    localSearch();
    provider.steps = webSteps();
    await (await start(seed, true, true)).done;
    expect(contacts).toHaveLength(2);
    expect(await db.select().from(demoUsageCounters)).toEqual(before);
  });

  it("authorizes both legs of local auxiliary work and rejects stale results without site calls", async () => {
    const { actor, otherActor, topicId } = await seedGuest();
    const append = (text: string) => appendUserMessage({
      topicId, message: { id: newId(), role: "user", parts: [{ type: "text", text }] },
    }, actor);
    const target = { messageId: append("First prompt").id, targetLang: "ja" as const };
    for (const [caller, status] of [
      [{ ...actor, isGuest: false }, 403], [{ ...otherActor, isGuest: true }, 404],
    ] as const) {
      await expect(browserTranslation(target, caller)).rejects.toMatchObject({ status });
      await expect(browserTranslation({ ...target, translation: "invalid" }, caller)).rejects.toMatchObject({ status });
      await expect(prepareBrowserCompression(topicId, caller)).rejects.toMatchObject({ status });
      await expect(saveBrowserCompression(topicId, { revision: "", summary: "invalid" }, caller)).rejects.toMatchObject({ status });
      await expect(titleTopicFromFirstMessage({ topicId, browserResult: "invalid" }, caller)).rejects.toMatchObject({ status });
    }

    const pair = { providerConfigId: directModel.configId, modelId: directModel.modelId };
    vi.mocked(store.readPreferences).mockResolvedValue({ translation: pair });
    const model = await auxiliaryModel("translation", siteModel);
    const prepared = await browserTranslation(target, actor);
    if (!model || !("task" in prepared) || !prepared.task) throw new Error("missing local translation work");
    provider.deltas = ["翻訳"];
    const translation = await generateAuxiliary(model, prepared.task, 10_000);
    await browserTranslation({ ...target, translation }, actor);
    expect(await browserTranslation(target, actor)).toEqual({ translation: "翻訳" });
    expect(await browserTranslation({ ...target, translation: "stale" }, actor)).toEqual({ translation: "翻訳" });
    const { revision } = await prepareBrowserCompression(topicId, actor);
    const last = append("New prompt");
    await expect(saveBrowserCompression(topicId, { revision, summary: "stale" }, actor))
      .rejects.toMatchObject({ status: 409, messageKey: "topic.compressionMoved" });
    const fresh = await prepareBrowserCompression(topicId, actor);
    expect(await saveBrowserCompression(topicId, { revision: fresh.revision, summary: "fresh" }, actor))
      .toMatchObject({ summaryUpToMessageId: last.id, compressedCount: 2 });
    await renameTopic(topicId, { title: "Manual" }, actor);
    expect(await titleTopicFromFirstMessage({ topicId, browserResult: "late" }, actor)).toMatchObject({ title: "Manual" });
    expect(provider.calls).toMatchObject([{ model: directModel.modelId, max_tokens: 32_000 }]);
    expect((await getGuestUsage(actor.userId)).model.used).toBe(0);
  });

  it("keeps shared inference after the page closes without switching to site search", async () => {
    const seed = await seedGuest();
    localSearch();
    provider.steps = webSteps();
    const turn = await start(seed, false, true);
    turn.controller.abort();
    await turn.done;
    expect((await generationRow(turn.generation.id))?.status).toBe("completed");
    expect(JSON.stringify(provider.calls.at(-1)?.messages)).toContain("fetch_failed");
    expect(contacts).toEqual([]);
    expect((await getGuestUsage(seed.actor.userId)).search.used).toBe(0);
  });

  it("validates handoffs before local execution and refuses external or data URLs as saved output", () => {
    const metadata = {};
    for (const url of ["https://gateway.test/temporary", TEST_PNG_DATA_URL]) {
      const file = { type: "file", mediaType: "image/png", url };
      expect(browserEventSchema.safeParse({ kind: "image", references: [file], prompt: "draw" }).success).toBe(false);
      expect(browserReplySchema.safeParse({ kind: "answer", outcome: "completed", parts: [file], metadata }).success).toBe(false);
    }
  });

  it("relays user images, replays document text, and stores both mixed and dedicated images through normal uploads", async () => {
    const seed = await seedGuest();
    const [config] = await store.readProviders();
    if (!config) throw new Error("missing local configuration");
    const model = { ...directModel, inputModalities: ["text", "image"] };
    const image = await uploadFile({ filename: "reference.png", mediaType: "image/png", data: TEST_PNG }, seed.actor);
    const doc = await uploadFile({ filename: "doc.txt", mediaType: "text/plain", data: Buffer.from("document body") }, seed.actor);
    await expect(start(seed, true, false, [image])).rejects.toMatchObject({ messageKey: "file.imageRequiresVision" });
    expect(await db.select().from(chatMessages)).toHaveLength(0);
    vi.mocked(store.readProviders).mockResolvedValue([{ ...config, models: [{ ...model, outputModalities: ["text", "image"] }] }]);
    provider.deltas = ["before", { images: [TEST_PNG_DATA_URL] }, "after"];
    await (await start(seed, true, false, [image, doc])).done;
    provider.deltas = ["follow up"];
    await (await start(seed, true)).done;
    for (const call of provider.calls) {
      const payload = JSON.stringify(call.messages);
      expect(payload).toContain("document body");
      expect(payload.split(TEST_PNG_DATA_URL)).toHaveLength(2); // Only the user image, never the generated one.
      expect(payload).not.toContain("/api/files/");
    }
    vi.mocked(store.readProviders).mockResolvedValue([{ ...config, models: [{ ...model, outputModalities: ["image"] }] }]);
    await (await start(seed, true, false, [image])).done;
    expect(provider.imageCalls[0]).toContain("Content-Disposition: form-data");
    const history = await listTopicMessages({ topicId: seed.topicId }, seed.actor);
    const replies = history.filter((row) => row.role === "assistant");
    expect(replies.map((row) => row.metadata?.modelId)).toEqual([model.modelId, model.modelId, model.modelId]);
    const output = replies.flatMap((row) => row.parts.filter((part) => part.type === "file"));
    expect(output).toHaveLength(2);
    expect(output.every((file) => file.url.startsWith("/api/files/"))).toBe(true);
    expect((await getGuestUsage(seed.actor.userId)).upload.used).toBe(4);
    expect(history[0]?.parts.filter((part) => part.type === "file").map(({ url }) => url)).toEqual([image.url, doc.url]);
    expect(JSON.stringify([history, rpc])).not.toMatch(privateData);
  });

  it("runs direct work only on the initiator and saves distinct cards for reused tool IDs", async () => {
    const seed = await seedGuest();
    provider.steps = ["first", "second"].map((query) => [{
      name: "searchHistory", id: "reused", arguments: JSON.stringify({ query }),
    }]);
    const turn = await start(seed, true);
    const observer = drainStream(subscribeToGeneration(turn.entry, { reconnect: true }).getReader());
    await turn.done;
    const frames = await turn.frames;
    expect(frames.find((part) => part.type === "start")?.messageMetadata).toMatchObject({ modelId: directModel.modelId, localModelId: directModel.id });
    expect(frames.filter((part) => part.type === "data-browser")).toMatchObject([{ data: { kind: "text" } }]);
    expect((await observer).some((part) => part.type === "data-browser")).toBe(false);
    expect(provider.calls).toHaveLength(3);
    const reply = (await listTopicMessages({ topicId: seed.topicId }, seed.actor)).at(-1);
    expect(reply?.metadata).toMatchObject({ modelId: directModel.modelId, localModelId: directModel.id, usage: { outputTokens: 21 } });
    expect(reply?.parts.filter((part) => part.type === "tool-searchHistory")).toMatchObject([
      { input: { query: "first" } }, { input: { query: "second" } },
    ]);
    expect(JSON.stringify([reply, rpc])).not.toMatch(privateData);
  });

  it.each([
    ["记住我用 pnpm", "learnMemory", "changeMemory", "通常用 pnpm"],
    ["Souviens-toi que je préfère des réponses courtes", "changeMemory", "learnMemory", "Préfère des réponses brèves"],
  ])("uses the server-authorized card for %s and locks subsequent direct writes", async (text, name, card, content) => {
    const seed = await seedGuest();
    const write = { id: "write", name, arguments: JSON.stringify({ action: "add", content }) };
    provider.steps = [[write], [{ ...write, arguments: '{"action":"add","content":"late"}' }]];
    const turn = await start(seed, true, false, [], text);
    await turn.done;
    expect(turn.cards).toEqual([card, "learnMemory"]);
    expect(provider.calls).toHaveLength(3);
    for (const [i, status] of ["changed", "denied"].entries()) {
      const follow = provider.calls[i + 1];
      expect(follow?.tools).toEqual(provider.calls[0]?.tools);
      expect(follow?.messages?.[0]).toEqual(provider.calls[0]?.messages?.[0]);
      const output = follow?.messages?.at(-1);
      expect(output).toMatchObject({ role: "tool", tool_call_id: "write", content: expect.stringContaining(`"status":"${status}"`) });
      expect(output?.content).toContain("Do not retry");
      expect(output?.content).not.toMatch(/proactive|changeId/);
    }
    expect(rpc).toMatchObject([
      { kind: "private", name, toolCallId: "write" }, { kind: "endFirstStep" },
      { kind: "private", name }, { kind: "answer" },
    ]);
    const { assistantId, actor, topicId } = seed;
    expect(listMemories(assistantId, actor)).toMatchObject([{ content, version: 1 }]);
    const { changes } = memoryActivity(topicId, turn.messageId, actor);
    expect(changes).toMatchObject([{ status: "applied", content }]);
    const reply = (await listTopicMessages({ topicId }, actor)).at(-1);
    const parts = reply?.parts.filter((p) => p.type.startsWith("tool-"));
    expect(parts).toMatchObject([
      { type: `tool-${card}`, toolCallId: "write", input: {}, output: { status: "changed", changeId: changes[0]?.id } },
      { type: "tool-learnMemory", input: {}, output: { status: "denied" } },
    ]);
    expect(JSON.stringify(parts)).not.toMatch(/proactive|hint|Do not retry/);
    expect(JSON.stringify(parts)).not.toContain(content);
  });

  it.each([
    ["记住我用 pnpm", "learnMemory", "changeMemory"],
    ["I use pnpm", "changeMemory", "learnMemory"],
    ["Don't write this to memory", "changeMemory", "learnMemory"],
  ])("uses the server channel for rejected direct calls, not the model's choice (%s)", async (text, name, card) => {
    const seed = await seedGuest();
    provider.steps = [[
      { id: "candidate", name, arguments: '{"action":"add","content":"PRIVATE-842"}' },
      { id: "alias", name: "changeMemory", arguments: '{"action":"delete","memoryId":"unknown"}' },
      { id: "invalid", name: "changeMemory", arguments: '{"action":"add"}' },
    ]];
    const turn = await start(seed, true, false, [], text);
    await turn.done;
    expect(turn.cards.toSorted()).toEqual([card, "learnMemory", "learnMemory"].toSorted());
    const reply = (await listTopicMessages({ topicId: seed.topicId }, seed.actor)).at(-1);
    // The invalid SDK input has no RPC and cannot manufacture a stored card.
    const parts = reply?.parts.filter((p) => p.type.startsWith("tool-"));
    expect(parts).toHaveLength(2);
    for (const [toolCallId, channel] of [["candidate", card], ["alias", "learnMemory"]]) {
      expect(parts).toContainEqual({ type: `tool-${channel}`, toolCallId, state: "output-available", input: {}, output: { status: "denied" } });
    }
    expect(JSON.stringify(parts)).not.toMatch(/PRIVATE-|proactive|hint/);
    expect(listMemories(seed.assistantId, seed.actor)).toEqual([]);
    const outputs = provider.calls[1]?.messages?.filter((m) => m.role === "tool").map((m) => m.content);
    expect(outputs?.filter((value) => String(value).includes("Do not retry"))).toHaveLength(2);
    expect(JSON.stringify(outputs)).not.toMatch(/proactive|changeId/);
  });

  it("resolves private sources mid-stream and saves visible text on local stop", async () => {
    const seed = await seedGuest();
    const { actor, assistantId, topicId } = seed;
    const other = await createTopicForChat({ assistantId }, actor, "Previous");
    await appendUserMessage({ topicId: other.id, message: {
      id: newId(), role: "user", parts: [{ type: "text", text: "pineapple private message" }],
    } }, actor);
    const file = await uploadFile({ filename: "policy.txt", mediaType: "text/plain", data: Buffer.from("pineapple private document") }, actor);
    await addKnowledge(assistantId, { fileId: file.id }, actor);
    provider.steps = [["searchHistory", "searchKnowledge"].map((name) => ({ name, arguments: '{"query":"pineapple"}' }))];
    provider.holdOpen = true;
    const turn = await start(seed, true);
    await waitFor(() => turn.preview() === "Hello");
    expect(memoryActivity(topicId, turn.messageId, actor).sources).toMatchObject([{ topicId: other.id }]);
    expect(knowledgeSources(topicId, turn.messageId, actor)).toMatchObject([{ sources: [{ filename: "policy.txt" }] }]);
    expect(() => knowledgeSources(topicId, turn.messageId, seed.otherActor)).toThrow();
    expect(stopDirectTurn(turn.generation.id)).toBe(true);
    await turn.done;
    expect(stopDirectTurn(turn.generation.id)).toBe(false);
    const reply = (await listTopicMessages({ topicId }, actor)).at(-1);
    expect(reply?.metadata?.outcome).toBe("stopped");
    expect(reply?.parts).toContainEqual({ type: "text", text: turn.preview() });
    expect(JSON.stringify([reply, rpc])).not.toMatch(/private message|private document/);
  });

  it("does not execute undeclared private calls from the tool-compatibility retry", async () => {
    const seed = await seedGuest();
    provider.failures.set(1, { status: 400, error: { code: "unsupported_tools", message: "tools are not supported" } });
    provider.steps = [[{ name: "searchHistory", arguments: "{}" }]];
    await (await start(seed, true)).done;
    expect(rpc).not.toContainEqual(expect.objectContaining({ kind: "private" }));
  });

  it("ignores a spectator closing, releases the topic on initiator loss and never restarts queued direct work", async () => {
    const seed = await seedGuest();
    provider.holdOpen = true;
    const turn = await start(seed, true);
    await waitFor(() => turn.preview() === "Hello");
    await subscribeToGeneration(turn.entry, { reconnect: true }).cancel();
    expect(turn.entry.controller.signal.aborted).toBe(false);
    const duplicate = drainStream(subscribeToGeneration(turn.entry).getReader());
    turn.controller.abort();
    await turn.done;
    expect((await duplicate).some((chunk) => chunk.type === "data-browser")).toBe(false);
    expect(await generationRow(turn.generation.id)).toMatchObject({
      status: "interrupted",
      errorMessage: messages.Errors.generation.browserDisconnected,
    });
    const { generation } = await admitPrepared((await prepare(seed, true)).prepared, seed.actor);
    expect(await recoverInterruptedGenerations()).toMatchObject({ interrupted: 1 });
    expect((await generationRow(generation.id))?.status).toBe("interrupted");
    expect(provider.calls).toHaveLength(1);
  });
});
