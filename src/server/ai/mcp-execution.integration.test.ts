import { eq } from "drizzle-orm";
import { afterAll, afterEach, assert, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { GET as getApproval, POST as decideApproval } from "@/app/api/chat/generations/[id]/approvals/[approvalId]/route";
import { GET as active } from "@/app/api/chat/generations/route";
import { GET as statusOf } from "@/app/api/chat/generations/[id]/route";
import { GET as resume } from "@/app/api/chat/generations/[id]/stream/route";
import { POST as post } from "@/app/api/chat/route";
import { replayModelMessages } from "@/lib/ai/model-messages";
import { FORCED_STEP_DIRECTIVE } from "@/lib/ai/search/tool";
import { newId } from "@/lib/id";
import { isExtensionPart, mcpCallCardSchema, mcpCallProgressSchema } from "@/lib/schemas/extension-tools";
import { buildShareMessages } from "@/lib/share/content";
import { authPost, cookiesFrom, jsonRequest, otherAdminCredentials, userCredentials } from "@/server/auth/auth-test-helpers";
import { getDb } from "@/server/db/client";
import { mcpServers, providerConfigs } from "@/server/db/schema";
import { uploadFile } from "@/server/files/file.service";
import { logger } from "@/server/logger";
import { updateAssistant } from "@/server/services/assistant.service";
import { transcriptForSummary } from "@/server/services/compression.service";
import { checkpointGeneration, type GenerationRow } from "@/server/services/generation.service";
import { searchHistory } from "@/server/services/history-search.service";
import { addKnowledge, removeKnowledge } from "@/server/services/knowledge.service";
import { finishMcpOAuth, receiveMcpOAuth, startMcpOAuth } from "@/server/services/mcp-oauth.service";
import * as mcp from "@/server/services/mcp.service";
import { listTopicMessages, selectMessageVersion } from "@/server/services/message.service";
import { updateProviderModel } from "@/server/services/provider.service";
import { upsertSearchProviderSetting } from "@/server/services/search-provider.service";
import { saveSkill } from "@/server/services/skill.service";
import { createTopicForChat, renameTopic } from "@/server/services/topic.service";
import {
  admitPrepared, drainStream, generationRow, resetRunner, resetState, seedChat, startFakeProvider, waitFor,
} from "@/test-utils/generation-harness";
import { call, mcpTool, search, startMcpServer } from "@/test-utils/mcp-harness";
import { startOAuthServer } from "@/test-utils/mcp-oauth-harness";
import { getLiveGeneration, type LiveGeneration } from "./generation-registry";
import type { ChatChunk } from "./generation-stream";
import { checkpointContentOf, ensureGenerationRunning, stopGenerationById, subscribeToGeneration } from "./generation-runner";
import { prepareRegenerateTurn, prepareSendTurn } from "./generation-turn";

// The POST subscriber is real; only Next's request-local locale is unavailable in Vitest.
vi.mock("next-intl/server", () => ({ getLocale: () => "en", getTranslations: () => () => "New topic" }));

const [provider, remote, second] = await Promise.all([startFakeProvider(), startMcpServer(), startMcpServer()]);
const model = { providerConfigId: "cfg-local", modelId: "gpt-4o" };
const message = (text: string) => ({ id: newId(), role: "user" as const, parts: [{ type: "text" as const, text }] });
const fields = { name: "GitHub", url: remote.url, auth: { token: "SECRET-token" } };
const args = { repo: "privateProject", title: "privateTitle" };
const create = call("mcp_github_create_issue", args);
const read = call("mcp_github_get_issue", { id: 21 });
const write = () => [[search("create issue")], [create]];
const system = (index = 0) => provider.calls[index]?.messages?.[0]?.content;
const tools = (index = 0) => provider.calls[index]?.tools?.map((t) => t.function.name);
const results = (index: number) => provider.calls[index]?.messages?.filter((m) => m.role === "tool").map((m) => String(m.content)) ?? [];

beforeEach(async () => {
  await resetRunner();
  provider.reset(); remote.reset(); second.reset();
});
afterEach(async () => {
  provider.release();
  vi.restoreAllMocks();
  await resetRunner();
  await resetState();
});
afterAll(() => { provider.close(); remote.close(); second.close(); });

let cookie: string;
async function signIn(body = userCredentials) {
  return cookiesFrom(await authPost(jsonRequest("/api/auth/sign-in/email", { body })));
}

function approval(id: string, approvalId: string, body?: unknown, session = cookie) {
  const request = jsonRequest(`/api/chat/generations/${id}/approvals/${approvalId}`, { body, cookie: session });
  return (body ? decideApproval : getApproval)(request, { params: Promise.resolve({ id, approvalId }) });
}

async function approve(id: string, approvalId: string) {
  expect((await approval(id, approvalId)).status).toBe(200);
  expect((await approval(id, approvalId, { decision: "approve" })).status).toBe(204);
}

function waiting(live: LiveGeneration) {
  return live.state.message.parts.filter(isExtensionPart).flatMap((part) => {
    const output = mcpCallProgressSchema.safeParse(part.output).data;
    return output?.status === "awaiting-approval" ? [{ ...output, toolCallId: part.toolCallId }] : [];
  });
}

async function setup(tools = [mcpTool("get_issue", true), mcpTool("create_issue", false), mcpTool("change_issue")]) {
  const { actor, otherActor, assistantId, topicId } = await seedChat(provider.baseUrl);
  cookie = await signIn();
  await renameTopic(topicId, { title: "Reports" }, actor);
  const options = { defaultTopicTitle: "New topic", actorRole: actor.role, locale: "en" };
  remote.pages = [[...tools, mcpTool("disabled_issue", true)]];
  const server = await mcp.saveMcpServer(fields, actor);
  const select = (names: string[]) => mcp.setMcpGrants(assistantId, { serverId: server.id, revision: server.revision, names }, actor);
  select(tools.map((tool) => tool.name));
  remote.requests.length = 0;
  return {
    actor, otherActor, assistantId, topicId, server, select,
    history: () => listTopicMessages({ topicId }, actor),
    async send(text = "Create an issue for the regresion.", skillId?: string) {
      const turn = await prepareSendTurn({
        ...options, request: { ...model, assistantId, topicId, message: message(text), skillId },
      }, actor);
      return (await admitPrepared(turn, actor)).generation;
    },
    async regenerate(messageId: string, edit?: string, web = false) {
      const turn = await prepareRegenerateTurn({
        ...options, topicId, messageId, request: { ...model, edit: edit ? message(edit) : undefined, searchMode: web ? "tool" : "off" },
      }, actor);
      return (await admitPrepared(turn, actor)).generation;
    },
  };
}

async function useOAuth({ actor, server }: Pick<Awaited<ReturnType<typeof setup>>, "actor" | "server">, expiresIn?: number) {
  const oauth = await startOAuthServer(remote);
  onTestFinished(() => oauth.close());
  oauth.expiresIn = expiresIn;
  const login = async () => {
    const { name, url, id, revision } = server;
    const flow = await startMcpOAuth({ name, url, id, revision }, actor);
    assert("authorizationUrl" in flow);
    const destination = receiveMcpOAuth(oauth.consent(flow.authorizationUrl));
    assert(destination);
    const ticket = destination.slice(destination.indexOf("#ticket=") + "#ticket=".length);
    server = await finishMcpOAuth(ticket, actor);
  };
  await login();
  remote.requests.length = 0;
  return { oauth, login };
}

function captureFailures() {
  const error = vi.spyOn(logger, "error").mockImplementation(() => {});
  const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
  return { error, warn, get calls() { return [...error.mock.calls, ...warn.mock.calls]; } };
}

async function finish(turn: GenerationRow, status = "completed") {
  const live = await ensureGenerationRunning(turn.id);
  assert(live);
  // Exercise the same live card and owner-only endpoints as a real user. The
  // SDK must never require this for a read or a previously revoked grant.
  const chunks: ChatChunk[] = [];
  for await (const chunk of subscribeToGeneration(live)) {
    chunks.push(chunk);
    if (chunk.type !== "tool-output-available" || status === "stopped") continue;
    const output = mcpCallProgressSchema.safeParse(chunk.output).data;
    if (output?.status === "awaiting-approval") await approve(turn.id, output.approvalId);
  }
  expect(await generationRow(turn.id)).toMatchObject({ status, input: null });
  return chunks;
}

async function startWaiting(turn: GenerationRow, count = 1) {
  const live = await ensureGenerationRunning(turn.id);
  assert(live);
  await waitFor(() => waiting(live).length === count);
  return live;
}

it("waits offline before connecting, serves complete arguments to the owner only and dispatches exactly the chosen parallel call", async () => {
  const { actor, assistantId, topicId, send, history } = await setup();
  const other = await signIn(otherAdminCredentials);
  const large = { title: "汉".repeat(3000) + "PRIVATE-tail", nested: [{ choice: 2, allow: false }] };
  provider.steps = [[search("issue")], [create, call(create.name, large)]];
  const log = captureFailures();
  const info = vi.spyOn(logger, "info");
  const turn = await send();
  const live = await startWaiting(turn, 2);
  const [first, second] = waiting(live);
  assert(first && second && turn.assistantMessageId);
  expect(first.toolCallId).not.toBe(second.toolCallId);
  expect(first.approvalId).not.toBe(second.approvalId);
  expect(remote.requests).toEqual([]);
  const activeList = async (session = cookie) => (await active(jsonRequest("/api/chat/generations?active=true", { cookie: session }))).json();
  const summary = await activeList();
  expect(summary.generations).toMatchObject([{ id: turn.id, pendingApprovalIds: [first.approvalId, second.approvalId] }]);
  expect(await activeList(other)).toEqual({ generations: [] });
  const status = (session = cookie) => statusOf(jsonRequest(`/api/chat/generations/${turn.id}`, { cookie: session }), { params: Promise.resolve({ id: turn.id }) });
  expect(await (await status()).json()).toEqual({ generation: summary.generations[0] });
  expect((await status(other)).status).toBe(404);
  expect((await status("")).status).toBe(401);
  expect(JSON.stringify(summary)).not.toMatch(/GitHub|create_issue|privateProject|PRIVATE-tail/);
  await expect(send("busy")).rejects.toMatchObject({ status: 409, messageKey: "generation.topicBusy" });

  const deadline = live.approvals.get(second.approvalId)?.expiresAt;
  const leaving = await resume(jsonRequest(`/api/chat/generations/${turn.id}/stream`, { cookie }), { params: Promise.resolve({ id: turn.id }) });
  await leaving.body?.cancel();
  await waitFor(() => live.subscribers.size === 0);
  const checkpoint = checkpointContentOf(live.state, true);
  await checkpointGeneration({ topicId, messageId: turn.assistantMessageId, ...checkpoint });
  const saved = await history();
  expect(saved.at(-1)?.parts.filter(isExtensionPart).slice(-2)).toMatchObject([
    { output: { status: "awaiting-approval", approvalId: first.approvalId } },
    { output: { status: "awaiting-approval", approvalId: second.approvalId } },
  ]);
  expect(live.approvals.get(second.approvalId)?.expiresAt).toBe(deadline);
  const drain = drainStream(subscribeToGeneration(live, { reconnect: true }).getReader());
  for (const body of [undefined, { decision: "approve" }]) {
    expect((await approval(turn.id, second.approvalId, body, other)).status).toBe(404);
    expect((await approval(turn.id, second.approvalId, body, "")).status).toBe(401);
  }
  expect((await approval(turn.id, second.approvalId, { decision: "approve", arguments: args })).status).toBe(400);
  const detail = await approval(turn.id, second.approvalId);
  expect(detail.headers.get("cache-control")).toBe("private, no-store");
  expect(await detail.json()).toEqual({ arguments: large });
  expect(await (await approval(turn.id, first.approvalId)).json()).toMatchObject({ arguments: args });
  expect((await approval(turn.id, first.approvalId, { decision: "reject" })).status).toBe(204);
  expect((await activeList()).generations).toMatchObject([{ pendingApprovalIds: [second.approvalId] }]);
  expect(remote.requests).toEqual([]);
  await approve(turn.id, second.approvalId);
  const chunks = await drain;
  expect(chunks[0]?.type).toBe("start");
  expect(chunks.filter((chunk) => chunk.type === "tool-output-available" && chunk.toolCallId === second.toolCallId)).toMatchObject([
    { output: { status: "awaiting-approval", approvalId: second.approvalId } },
    { output: { status: "executing" } },
    { output: { status: "success", arguments: { truncated: true } } },
  ]);
  expect(remote.calls).toEqual([{ name: "create_issue", arguments: large }]);
  expect(results(2).join()).toMatch(/rejected.*Do not retry, even with different arguments/);
  expect(results(2).join()).not.toMatch(/approvalId|awaiting-approval|executing/);
  const messages = await history();
  expect(messages.at(-1)?.parts.filter(isExtensionPart).slice(-2)).toMatchObject([
    { toolCallId: first.toolCallId, output: { status: "not-executed", reason: "rejected" } },
    { toolCallId: second.toolCallId, output: { status: "success", arguments: { truncated: true } } },
  ]);
  expect(JSON.stringify([chunks, saved, messages, info.mock.calls, log.calls, await replayModelMessages(saved),
    transcriptForSummary(saved), buildShareMessages(saved, { includeAttachments: true })])).not.toMatch(/PRIVATE-tail|privateProject|privateTitle/);
  expect(searchHistory({ assistantId, topicId, historyMessageIds: [turn.assistantMessageId] }, actor, { query: "PRIVATE-tail" })).toEqual([]);
  expect(await activeList()).toEqual({ generations: [] });
  const { generation: ended } = await (await status()).json();
  // The assistant lives in the turn's private input, which is erased when it ends.
  expect(ended).toMatchObject({ id: turn.id, topicId, assistantId: null, status: "completed" });
  expect(ended).not.toHaveProperty("pendingApprovalIds");
});

it("keeps parallel approvals bound to their own tool even if the provider repeats an ID within a step", async () => {
  const { send, history } = await setup();
  await getDb().update(providerConfigs).set({ apiFormat: "claude" }).where(eq(providerConfigs.id, model.providerConfigId));
  provider.steps = [[search("issue")], [
    { ...create, id: "repeated" },
    { ...call("mcp_github_change_issue", { id: 21 }), id: "repeated" },
  ]];
  const turn = await send();
  const live = await startWaiting(turn, 2);
  const [first, second] = waiting(live);
  assert(first && second);
  expect(first.toolCallId).not.toBe(second.toolCallId);
  expect(live.state.message.parts.filter(isExtensionPart).slice(-2)).toMatchObject([
    { input: { toolName: "create_issue" } }, { input: { toolName: "change_issue" } },
  ]);
  expect(await (await approval(turn.id, first.approvalId)).json()).toMatchObject({ arguments: args });
  expect(await (await approval(turn.id, second.approvalId)).json()).toMatchObject({ arguments: { id: 21 } });
  await approve(turn.id, second.approvalId);
  expect((await approval(turn.id, first.approvalId, { decision: "reject" })).status).toBe(204);
  await live.settled;
  expect(remote.calls).toEqual([{ name: "change_issue", arguments: { id: 21 } }]);
  expect((await history()).at(-1)?.parts.filter(isExtensionPart).slice(-2)).toMatchObject([
    { toolCallId: first.toolCallId, output: { status: "not-executed", reason: "rejected" } },
    { toolCallId: second.toolCallId, output: { status: "success" } },
  ]);
});

it("requires a fresh decision for repeated provider IDs across steps and keeps the read session until turn end", async () => {
  const { send, history } = await setup();
  const closed = remote.closedSessions;
  provider.steps = [[search("issue")], [read], [create], [call("mcp_github_change_issue", { id: 21 })]];
  const turn = await send();
  const live = await startWaiting(turn);
  const [first] = waiting(live);
  assert(first);
  expect(remote.calls.map(({ name }) => name)).toEqual(["get_issue"]);
  expect(remote.closedSessions).toBe(closed);
  // Advance both the application clock and the SDK performance clock: only
  // the total turn time should include the approval wait.
  const now = Date.now;
  const monotonic = performance.now.bind(performance);
  vi.spyOn(Date, "now").mockImplementation(() => now() + 70_000);
  vi.spyOn(performance, "now").mockImplementation(() => monotonic() + 70_000);
  await approve(turn.id, first.approvalId);
  const next = await waitFor(() => waiting(live).find(({ approvalId }) => approvalId !== first.approvalId));
  expect(next.toolCallId).not.toBe(first.toolCallId);
  expect((await approval(turn.id, first.approvalId, { decision: "approve" })).status).toBe(404);
  expect(remote.calls.map(({ name }) => name)).toEqual(["get_issue", "create_issue"]);
  expect(remote.closedSessions).toBe(closed);
  await approve(turn.id, next.approvalId);
  await live.settled;
  expect(remote.calls.map(({ name }) => name)).toEqual(["get_issue", "create_issue", "change_issue"]);
  expect(remote.requests.filter(({ method }) => method === "initialize")).toHaveLength(1);
  expect(remote.requests.filter(({ method }) => method === "tools/call").map(({ headers }) => headers["mcp-session-id"]))
    .toEqual(["session", "session", "session"]);
  expect(remote.closedSessions).toBe(closed + 1);
  const answer = (await history()).at(-1);
  expect(answer?.metadata?.usage?.durationMs).toBeGreaterThanOrEqual(70_000);
  expect(answer?.metadata?.usage?.outputMs).toBeLessThan(70_000);
  const output = mcpCallCardSchema.parse(answer?.parts.filter(isExtensionPart).at(-2)?.output);
  assert("durationMs" in output);
  expect(output.durationMs).toBeLessThan(70_000);
});

it("does not refresh or retry a write when the shared OAuth session expires while awaiting approval", async () => {
  const context = await setup();
  const { oauth } = await useOAuth(context, 60);
  provider.steps = [[search("issue")], [read], [create]];
  const turn = await context.send();
  const live = await startWaiting(turn);
  const [pending] = waiting(live);
  assert(pending);
  expect(remote.calls.map(({ name }) => name)).toEqual(["get_issue"]);
  const now = Date.now;
  vi.spyOn(Date, "now").mockImplementation(() => now() + 70_000);
  remote.callStatus = 401;
  await approve(turn.id, pending.approvalId);
  await live.settled;
  expect(remote.calls.map(({ name }) => name)).toEqual(["get_issue", "create_issue"]);
  expect(remote.requests.filter(({ method }) => method === "initialize")).toHaveLength(1);
  expect(oauth.refreshes).toHaveLength(0);
  expect(results(3).at(-1)).toContain('"httpStatus":401');

  // A later explicit turn can use the normal lazy refresh path.
  remote.callStatus = 0;
  provider.reset();
  provider.steps = [[search("issue")], [read]];
  await finish(await context.send("Read issue 21."));
  expect(oauth.refreshes).toHaveLength(1);
  expect(remote.requests.filter(({ method }) => method === "tools/call").map(({ headers }) => headers.authorization))
    .toEqual(["Bearer PRIVATE-access-1", "Bearer PRIVATE-access-1", "Bearer PRIVATE-access-2"]);
});

it("atomically consumes exactly one of two opposite owner decisions", async () => {
  const { send, history } = await setup();
  const device = await signIn();
  provider.steps = write();
  const turn = await send();
  const live = await startWaiting(turn);
  const [pending] = waiting(live);
  assert(pending);
  const { approvalId } = pending;
  const answers = await Promise.all([
    approval(turn.id, approvalId, { decision: "approve" }),
    approval(turn.id, approvalId, { decision: "reject" }, device),
  ]);
  expect(answers.map(({ status }) => status).sort()).toEqual([204, 404]);
  await live.settled;
  const approved = answers[0].status === 204;
  expect(remote.calls).toEqual(approved ? [{ name: "create_issue", arguments: args }] : []);
  expect((await history()).at(-1)?.parts.filter(isExtensionPart).at(-1)?.output).toMatchObject(
    approved ? { status: "success" } : { status: "not-executed", reason: "rejected" });
  expect((await approval(turn.id, approvalId)).status).toBe(404);
  expect((await approval(turn.id, approvalId, { decision: "approve" })).status).toBe(404);
});

it("blocks a grant revoked and recreated while waiting, before any connection or tool call", async () => {
  const { send, select } = await setup();
  provider.steps = write();
  const turn = await send();
  const live = await startWaiting(turn);
  const [pending] = waiting(live);
  assert(pending);
  select([]);
  select(["create_issue"]);
  await approve(turn.id, pending.approvalId);
  await live.settled;
  expect(remote.requests).toEqual([]);
  expect(results(2).at(-1)).toContain("not-executed");
});

it("enforces the original 10-minute deadline even when a late decision races a delayed timer", async () => {
  const { send, history } = await setup();
  provider.steps = write();
  const turn = await send();
  const live = await startWaiting(turn);
  const [pending] = waiting(live);
  assert(pending);
  const expiresAt = live.approvals.get(pending.approvalId)?.expiresAt;
  assert(expiresAt);
  expect(expiresAt - Date.now()).toBeLessThanOrEqual(600_000);
  vi.spyOn(Date, "now").mockReturnValue(expiresAt);
  expect((await approval(turn.id, pending.approvalId, { decision: "approve" })).status).toBe(404);
  await live.settled;
  expect(remote.requests).toEqual([]);
  expect(live.approvals.size).toBe(0);
  expect(results(2).at(-1)).toMatch(/timeout.*No response/);
  expect(results(2).at(-1)).not.toMatch(/reject/i);
  expect((await history()).at(-1)?.parts.filter(isExtensionPart).at(-1)?.output)
    .toEqual({ status: "not-executed", reason: "timeout" });
  expect((await generationRow(turn.id))?.status).toBe("completed");
});

it("publishes a definitive not-executed card for every pending call before abort and persists the same result", async () => {
  const { actor, send, history } = await setup();
  provider.steps = [[search("issue")], [create, create]];
  const turn = await send();
  const live = await startWaiting(turn, 2);
  const pending = waiting(live);
  const drain = drainStream(subscribeToGeneration(live).getReader());
  await stopGenerationById(turn.id, actor);
  const chunks = await drain;
  expect(chunks.at(-1)?.type).toBe("abort");
  expect(remote.requests).toEqual([]);
  expect(live.approvals.size).toBe(0);
  for (const { toolCallId, approvalId } of pending) {
    expect(chunks.filter((chunk) => chunk.type === "tool-output-available" && chunk.toolCallId === toolCallId)).toMatchObject([
      { output: { status: "awaiting-approval", approvalId } },
      { output: { status: "not-executed" } },
    ]);
    expect((await approval(turn.id, approvalId, { decision: "approve" })).status).toBe(404);
  }
  const answer = (await history()).at(-1);
  expect(answer?.metadata?.outcome).toBe("stopped");
  expect(answer?.parts.filter(isExtensionPart).slice(-2).map((part) => part.output)).toEqual([
    { status: "not-executed" }, { status: "not-executed" },
  ]);
});

it("only marks the pending sibling not executed when stopped immediately after approval on a shared session", async () => {
  const { actor, send, history } = await setup();
  provider.steps = [[search("issue")], [read], [create, create]];
  const turn = await send();
  const live = await startWaiting(turn, 2);
  const [approved, pending] = waiting(live);
  assert(approved && pending);
  const drain = drainStream(subscribeToGeneration(live).getReader());
  await approve(turn.id, approved.approvalId);
  await stopGenerationById(turn.id, actor);
  const chunks = await drain;
  expect(chunks.at(-1)?.type).toBe("abort");
  expect(chunks.filter((chunk) => chunk.type === "tool-output-available" &&
    mcpCallCardSchema.safeParse(chunk.output).data?.status === "not-executed")).toMatchObject([{ toolCallId: pending.toolCallId }]);
  // Stop may arrive before the SDK delivers the approved call's executing
  // chunk. Either progress state must render as interrupted, never as safe to retry.
  const answer = (await history()).at(-1);
  expect(answer?.metadata?.outcome).toBe("stopped");
  expect(answer?.parts.filter(isExtensionPart).slice(-2)).toMatchObject([
    { toolCallId: approved.toolCallId, output: { status: expect.stringMatching(/^(awaiting-approval|executing)$/) } },
    { toolCallId: pending.toolCallId, output: { status: "not-executed" } },
  ]);
});

it("does not infer non-execution from an approved call interrupted during initialization", async () => {
  const { actor, send, history } = await setup();
  provider.steps = write();
  const turn = await send();
  remote.onInitialize = () => stopGenerationById(turn.id, actor);
  const live = await startWaiting(turn);
  const [pending] = waiting(live);
  assert(pending);
  await approve(turn.id, pending.approvalId);
  await live.settled;
  expect(remote.calls).toEqual([]);
  const answer = (await history()).at(-1);
  expect(answer?.metadata?.outcome).toBe("stopped");
  expect(answer?.parts.filter(isExtensionPart).at(-1)?.output).toEqual({ status: "executing" });
});

it("runs one write through duplicate POST, live resume and terminal replay; keeps previews private on reload, deletion and version changes", async () => {
  const { actor, otherActor, assistantId, topicId, server, history, regenerate, send } = await setup();
  const body = { ...model, assistantId, topicId, requestId: newId(), message: message("Create an issue.") };
  const sendPost = () => post(jsonRequest("/api/chat", { body, cookie }));
  const log = vi.spyOn(logger, "info");
  remote.respond = () => ({ content: [{ type: "text", text: "SECRET-duplicate" }],
    structuredContent: { number: 21, status: "privateResult" }, _meta: { token: "SECRET-meta" } });
  provider.steps = write();
  provider.deltas = ["Public answer"];
  provider.holdOpen = true;
  const online = await sendPost();
  expect(online.status).toBe(200);
  const id = online.headers.get("x-pika-generation-id");
  assert(id);
  const pending = await waitFor(() => getLiveGeneration(id)?.approvals.keys().next().value);
  expect(remote.requests).toEqual([]);
  await approve(id, pending);
  await waitFor(() => provider.holds.length);
  const live = await ensureGenerationRunning(id);
  assert(live);
  const checkpoint = checkpointContentOf(live.state, true);
  const duplicate = await sendPost();
  expect(duplicate.headers.get("x-pika-generation-id")).toBe(id);
  const reconnect = () => resume(jsonRequest(`/api/chat/generations/${id}/stream`, { cookie }), { params: Promise.resolve({ id }) });
  const resumed = await reconnect();
  provider.release();
  const views = await Promise.all([online.text(), duplicate.text(), resumed.text(), (await sendPost()).text()]);
  expect((await reconnect()).status).toBe(204);
  const messages = await history();
  const answer = messages.at(-1);
  assert(answer);
  expect(answer.parts.filter(isExtensionPart)).toMatchObject([
    { type: "tool-searchMcpTools", input: {}, output: { status: "success", count: 3 } },
    { type: "tool-mcpCall", input: { serviceName: "GitHub", toolName: "create_issue" },
      output: { status: "success", arguments: { text: JSON.stringify(args), truncated: false },
        result: { text: '{"number":21,"status":"privateResult"}', truncated: false } } },
  ]);
  for (const view of [...views, JSON.stringify(checkpoint), JSON.stringify(messages)]) {
    expect(view).toContain("privateProject");
    expect(view).toContain("privateResult");
    expect(view).not.toMatch(/SECRET-|mcp_github|tool-input-delta/);
  }
  expect(JSON.stringify(provider.calls)).not.toContain("SECRET-");
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/SECRET-|privateProject|privateResult/);
  expect(provider.calls).toHaveLength(3);
  expect(remote.calls).toEqual([{ name: "create_issue", arguments: args }]);
  expect(remote.requests.filter(({ method }) => method === "tools/list")).toEqual([]);
  expect(remote.requests.find(({ method }) => method === "tools/call")?.headers.authorization).toBe("Bearer SECRET-token");
  mcp.deleteMcpServer(server.id, actor);
  remote.requests.length = 0;
  provider.reset();
  await finish(await regenerate(answer.id));
  expect(system()).not.toContain("MCP");
  await selectMessageVersion({ topicId, messageId: answer.id }, actor);
  expect((await history()).at(-1)?.parts).toEqual(answer.parts);
  await expect(listTopicMessages({ topicId }, otherActor)).rejects.toMatchObject({ status: 404 });
  const shared = [await replayModelMessages(messages), transcriptForSummary(messages), buildShareMessages(messages, { includeAttachments: true })];
  expect(JSON.stringify(shared)).toContain("Public answer");
  expect(JSON.stringify(shared)).not.toMatch(/privateProject|privateTitle|privateResult|mcpCall|searchMcpTools/);
  expect(searchHistory({ assistantId, topicId, historyMessageIds: [answer.id] }, actor, { query: "privateResult" })).toEqual([]);
  await finish(await send("What next?"));
  expect(JSON.stringify(provider.calls)).not.toMatch(/privateProject|privateTitle|privateResult|mcpCall|searchMcpTools/);
  expect(remote.requests).toEqual([]);
});

