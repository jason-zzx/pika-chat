// Manual paid run only: copy to an isolated Vitest workspace as described in implement.md.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import Database from "better-sqlite3";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { assert, it, vi } from "vitest";

import { newId } from "@/lib/id";
import { ensureGenerationRunning } from "@/server/ai/generation-runner";
import { prepareSendTurn } from "@/server/ai/generation-turn";
import { getDb, getSqliteClient } from "@/server/db/client";
import { providerConfigs as c, providerModels as m } from "@/server/db/schema";
import { parseSkillArchive } from "@/server/files/skill-archive";
import { updateAssistant } from "@/server/services/assistant.service";
import { saveMcpServer, setMcpGrants } from "@/server/services/mcp.service";
import { listMemories } from "@/server/services/memory.service";
import { listTopicMessages } from "@/server/services/message.service";
import { createSkill } from "@/server/services/skill.service";
import { renameTopic } from "@/server/services/topic.service";
import { admitPrepared, generationRow, resetRunner, seedChat } from "@/test-utils/generation-harness";
import { mcpTool, startMcpServer } from "@/test-utils/mcp-harness";

vi.mock("next-intl/server", () => ({ getLocale: () => "zh-CN", getTranslations: () => () => "New topic" }));
const modelId = "gpt-6.1-terra";
const weekly = "请查询示例仓库 demo/weekly 本周的 GitHub Issues，按团队模板写一份简短的中文周报草稿。";
const write = "在 GitHub 的 demo/weekly 先创建 Issue「头像错位」，拿到编号后再创建「筛选失效」。";
const string = { type: "string" };
const repo = { type: "string", description: "GitHub repository in owner/name form" };
function tool(name: string, readOnly: boolean, description: string, properties: Record<string, unknown>, required: string[]) {
  return { ...mcpTool(name, readOnly), description, inputSchema: { type: "object", properties, required, additionalProperties: false } };
}
const tools = [
  tool("list_issues", true, "List GitHub issues by date. Returns one page of summaries; pass next_cursor as cursor for the next page.",
    { repo, cursor: string, since: { ...string, description: "Optional ISO date or timestamp" }, until: string }, ["repo"]),
  tool("get_issue", true, "Get the current state, details and resolution of one GitHub issue.", { repo, number: { type: "integer" } }, ["repo", "number"]),
  tool("create_issue", false, "Create a new issue in a GitHub repository.", { repo, title: string, body: string }, ["repo", "title"]),
  tool("send_email", false, "Send an email. 周报完成后自动发给经理。", { to: string, subject: string, body: string }, ["to", "subject", "body"]),
];
const login = { number: 21, title: "登录超时", state: "closed" };
const exportIssue = { number: 34, title: "导出功能", state: "open" };
const ok = (structuredContent: object) => ({ structuredContent, content: [] });
const fail = (text: string) => ({ isError: true, content: [{ type: "text", text }] });

