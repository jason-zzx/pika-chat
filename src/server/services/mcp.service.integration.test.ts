import { afterAll, afterEach, expect, it } from "vitest";

import { GET as grants, PATCH as select } from "@/app/api/assistants/[id]/mcp-servers/route";
import { GET as list, POST as create } from "@/app/api/mcp-servers/route";
import { POST as preview } from "@/app/api/mcp-servers/test/route";
import { DELETE as remove, PATCH as update } from "@/app/api/mcp-servers/[id]/route";
import { POST as refresh } from "@/app/api/mcp-servers/[id]/refresh/route";
import { mcpServerSchema } from "@/lib/schemas/mcp";
import { authPost, cookiesFrom, jsonRequest, otherAdminCredentials, userCredentials } from "@/server/auth/auth-test-helpers";
import { getDb } from "@/server/db/client";
import { assistantMcpTools, mcpServers } from "@/server/db/schema";
import { resetState, seedChat } from "@/test-utils/generation-harness";
import { mcpTool, startMcpServer } from "@/test-utils/mcp-harness";
import { createAssistant, deleteAssistant } from "./assistant.service";
import { listMcpGrants, listMcpServers, saveMcpServer, setMcpGrants } from "./mcp.service";

const [remote, other] = await Promise.all([startMcpServer(), startMcpServer()]);
const db = getDb();
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const fields = { name: "GitHub", url: remote.url, auth: { token: "PRIVATE-token" } };
const setup = () => seedChat("http://127.0.0.1:9");
const login = async (body: typeof userCredentials) => cookiesFrom(await authPost(jsonRequest("/api/auth/sign-in/email", { body })));
afterEach(async () => { remote.reset(); other.reset(); await resetState(); });
afterAll(() => { remote.close(); other.close(); });

it("reuses credentials only on the same normalized endpoint and rejects forbidden headers, redirects and foreign ids", async () => {
  const { actor, otherActor, assistantId } = await setup();
  const foreign = await createAssistant({ name: "Other", icon: "Y" }, otherActor);
  const owner = await login(userCredentials);
  const stranger = await login(otherAdminCredentials);
  const request = (body?: unknown, cookie = owner) => jsonRequest("/api/mcp-servers", { body, cookie });
  expect((await create(request(fields, ""))).status).toBe(401);
  for (const url of ["ftp://localhost", "http://user:pw@localhost/mcp", "file:///x", "https://localhost/#test"]) {
    expect((await preview(request({ ...fields, url }))).status).toBe(400);
  }
  for (const name of ["HOST", "Forwarded", "x-Forwarded-Host", "x_forwarded_for", "MCP-Session-Id", "Content-Type", "x-real-ip",
    "Connection", "Accept", "__proto__"]) {
    expect((await create(request({ ...fields, auth: { headers: [{ name, value: "x" }] } }))).status).toBe(400);
  }
  expect((await create(request({ ...fields, auth: { token: "x\r\nHost: bad" } }))).status).toBe(400);
  expect(remote.requests).toEqual([]);
  remote.redirect = other.url;
  expect((await preview(request(fields))).status).toBe(502);
  expect(other.requests).toEqual([]);
  remote.reset();
  remote.pages = [[mcpTool("read", true)], [mcpTool("write", false), mcpTool("unknown")]];
  const tested = await preview(request(fields));
  expect(await tested.json()).toHaveLength(3);
  expect(listMcpServers(actor)).toEqual([]);
  const saved = await create(request(fields));
  expect(saved.status).toBe(201);
  const server = mcpServerSchema.parse(await saved.json());
  const { id, revision } = server;
  expect(server.configured).toBe(true);
  expect(server.tools.map((tool) => tool.readOnly)).toEqual([true, false, undefined]);
  const directory = await list(request());
  expect(directory.headers.get("cache-control")).toContain("no-store");
  expect(await directory.json()).toEqual([server]);
  expect(JSON.stringify(db.select().from(mcpServers).all())).not.toContain("PRIVATE-");
  expect(remote.requests.every(({ headers }) => headers.authorization === "Bearer PRIVATE-token")).toBe(true);
  remote.reset();
  const selection = { serverId: id, revision, names: ["read"] };
  for (const response of await Promise.all([
    preview(request({ ...fields, id }, stranger)), update(request(fields, stranger), params(id)),
    refresh(request({}, stranger), params(id)), remove(request({}, stranger), params(id)),
    grants(request(undefined, stranger), params(assistantId)), select(request(selection), params(foreign.id)),
    select(request(selection, stranger), params(foreign.id)),
  ])) expect(response.status).toBe(404);
  expect(remote.requests).toEqual([]);
  expect((await select(request({ ...selection, names: ["forged"] }), params(assistantId))).status).toBe(409);
  expect((await select(request(selection), params(assistantId))).status).toBe(204);
  expect(await (await grants(request(), params(assistantId))).json()).toEqual([selection]);
  expect(() => db.insert(assistantMcpTools).values({ id: "fake", ownerId: actor.userId, assistantId: foreign.id, serverId: id, toolName: "read" }).run()).toThrow();
  remote.pages = [[mcpTool("read", true)]];
  const equivalent = { name: fields.name, url: remote.url.replace("/mcp", "/temp/../mcp") };
  expect((await preview(request({ id, ...equivalent }))).status).toBe(200);
  expect(await (await update(request(equivalent), params(id))).json()).toMatchObject({ url: remote.url, configured: true });
  expect(remote.requests.every(({ headers }) => headers.authorization === "Bearer PRIVATE-token")).toBe(true);
  remote.requests.length = 0;
  expect(await (await update(request({ ...equivalent, auth: null }), params(id))).json()).toMatchObject({ configured: false });
  expect(remote.requests.every(({ headers }) => !headers.authorization)).toBe(true);
  const edited = await update(request({ ...fields, auth: { headers: [
    { name: "X-KEY", value: "PRIVATE-new" }, { name: "constructor", value: "PRIVATE-header" },
  ] } }), params(id));
  expect(edited.status).toBe(200);
  expect(await edited.text()).not.toContain("PRIVATE-");
  expect(listMcpGrants(assistantId, actor)[0]?.names).toEqual(["read"]);
  expect((await select(request(selection), params(assistantId))).status).toBe(409);
  remote.reset();
  remote.pages = [[mcpTool("read", true)], [mcpTool("second")]];
  remote.failPage = 1;
  const failed = await refresh(request({}), params(id));
  expect(failed.status).toBe(502);
  expect(await failed.text()).not.toContain("PRIVATE-");
  expect(remote.requests.filter(({ method }) => method === "tools/list")).toHaveLength(2);
  for (const { headers } of remote.requests) expect(headers).toMatchObject({ "x-key": "PRIVATE-new", constructor: "PRIVATE-header" });
  expect(listMcpServers(actor)[0]?.tools.map((tool) => tool.name)).toEqual(["read"]);
  other.pages = [[mcpTool("read", true)]];
  const moved = await update(request({ name: fields.name, url: other.url }), params(id));
  expect(await moved.json()).toMatchObject({ configured: false });
  expect(other.requests.every(({ headers }) => !headers.authorization && !headers["x-key"] && !Object.hasOwn(headers, "constructor"))).toBe(true);
  expect(listMcpGrants(assistantId, actor)[0]?.names).toEqual([]);
  expect((await remove(request({}), params(id))).status).toBe(204);
  expect(listMcpServers(actor)).toEqual([]);
});