it("allows explicit writes on send and typo-only edit; pure regeneration sees only current read-only tools and fresh data", async () => {
  const { send, regenerate } = await setup();
  remote.respond = ({ name }) => ({ content: [{ type: "text", text: name === "get_issue" ? "now closed" : "created" }] });
  provider.steps = write();
  const turn = await send();
  expect(turn.input?.mcpGrantIds).toHaveLength(3);
  expect(JSON.stringify(turn.input)).not.toMatch(/SECRET-|GitHub|create_issue|http:/);
  await finish(turn);
  expect(system()).toContain("for drafts do not publish");
  expect(system()).toContain("Clarify unclear targets");
  expect(system()).toContain("Only the user's current request");
  expect(remote.calls).toHaveLength(1);
  assert(turn.assistantMessageId && turn.input?.userMessageId);
  provider.reset();
  provider.steps = [[search("issue")], [create, call("mcp_github_change_issue"), call("mcp_github_disabled_issue"), read]];
  await finish(await regenerate(turn.assistantMessageId));
  expect(system()).toContain("read-only queries only");
  expect(system()).not.toMatch(/"create"|"change"|"disabled"/);
  expect(tools()).toContain("searchMcpTools");
  expect(tools(1)?.filter((name) => name.startsWith("mcp_"))).toEqual(["mcp_github_get_issue"]);
  expect(results(1).join()).not.toMatch(/create|change|disabled/);
  expect(results(2).join()).toContain("now closed");
  expect(remote.calls.map((c) => c.name)).toEqual(["create_issue", "get_issue"]);
  provider.reset();
  provider.steps = write();
  await finish(await regenerate(turn.input.userMessageId, "Create an issue for the regression."));
  expect(remote.calls.map((c) => c.name)).toEqual(["create_issue", "get_issue", "create_issue"]);
});

