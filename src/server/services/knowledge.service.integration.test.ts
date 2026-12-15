import { strict as assert } from "node:assert";
import { eq } from "drizzle-orm";
import { afterEach, expect, it, vi } from "vitest";

import { GET as getList, POST as add } from "@/app/api/assistants/[id]/knowledge/route";
import { DELETE as remove } from "@/app/api/assistants/[id]/knowledge/[documentId]/route";
import { GET as getOriginal } from "@/app/api/assistants/[id]/knowledge/[documentId]/file/route";
import { GET as getSources } from "@/app/api/topics/[id]/messages/[messageId]/knowledge-sources/route";
import { newId } from "@/lib/id";
import type { UploadedFile } from "@/lib/schemas/file";
import { knowledgeDocumentSchema } from "@/lib/schemas/knowledge";
import type { Actor } from "@/server/auth/actor";
import { authPost, cookiesFrom, jsonRequest, otherAdminCredentials, userCredentials } from "@/server/auth/auth-test-helpers";
import { getDb, getSqliteClient } from "@/server/db/client";
import { chatMessages, files, knowledgeChunks } from "@/server/db/schema";
import { deleteFile, getFileForActor, listFilesForActor, sweepOrphanFiles, uploadFile } from "@/server/files/file.service";
import { getFileStorage } from "@/server/files/storage";
import { admitPrepared, preparedTurn, resetState, seedChat } from "@/test-utils/generation-harness";
import { buildEpub } from "@test/fixtures/epub";
import { buildBrokenPdf, buildScannedPdf, buildTextPdf } from "@test/fixtures/pdf";
import { buildPptx } from "@test/fixtures/pptx";
import { createAssistant, deleteAssistant, listAssistantTree, updateAssistant } from "./assistant.service";
import { knowledgeSources, readKnowledge, searchKnowledge } from "./knowledge-search.service";
import { addKnowledge, knowledgeFile, listKnowledge, removeKnowledge } from "./knowledge.service";
import { createShare, revokeShare } from "./share.service";
import { createTopicForChat, deleteTopic } from "./topic.service";
import { deleteUserAccount } from "./user-delete.service";

const db = getDb();
const sqlite = getSqliteClient();
const setup = () => seedChat("http://127.0.0.1:9");
const upload = (actor: Actor, data: Buffer | string, filename = "notes.txt", mediaType = "text/plain") =>
  uploadFile({ data: typeof data === "string" ? Buffer.from(data) : data, filename, mediaType }, actor);
const usage = (actor: Actor) => listFilesForActor(actor, { offset: 0, limit: 50 });
const indexCount = () => sqlite.prepare("select count(*) from knowledge_search").pluck().get();

function attach(topicId: string, file: UploadedFile, isSelected = true) {
  const id = newId();
  const { url, mediaType, filename } = file;
  db.insert(chatMessages).values({ id, groupId: id, topicId, isSelected, role: "user",
    parts: [{ type: "file", url, mediaType, filename }, { type: "text", text: "see file" }] }).run();
  return { messageId: id, fileId: file.id };
}

afterEach(async () => {
  vi.restoreAllMocks();
  for (const { storageKey } of db.select({ storageKey: files.storageKey }).from(files).all()) {
    await getFileStorage().delete(storageKey);
  }
  await resetState();
});