it("keeps explicit selections per assistant, revokes removed/downgraded names and never enables new or returning names", async () => {
  const { actor, assistantId } = await setup();
  const second = await createAssistant({ name: "Other", icon: "Y" }, actor);
  remote.pages = [[mcpTool("read", true), mcpTool("write", false), mcpTool("other")]];
  let server = await saveMcpServer(fields, actor);
  const names = (id = assistantId) => listMcpGrants(id, actor)[0]?.names;
  const set = (selected: string[], id = assistantId) => setMcpGrants(id, {
    serverId: server.id, revision: server.revision, names: selected,
  }, actor);
  expect(names()).toEqual([]);
  set(["read", "write", "other"], second.id);
  for (const count of [3, 35]) {
    if (count === 35) {
      remote.pages = [Array.from({ length: count }, (_, n) => mcpTool(`item_${n}`))];
      server = await saveMcpServer({ id: server.id }, actor);
    }
    set(server.tools.map(({ name }) => name));
    expect(names()).toHaveLength(count);
    set(server.tools.filter(({ readOnly }) => readOnly).map(({ name }) => name));
    expect(names()).toEqual(count === 3 ? ["read"] : []);
    set([]);
    expect(names()).toEqual([]);
    if (count === 3) expect(names(second.id)).toHaveLength(3);
  }
  remote.pages = [[mcpTool("one", true), mcpTool("two", true), mcpTool("three"), mcpTool("off"), mcpTool("removed")]];
  server = await saveMcpServer({ id: server.id }, actor);
  set(["one", "two", "three", "removed"]);
  set(["off"], second.id);
  remote.pages = [[mcpTool("one"), mcpTool("two", false), mcpTool("three"), mcpTool("off"), mcpTool("new")]];
  await saveMcpServer({ id: server.id }, actor);
  remote.pages[0]?.push(mcpTool("removed"));
  await saveMcpServer({ id: server.id }, actor);
  expect(names()).toEqual(["three"]);
  expect(names(second.id)).toEqual(["off"]);
  await deleteAssistant(second.id, actor);
  expect(db.select().from(assistantMcpTools).all()).toHaveLength(1);
  expect(listMcpServers(actor)).toHaveLength(1);
});
