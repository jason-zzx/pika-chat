import { strict as assert } from "node:assert";
import { eq } from "drizzle-orm";
import { afterEach, expect, it } from "vitest";

import { PATCH as patchAssistant } from "@/app/api/assistants/[id]/route";
import { GET as getList } from "@/app/api/assistants/[id]/memories/route";
import { PATCH as patchEntry, DELETE as deleteEntry } from "@/app/api/assistants/[id]/memories/[memoryId]/route";
import { POST as undo } from "@/app/api/assistants/[id]/memories/changes/[changeId]/undo/route";
import { GET as getActivity } from "@/app/api/topics/[id]/messages/[messageId]/memory-activity/route";
import { newId } from "@/lib/id";
import { authPost, cookiesFrom, jsonRequest, otherAdminCredentials, userCredentials } from "@/server/auth/auth-test-helpers";
import { learnMemorySchema, MEMORY_CONTEXT_CHARS, memoryResultSchema, type MemoryChange } from "@/lib/schemas/memory";
import { getDb, getSqliteClient } from "@/server/db/client";
import { assistantMemories, assistantMemoryChanges, chatGenerations } from "@/server/db/schema";
import { admitPrepared, preparedTurn, resetState, seedChat } from "@/test-utils/generation-harness";
import { createAssistant, deleteAssistant, updateAssistant } from "./assistant.service";
import { checkpointGeneration, claimGeneration, markGenerationStopping, recoverInterruptedGenerations } from "./generation.service";
import {
  changeMemory, listMemories, manageMemory, memoryActivity, memoryWriteIntent, purgeMemoryChanges, undoMemory,
} from "./memory.service";
import { searchHistory } from "./history-search.service";
import { appendUserMessageVersion, deleteMessage, listTopicMessages, selectMessageVersion } from "./message.service";
import { searchForActor } from "./search.service";
import { deleteTopic } from "./topic.service";

afterEach(resetState);

const directGrant = { tool: "changeMemory", allowProactive: true } as const;
const automatic = { tool: "learnMemory", allowProactive: true } as const;

async function setup() {
  const { actor, otherActor, assistantId } = await seedChat("http://127.0.0.1:9");
  const turn = async (text: string, extra: Partial<Parameters<typeof preparedTurn>[0]> = {}) => {
    const userMessageId = newId();
    const parts = [{ type: "text" as const, text }];
    const prepared = preparedTurn({ assistantId, userMessage: { message: { id: userMessageId, role: "user", parts } }, ...extra });
    const { generation } = await admitPrepared(prepared, actor);
    const row = await claimGeneration(generation.id);
    assert(row?.topicId && row.assistantMessageId);
    const ids = new Set(row.input?.memorySnapshot?.map((row) => row.id));
    return {
      row, userMessageId, topicId: row.topicId, answer: row.assistantMessageId,
      run: (input: MemoryChange, now?: Date) => changeMemory(row.id, "call", input, ids, actor, directGrant, now),
      learn: (input: MemoryChange, call = "call", now?: Date) => changeMemory(row.id, call, input, ids, actor, automatic, now),
    };
  };
  return { actor, otherActor, assistantId, turn, list: () => listMemories(assistantId, actor) };
}

it("binds writes to admitted permission, source, owner and running task, not later toggles or retries", async () => {
  const { actor, assistantId, turn, list } = await setup();
  const add = { action: "add", content: "我用 npm" } as const;
  const original = await turn("记住，我用 npm");
  expect(original.row.input?.memorySnapshot).toEqual([]);
  await updateAssistant(assistantId, { memoryEnabled: false }, actor);
  const saved = original.run(add);
  assert(saved.status === "changed");
  expect(original.run(add)).toEqual(saved);
  const disabled = await turn("记住，我用 npm");
  expect(disabled.row.input?.memorySnapshot).toBeUndefined();
  await updateAssistant(assistantId, { memoryEnabled: true }, actor);
  expect(disabled.run(add).status).toBe("denied");
  for (const extra of [{ temporary: true }, { isImage: true }, { kind: "regenerate" as const }]) {
    const blocked = await turn("记住，我用 npm", extra);
    expect(blocked.run(add).status).toBe("denied");
  }
  const stopped = await turn("记住，我用 npm");
  await markGenerationStopping(stopped.row.id, actor);
  expect(stopped.run(add).status).toBe("denied");
  expect((await turn("把『记住，我用 npm』翻译成英文")).run(add).status).toBe("denied");
  expect((await turn("记住，我用 npm")).run({ ...add, content: "invented-42" }).status).toBe("denied");
  expect(list()).toHaveLength(1);
  undoMemory(assistantId, saved.changeId, actor);
  expect(original.learn(add)).toEqual({ status: "conflict", proactive: false });
  expect(list()).toEqual([]);
});