it("authorizes every endpoint, serves no cached original and never revives a removed entry", async () => {
  const { actor, assistantId, topicId } = await setup();
  const login = async (body: typeof userCredentials) => cookiesFrom(await authPost(jsonRequest("/api/auth/sign-in/email", { body })));
  const owner = await login(userCredentials);
  const stranger = await login(otherAdminCredentials);
  const file = await upload(actor, "退款期限是 13 个工作日");
  const input = attach(topicId, file);
  const path = `/api/assistants/${assistantId}/knowledge`;
  const assistant = { params: Promise.resolve({ id: assistantId }) };
  const post = (cookie: string, body: unknown) => add(jsonRequest(path, { cookie, body }), assistant);
  expect((await getList(jsonRequest(path), assistant)).status).toBe(401);
  expect((await post(owner, {})).status).toBe(400);
  expect((await post(stranger, input)).status).toBe(404);
  expect((await post(owner, { fileId: file.id })).status).toBe(404);
  const doc = knowledgeDocumentSchema.parse(await (await post(owner, input)).json());
  expect(await (await post(owner, input)).json()).toMatchObject({ id: doc.id });
  const list = await getList(jsonRequest(path, { cookie: owner }), assistant);
  expect(list.headers.get("cache-control")).toContain("no-store");
  expect(await list.text()).not.toMatch(/storageKey|退款期限|fileId/);
  expect((await getList(jsonRequest(path, { cookie: stranger }), assistant)).status).toBe(404);
  const entry = { params: Promise.resolve({ id: assistantId, documentId: doc.id }) };
  const open = (cookie: string) => getOriginal(jsonRequest(`${path}/${doc.id}/file`, { cookie }), entry);
  const del = (cookie: string) => remove(jsonRequest(`${path}/${doc.id}`, { cookie, method: "DELETE" }), entry);
  expect((await open(stranger)).status).toBe(404);
  expect((await del(stranger)).status).toBe(404);
  const response = await open(owner);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.text()).toContain("退款期限");
  const hit = searchKnowledge(assistantId, actor, "退款期限").hits[0];
  assert(hit);
  const messageId = newId();
  db.insert(chatMessages).values({ id: messageId, topicId, groupId: messageId, role: "assistant", parts: [{
    type: "tool-searchKnowledge", state: "output-available", toolCallId: "call", input: {},
    output: { status: "found", anchors: [hit.anchor] },
  }] }).run();
  const sources = (cookie: string) => getSources(jsonRequest(`/api/topics/${topicId}/messages/${messageId}/knowledge-sources`, { cookie }),
    { params: Promise.resolve({ id: topicId, messageId }) });
  expect((await sources(stranger)).status).toBe(404);
  const found = await sources(owner);
  expect(found.headers.get("cache-control")).toContain("no-store");
  expect(await found.json()).toMatchObject([{ sources: [{ documentId: doc.id, text: "退款期限是 13 个工作日" }] }]);
  expect((await del(owner)).status).toBe(204);
  expect(await getFileForActor(file.id, actor)).toMatchObject({ filename: "notes.txt" });
  expect((await addKnowledge(assistantId, input, actor)).id).not.toBe(doc.id);
  const sameName = await upload(actor, "退款期限完全不同");
  await addKnowledge(assistantId, { fileId: sameName.id }, actor);
  expect(listKnowledge(assistantId, actor)).toHaveLength(2);
  expect((await open(owner)).status).toBe(404);
  expect(readKnowledge(assistantId, actor, hit.anchor)).toBeNull();
  expect(await (await sources(owner)).json()).toEqual([{ toolCallId: "call", sources: [null] }]);
  db.update(chatMessages).set({ isSelected: false }).where(eq(chatMessages.id, messageId)).run();
  expect(() => knowledgeSources(topicId, messageId, actor)).toThrow("message.notFound");
});

it("does not accept an omitted message ID for temporary, hidden, mismatched or other-assistant attachments", async () => {
  const { actor, otherActor, assistantId, topicId } = await setup();
  const other = await createAssistant({ name: "other", icon: "X" }, actor);
  const temporary = await createTopicForChat({ assistantId, temporary: true }, actor, "Temp");
  const foreign = await createTopicForChat({ assistantId: other.id }, actor, "Other");
  for (const [topic, selected] of [[temporary.id, true], [topicId, false], [foreign.id, true]] as const) {
    const file = await upload(actor, "not available");
    const input = attach(topic, file, selected);
    for (const attempt of [input, { fileId: file.id }, { ...input, messageId: newId() }]) {
      await expect(addKnowledge(assistantId, attempt, actor)).rejects.toMatchObject({ status: 404 });
    }
  }
  const otherFile = await upload(otherActor, "not ours");
  await expect(addKnowledge(assistantId, { fileId: otherFile.id }, actor)).rejects.toMatchObject({ status: 404 });
  const fresh = await upload(actor, "not published");
  const input = attach(topicId, fresh);
  const storage = getFileStorage();
  const bytes = Promise.withResolvers<Buffer>();
  vi.spyOn(storage, "get").mockReturnValueOnce(bytes.promise);
  const pending = addKnowledge(assistantId, input, actor);
  await deleteTopic(topicId, actor);
  bytes.resolve(Buffer.from("not published"));
  await expect(pending).rejects.toMatchObject({ status: 404 });
  expect(listKnowledge(assistantId, actor)).toEqual([]);
  expect(indexCount()).toBe(0);
});