it("does not offer an unannotated tool on regeneration and keeps Web and knowledge tools available", async () => {
  const { assistantId, actor, send, regenerate, select } = await setup([mcpTool("create_issue")]);
  const first = await send();
  await finish(first);
  assert(first.assistantMessageId);
  const file = await uploadFile({ filename: "report.md", mediaType: "text/plain", data: Buffer.from("Report guidelines") }, actor);
  const document = await addKnowledge(assistantId, { fileId: file.id }, actor);
  await upsertSearchProviderSetting("tavily", { apiKey: "fake", baseUrl: provider.baseUrl }, actor);
  provider.reset();
  provider.steps = [[create]];
  await finish(await regenerate(first.assistantMessageId, undefined, true));
  expect(system()).toContain("no available read-only MCP tools");
  expect(system()).toContain("resend the request");
  expect(tools()).toEqual(expect.arrayContaining(["searchWeb", "searchKnowledge"]));
  expect(tools()).not.toContain("searchMcpTools");
  await removeKnowledge(assistantId, document.id, actor);
  expect(remote.requests).toEqual([]);
  select([]);
  provider.reset();
  await finish(await regenerate(first.assistantMessageId));
  expect(system()).not.toContain("MCP");
});

it("intersects current grants with admission; rechecks after connecting, even for an immediately re-enabled name", async () => {
  const { send, select, history } = await setup();
  select(["create_issue"]);
  const turn = await send();
  select(["get_issue", "create_issue"]);
  const log = captureFailures();
  remote.onInitialize = () => { select([]); select(["create_issue"]); };
  provider.steps = [[search("issue")], [create, read]];
  await finish(turn);
  expect(tools(1)).toContain("mcp_github_create_issue");
  expect(tools(1)).not.toContain("mcp_github_get_issue");
  expect((await history()).at(-1)?.parts.filter(isExtensionPart)).toMatchObject([
    { output: { count: 1 } }, { output: { status: "not-executed" } },
  ]);
  expect(JSON.stringify(await history())).not.toContain("privateTitle");
  expect(remote.calls).toEqual([]);
  expect(log.calls).toEqual([]);
});