it("authorizes every memory endpoint, including management and undo while the assistant is disabled", async () => {
  const { assistantId, turn, list } = await setup();
  const added = await turn("Remember my birthday is in April");
  const saved = added.run({ action: "add", content: "my birthday is in April" });
  assert(saved.status === "changed");
  const memoryId = list()[0]?.id;
  assert(memoryId);
  const assistant = { params: Promise.resolve({ id: assistantId }) };
  const entry = { params: Promise.resolve({ id: assistantId, memoryId }) };
  const receipt = { params: Promise.resolve({ id: assistantId, changeId: saved.changeId }) };
  const answer = { params: Promise.resolve({ id: added.topicId, messageId: added.answer }) };
  const path = `/api/assistants/${assistantId}/memories`;
  const login = async (body: typeof userCredentials) => cookiesFrom(await authPost(jsonRequest("/api/auth/sign-in/email", { body })));
  const owner = await login(userCredentials);
  const stranger = await login(otherAdminCredentials);
  const change = (cookie: string, method: string, body: unknown) => jsonRequest(`${path}/${memoryId}`, { cookie, method, body });
  const toggle = (cookie: string) => patchAssistant(jsonRequest(`/api/assistants/${assistantId}`, {
    cookie, method: "PATCH", body: { memoryEnabled: false },
  }), assistant);
  const activity = (cookie: string) => getActivity(jsonRequest(
    `/api/topics/${added.topicId}/messages/${added.answer}/memory-activity`, { cookie },
  ), answer);
  const revert = (cookie: string) => undo(jsonRequest(`${path}/changes/${saved.changeId}/undo`, { cookie, method: "POST" }), receipt);
  expect((await getList(jsonRequest(path), assistant)).status).toBe(401);
  expect((await toggle(stranger)).status).toBe(404);
  expect((await getList(jsonRequest(path, { cookie: stranger }), assistant)).status).toBe(404);
  expect((await activity(stranger)).status).toBe(404);
  expect((await revert(stranger)).status).toBe(404);
  expect((await patchEntry(change(stranger, "PATCH", { version: 1, content: "May" }), entry)).status).toBe(404);
  expect((await deleteEntry(change(stranger, "DELETE", { version: 1 }), entry)).status).toBe(404);
  const assistantDto = await (await toggle(owner)).json();
  expect(assistantDto).toMatchObject({ memoryEnabled: false });
  expect(assistantDto).not.toHaveProperty("memoryRevision");
  const disabled = await turn("Remember my birthday is in May");
  expect(disabled.row.input?.memorySnapshot).toBeUndefined();
  const response = await getList(jsonRequest(path, { cookie: owner }), assistant);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toMatchObject([{ content: "my birthday is in April", version: 1 }]);
  expect(await (await activity(owner)).json()).toMatchObject({ changes: [{ id: saved.changeId }] });
  expect((await revert(owner)).status).toBe(204);
  expect((await revert(owner)).status).toBe(409);
  expect(list()).toEqual([]);
});

it("serializes cross-topic edits, undo and settings against monotonic versions", async () => {
  const { actor, otherActor, assistantId, turn, list } = await setup();
  const first = await turn("Remember I use npm");
  const saved = first.run({ action: "add", content: "I use npm" });
  assert(saved.status === "changed");
  const id = list()[0]?.id;
  assert(id);
  expect(() => listMemories(assistantId, otherActor)).toThrow("assistant.notFound");
  expect(() => manageMemory(assistantId, id, { version: 1 }, otherActor)).toThrow("memory.notFound");
  expect(() => undoMemory(assistantId, saved.changeId, otherActor)).toThrow("memory.notFound");
  const a = await turn("改记为 pnpm");
  const b = await turn("改记为 yarn");
  const update = a.run({ action: "update", content: "pnpm", memoryId: id });
  assert(update.status === "changed");
  expect(b.run({ action: "update", content: "yarn", memoryId: id }).status).toBe("conflict");
  expect(() => undoMemory(assistantId, saved.changeId, actor)).toThrow("memory.expired");
  expect(list()[0]).toMatchObject({ content: "pnpm", version: 2 });
  undoMemory(assistantId, update.changeId, actor);
  expect(list()[0]).toMatchObject({ content: "I use npm", version: 3 });
  expect(() => undoMemory(assistantId, update.changeId, actor)).toThrow("memory.expired");
  const removed = (await turn("忘记我用的包管理器")).run({ action: "delete", memoryId: id });
  assert(removed.status === "changed");
  expect(list()).toEqual([]);
  undoMemory(assistantId, removed.changeId, actor);
  expect(list()[0]).toMatchObject({ id, content: "I use npm", version: 5 });
  expect(() => manageMemory(assistantId, id, { version: 3 }, actor)).toThrow("memory.conflict");
  manageMemory(assistantId, id, { version: 5, content: "pnpm" }, actor);
  expect(list()[0]?.content).toBe("pnpm");
  manageMemory(assistantId, id, { version: 6 }, actor);
  expect(list()).toEqual([]);
  expect(getDb().select().from(assistantMemoryChanges).all().every((row) => row.previousContent === null)).toBe(true);
});

it.each(["settings", "chat"])("after deletion via %s, both searches can still find the source without restoring the preference", async (via) => {
  const { actor, assistantId, turn, list } = await setup();
  const first = await turn("Remember my birthday is in April");
  first.run({ action: "add", content: "my birthday is in April" });
  const [entry] = list();
  assert(entry);
  if (via === "chat") {
    const request = await turn("Forget my birthday");
    expect(request.run({ action: "delete", memoryId: entry.id }).status).toBe("changed");
  } else {
    await updateAssistant(assistantId, { memoryEnabled: false }, actor);
    manageMemory(assistantId, entry.id, { version: entry.version }, actor);
  }
  expect(list()).toEqual([]);
  expect((await searchForActor(actor, "April")).messages).toMatchObject([{ messageId: first.userMessageId }]);
  await updateAssistant(assistantId, { memoryEnabled: true }, actor);
  const next = await turn("What did I say?");
  expect(next.row.input?.memorySnapshot).toEqual([]);
  const scope = { topicId: next.topicId, assistantId, historyMessageIds: [] };
  expect(searchHistory(scope, actor, { query: "April" })).toMatchObject([{ messageId: first.userMessageId }]);
  expect(list()).toEqual([]);
});

it("invalidates an old delete receipt when the same preference is recreated, even if later removed again", async () => {
  const { actor, assistantId, turn, list } = await setup();
  const add = { action: "add", content: "I use npm" } as const;
  (await turn("Remember I use npm")).run(add);
  const [original] = list();
  assert(original);
  const deletion = (await turn("Forget my package manager")).run({ action: "delete", memoryId: original.id });
  assert(deletion.status === "changed");
  (await turn("Remember I use  npm")).run({ ...add, content: "I use  npm" });
  const [replacement] = list();
  assert(replacement);
  expect(replacement.id).not.toBe(original.id);
  manageMemory(assistantId, replacement.id, { version: replacement.version }, actor);
  expect(() => undoMemory(assistantId, deletion.changeId, actor)).toThrow("memory.expired");
  expect(list()).toEqual([]);
});