it("blocks admission during deletion but keeps the file counted and retryable if storage fails", async () => {
  const { actor, assistantId } = await setup();
  const file = await upload(actor, "x".repeat(64));
  db.update(files).set({ createdAt: new Date(Date.now() - 3_600_000) }).where(eq(files.id, file.id)).run();
  const storage = getFileStorage();
  const removal = Promise.withResolvers<void>();
  vi.spyOn(storage, "delete").mockReturnValueOnce(removal.promise);
  const deleting = deleteFile(file.id, actor);
  await expect(addKnowledge(assistantId, { fileId: file.id }, actor)).rejects.toMatchObject({ status: 404 });
  removal.reject(new Error("storage down"));
  await expect(deleting).rejects.toThrow("storage down");
  expect(await usage(actor)).toMatchObject({ totalCount: 1, totalBytes: 64, files: [{ id: file.id, referenced: false }] });
  const row = await getFileForActor(file.id, actor);
  await deleteFile(file.id, actor);
  await expect(storage.get(row.storageKey)).rejects.toMatchObject({ name: "NoSuchKey" });
  expect(await usage(actor)).toMatchObject({ totalCount: 0, totalBytes: 0 });
});

it.each([true, false])("re-extracts the original and atomically indexes through 500,000 characters (message: %s)", async (message) => {
  const { actor, assistantId, topicId } = await setup();
  const text = "首条".padEnd(1490, "甲") + "重叠条款" + "乙".repeat(104) + "跨窗标记";
  const original = text.padEnd(499_998, "丙") + "末条";
  const file = await upload(actor, original);
  const input = message ? attach(topicId, file) : { fileId: file.id };
  const [a, b] = await Promise.all([addKnowledge(assistantId, input, actor), addKnowledge(assistantId, input, actor)]);
  expect(a).toEqual(b);
  expect((await usage(actor))).toMatchObject({ totalBytes: file.sizeBytes, totalCount: 1, files: [{ referenced: true }] });
  const row = await getFileForActor(file.id, actor);
  expect(row.extractedText).toHaveLength(100_000);
  expect(row.extractedText).not.toContain("末条");
  for (const query of ["首条", "重叠条款", "跨窗标记", "末条"]) {
    const { hits } = searchKnowledge(assistantId, actor, query);
    expect(hits).toHaveLength(1);
    const hit = hits[0];
    assert(hit);
    expect(hit.text.length).toBeLessThanOrEqual(300);
    expect(hit.anchor.start).toBe(original.indexOf(query));
    const expanded = readKnowledge(assistantId, actor, hit.anchor)?.source;
    assert(expanded);
    expect(expanded.text).toHaveLength(4000);
    expect(expanded.text.slice(expanded.offset, expanded.offset + expanded.length)).toBe(query);
    expect(expanded.text).toBe(original.slice(hit.anchor.start - expanded.offset, hit.anchor.start - expanded.offset + 4000));
  }
  expect(indexCount()).toBe(338);
  const file2 = await upload(actor, "超长" + original.slice(1));
  await expect(addKnowledge(assistantId, message ? attach(topicId, file2) : { fileId: file2.id }, actor))
    .rejects.toThrow("knowledge.tooLong");
  expect(listKnowledge(assistantId, actor)).toEqual([a]);
  expect(indexCount()).toBe(338);
  expect(searchKnowledge(assistantId, actor, "超长").hits).toEqual([]);
  expect((await usage(actor)).totalCount).toBe(message ? 2 : 1);
  if (message) expect((await getFileForActor(file2.id, actor)).extractedText).toContain("超长");
});