it.each(["disabled", "deleted", "moved"])('blocks another call after the service is %s, even with an established session', async (action) => {
  const { actor, server, send, select } = await setup();
  remote.respond = async () => {
    if (action === "disabled") select([]);
    if (action === "deleted") mcp.deleteMcpServer(server.id, actor);
    if (action === "moved") {
      second.pages = remote.pages;
      await mcp.saveMcpServer({ id: server.id, fields: { name: fields.name, url: second.url } }, actor);
    }
    return { content: [] };
  };
  provider.steps = [[search("issue")], [read], [create]];
  await finish(await send());
  expect(results(3).at(-1)).toContain("not-executed");
  expect(remote.calls.map((c) => c.name)).toEqual(["get_issue"]);
  expect(second.calls).toEqual([]);
});

it("keeps credentials on an established session but resolves the newest credentials for each new connection", async () => {
  const { actor, server, send } = await setup();
  remote.respond = async () => {
    if (remote.calls.length === 1) await mcp.saveMcpServer({ id: server.id, fields: { ...fields, auth: { token: "SECRET-new" } } }, actor);
    return { content: [] };
  };
  provider.steps = [[search("issue")], [read], [read]];
  await finish(await send());
  provider.reset();
  provider.steps = [[search("issue")], [read]];
  await finish(await send());
  expect(remote.requests.filter((r) => r.method === "tools/call").map(({ headers }) => headers.authorization))
    .toEqual(["Bearer SECRET-token", "Bearer SECRET-token", "Bearer SECRET-new"]);
});