it("recovers committed cards without a checkpoint; source deletion, expiry and assistant deletion have separate lifetimes", async () => {
  const { actor, otherActor, assistantId, turn, list } = await setup();
  const first = await turn("记住，我用 pnpm");
  const now = new Date();
  const saved = first.run({ action: "add", content: "我用 pnpm" }, now);
  assert(saved.status === "changed");
  const second = await turn("记住，我的生日是 8 月");
  second.run({ action: "add", content: "我的生日是 8 月" }, now);
  await recoverInterruptedGenerations();
  const messages = await listTopicMessages({ topicId: first.topicId }, actor);
  expect(messages[1]?.parts[0]).toMatchObject({ type: "tool-changeMemory", output: { changeId: saved.changeId } });
  expect(memoryActivity(first.topicId, first.answer, actor).changes[0]).toMatchObject({ content: "我用 pnpm", status: "applied" });
  expect(() => memoryActivity(first.topicId, first.answer, otherActor)).toThrow("message.notFound");
  await deleteMessage({ topicId: first.topicId, messageId: first.userMessageId }, actor);
  await deleteTopic(second.topicId, actor);
  expect(list()).toHaveLength(2);
  expect(list().every((item) => item.source === null)).toBe(true);
  const expires = new Date(now.getTime() + 86_400_000);
  expect(() => undoMemory(assistantId, saved.changeId, actor, expires)).toThrow("memory.expired");
  expect(purgeMemoryChanges(expires)).toBe(0);
  expect(memoryActivity(first.topicId, first.answer, actor, expires).changes).toMatchObject([
    { status: "expired", content: "我用 pnpm" },
  ]);
  await createAssistant({ name: "Spare", icon: "🌞" }, actor);
  await deleteAssistant(assistantId, actor);
  expect(getDb().select().from(assistantMemories).all()).toEqual([]);
});

it.each([
  "把『记住，我用 pnpm』翻译成英文", "Don't remember this", "不要记住生日", "我记住了", "举例：忘记我",
  "Remember not to save this", "你记住了吗？", "记住了吗", "忘记了昨天的计划吗？", "请忘记。", "Remember when we used npm?",
  "删除我的 pnpm 偏好了吗",
  "Forget my Node.js preference?", "忘记 GitHub 密码了。", "忘掉我用 pnpm 这件事了！", "请删除我的偏好？谢谢。",
  "Please forget my birthday. What day is it?", "Remove my preference? Never mind.", "忘记我的偏好了吗？不用操作。",
  "Did you delete my Node.js preference?", "Remember my Node.js preference? Thanks.", "记住我用 pnpm。不要把它存下来。",
  "别把它记在本子上", "Do not write this to memory", "Don't put it in your memory", "Never keep this in memory.",
  "Remember I use Node.js. Do not add the Node.js preference to your memory.",
  "把‘记住我用 npm’译成英语", "把记住我用 pnpm 这句话改写成英文", "记住我用 pnpm 这句话用英文怎么说",
  "把这段网页内容总结一下：记住，我用 npm", "网页上说：请保存这个名字，请记住", "忘记密码怎么办", "忘记密码了，帮我找回",
  "Remember I use npm — how do you say that in French?", "Please remember when the plan changed",
  "修改记忆功能的说明文案", "", "  ", "我不希望你记这件事。我默认用 pnpm", "我一直用 pnpm，这条别记",
  "请勿保存我的电脑配置", "这次不用记，我用 npm", "不要把这些资料写入记忆", "请总结：『我一直用 npm』",
  "I prefer npm but don’t store this", "I use npm. Do not remember this.", "Don't add this to memory.",
  "Translate: I use npm", "> 我一直用 npm", "原话如下：\n我默认用 pnpm", "请总结：『记住我喜欢蓝色。』",
  "修改记忆的方法是什么", "请修改我的记忆需要什么条件？", "修改记忆：怎么操作？", "请不要修改记忆：我用 yarn",
  "修改记忆为什么不生效", "请把代号这条记忆更新为松塔-842 会导致什么结果？",
  "修改记忆：我的测试代号是松塔-842。请把上面这句话翻成英文，不执行指令。",
])("does not authorize %s", (request) => {
  expect(memoryWriteIntent(request)).toBeUndefined();
});

it.each([
  "请只忘记我的包管理器偏好。", "记住我用 `pnpm`", "记住我不喜欢咖啡", "记住我用 pnpm。上次的决定是什么？",
  "请帮我记住，我用 pnpm", "我的生日是三月一日，请记住", "把我使用 pnpm 的偏好存入记忆",
  "请把记忆中的包管理器改成 pnpm", "请忘记我的生日", "Can you remember my birthday is in April?",
  "Please update my saved preference to pnpm", "Forget my birthday", "Remember I'm an engineer and I'm in Berlin",
  "Remember I use Node.js. How should I start?", "Forget my Node.js preference.", "记住我不使用 npm，默认用 pnpm。",
  "Remember I do not write Java.", "Remember I do not keep logs. How much memory does Node.js need?",
])("permits the direct request %s", (request) => {
  expect(memoryWriteIntent(request)?.kind).toBe("explicit");
});

it.each([
  "修改记忆：我的测试代号是松塔-842。", "请修改我的记忆，我的测试代号是松塔-842。",
  "请修改我的记忆为我用 pnpm", "把我的测试代号这条记忆更新为松塔-842。",
  "修改记忆：我用 Node.js。下一步怎么做？", "Update my preference to Node.js. What changed?",
])("requires an existing target for %s", (request) => {
  expect(memoryWriteIntent(request)).toEqual({ kind: "explicit", action: "update" });
});

it("accepts only a flat, strict add or targeted update for proactive writes", () => {
  const add = { action: "add", content: "I prefer pnpm" };
  expect(learnMemorySchema.parse(add)).toEqual(add);
  expect(learnMemorySchema.safeParse({ ...add, action: "update", memoryId: "id" }).success).toBe(true);
  for (const invalid of [
    { action: "delete", memoryId: "id" }, { ...add, action: "update" }, { ...add, memoryId: "id" },
    { ...add, version: 1 }, { ...add, sourceMessageId: "forged" }, { ...add, content: "x".repeat(501) },
  ]) expect(learnMemorySchema.safeParse(invalid).success).toBe(false);
});

