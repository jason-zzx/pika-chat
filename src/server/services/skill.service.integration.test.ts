import JSZip from "jszip";
import { afterEach, expect, it } from "vitest";

import { GET as listBindings, PATCH as bind } from "@/app/api/assistants/[id]/skills/route";
import { GET as list, POST as create } from "@/app/api/skills/route";
import { POST as importZip } from "@/app/api/skills/import/route";
import { DELETE as remove, GET as detail, PATCH as edit } from "@/app/api/skills/[id]/route";
import { newId } from "@/lib/id";
import { chatRequestSchema, regenerateMessageRequestSchema } from "@/lib/schemas/chat";
import { SKILL_ZIP_BYTES, skillPreviewSchema, skillSummarySchema } from "@/lib/schemas/skill";
import { prepareSendTurn, regenerateRequestHash, sendRequestHash } from "@/server/ai/generation-turn";
import { authPost, cookiesFrom, jsonRequest, otherAdminCredentials, userCredentials } from "@/server/auth/auth-test-helpers";
import { getDb, getSqliteClient } from "@/server/db/client";
import { assistantSkills, chatGenerations, chatMessages, files, skillResources, topics } from "@/server/db/schema";
import { admitPrepared, preparedTurn, resetState, seedChat } from "@/test-utils/generation-harness";
import { createAssistant, deleteAssistant } from "./assistant.service";
import { admitTurn } from "./generation.service";
import { createSkill, deleteSkill, getSkill, listSkills, readBoundSkill, readBoundSkillResource, setSkillBinding } from "./skill.service";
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
  for (const bad of [
    { name: "   " }, { description: "" }, { body: "\n" }, { name: "a\nb" }, { ownerId: foreign.id },
    { name: "a\fb" }, { description: "a\u001bb" },
    ...["name", "description", "body"].flatMap((field) => ["a\0b", "a\ud800b", "a\udc00b"].map((value) => ({ [field]: value }))),
  ]) {
    expect((await post({ ...weekly, ...bad })).status).toBe(400);
  }
  expect((await post({ ...weekly, assistantId: foreign.id })).status).toBe(404);
  expect(listSkills(actor)).toEqual([]);
  const online = { ...weekly, description: "Prepare\nweekly reports 📅", body: `${weekly.body}\fPage 2\v📄\u001b` };
  const created = await post({ ...online, assistantId });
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
  expect(await response.json()).toEqual({ id, ...online });
  for (const result of await Promise.all([
    read(stranger), patch({ body: "attack" }, stranger), del(stranger), bound(assistantId, stranger),
    toggle(foreign.id, true), toggle(foreign.id, true, stranger), toggle(assistantId, false, stranger),
  ])) expect(result.status).toBe(404);
  expect(() => db.insert(assistantSkills).values({ ownerId: actor.userId, assistantId: foreign.id, skillId: id }).run()).toThrow();
  expect(await (await bound(assistantId)).json()).toEqual([{ ...skill, enabled: true }]);
  expect(await (await bound(second.id)).json()).toEqual([{ ...skill, enabled: false }]);
  expect(readBoundSkill(second.id, id, actor)).toBeUndefined();
  for (let i = 0; i < 2; i++) expect((await toggle(second.id, true)).status).toBe(204);
  const updated = { name: "Weekly 📅", body: `updated ${online.body}` };
  expect((await patch({ body: updated.body })).status).toBe(200);
  expect((await patch({ name: updated.name })).status).toBe(200);
  expect((await patch({})).status).toBe(400);
  createSkill({ ...weekly, name: "Duplicate" }, actor);
  expect((await patch({ name: "Duplicate" })).status).toBe(409);
  for (const assistant of [assistantId, second.id]) {
    expect(readBoundSkill(assistant, id, actor)).toEqual(updated);
    expect(readBoundSkill(assistant, id, otherActor)).toBeUndefined();
  }
  expect((await toggle(second.id, false)).status).toBe(204);
  expect(readBoundSkill(second.id, id, actor)).toBeUndefined();
  await deleteAssistant(assistantId, actor);
  expect(getSkill(id, actor).body).toBe(updated.body);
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