it("anchors compact, same-section keyword spans at original UTF-16 offsets across overlapping chunks", async () => {
  const { actor, assistantId } = await setup();
  const close = "复验码见😀雾桥项目";
  const exact = "左" + "甲".repeat(118) + "右";
  const text = ("plan-b / Plan B / plan b\n# 首节\n雾桥项目".padEnd(1490, "甲") + `İ😀${close}`)
    .padEnd(1590, "乙") + exact + "日间服务\n# 次节\n夜间取件码，上" + "丙".repeat(119) + "下";
  const file = await upload(actor, text, "rules.md");
  await addKnowledge(assistantId, { fileId: file.id }, actor);
  const search = (query: string) => searchKnowledge(assistantId, actor, query).hits;
  const spans = (query: string) => search(query).map(({ anchor }) => text.slice(anchor.start, anchor.start + anchor.length));
  expect(spans("plan b")).toEqual(["plan-b", "Plan B", "plan b"]); // Unlabelled preamble
  expect(spans('"plan b"')).toEqual(["Plan B", "plan b"]);
  expect(search('""')).toEqual([]);
  expect(search("日间服务 夜间取件码")).toEqual([]);
  expect(spans("右 左")).toEqual([exact]);
  expect(search("上 下")).toEqual([]);
  const hits = search("雾桥项目　 复验码 复验码");
  expect(hits).toMatchObject([{ anchor: { start: text.indexOf(close), length: close.length },
    locations: [{ heading: "首节" }], text: expect.stringContaining(close) }]);
  const [hit] = hits;
  assert(hit);
  const source = readKnowledge(assistantId, actor, hit.anchor)?.source;
  assert(source);
  expect(source.text.slice(source.offset, source.offset + source.length)).toBe(close);
});

it.each(["epub", "pptx"])("keeps distinct unlabelled %s sections separate without inventing a position", async (format) => {
  const { actor, assistantId } = await setup();
  const bytes = format === "epub"
    ? buildEpub([{ id: "first", body: "<p>日间服务</p>" }, { id: "next", body: "<p>松岚站夜间取件码</p>" }])
    : buildPptx([{ body: ["日间服务"] }, { body: ["松岚站夜间取件码"] }]);
  const file = await upload(actor, bytes, `guide.${format}`, "application/octet-stream");
  await addKnowledge(assistantId, { fileId: file.id }, actor);
  expect(searchKnowledge(assistantId, actor, "日间服务 夜间取件码").hits).toEqual([]);
  const [hit] = searchKnowledge(assistantId, actor, "松岚站 夜间取件码").hits;
  assert(hit);
  expect(hit.locations).toEqual([]);
  expect(readKnowledge(assistantId, actor, hit.anchor)).toMatchObject({ source: { locations: [] }, sections: [] });
});

it("does not borrow a word start from another section of one indexed chunk", async () => {
  const { actor, assistantId } = await setup();
  const text = "# First\nplan table ABC++\n# Second\nbeta C\n# Third\n计划plan B".padEnd(1480, "x") +
    "suffix\n# " + "甲".repeat(210) + "\n日间服务\n# 夜间取件码" + "乙".repeat(210);
  const file = await upload(actor, text, "guide.md");
  await addKnowledge(assistantId, { fileId: file.id }, actor);
  expect(searchKnowledge(assistantId, actor, "plan b").hits).toMatchObject([{ locations: [{ heading: "Third" }] }]);
  expect(searchKnowledge(assistantId, actor, "C++").hits).toEqual([]);
  // Chunk 2 begins in the middle of a word. An overlong heading still
  // separates two sections, even though neither can be labelled.
  expect(searchKnowledge(assistantId, actor, "suffix").hits).toEqual([]);
  expect(searchKnowledge(assistantId, actor, "日间服务 夜间取件码").hits).toEqual([]);
  expect(searchKnowledge(assistantId, actor, "日间服务").hits).toMatchObject([{ locations: [] }]);
});