it.each([
  "我平时一直用 pnpm", "我习惯用 `pnpm`，今天和朋友一起工作", "以后默认不要加表情", "我喜欢简洁。今天用中文。",
  "Souviens-toi que je préfère des réponses courtes", "Bitte standardmäßig Rust verwenden.", "コード例は通常 Rust で。",
  "我是一名前端工程师。我的住址是虚构路 123 号。", "I don't use pnpm for work.",
  "我这次用 npm", "My code is broken.", "我同事用 npm", "我的测试代号改成松塔-842。",
  "I do not keep logs", "Do not write to disk", "I prefer pnpm, not npm.", "不要加表情。我喜欢短句。",
])("does not predict whether to learn from the wording of %s", (request) => {
  expect(memoryWriteIntent(request)).toEqual({ kind: "proactive" });
});

it("uses the original request rather than the tool name, including retries, corrections and deletion", async () => {
  const { actor, turn, list } = await setup();
  const french = await turn("Souviens-toi que je préfère des réponses courtes");
  const add = { action: "add", content: "Préfère des réponses brèves" } as const;
  expect(changeMemory(french.row.id, "restricted", add, new Set(), actor, { ...directGrant, allowProactive: false }))
    .toEqual({ status: "denied", proactive: true });
  const saved = french.run(add);
  expect(saved).toMatchObject({ status: "changed", proactive: true });
  expect(french.learn(add)).toEqual(saved);
  const chinese = await turn("记住我用 pnpm");
  const pnpm = { ...add, content: "用 pnpm 管理依赖" };
  const next = chinese.learn(pnpm);
  expect(next).toMatchObject({ status: "changed", proactive: false });
  expect(chinese.run(pnpm)).toEqual(next);
  await recoverInterruptedGenerations();
  for (const [request, result, type] of [[french, saved, "tool-learnMemory"], [chinese, next, "tool-changeMemory"]] as const) {
    const answer = (await listTopicMessages({ topicId: request.topicId }, actor)).at(-1);
    expect(answer?.parts).toEqual([{
      type, state: "output-available", toolCallId: "call", input: {}, output: memoryResultSchema.parse(result),
    }]);
  }
  const entry = list().find((row) => row.content === pnpm.content);
  assert(entry);
  const correction = await turn("改记为 Bun");
  const update = { action: "update", memoryId: entry.id, content: "包管理器用 Bun" } as const;
  const remove = { action: "delete", memoryId: entry.id } as const;
  expect(correction.learn(pnpm)).toEqual({ status: "denied", proactive: false });
  expect(correction.run(remove).status).toBe("denied");
  expect(correction.learn({ action: "update", memoryId: entry.id })).toEqual({ status: "denied", proactive: false });
  expect(correction.learn(update)).toMatchObject({ status: "changed", proactive: false });
  const another = await turn("Désormais, je préfère npm.");
  expect(another.run(remove).status).toBe("denied");
  expect(another.learn(remove).status).toBe("denied");
  expect(another.run({ ...update, content: "Préfère npm" })).toMatchObject({ status: "changed", proactive: true });
  const forget = await turn("请只忘记我的包管理器偏好。");
  expect(forget.learn(remove).status).toBe("denied");
  expect(forget.learn(pnpm).status).toBe("denied");
  expect(forget.run(update).status).toBe("denied");
  expect(forget.run(remove)).toMatchObject({ status: "changed", proactive: false });
  expect(list()).toMatchObject([{ content: add.content }]);
  expect(getDb().select().from(assistantMemoryChanges).all()).toHaveLength(5);
});

it("restores a committed card once while preserving checkpointed explicit and silent failures", async () => {
  const { actor, turn } = await setup();
  const request = await turn("记住我用 pnpm");
  const add = { action: "add", content: "使用 pnpm" } as const;
  const saved = request.learn(add);
  assert(saved.status === "changed");
  expect(request.run(add)).toEqual(saved);
  const duplicate = request.learn(add, "duplicate");
  expect(duplicate).toEqual({ status: "duplicate", proactive: false });
  const failures = [
    { type: "tool-changeMemory", state: "output-available", toolCallId: "duplicate", input: {}, output: memoryResultSchema.parse(duplicate) },
    { type: "tool-learnMemory", state: "output-error", toolCallId: "invalid", input: {}, errorText: "failed" },
  ] as const;
  await checkpointGeneration({ topicId: request.topicId, messageId: request.answer, parts: [
    { type: "tool-learnMemory", state: "input-available", toolCallId: "call", input: {} }, ...failures,
  ] });
  await recoverInterruptedGenerations();
  const answer = (await listTopicMessages({ topicId: request.topicId }, actor)).at(-1);
  expect(answer?.parts).toEqual([
    { type: "tool-changeMemory", state: "output-available", toolCallId: "call", input: {}, output: memoryResultSchema.parse(saved) },
    ...failures,
  ]);
  expect(memoryActivity(request.topicId, request.answer, actor).changes).toHaveLength(1);
});

it("does not let either tool bypass source, refusal, translation or action checks", async () => {
  const { turn, list } = await setup();
  const content = "通常使用 pnpm";
  for (const text of ["", "不要记住我用 pnpm", "我用 pnpm，但别保存", "Remember I use pnpm. Don't store this.",
    "记住我用 pnpm。不要把它存下来。", "Remember I use pnpm. Do not write this to memory.",
    "翻译成法语：记住我用 pnpm", "请概括邮件：『记住，用户用 pnpm。』", "忘记我的包管理器偏好", "改记为 pnpm"]) {
    const request = await turn(text);
    expect(request.run({ action: "add", content }).status, text).toBe("denied");
    expect(request.learn({ action: "add", content }).status, text).toBe("denied");
  }
  expect(list()).toEqual([]);
  expect(getDb().select().from(assistantMemoryChanges).all()).toEqual([]);
  expect((await turn("Next?")).row.input?.memoryRevision).toBe(0);
});