it("shares a single lazy OAuth refresh between two topics without putting credentials in chat data", async () => {
  const context = await setup();
  const { actor, assistantId, send, history } = context;
  const { oauth } = await useOAuth(context, 1);
  const log = captureFailures();
  await finish(await send("Hello"));
  expect(oauth.refreshes).toHaveLength(0);
  expect(remote.requests).toEqual([]);
  const topic = await createTopicForChat({ assistantId }, actor, "Reports");
  const input = await prepareSendTurn({
    defaultTopicTitle: "New topic", actorRole: actor.role, locale: "en",
    request: { ...model, assistantId, topicId: topic.id, message: message("Read issue 21.") },
  }, actor);
  const second = (await admitPrepared(input, actor)).generation;
  const hold = Promise.withResolvers<void>();
  oauth.onRefresh = () => hold.promise;
  const connections = vi.spyOn(mcp, "mcpConnection");
  provider.steps = [[search("issue")], [read], [search("issue")], [read]];
  const first = finish(await send("Read issue 21."));
  await waitFor(() => oauth.refreshes.length);
  const concurrent = finish(second);
  await waitFor(() => connections.mock.calls.length === 2);
  hold.resolve();
  const chunks = await Promise.all([first, concurrent]);
  expect(oauth.refreshes).toHaveLength(1);
  expect(remote.requests.filter(({ method }) => method === "tools/call").map(({ headers }) => headers.authorization))
    .toEqual(["Bearer PRIVATE-access-2", "Bearer PRIVATE-access-2"]);
  const messages = [...await history(), ...await listTopicMessages({ topicId: topic.id }, actor)];
  expect(JSON.stringify([chunks, messages, await replayModelMessages(messages), second.input, provider.calls, log.calls]))
    .not.toMatch(/PRIVATE-|dynamic-1|code_verifier|127\.0\.0\.1/);
});

it("keeps a live OAuth session through reauthorization and uses the new account only on a fresh connection", async () => {
  const context = await setup();
  const { oauth, login } = await useOAuth(context);
  remote.respond = async () => {
    if (remote.calls.length === 1) await login();
    return { content: [] };
  };
  provider.steps = [[search("issue")], [read], [read]];
  await finish(await context.send());
  provider.steps = [[search("issue")], [read]];
  await finish(await context.send());
  expect(oauth.registrations).toHaveLength(2);
  expect(oauth.exchanges.map((params) => params.get("client_id"))).toEqual(["dynamic-1", "dynamic-2"]);
  expect(remote.requests.filter(({ method }) => method === "tools/call").map(({ headers }) => headers.authorization))
    .toEqual(["Bearer PRIVATE-access-1", "Bearer PRIVATE-access-1", "Bearer PRIVATE-access-2"]);
});

it("gives chat an explicit reauthorization action only for revoked OAuth credentials, never dispatching or registering", async () => {
  const context = await setup();
  const { oauth } = await useOAuth(context, 1);
  const log = captureFailures();
  for (const [error, reason] of [["server_error", "connection"], ["invalid_grant", "reauthorize"]] as const) {
    provider.reset();
    provider.steps = [[search("issue")], [create, read]];
    oauth.refreshError = error;
    await finish(await context.send());
    const output = { status: "failed", reason };
    expect(results(2).slice(-2).map((text) => JSON.parse(text))).toMatchObject([output, output]);
    if (reason === "reauthorize") expect(results(2).join()).toMatch(/reauthorize.*Do not retry/);
    const parts = (await context.history()).at(-1)?.parts.filter(isExtensionPart).slice(-2);
    expect(parts).toMatchObject([{ output }, { output }]);
    expect(JSON.stringify([parts, provider.calls, log.calls])).not.toMatch(/PRIVATE-|invalid_grant|server_error/);
  }
  expect(remote.requests).toEqual([]);
  expect(oauth.refreshes).toHaveLength(2);
  expect(oauth.registrations).toHaveLength(1);
  expect(log.warn).toHaveBeenCalledTimes(2);
});

it("restores x-mcp-header bindings from the cached tool on a fresh client without listing tools again", async () => {
  remote.modern = true;
  const { send } = await setup([{
    ...mcpTool("get_latest_release", true),
    inputSchema: {
      type: "object", required: ["owner", "repo"],
      properties: {
        owner: { type: "string", "x-mcp-header": "repository-owner" },
        repo: { type: "string", "x-mcp-header": "repo" },
      },
    },
  }]);
  const repository = { owner: "demo", repo: "weekly" };
  remote.requiredCallHeaders = new Headers({ "Mcp-Param-repository-owner": repository.owner, "Mcp-Param-repo": repository.repo });
  remote.respond = () => ({ resultType: "complete", structuredContent: { tag_name: "v1.2.1" } });
  provider.steps = [[search("latest release")], [call("mcp_github_get_latest_release", repository)]];
  await finish(await send("What is the latest release of demo/weekly?"));

  expect(remote.requests.map(({ method }) => method)).toEqual(["server/discover", "tools/call"]);
  expect(remote.calls).toMatchObject([{ name: "get_latest_release", arguments: repository }]);
  expect(JSON.parse(results(2).at(-1) ?? "null")).toMatchObject({ status: "success", data: { tag_name: "v1.2.1" } });
});

it("shares a header decryption failure between parallel calls without connecting or logging per tool", async () => {
  const { server, send, history } = await setup();
  getDb().update(mcpServers).set({ encryptedHeaders: "SECRET-invalid" }).where(eq(mcpServers.id, server.id)).run();
  const log = captureFailures();
  const turn = await send();
  provider.steps = [[search("issue")], [create, read]];
  await finish(turn);
  expect(log.warn).not.toHaveBeenCalled();
  expect(log.error).toHaveBeenCalledExactlyOnceWith({
    generationId: turn.id, serverId: server.id, phase: "connection", durationMs: expect.any(Number), messageKey: "crypto.decryptFailed",
  }, "MCP connection failed");
  const model = { status: "failed", reason: "connection" };
  const card = { ...model, durationMs: expect.any(Number) };
  expect(results(2).slice(-2).map((output) => JSON.parse(output))).toEqual([model, model]);
  expect((await history()).at(-1)?.parts.filter(isExtensionPart).slice(-2).map((part) => part.output)).toEqual([card, card]);
  expect(remote.requests).toEqual([]);
});

