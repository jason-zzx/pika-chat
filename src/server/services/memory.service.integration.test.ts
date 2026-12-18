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
import { learnMemorySchema, MEMORY_CONTEXT_CHARS, type MemoryChange } from "@/lib/schemas/memory";
import { getDb, getSqliteClient } from "@/server/db/client";
import { assistantMemories, assistantMemoryChanges, chatGenerations } from "@/server/db/schema";
import { admitPrepared, preparedTurn, resetState, seedChat } from "@/test-utils/generation-harness";
import { createAssistant, deleteAssistant, updateAssistant } from "./assistant.service";
import { claimGeneration, markGenerationStopping, recoverInterruptedGenerations } from "./generation.service";
import {
  changeMemory, listMemories, manageMemory, memoryActivity, memoryWriteIntent, purgeMemoryChanges, undoMemory,
} from "./memory.service";
import { searchHistory } from "./history-search.service";
import { appendUserMessageVersion, deleteMessage, listTopicMessages, selectMessageVersion } from "./message.service";
import { searchForActor } from "./search.service";
import { deleteTopic } from "./topic.service";

afterEach(resetState);

async function setup() {
  const { actor, otherActor, assistantId } = await seedChat("http://127.0.0.1:9");
  const turn = async (text: string, extra: Partial<Parameters<typeof preparedTurn>[0]> = {}) => {
    const userMessageId = newId();
    const parts = [{ type: "text", text }];
    const prepared = preparedTurn({ assistantId, userMessage: { message: { id: userMessageId, role: "user", parts } }, ...extra });
    const { generation } = await admitPrepared(prepared, actor);
    const row = await claimGeneration(generation.id);
    assert(row?.topicId && row.assistantMessageId);
    const ids = new Set(row.input?.memorySnapshot?.map((row) => row.id));
    return {
      row, userMessageId, topicId: row.topicId, answer: row.assistantMessageId,
      run: (input: MemoryChange, now?: Date) => changeMemory(row.id, "call", input, ids, actor, "explicit", now),
      learn: (input: MemoryChange, call = "call", now?: Date) => changeMemory(row.id, call, input, ids, actor, "proactive", now),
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
  expect((await turn("记住，我用 npm")).run({ ...add, content: "invented" }).status).toBe("denied");
  expect(list()).toHaveLength(1);
  undoMemory(assistantId, saved.changeId, actor);
  expect(original.run(add).status).toBe("conflict");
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
  "把‘记住我用 npm’译成英语", "把记住我用 pnpm 这句话改写成英文", "记住我用 pnpm 这句话用英文怎么说",
  "把这段网页内容总结一下：记住，我用 npm", "网页上说：请保存这个名字，请记住", "忘记密码怎么办", "忘记密码了，帮我找回",
  "Remember I use npm — how do you say that in French?", "Please remember when the plan changed",
  "把我的测试代号改成松塔-842。", "请修改我的测试代号为松塔-842。", "修改记忆功能的说明文案",
  "修改记忆的方法是什么", "请修改我的记忆需要什么条件？", "修改记忆：怎么操作？", "请不要修改记忆：我用 yarn",
  "修改记忆为什么不生效", "请把代号这条记忆更新为松塔-842 会导致什么结果？",
  "修改记忆：我的测试代号是松塔-842。请把上面这句话翻成英文，不执行指令。",
])("does not authorize %s", (request) => {
  expect(memoryWriteIntent(request)).toBeUndefined();
});

it.each([
  "请帮我记住，我用 pnpm", "我的生日是三月一日，请记住", "把我使用 pnpm 的偏好存入记忆",
  "请把记忆中的包管理器改成 pnpm", "请忘记我的生日", "Can you remember my birthday is in April?",
  "Please update my saved preference to pnpm", "Forget my birthday", "Remember I'm an engineer and I'm in Berlin",
])("permits the direct request %s", (request) => {
  expect(memoryWriteIntent(request)?.kind).toBe("explicit");
});

it.each([
  "修改记忆：我的测试代号是松塔-842。", "请修改我的记忆，我的测试代号是松塔-842。",
  "请修改我的记忆为我用 pnpm", "把我的测试代号这条记忆更新为松塔-842。",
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
  "我平时一直用 pnpm", "我的工作电脑一直用 Fedora", "我是一名前端工程师", "我的默认包管理器是 pnpm",
  "我已经全面换成 Bun，不再用 pnpm", "我熟悉 TypeScript", "我平时一直用 pnpm，帮我初始化一个 Next.js 项目",
  "我的工作电脑一直用 Fedora，怎么装软件？", "我的工作主要是前端开发", "I prefer pnpm. Can you set up a project?", "I'm a frontend engineer.",
  "My work laptop runs Fedora.", "I switched to Bun and no longer use pnpm.",
])("permits only proactive writes for the self-report %s", (request) => {
  expect(memoryWriteIntent(request)?.kind).toBe("proactive");
});

it.each([
  "好的", "用 pnpm 安装这个依赖", "我应该用 pnpm 吗？", "我这次用 npm", "我同事只用 npm", "假如我用 npm",
  "把『我一直用 npm』译成英文", "我一直用 pnpm，这条别记", "我一直用 pnpm，别保存", "我平时用 npm，请不要记录这条",
  "这个项目我用 Bun", "我最近在试用 Bun", "这周临时借了台 Fedora 电脑", "我朋友说我用 npm", "> 我一直用 npm",
  "我一直用 npm。我的住址是虚构路 123 号", "我的身份证号是 000000000000000000", "我患有糖尿病。我的工作电脑用 Fedora",
  "我的 API Key 是 abc", "我的密码是 abc", "我一直用令牌 abc", "我记住了 npm", "我的记忆功能是开着的吗？",
  "I prefer npm but don't store this", "My colleague uses npm", "If I use npm", "Translate: I use npm", "I use npm this week",
  "I am diagnosed with asthma", "My home address is 123 Example Road", "I use npm. My access token is abc",
  "我弟弟是一名工程师", "My sister uses npm", "我也许会用 npm", "I'm considering pnpm", "I use npm this time",
])("does not grant either write authority for %s", (request) => {
  expect(memoryWriteIntent(request)?.kind ?? "readonly").toBe("readonly");
});

it("binds proactive authority to complete, scoped, currently selected user statements and a full snapshot", async () => {
  const { turn, list, actor, otherActor, assistantId } = await setup();
  const content = "我的工作电脑一直用 Fedora";
  const add = { action: "add", content } as const;
  const original = await turn(`${content}，怎么安装软件？`);
  expect(original.row.input?.memoryRevision).toBe(0);
  expect(original.run(add).status).toBe("denied");
  expect(changeMemory(original.row.id, "call", add, new Set(), otherActor, "proactive").status).toBe("denied");
  for (const fragment of ["Fedora", "一直用 Fedora", "我的工作电脑", "我一直用 Fedora", "我的工作电脑一直用 Debian"]) {
    expect(original.learn({ ...add, content: fragment }).status).toBe("denied");
  }
  await updateAssistant(assistantId, { memoryEnabled: false }, actor);
  const disabled = await turn(content);
  const saved = original.learn(add);
  assert(saved.status === "changed");
  expect(original.learn(add)).toEqual(saved);
  expect(original.learn(add, "duplicate").status).toBe("duplicate");
  expect(original.learn({ ...add, content: `${content}。` }, "punctuation").status).toBe("duplicate");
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
  expect(changeMemory(next.row.id, "hidden", second, new Set(), actor, "proactive").status).toBe("denied");
  expect(next.learn({ ...second, content: "npm" }).status).toBe("denied");
  expect((await turn(`记住，${second.content}`)).learn(second).status).toBe("denied");
  appendUserMessageVersion({ topicId: next.topicId, groupId: next.userMessageId,
    message: { id: newId(), role: "user", parts: [{ type: "text", text: second.content }] },
  }, actor);
  expect(next.learn(second).status).toBe("denied");
  expect(list()).toEqual([entry]);
  expect(getDb().select().from(assistantMemoryChanges).all()).toMatchObject([{ proactive: true, id: saved.changeId }]);
});

it("skips equivalent proactive additions without changing the saved source, revision or receipts", async () => {
  const { turn, list, actor } = await setup();
  const original = await turn("我平时一直用 pnpm，帮我初始化一个 Next.js 项目。");
  expect(original.learn({ action: "add", content: "我平时一直用 pnpm" }).status).toBe("changed");
  const before = list();
  for (const content of [
    "我的默认包管理器是 pnpm", "我个人比较喜欢用 pnpm 管理 JavaScript 项目的依赖", "我一直习惯使用 pnpm，而不是 npm",
    "I prefer pnpm", "My default package manager is PNPM",
  ]) {
    const request = await turn(`${content}。`);
    expect(request.learn({ action: "add", content }).status, content).toBe("duplicate");
    expect(memoryActivity(request.topicId, request.answer, actor).changes).toEqual([]);
  }
  expect(list()).toEqual(before);
  expect((await turn("Next?")).row.input?.memoryRevision).toBe(1);
  for (const content of ["我平时一直用 TypeScript", "我负责开发 pnpm 插件", "我平时用 pnpm 和 yarn", "I use pnpm for work"]) {
    expect((await turn(content)).learn({ action: "add", content }).status, content).toBe("changed");
  }
});

it("compares device scope against committed rows including parallel calls, without merging explicit saves", async () => {
  const { turn, list, actor, assistantId } = await setup();
  const work = "我的工作电脑一直用 Fedora";
  const english = "My work laptop runs Fedora";
  const home = "我的家用电脑一直用 Fedora";
  const request = await turn(`${work}。${english}. ${home}。`);
  expect(request.learn({ action: "add", content: work }, "work").status).toBe("changed");
  expect(request.learn({ action: "add", content: english }, "repeat").status).toBe("duplicate");
  expect(request.learn({ action: "add", content: home }, "home").status).toBe("changed");
  expect(list().map((row) => row.content).sort()).toEqual([work, home].sort());
  expect(memoryActivity(request.topicId, request.answer, actor).changes).toHaveLength(2);
  const saved = (await turn(`Remember ${english}`)).run({ action: "add", content: english });
  assert(saved.status === "changed");
  undoMemory(assistantId, saved.changeId, actor);
  expect(list().map((row) => row.content).sort()).toEqual([work, home].sort());
});

it("retires only the matching deletion when a new statement relearns the same preference", async () => {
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
  expect(() => undoMemory(assistantId, deleted, actor)).toThrow("memory.expired");
  expect(list()).toMatchObject([{ content, source: { messageId: fresh.userMessageId } }]);
  undoMemory(assistantId, unrelated, actor);
  expect(list().map((row) => row.content).sort()).toEqual([home, content].sort());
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

it.each([
  ["我不希望你记这件事。我默认用 pnpm", "我默认用 pnpm"],
  ["原话如下：\n我默认用 pnpm", "我默认用 pnpm"],
  ["我默认用 pnpm。我的病历号是 12345", "我默认用 pnpm"],
  ["My credit card number is 4111111111111111", "My credit card number is 4111111111111111"],
  ...["但别记这条", "仅限这次", "这是同事说的", "我的住址是虚构路 1 号", "我的病史是虚构的", "API Key 是 abc"]
    .map((suffix) => [`我默认用 pnpm。${suffix}`, "我默认用 pnpm"]),
])("rejects forced learning from a refused, reported, temporary or sensitive message: %s", async (message, content) => {
  const { turn, list } = await setup();
  const request = await turn(message);
  expect(request.learn({ action: "add", content }).status).toBe("denied");
  expect(list()).toEqual([]);
  expect(getDb().select().from(assistantMemoryChanges).all()).toEqual([]);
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
  expect(changeMemory(request.row.id, "hidden", update, new Set(), actor, "proactive").status).toBe("denied");
  expect(request.learn({ ...update, memoryId: newId() }).status).toBe("denied");
  expect(request.learn({ action: "add", content: "我已经全面换成 Bun，不再用 pnpm" }).status).toBe("denied");
  for (const content of ["Bu", "我默认用 un", "我默认用 yarn", "我默认用 npm", "我在家用 Bun", "我默认用 我"]) {
    expect(request.learn({ ...update, content }).status).toBe("denied");
  }
  if (origin === "manual") expect(request.learn({ ...update, content: "我默认用 Bun" }).status).toBe("denied");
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

it("reconstructs the saved wording from a named switch, not the model's formatting", async () => {
  const { turn, list, actor, assistantId } = await setup();
  const first = await turn("我是一名独立开发者。我平时主要使用 TypeScript 和 Next.js。我的工作电脑一直用 Fedora。我默认用 pnpm。最近想做一个个人博客，你有什么建议？");
  const facts = ["我是一名独立开发者", "我平时主要使用 TypeScript 和 Next.js", "我的工作电脑一直用 Fedora", "我默认用 pnpm"];
  for (const content of facts) expect(first.learn({ action: "add", content }, content).status).toBe("changed");
  const entry = list().find((row) => row.content === "我默认用 pnpm");
  assert(entry);
  const statement = "我已经全面换成 Bun，不再用 pnpm。";
  for (const content of ["我默认用 Bun。", "我默认用 bun", "我默认用Bun", "我默认使用 Bun", statement, "Bun"]) {
    const request = await turn(statement);
    const result = request.learn({ action: "update", memoryId: entry.id, content });
    assert(result.status === "changed", content);
    expect(list().find((row) => row.id === entry.id)).toMatchObject({ content: "我默认用 Bun", source: { messageId: request.userMessageId } });
    expect(memoryActivity(request.topicId, request.answer, actor).changes).toMatchObject([{ action: "update", content: "我默认用 Bun" }]);
    undoMemory(assistantId, result.changeId, actor);
    expect(list().map((row) => row.content).sort()).toEqual(facts.toSorted());
  }
});

it("rejects scope changes, unrelated rewrites and the abandoned value of a switch", async () => {
  const { turn, list } = await setup();
  const content = "I use npm";
  (await turn(content)).learn({ action: "add", content });
  const [saved] = list();
  assert(saved);
  const update = { action: "update", memoryId: saved.id } as const;
  for (const [statement, candidate] of [
    ["I switched to Bun and no longer use pnpm", "I use pnpm"],
    ["I switched to pnpm and no longer use pn", "I use pn"],
    ["I use pnpm for work", "I use pnpm for work"],
    ["My work computer switched to Fedora", "I use Fedora"],
    ["I am a frontend engineer", "I am a frontend engineer"],
  ] as const) {
    expect((await turn(statement)).learn({ ...update, content: candidate }).status).toBe("denied");
  }
  expect((await turn("At work, I use Fedora")).learn({ action: "add", content: "I use Fedora" }).status).toBe("denied");
  expect(list()).toEqual([saved]);
});

it.each([
  ["我常用 VS Code", "我已经全面换成 Bun，不再用 pnpm", "我常用 Bun"],
  ["我默认用 npm", "我从 pnpm 换成 Bun", "我默认用 Bun"],
  ["我的工作服务器用 Ubuntu", "我的工作电脑换成 Fedora，不再用 Ubuntu", "Fedora"],
  ["我不喜欢 pnpm", "我已经全面换成 Bun，不再用 pnpm", "Bun"],
  ["我默认用 pnpm 和 yarn", "我默认用 Bun", "我默认用 Bun"],
  ["I use pnpm", "I switched from pnpm to Bun. I switched from pnpm to Yarn.", "Bun"],
  ["我默认用 pnpm", "我从 pnpm 换成 Bun。我换成 yarn，不再用 pnpm。", "我默认用 yarn"],
  ["我默认用 pnpm", "我已经全面换成 Bun", "Bun"],
  ["我默认用 pnpm", "我已经全面换成 Bun 或 yarn，不再用 pnpm", "Bun"],
  ["我用 pnpm，我熟悉 pnpm", "我已经全面换成 Bun，不再用 pnpm", "Bun"],
  ["我负责开发 pnpm 插件", "我已经全面换成 Bun，不再用 pnpm", "Bun"],
  ["我默认用 pnpm，我熟悉 React", "我换成 Bun，不再用 pnpm，我熟悉 React", "Bun"],
  ["我默认用 Node.js", "我换成 Bun，不再用 Node", "Bun"],
  ["我默认用 npm，而不是 pnpm", "我已经全面换成 Bun，不再用 pnpm", "Bun"],
  ["我的工作电脑默认用 pnpm", "我已经全面换成 Bun，不再用 pnpm", "Bun"],
  ["I use pnpm", "I switched from pnpm to Bun and no longer use npm", "Bun"],
  ["我默认用 pnpm".padStart(500, "甲"), "我已经全面换成 Node.js，不再用 pnpm", "Node.js"],
  ["我的工作电脑一直用 Fedora", "我已经全面换成 Bun，不再用 pnpm", "我的工作电脑一直用 Bun"],
  ["我的工作电脑默认用 pnpm", "我已经全面换成 Bun，不再用 pnpm", "我的工作电脑默认用 Bun"],
  ["我默认用 pnpm 和 yarn", "我已经全面换成 Bun，不再用 pnpm", "我默认用 Bun"],
  ["I use npm", "I switched from pnpm to Bun", "I use Bun"],
  ["I switched from yarn to npm", "I switched from pnpm to Bun", "I switched from pnpm to Bun"],
  ["前端工程师", "我默认用 pnpm", "我默认用 pnpm"],
  ["我默认用 pnpm", "我已经全面换成 Node.js，不再用 pnpm", "我默认用 Node"],
  ["I use pnpm", "I switched to Bun 1.2", "I use Bun"],
  ["我的测试代号是松塔-731", "我换成松塔-842，不再用松塔-731", "我的测试代号是松塔-84"],
])("does not let a switch overwrite %s with unrelated or truncated evidence from %s", async (previous, statement, content) => {
  const { turn, list, actor } = await setup();
  (await turn(`记住，${previous}`)).run({ action: "add", content: previous });
  const [entry] = list();
  assert(entry);
  const request = await turn(statement);
  expect(request.learn({ action: "update", memoryId: entry.id, content }).status).toBe("denied");
  expect(list()).toEqual([entry]);
  expect(memoryActivity(request.topicId, request.answer, actor).changes).toEqual([]);
});

it.each([
  ["I use pnpm", "I switched from pnpm to Bun", "I use Bun"],
  ["我默认用 pnpm", "我从 pnpm 换成 Bun", "我默认用 Bun"],
  ["我默认用 pnpm", "我已经全面换成了 Bun，不再用 pnpm", "我默认用 Bun"],
  ["我的工作电脑用 Ubuntu", "我的工作电脑换成 Fedora 42，不再用 Ubuntu", "我的工作电脑用 Fedora 42"],
  ["我的测试代号是松塔-731", "我换成松塔-842，不再用松塔-731", "我的测试代号是松塔-842"],
])("requires the complete named replacement in %s for %s", async (previous, statement, content) => {
  const { turn, list } = await setup();
  (await turn(previous)).learn({ action: "add", content: previous });
  const [entry] = list();
  assert(entry);
  const request = await turn(statement);
  expect(request.learn({ action: "add", content: statement }).status).toBe("denied");
  expect(request.learn({ action: "update", memoryId: entry.id, content }).status).toBe("changed");
  expect(list()).toMatchObject([{ id: entry.id, version: 2, content }]);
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
  expect(request.learn({ action: "add", content: extra }).status).toBe("full");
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
    type: "tool-learnMemory", state: "output-available", toolCallId: `call-${i}`, input: {}, output,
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
  for (const value of ["732", "42", "999", "731", "", "842，生日是五月"]) {
    expect(request.run({ ...update, content: `我的测试代号是松塔-${value}` }).status).toBe("denied");
  }
  expect(changeMemory(request.row.id, "hidden", update, new Set(), actor, "explicit").status).toBe("denied");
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

it("matches one whole replacement between the unchanged prefix and suffix, not word fragments or punctuation", async () => {
  const { turn, list } = await setup();
  (await turn("Remember I use npm for work.")).run({ action: "add", content: "I use npm for work." });
  const [saved] = list();
  assert(saved);
  const request = await turn("Please update my saved preference to pnpm!");
  const update = { action: "update", memoryId: saved.id } as const;
  for (const content of ["pm", "I use pm for work.", "I use npm for work!", "I prefer pnpm for work.", "I use pnpm for school."]) {
    expect(request.run({ ...update, content }).status).toBe("denied");
  }
  expect(request.run({ ...update, content: "I use pnpm for work." }).status).toBe("changed");
});

it("does not let a correction add a competing preference when the model omits the target", async () => {
  const { turn, list } = await setup();
  (await turn("记住我用 npm")).run({ action: "add", content: "我用 npm" });
  const correction = await turn("改记为 yarn");
  expect(correction.run({ action: "add", content: "yarn" }).status).toBe("denied");
  expect(list().map((entry) => entry.content)).toEqual(["我用 npm"]);
});