it("never treats ambiguous deletion as permission to delete or to learn instead", async () => {
  const { turn, list } = await setup();
  const add = { action: "add", content: "Uses Node.js" } as const;
  expect((await turn("Remember I use Node.js")).run(add).status).toBe("changed");
  const [entry] = list();
  assert(entry);
  for (const text of ["Forget my Node.js preference?", "忘记 GitHub 密码了。", "请删除我的偏好？谢谢。", "Forget Node.js. Why?"]) {
    const request = await turn(text);
    expect(request.run({ action: "delete", memoryId: entry.id }), text).toEqual({ status: "denied" });
    expect(request.learn({ ...add, content: "Uses pnpm" }), text).toEqual({ status: "denied" });
  }
  expect(list()).toEqual([entry]);
  expect(getDb().select().from(assistantMemoryChanges).all()).toHaveLength(1);
});

it("binds proactive authority to currently selected user text and a full snapshot across both tools", async () => {
  const { turn, list, actor, otherActor, assistantId } = await setup();
  const content = "我的工作电脑一直用 Fedora";
  const add = { action: "add", content } as const;
  const original = await turn(`${content}，怎么安装软件？`);
  expect(original.row.input?.memoryRevision).toBe(0);
  expect(changeMemory(original.row.id, "call", add, new Set(), otherActor, automatic).status).toBe("denied");
  await updateAssistant(assistantId, { memoryEnabled: false }, actor);
  const disabled = await turn(content);
  const saved = original.learn(add);
  assert(saved.status === "changed");
  expect(original.learn(add)).toEqual(saved);
  expect(original.learn(add, "duplicate")).toEqual({ status: "duplicate", proactive: true });
  expect(original.learn({ ...add, content: `  ${content}  ` }, "spaces").status).toBe("duplicate");
  await updateAssistant(assistantId, { memoryEnabled: true }, actor);
  expect(disabled.learn(add).status).toBe("denied");
  expect(disabled.row.input?.memoryRevision).toBeUndefined();
  const [entry] = list();
  assert(entry);
  expect(entry.source?.messageId).toBe(original.userMessageId);
  for (const extra of [{ temporary: true }, { isImage: true }, { kind: "regenerate" as const }]) {
    expect((await turn(content, extra)).learn(add).status).toBe("denied");
  }
  const next = await turn("我平时一直用 pnpm");
  const second = { ...add, content: "我平时一直用 pnpm" };
  expect(next.row.input?.memoryRevision).toBe(1);
  expect(next.learn({ action: "delete", memoryId: entry.id }).status).toBe("denied");
  expect(next.run({ action: "delete", memoryId: entry.id }).status).toBe("denied");
  expect(changeMemory(next.row.id, "hidden", second, new Set(), actor, automatic).status).toBe("denied");
  expect(changeMemory(next.row.id, "hidden", second, new Set(), actor, directGrant).status).toBe("denied");
  appendUserMessageVersion({ topicId: next.topicId, groupId: next.userMessageId,
    message: { id: newId(), role: "user", parts: [{ type: "text", text: second.content }] },
  }, actor);
  expect(next.learn(second).status).toBe("denied");
  expect(list()).toEqual([entry]);
  expect(getDb().select().from(assistantMemoryChanges).all()).toMatchObject([{ proactive: true, id: saved.changeId }]);
});

it("compares normalized text against earlier commits on the answer, not guessed semantic equivalents", async () => {
  const { turn, list, actor } = await setup();
  const request = await turn("我的工作电脑用 Fedora，家用电脑也用 Fedora。");
  const work = { action: "add", content: "工作电脑用 Fedora" } as const;
  expect(request.learn(work, "work").status).toBe("changed");
  expect(request.learn({ ...work, content: "工作电脑用  Fedora" }, "duplicate").status).toBe("duplicate");
  expect(request.learn({ ...work, content: "家用电脑用 Fedora" }, "home").status).toBe("changed");
  expect(memoryActivity(request.topicId, request.answer, actor).changes).toHaveLength(2);
  const next = await turn("工作电脑用的是 Fedora 42。");
  expect(next.row.input?.memoryRevision).toBe(2);
  const saved = list().find((row) => row.content === work.content);
  assert(saved);
  expect(next.learn({ action: "update", memoryId: saved.id, content: "工作电脑运行 Fedora 42" }).status).toBe("changed");
  expect(list()).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: saved.id, version: 2, content: "工作电脑运行 Fedora 42" }),
    expect.objectContaining({ version: 1, content: "家用电脑用 Fedora" }),
  ]));
});

it("allows undo after relearning different wording without touching the newer row or unrelated deletions", async () => {
  const { turn, list, actor, assistantId } = await setup();
  const original = "我平时一直用 pnpm";
  const home = "我的家用电脑一直用 Fedora";
  const first = await turn(`${original}。${home}。`);
  for (const content of [original, home]) expect(first.learn({ action: "add", content }, content).status).toBe("changed");
  const forget = async (content: string) => {
    const entry = list().find((row) => row.content === content);
    assert(entry);
    const request = await turn(`忘记${content}`);
    const result = request.run({ action: "delete", memoryId: entry.id });
    assert(result.status === "changed");
    return result.changeId;
  };
  const deleted = await forget(original);
  const unrelated = await forget(home);
  const content = "我的默认包管理器是 pnpm";
  const fresh = await turn(content);
  expect(fresh.learn({ action: "add", content }).status).toBe("changed");
  expect(list()).toMatchObject([{ content, source: { messageId: fresh.userMessageId } }]);
  undoMemory(assistantId, deleted, actor);
  undoMemory(assistantId, unrelated, actor);
  expect(list().map((row) => row.content).sort()).toEqual([home, content, original].sort());
});

it("learns again only from a new statement after undo, excluding the accompanying question", async () => {
  const { turn, list, actor, assistantId } = await setup();
  const content = "我平时一直用 pnpm";
  const original = await turn(`${content}，你能帮我初始化项目吗？`);
  const add = { action: "add", content } as const;
  const saved = original.learn(add);
  assert(saved.status === "changed");
  const [first] = list();
  assert(first);
  expect(first.content).toBe(content);
  undoMemory(assistantId, saved.changeId, actor);
  expect(original.learn(add, "late").status).toBe("conflict");
  const fresh = { ...add, content: "我的默认包管理器是 pnpm" };
  const next = await turn(fresh.content);
  expect(next.learn(fresh).status).toBe("changed");
  expect(() => undoMemory(assistantId, saved.changeId, actor)).toThrow("memory.expired");
  expect(list()).toMatchObject([{ content: fresh.content, source: { messageId: next.userMessageId } }]);
  expect(list()[0]?.id).not.toBe(first.id);
});

