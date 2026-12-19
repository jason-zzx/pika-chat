import { afterEach, expect, it } from "vitest";

import { GET as listBindings, PATCH as bind } from "@/app/api/assistants/[id]/skills/route";
import { GET as list, POST as create } from "@/app/api/skills/route";
import { DELETE as remove, GET as detail, PATCH as edit } from "@/app/api/skills/[id]/route";
import { newId } from "@/lib/id";
import { chatRequestSchema, regenerateMessageRequestSchema } from "@/lib/schemas/chat";
import { skillSummarySchema } from "@/lib/schemas/skill";
import { prepareSendTurn, regenerateRequestHash, sendRequestHash } from "@/server/ai/generation-turn";
import { authPost, cookiesFrom, jsonRequest, otherAdminCredentials, userCredentials } from "@/server/auth/auth-test-helpers";
import { getDb } from "@/server/db/client";
import { assistantSkills, chatGenerations, chatMessages, topics } from "@/server/db/schema";
import { admitPrepared, preparedTurn, resetState, seedChat } from "@/test-utils/generation-harness";
import { createAssistant, deleteAssistant } from "./assistant.service";
import { admitTurn } from "./generation.service";
import { createSkill, deleteSkill, getSkill, listSkills, readBoundSkill, setSkillBinding } from "./skill.service";
import { createTopicForChat } from "./topic.service";

const db = getDb();
const setup = () => seedChat("http://127.0.0.1:9");
const weekly = { name: "Weekly", description: "Prepare weekly reports", body: "  PRIVATE report instructions\n" };
const params = (id: string) => ({ params: Promise.resolve({ id }) });

afterEach(resetState);

it("scopes the directory, text and bindings to the member; shares the latest text across enabled assistants only", async () => {
  const { actor, otherActor, assistantId } = await setup();
  const second = await createAssistant({ name: "Second", icon: "X" }, actor);
  const foreign = await createAssistant({ name: "Other", icon: "Y" }, otherActor);
  const login = async (body: typeof userCredentials) => cookiesFrom(await authPost(jsonRequest("/api/auth/sign-in/email", { body })));
  const owner = await login(userCredentials);
  const stranger = await login(otherAdminCredentials);
  const post = (body: unknown, cookie = owner) => create(jsonRequest("/api/skills", { cookie, body }));
  expect((await list(jsonRequest("/api/skills"))).status).toBe(401);
  for (const bad of [{ name: "   " }, { description: "" }, { body: "\n" }, { body: "a\0b" }, { name: "a\nb" }, { ownerId: foreign.id }]) {
    expect((await post({ ...weekly, ...bad })).status).toBe(400);
  }
  expect((await post({ ...weekly, assistantId: foreign.id })).status).toBe(404);
  expect(listSkills(actor)).toEqual([]);
  const created = await post({ ...weekly, assistantId });
  expect(created.status).toBe(201);
  const skill = skillSummarySchema.parse(await created.json());
  const { id } = skill;
  expect((await post({ ...weekly, name: " Weekly " })).status).toBe(409);
  expect((await post(weekly, stranger)).status).toBe(201);
  const directory = await list(jsonRequest("/api/skills", { cookie: owner }));
  expect(directory.headers.get("cache-control")).toContain("no-store");
  expect(await directory.json()).toEqual([skill]);
  const path = `/api/skills/${id}`;
  const read = (cookie: string) => detail(jsonRequest(path, { cookie }), params(id));
  const patch = (body: unknown, cookie = owner) => edit(jsonRequest(path, { method: "PATCH", cookie, body }), params(id));
  const del = (cookie: string) => remove(jsonRequest(path, { method: "DELETE", cookie }), params(id));
  const bound = (assistant: string, cookie = owner) => listBindings(jsonRequest(`/api/assistants/${assistant}/skills`, { cookie }), params(assistant));
  const toggle = (assistant: string, enabled: boolean, cookie = owner) => bind(jsonRequest(`/api/assistants/${assistant}/skills`, {
    cookie, method: "PATCH", body: { skillId: id, enabled },
  }), params(assistant));
  const response = await read(owner);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toEqual({ id, ...weekly });
  for (const result of await Promise.all([
    read(stranger), patch({ body: "attack" }, stranger), del(stranger), bound(assistantId, stranger),
    toggle(foreign.id, true), toggle(foreign.id, true, stranger), toggle(assistantId, false, stranger),
  ])) expect(result.status).toBe(404);
  expect(() => db.insert(assistantSkills).values({ ownerId: actor.userId, assistantId: foreign.id, skillId: id }).run()).toThrow();
  expect(await (await bound(assistantId)).json()).toEqual([{ ...skill, enabled: true }]);
  expect(await (await bound(second.id)).json()).toEqual([{ ...skill, enabled: false }]);
  expect(readBoundSkill(second.id, id, actor)).toBeUndefined();
  for (let i = 0; i < 2; i++) expect((await toggle(second.id, true)).status).toBe(204);
  expect((await patch({ body: "updated" })).status).toBe(200);
  expect((await patch({})).status).toBe(400);
  createSkill({ ...weekly, name: "Duplicate" }, actor);
  expect((await patch({ name: "Duplicate" })).status).toBe(409);
  for (const assistant of [assistantId, second.id]) {
    expect(readBoundSkill(assistant, id, actor)).toEqual({ name: weekly.name, body: "updated" });
    expect(readBoundSkill(assistant, id, otherActor)).toBeUndefined();
  }
  expect((await toggle(second.id, false)).status).toBe(204);
  expect(readBoundSkill(second.id, id, actor)).toBeUndefined();
  await deleteAssistant(assistantId, actor);
  expect(getSkill(id, actor).body).toBe("updated");
  expect((await toggle(second.id, true)).status).toBe(204);
  expect((await del(owner)).status).toBe(204);
  expect(db.select().from(assistantSkills).all()).toEqual([]);
  expect((await read(owner)).status).toBe(404);
});

