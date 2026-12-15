import { strict as assert } from "node:assert";
import { afterEach, expect, it } from "vitest";

import { PATCH as patchAssistant } from "@/app/api/assistants/[id]/route";
import { GET as getList } from "@/app/api/assistants/[id]/memories/route";
import { PATCH as patchEntry, DELETE as deleteEntry } from "@/app/api/assistants/[id]/memories/[memoryId]/route";
import { POST as undo } from "@/app/api/assistants/[id]/memories/changes/[changeId]/undo/route";
import { GET as getActivity } from "@/app/api/topics/[id]/messages/[messageId]/memory-activity/route";
import { newId } from "@/lib/id";
import { authPost, cookiesFrom, jsonRequest, otherAdminCredentials, userCredentials } from "@/server/auth/auth-test-helpers";
import type { MemoryChange } from "@/lib/schemas/memory";
import { getDb } from "@/server/db/client";
import { assistantMemories, assistantMemoryChanges } from "@/server/db/schema";
import { admitPrepared, preparedTurn, resetState, seedChat } from "@/test-utils/generation-harness";
import { createAssistant, deleteAssistant, updateAssistant } from "./assistant.service";
import { claimGeneration, markGenerationStopping, recoverInterruptedGenerations } from "./generation.service";
import {
  changeMemory, explicitMemoryAction, listMemories, manageMemory, memoryActivity, purgeMemoryChanges, undoMemory,
} from "./memory.service";
import { searchHistory } from "./history-search.service";
import { appendUserMessageVersion, deleteMessage, listTopicMessages } from "./message.service";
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
      run: (input: MemoryChange, now?: Date) => changeMemory(row.id, "call", input, ids, actor, now),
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
  expect(await (await toggle(owner)).json()).toMatchObject({ memoryEnabled: false });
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
  expect(purgeMemoryChanges(expires)).toBe(1);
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
  expect(explicitMemoryAction(request)).toBeUndefined();
});

it.each([
  "请帮我记住，我用 pnpm", "我的生日是三月一日，请记住", "把我使用 pnpm 的偏好存入记忆",
  "请把记忆中的包管理器改成 pnpm", "请忘记我的生日", "Can you remember my birthday is in April?",
  "Please update my saved preference to pnpm", "Forget my birthday", "Remember I'm an engineer and I'm in Berlin",
])("permits the direct request %s", (request) => {
  expect(explicitMemoryAction(request)).toBeDefined();
});

it.each([
  "修改记忆：我的测试代号是松塔-842。", "请修改我的记忆，我的测试代号是松塔-842。",
  "请修改我的记忆为我用 pnpm", "把我的测试代号这条记忆更新为松塔-842。",
])("requires an existing target for %s", (request) => {
  expect(explicitMemoryAction(request)).toBe("update");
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
  expect(changeMemory(request.row.id, "hidden", update, new Set(), actor).status).toBe("denied");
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