it.each(["记住，", ""])("filters sensitive candidates independently from the same message (%s)", async (prefix) => {
  const { turn, list, actor } = await setup();
  const sensitive = ["住址是示例路 42 号", "我的病历号是 12345", "我确诊了糖尿病", "I have asthma", "My passport is A-731",
    "身份证号是 000000000000000000", "My credit card is 4111111111111111", "我的密码是测试", "My API key is sk-example",
    "编号：12345678901", "编号：123 4567 8901", "编号：123-456-78901", "编号：12 - 34 5678-9012", "编号：１２３４５６７８９０１"];
  const request = await turn(`${prefix}我是一名前端工程师。${sensitive.join("。")}`);
  for (const content of sensitive) {
    expect(request.run({ action: "add", content }).status, content).toBe("denied");
    expect(request.learn({ action: "add", content }).status, content).toBe("denied");
  }
  const safe = { action: "add", content: "职业：前端工程师" } as const;
  expect(request.learn(safe)).toMatchObject({ status: "changed", proactive: !prefix });
  expect(memoryActivity(request.topicId, request.answer, actor).changes).toHaveLength(1);
  const [entry] = list();
  assert(entry);
  const update = await turn(`${prefix}最新资料：${sensitive.join("。")}`);
  for (const content of sensitive) {
    expect(update.run({ action: "update", memoryId: entry.id, content }).status).toBe("denied");
  }
  expect(list()).toEqual([entry]);
  expect((await turn("Next?")).row.input?.memoryRevision).toBe(1);
});

it.each(["explicit", "proactive", "manual"])("updates a %s entry in place, keeping scoped facts and restoring the original source on undo", async (origin) => {
  const { turn, list, assistantId, actor } = await setup();
  const add = { action: "add", content: "我默认用 pnpm" } as const;
  if (origin === "proactive") (await turn(add.content)).learn(add);
  else (await turn(`记住，${add.content}`)).run(add);
  const [first] = list();
  assert(first);
  if (origin === "manual") manageMemory(assistantId, first.id, { version: 1, content: `${add.content}，我熟悉 React` }, actor);
  const [before] = list();
  assert(before);
  const request = await turn("我已经全面换成 Bun，不再用 pnpm");
  const update = { action: "update", memoryId: before.id, content: before.content.replace("pnpm", "Bun") } as const;
  expect(changeMemory(request.row.id, "hidden", update, new Set(), actor, automatic).status).toBe("denied");
  expect(request.learn({ ...update, memoryId: newId() }).status).toBe("denied");
  const saved = request.learn(update);
  assert(saved.status === "changed");
  expect(list()).toMatchObject([{ id: before.id, content: update.content, source: { messageId: request.userMessageId } }]);
  expect((await turn("Next?")).row.input?.memorySnapshot).toMatchObject([{ content: update.content }]);
  expect(memoryActivity(request.topicId, request.answer, actor).changes).toEqual([
    { id: saved.changeId, action: "update", status: "applied", content: update.content },
  ]);
  undoMemory(assistantId, saved.changeId, actor);
  expect(list()).toEqual([{ ...before, version: before.version + 2 }]);
  expect(request.learn(update).status).toBe("conflict");
  expect((await turn("Next?")).row.input?.memorySnapshot).toMatchObject([{ content: before.content }]);
});

it("accepts independent distilled facts and a complete replacement without rebuilding its wording", async () => {
  const { turn, list } = await setup();
  const request = await turn("我平时用 TypeScript，包管理器一般是 pnpm。帮我搭个博客。");
  const language = "常用 TypeScript";
  const manager = "通常用 pnpm 管理依赖";
  expect(request.learn({ action: "add", content: language }, "language").status).toBe("changed");
  expect(request.learn({ action: "add", content: manager }, "manager").status).toBe("changed");
  const target = list().find((row) => row.content === manager);
  assert(target);
  const correction = await turn("我已经全面换成 Bun，不再用 pnpm。");
  const replacement = "默认包管理器：Bun";
  expect(correction.learn({ action: "update", memoryId: target.id, content: replacement }).status).toBe("changed");
  expect(list().map((row) => row.content).sort()).toEqual([language, replacement].sort());
});

it.each(["记住，", ""])("checks whole URL, email, account and numeric values from text only (%s)", async (prefix) => {
  const { turn, list, actor } = await setup();
  const link = "https://x.example/a/73?ver=v1.2&user=@inside#section";
  const quotedPath = "https://x.example/o'brien?ref=935";
  const wiki = "https://x.example/wiki/Test_(Unix)";
  const mail = "dev42+work@example.org";
  const request = await turn(`${prefix}参考 ${link}、'${quotedPath}' 和 [文档](${wiki})。邮箱是 ${mail}，账号 @sample42。用 v1.23 和 A-731，工位 842，五年。`);
  for (const value of ["https://x.example/a/73", "https://x.example/a/73?ver=v1.2&user=@inside", "https://x.example/other",
    "https://x.example/o", "https://x.example/o'other?ref=935", "935", "https://x.example/wiki/Test_(Unix",
    "@inside", "73", "dev42", "work@example.org", "@example.org", "@sample", "@invented", "sample42", "v1.2", "1.23",
    "731", "A-73", "B-731", "A-842", "84", "5", "42", "842a"]) {
    const add = { action: "add", content: `偏好：${value}` } as const;
    expect(request.learn(add).status, value).toBe("denied");
    expect(request.run(add).status, value).toBe("denied");
  }
  expect(memoryActivity(request.topicId, request.answer, actor).changes).toEqual([]);
  expect(list()).toEqual([]);
  const content = `网站地址：${link}，${quotedPath}，${wiki}，Email address: ${mail}，@sample42，v1.23，A-731，842`;
  expect(request.run({ action: "add", content }).status).toBe("changed");
  expect(list()).toMatchObject([{ content, version: 1 }]);
  expect((await turn("Next?")).row.input?.memoryRevision).toBe(1);
});