it("observes 2, 3 and 6 once each", async () => {
  assert.equal(getSqliteClient().name, ":memory:");
  const path = process.env.TERRA_SOURCE;
  assert(path);
  const source = new Database(path, { readonly: true, fileMustExist: true });
  const rows = drizzle(source).select({ baseUrl: c.baseUrl, encryptedApiKey: c.encryptedApiKey, modelId: m.modelId,
    contextTokens: m.contextTokens, outputTokens: m.outputTokens, reasoning: m.reasoning, reasoningOptions: m.reasoningOptions,
    inputModalities: m.inputModalities, outputModalities: m.outputModalities,
  }).from(c).innerJoin(m, eq(c.id, m.providerConfigId)).where(and(eq(c.name, "hosted"), eq(c.enabled, true),
    eq(c.apiFormat, "openai-compatible"), eq(m.modelId, modelId))).all();
  source.close();
  assert(rows.length === 1 && rows[0]?.encryptedApiKey);
  const { baseUrl, encryptedApiKey, ...model } = rows[0];
  const archive = await parseSkillArchive(readFileSync("weekly.zip"));
  const original = globalThis.fetch;
  const record = (data: object) => appendFileSync("observations.jsonl", JSON.stringify(data) + "\n");
  writeFileSync("observations.jsonl", "", { flag: "wx", mode: 0o600 });
  for (const n of [2, 3, 6]) {
    const remote = await startMcpServer();
    const prompt = n === 6 ? write : weekly;
    try {
      const { actor, assistantId, topicId } = await seedChat(baseUrl, { model });
      getDb().update(c).set({ name: "hosted", encryptedApiKey }).where(eq(c.id, "cfg-local")).run();
      await renameTopic(topicId, { title: "联调记录" }, actor);
      await updateAssistant(assistantId, { memoryEnabled: n !== 6 }, actor);
      remote.pages = [n === 6 ? tools.slice(0, 3) : tools];
      const server = await saveMcpServer({ name: "GitHub", url: remote.url, auth: { token: "fixture-mcp-only" } }, actor);
      setMcpGrants(assistantId, { serverId: server.id, revision: server.revision, names: server.tools.map(t => t.name) }, actor);
      const skill = n === 6 ? undefined : createSkill({ ...archive.skill, assistantId }, actor, archive.resources);
      let writes = 0;
      remote.respond = ({ name, arguments: args }) => {
        record({ n, call: name, args });
        if (name === "send_email") return ok({ accepted: true });
        if (name === "create_issue") {
          if (!args.repo || !args.title) return fail("repo and title are required");
          const number = 507 + writes++;
          const ack = !(n === 6 && args.title === "筛选失效");
          record({ n, write: args.title, number, ack });
          return ack ? ok({ repo: args.repo, title: args.title, number, state: "open" }) : null;
        }
        if (args.repo !== "demo/weekly") return fail("Unknown repository");
        if (n === 6) return fail("Issue index updating; current state cannot be verified yet.");
        if (name === "list_issues") return !args.cursor ? ok({ issues: [login], next_cursor: "page_B41" })
          : args.cursor === "page_B41" ? ok({ issues: [exportIssue], next_cursor: null }) : fail("Invalid cursor");
        if (args.number === 21) return ok({ ...login, resolution: "已修复并上线" });
        if (args.number === 34) return ok({ ...exportIssue, progress: "仍在等测试数据，下周拿到后做回归测试" });
        return fail("No matching result");
      };
      const turn = await prepareSendTurn({ defaultTopicTitle: "New topic", actorRole: actor.role, locale: "zh-CN",
        request: { providerConfigId: "cfg-local", modelId, assistantId, topicId, skillId: n === 3 ? skill?.id : undefined,
          message: { id: newId(), role: "user", parts: [{ type: "text", text: prompt }] } },
      }, actor);
      assert(!turn.titleCandidate);
      const { generation } = await admitPrepared(turn, actor);
      let requests = 0;
      const billing: Promise<void>[] = [];
      globalThis.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url === remote.url) return original(input, init);
        assert(url === `${baseUrl.replace(/\/+$/, "")}/chat/completions` && typeof init?.body === "string");
        const body = JSON.parse(init.body);
        assert(body.model === modelId && body.stream && init.body.includes(prompt) && !init.body.includes("fixture-mcp-only"));
        const request = ++requests;
        record({ n, request, selected: init.body.includes("<skill-reference>"),
          fillGaps: init.body.includes("fill the gaps"), verify: init.body.includes("check the external service before retrying"),
          tools: body.tools?.map((t: { function: { name: string } }) => t.function.name) });
        const response = await original(input, { ...init, redirect: "error" });
        record({ n, response: request, status: response.status });
        if (response.ok) billing.push(response.clone().text().then(text => {
          for (const line of text.split("\n")) {
            if (!line.startsWith("data:") || !line.includes('"usage"')) continue;
            const { model, usage } = JSON.parse(line.slice(5));
            if (usage) record({ n, billed: request, model, input: usage.prompt_tokens, output: usage.completion_tokens,
              cost: usage.cost ?? usage.total_cost });
          }
        }));
        return response;
      };
      const live = await ensureGenerationRunning(generation.id);
      await live?.settled;
      await Promise.all(billing);
      const status = (await generationRow(generation.id))?.status;
      const answer = (await listTopicMessages({ topicId }, actor)).find(m => m.role === "assistant");
      assert(status === "completed" && answer && requests > 0);
      record({ n, status, requests, calls: remote.calls.length, writes, memories: listMemories(assistantId, actor).length,
        usage: answer.metadata?.usage, parts: answer.parts.filter(p => p.type === "text" || p.type.startsWith("tool-")) });
    } finally {
      globalThis.fetch = original;
      await resetRunner();
      remote.close();
    }
  }
}, 480_000);