it("keeps a final hit intact when the snippet and context start inside surrogate pairs", async () => {
  const { actor, assistantId } = await setup();
  // The low surrogates sit exactly 4,000 and 300 UTF-16 units from the end.
  const text = "甲".repeat(999) + "😀" + "乙".repeat(3698) + "😀" + "丙".repeat(297) + "末条";
  const file = await upload(actor, text);
  await addKnowledge(assistantId, { fileId: file.id }, actor);
  const [hit] = searchKnowledge(assistantId, actor, "末条").hits;
  assert(hit);
  const source = readKnowledge(assistantId, actor, hit.anchor)?.source;
  assert(source);
  expect(hit.text).toBe(text.slice(-299));
  expect(source.text).toBe(text.slice(-3999));
  expect(source.text.slice(source.offset, source.offset + source.length)).toBe("末条");
  expect(source.clippedAfter).toBe(false);
});

it("filters FTS by assistant and account, verifies punctuation before limiting and clears on cascades", async () => {
  const { actor, otherActor, assistantId } = await setup();
  const other = await createAssistant({ name: "B", icon: "X" }, actor);
  const stranger = await createAssistant({ name: "C", icon: "X" }, otherActor);
  for (const [id, owner] of [[other.id, actor], [stranger.id, otherActor]] as const) {
    const file = await upload(owner, "C++ 他人退款期限 ".repeat(12));
    await addKnowledge(id, { fileId: file.id }, owner);
  }
  for (let i = 0; i < 10; i++) {
    const file = await upload(actor, "C");
    await addKnowledge(assistantId, { fileId: file.id }, actor);
  }
  const own = await upload(actor, "本项目退款期限 C++ API_UPLOAD_LIMIT " + "资料".repeat(12));
  const doc = await addKnowledge(assistantId, { fileId: own.id }, actor);
  const search = (query: string) => searchKnowledge(assistantId, actor, query).hits;
  expect(search("C++")).toMatchObject([{ anchor: { documentId: doc.id } }]);
  expect(search("退")).toHaveLength(1);
  expect(search("API-UPLOAD-LIMIT")).toHaveLength(0);
  expect(search("api_upload_limit")).toHaveLength(1);
  expect(search("本项目 ++")).toHaveLength(1);
  expect(search("本项目 ->")).toEqual([]);
  expect(search("资料")).toHaveLength(5);
  expect(search("++")).toEqual([]);
  expect(searchKnowledge(assistantId, otherActor, "本项目").hits).toEqual([]);
  const hit = search("本项目")[0];
  assert(hit);
  expect(readKnowledge(assistantId, otherActor, hit.anchor)).toBeNull();
  expect(readKnowledge(other.id, actor, hit.anchor)).toBeNull();
  expect(() => knowledgeFile(other.id, doc.id, actor)).toThrow("knowledge.notFound");
  expect(sqlite.prepare("select rowid from message_search where message_search match 'API'").all()).toEqual([]);
  expect(JSON.stringify(sqlite.prepare("explain query plan select rowid from knowledge_search where knowledge_search match ?").all("C")))
    .toContain("VIRTUAL TABLE INDEX");
  await deleteAssistant(assistantId, actor);
  expect(indexCount()).toBe(2);
  expect((await usage(actor)).totalCount).toBe(1);
  await deleteUserAccount(otherActor.userId);
  expect(indexCount()).toBe(1);
  expect(sqlite.pragma("foreign_key_check")).toEqual([]);
});