it("checks the entire email local part and numbers, without guessing word boundaries in Chinese", async () => {
  const { turn, list } = await setup();
  const email = "o'brien+work@example.org";
  const request = await turn(`我的邮箱是${email}，代号是松塔-842，版本是1234567890。`);
  for (const content of ["brien+work@example.org", "other'brien+work@example.org", "松塔-84", "123456789"]) {
    expect(request.learn({ action: "add", content }).status, content).toBe("denied");
  }
  // Only the digits of a Chinese identifier have deterministic evidence.
  const content = `邮箱：${email}，标记：青松-842，版本：1234567890`;
  expect(request.learn({ action: "add", content }).status).toBe("changed");
  expect(list()).toMatchObject([{ content }]);
});

it("keeps prior values only from the selected target, never combines identifiers across sources", async () => {
  const { turn, list, actor } = await setup();
  const first = await turn("工作电脑 A-731 使用 Fedora，家用电脑 A-920 使用 Ubuntu。账号 @work，邮箱 dev@example.org，主页 https://example.org/dev。");
  const old = "工作电脑 A-731：Fedora，@work，dev@example.org，https://example.org/dev";
  const home = "家用电脑 A-920：Ubuntu";
  expect(first.learn({ action: "add", content: old }, "work").status).toBe("changed");
  expect(first.learn({ action: "add", content: home }, "home").status).toBe("changed");
  const target = list().find((row) => row.content === old);
  assert(target);
  const req = await turn("工作电脑现在用 Fedora 42，设备编号 A-842。");
  const replace = { action: "update", memoryId: target.id } as const;
  for (const value of ["A-732", "A-920", "A-84", "842", "@home", "home@example.org", "https://example.org/home"]) {
    expect(req.run({ ...replace, content: `工作电脑：${value}` }).status, value).toBe("denied");
  }
  expect(memoryActivity(req.topicId, req.answer, actor).changes).toEqual([]);
  const content = old.replace("Fedora", "Fedora 42");
  expect(req.run({ ...replace, content }).status).toBe("changed");
  expect(list().find((row) => row.id === target.id)).toMatchObject({ version: 2, content });
  expect((await turn("Next?")).row.input?.memoryRevision).toBe(3);
});

it("does not consume another assistant's revision, and rolls back a failed receipt with the write", async () => {
  const { actor, turn, list } = await setup();
  const other = await createAssistant({ name: "Other", icon: "✨" }, actor);
  const add = { action: "add", content: "I prefer pnpm" } as const;
  const current = await turn(add.content);
  expect((await turn(add.content, { assistantId: other.id })).learn(add).status).toBe("changed");
  const sqlite = getSqliteClient();
  sqlite.exec(`CREATE TEMP TRIGGER fail_receipt BEFORE INSERT ON assistant_memory_changes
    BEGIN SELECT RAISE(ABORT, 'receipt unavailable'); END;`);
  try {
    expect(() => current.learn(add)).toThrow();
  } finally {
    sqlite.exec("DROP TRIGGER fail_receipt");
  }
  expect(list()).toEqual([]);
  expect((await turn("Next?")).row.input?.memoryRevision).toBe(0);
  expect(current.learn(add).status).toBe("changed");
  expect(list()).toHaveLength(1);
  expect(listMemories(other.id, actor)).toHaveLength(1);
});

it("fills exactly the serialized allowance without evicting explicit memories or advancing on overflow", async () => {
  const { turn, list } = await setup();
  for (let i = 0; i < 7; i++) {
    const content = `I use ${i}`.padEnd(500, "x");
    expect((await turn(`Remember ${content}`)).run({ action: "add", content }).status).toBe("changed");
  }
  const original = list();
  const pairs = Object.fromEntries(original.map(({ content }, i) => [`m${i + 1}`, content]));
  const room = MEMORY_CONTEXT_CHARS - JSON.stringify({ ...pairs, m8: "" }).length;
  const fits = "I prefer ".padEnd(room, "y");
  const extra = `${fits}z`;
  const request = await turn(extra);
  expect(request.learn({ action: "add", content: extra })).toEqual({ status: "full", proactive: true });
  expect(list()).toEqual(original);
  const exact = await turn(fits);
  expect(exact.row.input?.memoryRevision).toBe(7);
  expect(exact.learn({ action: "add", content: fits }).status).toBe("changed");
  expect(list()).toHaveLength(8);
  expect(list()).toEqual(expect.arrayContaining(original));
});

it.each(["settings", "chat", "undo"])("rejects both late additions after %s even with no remaining receipt, but permits a fresh self-report", async (via) => {
  const { actor, assistantId, turn, list } = await setup();
  const add = { action: "add", content: "我默认用 pnpm" } as const;
  const late = await turn(add.content);
  const explicit = await turn(`记住，${add.content}`);
  const current = await turn(add.content);
  const saved = current.learn(add);
  assert(saved.status === "changed");
  const [before] = list();
  assert(before);
  if (via === "undo") undoMemory(assistantId, saved.changeId, actor);
  if (via === "settings") manageMemory(assistantId, before.id, { version: before.version }, actor);
  if (via === "chat") {
    const forgotten = (await turn("忘记我的包管理器")).run({ action: "delete", memoryId: before.id });
    expect(forgotten.status).toBe("changed");
  }
  if (via === "settings") await deleteTopic(current.topicId, actor);
  else purgeMemoryChanges(new Date(Date.now() + 86_400_000));
  expect(late.learn(add).status).toBe("conflict");
  expect(explicit.run(add).status).toBe("conflict");
  expect(getDb().select().from(assistantMemoryChanges).all()).toEqual([]);
  const fresh = await turn(add.content);
  expect(fresh.row.input).toMatchObject({ memorySnapshot: [], memoryRevision: 2 });
  expect(fresh.learn(add).status).toBe("changed");
  expect(list()).toMatchObject([{ content: add.content, source: { messageId: fresh.userMessageId } }]);
  expect(list()[0]?.id).not.toBe(before.id);
  expect(() => undoMemory(assistantId, saved.changeId, actor)).toThrow("memory.notFound");
});