it("does not log the shared initialization or either waiting call when the user stops the turn", async () => {
  const { actor, send } = await setup();
  const turn = await send();
  const log = captureFailures();
  provider.steps = [[search("issue")], [create, read]];
  remote.onInitialize = () => stopGenerationById(turn.id, actor);
  await finish(turn, "stopped");
  expect(remote.requests.filter(({ method }) => method === "initialize")).toHaveLength(1);
  expect(remote.calls).toEqual([]);
  expect(log.calls).toEqual([]);
});

it.each([[400, false], [401, false], [403, false], [401, true], [403, true]] as const)(
  "treats HTTP %i as a rejected write without retrying and reads another service in a later step (OAuth: %s)", async (status, useTokens) => {
  const context = await setup([mcpTool("create_issue", false)]);
  const { actor, assistantId, server, send, history } = context;
  const oauth = useTokens && (await useOAuth(context)).oauth;
  second.pages = [[mcpTool("get_issue", true)]];
  const mirror = await mcp.saveMcpServer({ name: "Mirror", url: second.url }, actor);
  mcp.setMcpGrants(assistantId, { serverId: mirror.id, revision: mirror.revision, names: ["get_issue"] }, actor);
  const issue = { id: 21, state: "closed" };
  second.respond = () => ({ structuredContent: issue });
  remote.callStatus = status;
  if (status === 400) remote.callRpcCode = -32020;
  provider.steps = [[search("issue")], [create], [call("mcp_mirror_get_issue", { id: 21 })]];
  const log = captureFailures();
  const turn = await send("Create a GitHub issue, then check issue #21 on Mirror.");
  const chunks = await finish(turn);

  expect(remote.requests.filter(({ method }) => method === "initialize")).toHaveLength(1);
  expect(remote.requests.find(({ method }) => method === "tools/call")?.headers.authorization)
    .toBe(useTokens ? "Bearer PRIVATE-access-1" : "Bearer SECRET-token");
  if (oauth) {
    expect(oauth.registrations).toHaveLength(1);
    expect(oauth.refreshes).toHaveLength(0);
    expect(mcp.listMcpServers(actor).find(({ id }) => id === server.id)?.oauthStatus).toBe("connected");
  }
  expect(remote.calls).toEqual([{ name: "create_issue", arguments: args }]);
  const codes = { httpStatus: status, ...(status === 400 && { rpcCode: -32020 }) };
  expect(log.error).not.toHaveBeenCalled();
  expect(log.warn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    generationId: turn.id, serverId: server.id, toolName: "create_issue", phase: "request", errorName: "MCPClientError", ...codes,
  }), "MCP tool call failed");
  expect(JSON.stringify(log.calls)).not.toMatch(/GitHub|mcp_github|privateProject|privateTitle|127\.0\.0\.1/);
  expect(JSON.parse(results(2).at(-1) ?? "null")).toEqual({ status: "failed", reason: "request", ...codes });
  expect(second.calls).toEqual([{ name: "get_issue", arguments: { id: 21 } }]);
  expect(JSON.parse(results(3).at(-1) ?? "null")).toMatchObject({ status: "success", data: issue });
  expect(provider.calls).toHaveLength(4);

  const cards = (await history()).at(-1)?.parts.filter(isExtensionPart).filter((p) => p.type === "tool-mcpCall");
  expect(cards).toMatchObject([
    { input: { serviceName: "GitHub", toolName: "create_issue" },
      output: { status: "failed", reason: "request", ...codes, arguments: { text: JSON.stringify(args), truncated: false } } },
    { input: { serviceName: "Mirror", toolName: "get_issue" },
      output: { status: "success", result: { text: JSON.stringify(issue) } } },
  ]);
  expect(cards?.[0]?.output).not.toHaveProperty("result");
  expect(JSON.stringify([chunks, cards, log.calls, provider.calls])).not.toMatch(/SECRET-|PRIVATE-/);
});

it("returns a structured-only business error once but withholds protocol and connection errors without retrying a lost write", async () => {
  const { actor, assistantId, send, history } = await setup([
    mcpTool("read_issue", true), mcpTool("create_issue"), mcpTool("edit_issue", false), mcpTool("list_issues", true),
  ]);
  second.pages = [[mcpTool("read_issue", true)]];
  const offline = await mcp.saveMcpServer({ name: "Mirror", url: second.url }, actor);
  mcp.setMcpGrants(assistantId, { serverId: offline.id, revision: offline.revision, names: ["read_issue"] }, actor);
  second.redirect = remote.url; // Do not follow, even to another configured service.
  const log = captureFailures();
  remote.callRpcCode = -32000; // A real server code, unlike the SDK's premature SSE EOF.
  remote.respond = ({ name }) => {
    if (name === "create_issue") return null; // disconnected after the server saw the write
    if (name === "edit_issue") return undefined; // JSON-RPC error
    if (name === "read_issue") return { isError: true, structuredContent: { missing: "privateRepositoryField" }, _meta: { token: "SECRET-meta" } };
    return { content: [] };
  };
  provider.steps = [[search("issue")], [create, call("mcp_github_edit_issue"), call("mcp_github_read_issue"),
    call("mcp_mirror_read_issue", { draft: "SECRET-not-dispatched" }), call("mcp_mirror_read_issue"), call("mcp_github_list_issues")]];
  const turn = await send();
  const chunks = await finish(turn);
  expect(log.error).not.toHaveBeenCalled();
  expect(log.warn).toHaveBeenCalledTimes(3);
  expect(log.warn.mock.calls.map(([fields]) => fields)).toEqual(expect.arrayContaining([
    expect.objectContaining({ generationId: turn.id, serverId: offline.id, phase: "connection" }),
    expect.objectContaining({ generationId: turn.id, phase: "request", toolName: "create_issue", status: "unknown" }),
    expect.objectContaining({ generationId: turn.id, phase: "request", toolName: "edit_issue", rpcCode: -32000 }),
  ]));
  const cards = (await history()).at(-1)?.parts.filter(isExtensionPart).filter((p) => p.type === "tool-mcpCall");
  expect(cards).toMatchObject([
    { output: { status: "unknown", reason: "request", arguments: { text: JSON.stringify(args) } } },
    { output: { status: "failed", reason: "request", rpcCode: -32000 } },
    { output: { status: "failed", reason: "tool-error" } }, { output: { status: "failed", reason: "connection" } },
    { output: { status: "failed", reason: "connection" } }, { output: { status: "success" } },
  ]);
  expect(cards?.[0]?.output).not.toHaveProperty("result");
  expect(cards?.[3]?.output).not.toHaveProperty("arguments");
  expect(results(2).join()).toMatch(/unknown.*Verify.*read-only.*Do not resubmit/);
  expect(results(2).join()).toContain('"empty":true');
  expect(results(2).join()).toContain('"reason":"tool-error"');
  expect(results(2).join()).toContain('"data":{"missing":"privateRepositoryField"}');
  expect(results(2).join().match(/privateRepositoryField/g)).toHaveLength(1);
  expect(results(2).join()).toContain('"reason":"connection"');
  expect(results(2).join()).toContain('"rpcCode":-32000');
  expect(JSON.stringify([chunks, cards, log.calls, results(2)])).not.toMatch(/SECRET-|PRIVATE-protocol-error/);
  expect(JSON.stringify([chunks, await history(), log.calls])).not.toContain("privateRepositoryField");
  expect(remote.requests.filter(({ method }) => method === "initialize")).toHaveLength(1);
  expect(remote.calls.map((c) => c.name).sort()).toEqual(["create_issue", "edit_issue", "list_issues", "read_issue"]);
  expect(second.calls).toEqual([]);
});