it("checks the receipt before the current binding; both request hashes distinguish the top-level skill choice", async () => {
  const { actor, assistantId, topicId } = await setup();
  const { id: skillId } = createSkill({ ...weekly, assistantId }, actor);
  const requestId = newId();
  const model = { providerConfigId: "cfg-local", modelId: "gpt-4o" };
  const message = { id: "msg", role: "user", parts: [{ type: "text", text: "/weekly" }] };
  const request = chatRequestSchema.parse({ assistantId, topicId, requestId, ...model, message, skillId });
  const submit = (choice?: string) => {
    const next = { ...request, skillId: choice };
    return admitTurn({ requestId, requestHash: sendRequestHash(next) }, () => prepareSendTurn({
      request: next, defaultTopicTitle: "Chat", actorRole: actor.role,
    }, actor), actor);
  };
  const { generation } = await submit(skillId);
  expect(generation.input).toMatchObject({ skillId, skillIds: [skillId] });
  expect(JSON.stringify(generation.input)).not.toContain("PRIVATE");
  expect(JSON.stringify(db.select().from(chatMessages).all())).not.toContain(skillId);
  deleteSkill(skillId, actor);
  expect(await submit(skillId)).toMatchObject({ generation: { id: generation.id }, duplicate: true });
  await expect(submit()).rejects.toMatchObject({ messageKey: "generation.requestConflict" });
  await expect(submit(newId())).rejects.toMatchObject({ messageKey: "generation.requestConflict" });
  for (const edit of [undefined, message]) {
    const hash = (id?: string) => regenerateRequestHash({ topicId, messageId: message.id,
      request: regenerateMessageRequestSchema.parse({ ...model, edit, skillId: id }) });
    expect(new Set([hash(), hash(skillId), hash(newId())]).size).toBe(3);
  }
});

it("rejects inaccessible selections atomically and admits no automatic grants on temporary, image or guest turns", async () => {
  const { actor, assistantId, otherActor } = await setup();
  const { id: skillId } = createSkill(weekly, actor);
  const foreign = createSkill(weekly, otherActor);
  for (const id of [skillId, foreign.id, newId()]) {
    await expect(admitPrepared(preparedTurn({ assistantId, skillId: id }), actor)).rejects.toMatchObject({ messageKey: "skill.unavailable" });
  }
  expect(db.select().from(topics).all()).toHaveLength(1);
  setSkillBinding(assistantId, { skillId, enabled: true }, actor);
  const temp = await createTopicForChat({ assistantId, temporary: true }, actor, "Temp");
  const cases = [{ actorIsGuest: true }, { temporary: true }, { topicId: temp.id }, { isImage: true }];
  for (const input of cases) {
    await expect(admitPrepared(preparedTurn({ assistantId, ...input, skillId }), { ...actor, isGuest: input.actorIsGuest }))
      .rejects.toMatchObject({ messageKey: "skill.unsupported" });
  }
  expect(db.select().from(chatGenerations).all()).toEqual([]);
  expect(db.select().from(chatMessages).all()).toEqual([]);
  for (const input of cases) {
    const turn = preparedTurn({ assistantId, ...input, userMessageId: newId() });
    const { generation } = await admitPrepared(turn, { ...actor, isGuest: input.actorIsGuest });
    expect(generation.input).not.toHaveProperty("skillIds");
  }
});