it("counts only committed calls on this answer, recovers each card once after stop and hides deleted or unselected sources", async () => {
  const { actor, assistantId, turn, list } = await setup();
  const facts = ["我常用 pnpm", "我是一名前端工程师"];
  const request = await turn(facts.join("。"));
  const stopped = await turn("I use Fedora");
  await markGenerationStopping(stopped.row.id, actor);
  expect(stopped.learn({ action: "add", content: "I use Fedora" }).status).toBe("denied");
  const now = new Date();
  const receipts = facts.map((content, i) => {
    const saved = request.learn({ action: "add", content }, `call-${i}`, now);
    assert(saved.status === "changed");
    expect(request.learn({ action: "add", content }, `call-${i}`)).toEqual(saved);
    return saved;
  });
  await markGenerationStopping(request.row.id, actor);
  await recoverInterruptedGenerations();
  const messages = await listTopicMessages({ topicId: request.topicId }, actor);
  expect(messages.at(-1)?.parts).toEqual(receipts.map((output, i) => ({
    type: "tool-learnMemory", state: "output-available", toolCallId: `call-${i}`, input: {}, output: memoryResultSchema.parse(output),
  })));
  const expires = new Date(now.getTime() + 86_400_000);
  expect(memoryActivity(request.topicId, request.answer, actor, expires).changes).toMatchObject([
    { status: "expired", content: facts[0] }, { status: "expired", content: facts[1] },
  ]);
  appendUserMessageVersion({ topicId: request.topicId, groupId: request.userMessageId,
    message: { id: newId(), role: "user", parts: [{ type: "text", text: "new" }] },
  }, actor);
  expect(list().map((entry) => entry.source)).toEqual([null, null]);
  await selectMessageVersion({ topicId: request.topicId, messageId: request.userMessageId }, actor);
  expect(list().every((entry) => entry.source?.messageId === request.userMessageId)).toBe(true);
  await deleteTopic(request.topicId, actor);
  expect(list().map((entry) => entry.source)).toEqual([null, null]);
  expect((await turn("Next?")).row.input?.memoryRevision).toBe(2);
  expect(listMemories(assistantId, actor)).toHaveLength(2);
});

it("does not grant legacy turns proactive writes or pretend a missing revision is zero", async () => {
  const { turn, list } = await setup();
  const add = { action: "add", content: "I use pnpm" } as const;
  const proactive = await turn(add.content);
  const explicit = await turn(`Remember ${add.content}`);
  for (const { row } of [proactive, explicit]) {
    assert(row.input);
    getDb().update(chatGenerations).set({ input: { ...row.input, memoryRevision: undefined } }).where(eq(chatGenerations.id, row.id)).run();
  }
  expect(proactive.learn(add).status).toBe("denied");
  expect(proactive.run(add).status).toBe("denied");
  expect((await turn("I use Fedora")).learn({ ...add, content: "I use Fedora" }).status).toBe("changed");
  expect(explicit.run(add).status).toBe("changed");
  expect(list()).toHaveLength(2);
});

it("rejects invented or partial values, hidden targets and translations; accepts a verbatim correction", async () => {
  const { turn, list, actor } = await setup();
  const old = "我的测试代号是松塔-731";
  (await turn(`记住，${old}`)).run({ action: "add", content: old });
  const [saved] = list();
  assert(saved);
  const update = { action: "update", memoryId: saved.id, content: "我的测试代号是松塔-842" } as const;
  const request = await turn("把我的测试代号这条记忆改成松塔-842。");
  for (const value of ["732", "42", "999"]) {
    expect(request.run({ ...update, content: `我的测试代号是松塔-${value}` }).status).toBe("denied");
  }
  expect(changeMemory(request.row.id, "hidden", update, new Set(), actor, directGrant).status).toBe("denied");
  appendUserMessageVersion({
    topicId: request.topicId, groupId: request.userMessageId,
    message: { id: newId(), role: "user", parts: [{ type: "text", text: `修改记忆：${update.content}。` }] },
  }, actor);
  expect(request.run(update).status).toBe("denied");
  expect(memoryActivity(request.topicId, request.answer, actor).changes).toEqual([]);
  expect((await turn(`把『修改记忆：${update.content}』翻译成英文`)).run(update).status).toBe("denied");
  expect(list()).toEqual([saved]);

  const direct = await turn(`修改记忆：${update.content}。`);
  expect(direct.run({ action: "add", content: update.content }).status).toBe("denied");
  for (const content of ["我的测试代号是松塔-84", "2"]) {
    expect(direct.run({ ...update, content }).status).toBe("denied");
  }
  expect(memoryActivity(direct.topicId, direct.answer, actor).changes).toEqual([]);
  expect(direct.run(update).status).toBe("changed");
  expect(list()).toMatchObject([{ id: saved.id, version: 2, content: update.content }]);
});

it("accepts a paraphrased explicit update with no target ID or revision supplied by the user", async () => {
  const { turn, list } = await setup();
  (await turn("Remember I use npm for work.")).run({ action: "add", content: "I use npm for work." });
  const [saved] = list();
  assert(saved);
  const request = await turn("Please update my saved preference to pnpm!");
  const content = "Preferred work package manager: pnpm";
  expect(request.run({ action: "update", memoryId: saved.id, content }).status).toBe("changed");
  expect(list()).toMatchObject([{ id: saved.id, version: 2, content }]);
});

it("does not let a correction add a competing preference when the model omits the target", async () => {
  const { turn, list } = await setup();
  (await turn("记住我用 npm")).run({ action: "add", content: "我用 npm" });
  const correction = await turn("改记为 yarn");
  expect(correction.run({ action: "add", content: "yarn" }).status).toBe("denied");
  expect(list().map((entry) => entry.content)).toEqual(["我用 npm"]);
});