it.each([false, true])("keeps independent message, share and library references until the last release (share: %s)", async (share) => {
  const { actor, assistantId, topicId } = await setup();
  const file = await upload(actor, "terms");
  const input = attach(topicId, file);
  const doc = await addKnowledge(assistantId, input, actor);
  const snapshot = share ? await createShare({ topicId, groupIds: [input.messageId], includeAttachments: true,
    expiresIn: "7d", visibility: "public" }, actor) : null;
  await deleteTopic(topicId, actor);
  db.update(files).set({ createdAt: new Date(0) }).where(eq(files.id, file.id)).run();
  await sweepOrphanFiles(actor);
  expect(searchKnowledge(assistantId, actor, "terms").hits).toHaveLength(1);
  await expect(deleteFile(file.id, actor)).rejects.toMatchObject({ status: 409 });
  expect((await usage(actor)).files).toMatchObject([{ referenced: true }]);
  await removeKnowledge(assistantId, doc.id, actor);
  expect(db.select().from(knowledgeChunks).all()).toEqual([]);
  expect(indexCount()).toBe(0);
  if (snapshot) {
    expect((await usage(actor)).files).toMatchObject([{ referenced: true }]);
    await expect(addKnowledge(assistantId, { fileId: file.id }, actor)).rejects.toMatchObject({ status: 404 });
    await revokeShare(snapshot.id, actor);
  }
  expect((await usage(actor)).totalBytes).toBe(0);
});

it.each([false, true])("distinguishes partial PDF coverage, no text, parser errors and unsupported media (message: %s)", async (message) => {
  const { actor, assistantId, topicId } = await setup();
  const addBytes = async (data: Buffer, type = "application/pdf") => {
    const file = await upload(actor, data, "terms.pdf", type);
    return addKnowledge(assistantId, message ? attach(topicId, file) : { fileId: file.id }, actor);
  };
  await expect(addBytes(buildScannedPdf())).rejects.toThrow("knowledge.empty");
  await expect(addBytes(buildBrokenPdf())).rejects.toThrow("knowledge.failed");
  for (const type of ["image/png", "audio/wav", "video/mp4"]) {
    await expect(addBytes(Buffer.from("text"), type)).rejects.toThrow("knowledge.unsupported");
  }
  expect(indexCount()).toBe(0);
  const doc = await addBytes(buildTextPdf("First station".padEnd(7200, " ") + "Third station for night pickup"));
  expect(doc.coverage).toBe("blankPages");
  expect(searchKnowledge(assistantId, actor, "Missing")).toEqual({ hits: [], gaps: ["blankPages"] });
  expect(searchKnowledge(assistantId, actor, "Third").hits).toMatchObject([{ locations: [{ page: 3 }] }]);
  expect(searchKnowledge(assistantId, actor, "First pickup").hits).toEqual([]);
  expect(searchKnowledge(assistantId, actor, "station pickup").hits).toMatchObject([
    { locations: [{ page: 3 }], anchor: { length: "station for night pickup".length } },
  ]);
  expect((await usage(actor)).totalCount).toBe(message ? 6 : 1);
});

it("freezes server-side settings and only grants nonempty libraries on eligible turns", async () => {
  const { actor, assistantId } = await setup();
  const admit = async (extra: Partial<Parameters<typeof preparedTurn>[0]> = {}) =>
    (await admitPrepared(preparedTurn({ assistantId, userMessageId: newId(), ...extra }), actor)).generation.input;
  expect((await admit())?.knowledgeEnabled).toBeUndefined();
  const file = await upload(actor, "retained");
  await addKnowledge(assistantId, { fileId: file.id }, actor);
  const first = await admit();
  expect(first?.knowledgeEnabled).toBe(true);
  expect((await admit({ temporary: true }))?.knowledgeEnabled).toBeUndefined();
  expect((await admit({ isImage: true }))?.knowledgeEnabled).toBeUndefined();
  await updateAssistant(assistantId, { knowledgeEnabled: false }, actor);
  await updateAssistant(assistantId, { memoryEnabled: false }, actor);
  expect(first?.knowledgeEnabled).toBe(true);
  expect((await listAssistantTree(actor, "Default")).assistants.find(({ id }) => id === assistantId)?.knowledgeEnabled).toBe(false);
  expect((await admit({ temporaryKnowledge: true }))?.knowledgeEnabled).toBeUndefined();
  const temp = await admit({ temporary: true, temporaryKnowledge: true });
  expect(temp?.knowledgeEnabled).toBe(true);
  expect(temp?.memorySnapshot).toBeUndefined();
});