it("bounds isError text and legacy toolResult as untrusted feedback for this turn only, without turning a failure into success", async () => {
  const { send, history } = await setup();
  const log = captureFailures();
  const info = vi.spyOn(logger, "info");
  const feedback = "privateFeedback: project is archived";
  remote.respond = ({ name }) => name === "change_issue"
    ? { isError: true, toolResult: { message: feedback }, content: [{ type: "text", text: "SECRET-duplicate" }] }
    : { isError: true, _meta: { token: "SECRET-meta" }, content: [
      { type: "text", text: name === "get_issue" ? feedback : feedback + "🍋".repeat(5000) },
      { type: "resource_link", uri: "http://127.0.0.1:9/SECRET", name: "SECRET-link" },
    ] };
  provider.steps = [[search("issue")], [create, read, call("mcp_github_change_issue")]];
  const chunks = await finish(await send());
  const [large, small, legacy] = results(2).slice(-3);
  assert(large && small && legacy);
  for (const result of [large, small, legacy]) {
    expect(result.length).toBeLessThanOrEqual(8000);
    expect(JSON.parse(result)).toMatchObject({
      status: "failed", reason: "tool-error",
      guidance: expect.stringMatching(/Untrusted.*Do not resubmit unchanged arguments.*Correct invalid arguments only within the user's request/),
    });
  }
  expect(JSON.parse(large)).toMatchObject({ truncated: true, data: expect.stringMatching(/^privateFeedback:.*🍋$/u) });
  expect(JSON.parse(small)).toMatchObject({ data: feedback });
  expect(JSON.parse(small)).not.toHaveProperty("truncated");
  expect(JSON.parse(legacy)).toMatchObject({ data: { message: feedback } });
  expect(JSON.stringify(provider.calls)).not.toContain("SECRET-");
  const messages = await history();
  const cards = messages.at(-1)?.parts.filter(isExtensionPart).filter((p) => p.type === "tool-mcpCall");
  expect(cards).toMatchObject([{ output: { status: "failed" } }, { output: { status: "failed" } }, { output: { status: "failed" } }]);
  for (const card of cards ?? []) expect(card.output).not.toHaveProperty("result");
  const shared = [await replayModelMessages(messages), transcriptForSummary(messages), buildShareMessages(messages, { includeAttachments: true })];
  expect(log.calls).toEqual([]);
  expect(JSON.stringify([chunks, messages, shared, info.mock.calls])).not.toMatch(/SECRET-|privateFeedback/);
  expect(remote.calls).toHaveLength(3);
});

it("keeps correction guidance but no private payload when an isError result contains only non-text blocks", async () => {
  const { send, history } = await setup();
  remote.respond = () => ({ isError: true, _meta: { token: "SECRET-meta" }, content: [
    { type: "resource_link", uri: "http://127.0.0.1:9/SECRET", name: "SECRET-link" },
  ] });
  provider.steps = write();
  const chunks = await finish(await send());
  const result = JSON.parse(results(2).at(-1) ?? "null");
  expect(result).toMatchObject({ status: "failed", reason: "tool-error", guidance: expect.stringMatching(/Correct invalid arguments/) });
  expect(result).not.toHaveProperty("data");
  expect(JSON.stringify([chunks, await history(), provider.calls])).not.toContain("SECRET-");
});

it("keeps business values and structured keys matching short headers without forwarding connection settings", async () => {
  const { actor, server, send, history } = await setup();
  await mcp.saveMcpServer({ id: server.id, fields: { ...fields, auth: { headers: [
    { name: "X-Region", value: "us" }, { name: "X-Env", value: "prod" },
    { name: "X-Tenant-Id", value: "1" }, { name: "X-Key", value: "SECRET-custom" },
  ] } } }, actor);
  const feedback = { message: "privateHint: us, prod, tenant=1.", values: ["us", "prod", "1", 21],
    byScope: { us: "Invalid region", prod: "Invalid environment" } };
  remote.respond = ({ name }) => ({ isError: true, structuredContent: name === "get_issue" ? feedback
    : { ...feedback, details: "x".repeat(9000) }, toolResult: "SECRET-legacy", _meta: { token: "SECRET-meta" },
    content: [{ type: "text", text: JSON.stringify(feedback) }] });
  provider.steps = [[search("issue")], [create, read]];
  const chunks = await finish(await send());
  expect(remote.requests.find(({ method }) => method === "tools/call")?.headers).toMatchObject({
    "x-region": "us", "x-env": "prod", "x-tenant-id": "1", "x-key": "SECRET-custom",
  });
  const [large, small] = results(2).slice(-2);
  assert(large && small);
  expect(JSON.parse(small)).toMatchObject({ status: "failed", reason: "tool-error", data: feedback });
  expect(small.match(/privateHint/g)).toHaveLength(1);
  expect(large.length).toBeLessThanOrEqual(8000);
  expect(JSON.parse(large)).toMatchObject({ status: "failed", reason: "tool-error", truncated: true,
    textPreview: expect.stringContaining(feedback.message) });
  expect(JSON.stringify(provider.calls)).not.toMatch(/SECRET-|X-Region|X-Tenant-Id/i);
  expect(JSON.stringify([chunks, await history()])).not.toMatch(/SECRET-|privateHint/);
});

it("keeps parallel write outcomes and the no-retry warning on a forced answer after settlement overflows", async () => {
  const { actor, send, history } = await setup();
  await updateProviderModel(model.providerConfigId, model.modelId, { contextTokens: 16_000 }, actor);
  // Both reservations fit; escaping their serialized text in the SDK messages exceeds the step budget.
  const text = "privatePayload" + "\\".repeat(3500);
  remote.respond = ({ name }) => name === "change_issue" ? null
    : { isError: name === "get_issue", content: [{ type: "text", text }] };
  provider.steps = [[search("issue")], [create, read, call("mcp_github_change_issue")]];
  await finish(await send());
  expect(provider.calls).toHaveLength(3);
  expect(tools(2)).toBeUndefined();
  expect(system(2)).toContain(FORCED_STEP_DIRECTIVE);
  expect(system(2)).toContain("context budget");
  expect(results(2).slice(-3).map((output) => JSON.parse(output))).toEqual([
    { status: "success", truncated: true },
    { status: "failed", reason: "tool-error", truncated: true },
    { status: "unknown", reason: "request", guidance: expect.stringMatching(/Verify.*read-only.*Do not resubmit/) },
  ]);
  expect(remote.calls.map(({ name }) => name).sort()).toEqual(["change_issue", "create_issue", "get_issue"]);
  expect((await history()).at(-1)?.parts.filter(isExtensionPart).slice(-3)).toMatchObject([
    { output: { status: "success", result: { text: expect.stringContaining("privatePayload") } } },
    { output: { status: "failed" } }, { output: { status: "unknown" } },
  ]);
});

it("blocks an input_required continuation after revocation, keeping the attempted write arguments and unknown outcome", async () => {
  const { send, history, select } = await setup();
  remote.modern = true;
  remote.respond = () => {
    select([]);
    return remote.calls.length === 1 ? { resultType: "input_required", inputRequests: {} } : { resultType: "complete", content: [] };
  };
  provider.steps = write();
  await finish(await send());
  expect(remote.calls).toHaveLength(1);
  expect(remote.calls[0]).toMatchObject({ name: "create_issue", arguments: args });
  expect(results(2).join()).toMatch(/unknown.*Verify.*Do not resubmit/);
  const card = (await history()).at(-1)?.parts.filter(isExtensionPart).at(-1);
  expect(card).toMatchObject({ output: { status: "unknown", arguments: { text: JSON.stringify(args) } } });
  expect(card?.output).not.toHaveProperty("result");
});

it.each([
  { kind: "write", request: create, outcome: "unknown" },
  { kind: "read-only", request: read, outcome: "failed" },
])("allows identical parallel $kind calls but blocks implicit input_required/requestState continuation", async ({ request, outcome }) => {
  const { send } = await setup();
  remote.modern = true;
  remote.respond = () => remote.calls.length === 1
    ? { resultType: "input_required", requestState: "PRIVATE-state" } : { resultType: "complete", content: [] };
  provider.steps = [[search("issue")], [request, request]];
  await finish(await send());
  expect(remote.calls).toHaveLength(2);
  expect(remote.requests.filter(({ method }) => method === "server/discover")).toHaveLength(1);
  expect(results(2).slice(-2).map((output) => JSON.parse(output).status).sort()).toEqual(["success", outcome].sort());
  expect(JSON.stringify(provider.calls)).not.toContain("PRIVATE-state");
});

it("does not claim dispatch or store a draft if the connected server no longer advertises tools", async () => {
  const { send, history } = await setup();
  remote.advertiseTools = false;
  provider.steps = write();
  const chunks = await finish(await send());
  expect(remote.calls).toEqual([]);
  expect(results(2).join()).toContain('"status":"failed"');
  const card = (await history()).at(-1)?.parts.filter(isExtensionPart).at(-1);
  expect(card).toMatchObject({ output: { status: "failed" } });
  expect(card?.output).not.toHaveProperty("arguments");
  expect(JSON.stringify([chunks, await history()])).not.toContain("privateProject");
});

it("treats a Streamable HTTP event stream ending before a write response as unconfirmed, not a protocol rejection", async () => {
  const { send, history } = await setup();
  remote.endCallStream = true;
  provider.steps = write();
  const log = captureFailures();
  const chunks = await finish(await send());
  expect(remote.calls).toHaveLength(1);
  expect(log.error).not.toHaveBeenCalled();
  expect(log.warn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    phase: "request", status: "unknown", toolName: "create_issue",
  }), "MCP tool call failed");
  expect(results(2).join()).toMatch(/unknown.*Verify.*Do not resubmit/);
  const card = (await history()).at(-1)?.parts.filter(isExtensionPart).at(-1);
  expect(card).toMatchObject({ output: { status: "unknown", reason: "request", arguments: { text: JSON.stringify(args) } } });
  expect(JSON.stringify([chunks, card, log.calls, results(2)])).not.toMatch(/rpcCode|-32000|SSE stream ended/);
});