it("re-parses the ZIP on confirmation, then creates editable text, references and the optional binding atomically", async () => {
  const { actor, otherActor, assistantId } = await setup();
  const foreign = await createAssistant({ name: "Other", icon: "Y" }, otherActor);
  const cookie = cookiesFrom(await authPost(jsonRequest("/api/auth/sign-in/email", { body: userCredentials })));
  const zip = new JSZip()
    .file("weekly/SKILL.md", `---\nname: ${weekly.name}\ndescription: ${weekly.description}\n---\n${weekly.body}`)
    .file("weekly/assets/report", "PRIVATE-template").file("weekly/rules", "PRIVATE-rules")
    .file("weekly/scripts/run", "PRIVATE-script").file("weekly/.env", "PRIVATE-env")
    .file("weekly/assets/binary", "PRIVATE-\0binary").file("weekly/invalid", Buffer.of(0xc3, 0x28));
  const bytes = await zip.generateAsync({ type: "uint8array" });
  const submit = (query: string, data = bytes, session = cookie) => importZip(new Request(`http://localhost:3000/api/skills/import?${query}`, {
    method: "POST", headers: { cookie: session, "content-type": "application/zip" }, body: new Uint8Array(data),
  }));
  const confirm = `mode=confirm&assistantId=${assistantId}`;
  expect((await submit(confirm, bytes, "")).status).toBe(401);
  expect((await submit("mode=preview", new Uint8Array(SKILL_ZIP_BYTES + 1))).status).toBe(413);
  expect((await submit("")).status).toBe(400);
  const preview = await submit("mode=preview");
  expect(preview.headers.get("cache-control")).toContain("no-store");
  const manifest = skillPreviewSchema.parse(await preview.json());
  expect(JSON.stringify(manifest)).not.toContain("PRIVATE-");
  expect(listSkills(actor)).toEqual([]);
  expect(manifest.files.slice(-4)).toEqual([
    { path: "scripts/run", kind: "script" }, { path: ".env", kind: "hidden" },
    { path: "assets/binary", kind: "nonText" }, { path: "invalid", kind: "nonText" },
  ]);
  expect((await submit(confirm, await zip.file("weekly/SKILL.md", "private\0binary").generateAsync({ type: "uint8array" }))).status).toBe(400);
  expect((await submit(`mode=confirm&assistantId=${foreign.id}`)).status).toBe(404);
  const sqlite = getSqliteClient();
  sqlite.exec(`CREATE TEMP TRIGGER fail_binding BEFORE INSERT ON assistant_skills
    BEGIN SELECT RAISE(ABORT, 'no binding'); END`);
  try {
    const failed = await submit(confirm);
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain("PRIVATE-");
  } finally {
    sqlite.exec("DROP TRIGGER fail_binding");
  }
  expect(listSkills(actor)).toEqual([]);
  expect(db.select().from(skillResources).all()).toEqual([]);
  expect(db.select().from(assistantSkills).all()).toEqual([]);

  const created = await submit(confirm);
  expect(created.status).toBe(201);
  const { id } = skillSummarySchema.parse(await created.json());
  const paths = manifest.files.filter(({ kind }) => kind === "resource").map(({ path }) => path);
  expect(paths).toEqual(["assets/report", "rules"]);
  expect(getSkill(id, actor)).toEqual({ id, ...weekly, resources: paths });
  expect(readBoundSkill(assistantId, id, actor)).toEqual({ name: weekly.name, body: weekly.body, resources: paths });
  const read = () => readBoundSkillResource(assistantId, id, "assets/report", actor);
  expect(read()).toEqual({ path: "assets/report", text: "PRIVATE-template" });
  expect(readBoundSkillResource(assistantId, id, "assets/report", otherActor)).toBeUndefined();
  expect(readBoundSkillResource(foreign.id, id, "assets/report", otherActor)).toBeUndefined();
  expect(() => db.insert(skillResources).values({ ownerId: otherActor.userId, skillId: id, path: "foreign", text: "x" }).run()).toThrow();
  expect(db.select().from(files).all()).toEqual([]);
  expect((await edit(jsonRequest(`/api/skills/${id}`, { cookie, method: "PATCH", body: { body: "updated" } }), params(id))).status).toBe(200);
  expect((await submit(confirm)).status).toBe(409);
  expect(readBoundSkill(assistantId, id, actor)).toEqual({ name: weekly.name, body: "updated", resources: paths });
  setSkillBinding(assistantId, { skillId: id, enabled: false }, actor);
  expect(read()).toBeUndefined();
  deleteSkill(id, actor);
  expect(db.select().from(skillResources).all()).toEqual([]);
  expect((await submit("mode=confirm")).status).toBe(201);
  expect(db.select().from(assistantSkills).all()).toEqual([]);
});