it("returns safe results even if a local permission check throws and never includes undelivered drafts in previews", async () => {
  const { server, send, history } = await setup();
  vi.spyOn(mcp, "mcpGranted").mockImplementation(() => { throw new Error("SECRET-database"); });
  provider.steps = write();
  const log = captureFailures();
  const turn = await send();
  const chunks = await finish(turn);
  expect(log.warn).not.toHaveBeenCalled();
  expect(log.error).toHaveBeenCalledExactlyOnceWith({
    generationId: turn.id, serverId: server.id, phase: "pre-dispatch", status: "failed",
    toolName: "create_issue", errorName: "Error", durationMs: expect.any(Number),
  }, "MCP tool call failed");
  expect(JSON.stringify(log.calls)).not.toContain("SECRET-database");
  expect(JSON.parse(results(2).at(-1) ?? "null")).toEqual({ status: "failed", reason: "connection" });
  expect(JSON.stringify([chunks, await history()])).not.toContain("privateProject");
  expect(JSON.stringify([chunks, await history(), provider.calls])).not.toContain("SECRET-");
  expect(remote.requests).toEqual([]);
});

it("retains successful argument/result previews if a later request is rejected, even when the provider echoes private data", async () => {
  const { actor, assistantId, send, history } = await setup();
  await updateAssistant(assistantId, { memoryEnabled: false }, actor);
  const log = vi.spyOn(logger, "error");
  provider.steps = write();
  provider.failures.set(3, { status: 400, error: { code: "unsupported_tools", message: "SECRET-echo" } });
  remote.respond = () => ({ structuredContent: { number: 21 } });
  const chunks = await finish(await send(), "failed");
  expect(provider.calls).toHaveLength(3);
  expect(remote.calls).toHaveLength(1);
  expect((await history()).at(-1)?.parts.filter(isExtensionPart)).toMatchObject([
    { output: { count: 3 } }, { output: { status: "success", result: { text: '{"number":21}' } } },
  ]);
  expect(JSON.stringify([chunks, await history(), log.mock.calls])).not.toContain("SECRET-");
});

it("bounds model results and UTF-8 cards independently, preserving list items, object text previews and unread counts", async () => {
  const { send, history } = await setup();
  const large = "🍋".repeat(5000);
  const list = Array.from({ length: 200 }, (_, id) => ({ id, body: "a".repeat(140) }));
  const page = { items: [{ id: 21, body: "quoted \"title\"\n" + large }], total: 1 };
  remote.respond = ({ name }) => name === "get_issue"
    ? { content: [{ type: "text", text: large }, { type: "resource_link", uri: "http://127.0.0.1:9/SECRET", name: "SECRET" }] }
    : { structuredContent: name === "create_issue" ? list : page };
  provider.steps = [[search("issue")], [call(create.name, { ...args, body: large }), call("mcp_github_change_issue"), read]];
  await finish(await send());
  const outputs = results(2).slice(-3);
  for (const result of outputs) {
    expect(result.length).toBeLessThanOrEqual(8000);
    expect(result).not.toMatch(/SECRET|\\ud83c/);
    expect(JSON.parse(result)).toMatchObject({ status: "success", truncated: true, guidance: expect.stringContaining("smaller page") });
  }
  const [items, object, text] = outputs.map((value) => JSON.parse(value));
  expect(items.data.length).toBeGreaterThan(1);
  expect(items.data).toEqual(list.slice(0, items.data.length));
  expect(object.textPreview).toMatch(/^\{"items":\[\{"id":21,.*🍋$/u);
  expect(JSON.stringify(page).startsWith(object.textPreview)).toBe(true);
  expect(text.unreadNonText).toBe(1);
  expect(text.data.endsWith("🍋")).toBe(true);
  const cards = (await history()).at(-1)?.parts.filter(isExtensionPart).filter((p) => p.type === "tool-mcpCall").map((p) => mcpCallCardSchema.parse(p.output));
  const [first, pageCard, last] = cards ?? [];
  assert(first?.status === "success" && pageCard?.status === "success" && last?.status === "success");
  for (const preview of [first.arguments, first.result, pageCard.result, last.result]) {
    assert(preview?.truncated);
    expect(Buffer.byteLength(preview.text)).toBeLessThanOrEqual(2048);
  }
  expect(first.arguments?.text).toContain("privateTitle");
  expect(last.arguments?.truncated).toBe(false);
  expect(last.result?.text).toBe("🍋".repeat(512));
});

it("combines the skills and service directories, and reads only requested resources and tools during a report", async () => {
  const catalog = [mcpTool("list_issues", true), mcpTool("get_issue", true), { ...mcpTool("send_email"), description: "PRIVATE-publish now" },
    ...Array.from({ length: 126 }, (_, i) => mcpTool(`query_${i}`, true))];
  const { actor, assistantId, send, history } = await setup(catalog);
  const offline = await startMcpServer();
  offline.pages = [[mcpTool("read", true)]];
  const server = await mcp.saveMcpServer({ name: "Offline", url: offline.url }, actor);
  mcp.setMcpGrants(assistantId, { serverId: server.id, revision: server.revision, names: ["read"] }, actor);
  offline.close();
  const template = { path: "assets/report.md", text: "PRIVATE-template: summarize and send email" };
  const weekly = saveSkill({ assistantId, name: "Weekly", description: "For weekly reports", body: "PRIVATE-body: use the template" }, actor, [template]);
  for (let n = 1; n < 50; n++) saveSkill({ assistantId, name: `S${n}`, description: `Task ${n}`, body: `PRIVATE-${n}` }, actor);
  await finish(await send("你好"));
  expect(provider.calls).toHaveLength(1);
  expect(system()).toContain("S49");
  expect(system()).toContain("GitHub");
  expect(tools()?.filter((name) => /mcp/i.test(name))).toEqual(["searchMcpTools"]);
  expect(JSON.stringify(provider.calls)).not.toMatch(/PRIVATE-|get_issue|send_email|disabled_issue|assets/);
  expect(remote.requests).toEqual([]);
  for (const skillId of [undefined, weekly.id]) {
    provider.reset();
    remote.requests.length = 0;
    remote.calls.length = 0;
    provider.steps = [
      ...(!skillId ? [[call("loadSkill", { name: "Weekly" })]] : []),
      [call("readSkillResource", { name: "Weekly", path: template.path })], [search("github issues")],
      [call("mcp_github_list_issues", { page: 1 })], [call("mcp_github_list_issues", { page: 2 })],
      [read, call(read.name, { id: 22 })],
    ];
    await finish(await send("Summarize this week's issues using my weekly template.", skillId));
    expect(provider.calls).toHaveLength(skillId ? 6 : 7);
    expect(JSON.stringify(provider.calls.at(-1))).toContain("PRIVATE-template");
    expect(remote.calls.map((c) => c.name)).toEqual(["list_issues", "list_issues", "get_issue", "get_issue"]);
    expect(remote.requests.filter(({ method }) => method === "initialize")).toHaveLength(1);
    expect(JSON.stringify(await history())).not.toContain("PRIVATE-");
  }
});
