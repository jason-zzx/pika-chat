import { eq } from "drizzle-orm";
import { afterEach, expect, it } from "vitest";

import { ftsPhrase } from "@/lib/schemas/search";
import { getDb, getSqliteClient } from "@/server/db/client";
import { chatMessages, topics } from "@/server/db/schema";
import { resetState, seedChat } from "@/test-utils/generation-harness";
import { createAssistant } from "./assistant.service";
import { readHistory, searchHistory, visibleMemorySources } from "./history-search.service";
import { searchForActor } from "./search.service";
import { createTopicForChat } from "./topic.service";

const db = getDb();
afterEach(resetState);

function insert(topicId: string, id: string, text: string, options: Partial<typeof chatMessages.$inferInsert> = {}) {
  db.insert(chatMessages).values({ id, groupId: id, topicId, role: "user", parts: [
    { type: "text", text }, { type: "reasoning", text: "NOT_VISIBLE" },
    { type: "data-quote", data: { text: "NOT_VISIBLE" } },
    { type: "tool-searchWeb", output: { text: "NOT_VISIBLE" } },
    { type: "file", filename: "NOT_VISIBLE" },
  ], ...options }).run();
}

it("scopes before limits, verifies FTS matches and respects frozen order, version changes and deletion", async () => {
  const { actor, otherActor, topicId, assistantId } = await seedChat("http://localhost");
  const second = await createAssistant({ name: "Second", icon: "🍎" }, actor);
  const foreign = await createAssistant({ name: "Owner", icon: "🍎" }, otherActor);
  const other = await createTopicForChat({ assistantId }, actor, "SQLite plan");
  db.update(topics).set({ title: "future secret" }).where(eq(topics.id, topicId)).run();
  insert(topicId, "earlier", "上传约束");
  insert(topicId, "first", "context");
  insert(topicId, "original", "上传原始回答", { role: "assistant" });
  insert(topicId, "later", "上传后文");
  insert(other.id, "other", "上传 SQLite", { role: "assistant" });
  insert(other.id, "alt", "上传 hidden", { isSelected: false, groupId: "other" });
  for (const [owner, id] of [[actor, second.id], [otherActor, foreign.id], [actor, assistantId]] as const) {
    const topic = await createTopicForChat({ assistantId: id }, owner, "上传");
    if (id === assistantId) db.update(topics).set({ temporary: true }).where(eq(topics.id, topic.id)).run();
    for (let i = 0; i < 25; i++) insert(topic.id, `${id}-${i}`, "上传 hidden");
  }
  const scope = { topicId, assistantId, historyMessageIds: ["first", "earlier"] };
  const found = searchHistory(scope, actor, { query: "上传" });
  expect(found.map((hit) => hit.messageId).sort()).toEqual(["earlier", "other"]);
  expect(JSON.stringify(found)).not.toContain("future secret");
  expect(searchHistory(scope, actor, { query: "future secret" })).toEqual([]);
  expect(searchHistory({ ...scope, includeCurrentTitle: true }, actor, { query: "future secret" }))
    .toMatchObject([{ title: "future secret" }]);
  expect(searchHistory(scope, actor, { query: "NOT_VISIBLE" })).toEqual([]);
  expect(searchHistory(scope, actor, { query: "plan" })[0]?.messageId).toBe("other");
  expect(searchHistory(scope, otherActor, {})).toEqual([]);
  expect(readHistory(scope, actor, "earlier", "上传").map((row) => row.messageId)).toEqual(["first", "earlier"]);
  expect(readHistory(scope, actor, "original", "")).toEqual([]);
  expect(readHistory(scope, actor, "other", "上传")).toHaveLength(1);
  db.update(chatMessages).set({ isSelected: false }).where(eq(chatMessages.id, "other")).run();
  db.update(chatMessages).set({ isSelected: true }).where(eq(chatMessages.id, "alt")).run();
  db.delete(chatMessages).where(eq(chatMessages.id, "earlier")).run();
  expect(visibleMemorySources(assistantId, actor, ["earlier", "other"])).toEqual([]);
  expect(readHistory(scope, actor, "earlier", "")).toEqual([]);
  expect(readHistory(scope, actor, "other", "")).toEqual([]);
  const plan = getSqliteClient().prepare(`EXPLAIN QUERY PLAN SELECT id FROM chat_messages WHERE rowid IN
    (SELECT rowid FROM message_search WHERE message_search MATCH ?)` ).all(ftsPhrase("上传"));
  expect(JSON.stringify(plan)).toContain("message_search VIRTUAL TABLE INDEX");
});

it("matches the same keywords within one title or one message in sidebar and history search", async () => {
  const { actor, topicId, assistantId } = await seedChat("http://localhost");
  const scope = { topicId, assistantId, historyMessageIds: [] };
  const notes = await createTopicForChat({ assistantId }, actor, "雾桥项目");
  const titled = await createTopicForChat({ assistantId }, actor, "复验码见雾桥项目 plan-b");
  insert(titled.id, "title", "title anchor");
  insert(notes.id, "one", "雾桥项目");
  insert(notes.id, "two", "复验码");
  insert(notes.id, "literal", "雾桥项目 复验码 C 申请完成");
  insert(notes.id, "joined", "雾桥项目复验码 C++ 申请 -> 完成");
  insert(notes.id, "suffix", "雾桥项目 C ABC++");
  insert(notes.id, "spaced", "雾桥项目的复验码 🛠️Plan B");
  const late = "复验码见雾桥项目";
  insert(notes.id, "reverse", "plan-b 雾桥项目" + "甲".repeat(4200) + late);

  const check = async (query: string, ids: string[], title = false) => {
    const site = await searchForActor(actor, query);
    expect(site.topics.map((row) => row.id)).toEqual(title ? [titled.id] : []);
    expect(site.messages.map((row) => row.messageId).sort()).toEqual(ids.toSorted());
    const history = searchHistory(scope, actor, { query });
    expect(history.map((row) => row.messageId).sort()).toEqual((title ? [...ids, "title"] : ids).toSorted());
    return { site, history };
  };
  const query = "雾桥项目　 复验码 雾桥项目";
  const { site, history } = await check(query, ["literal", "joined", "spaced", "reverse"], true);
  expect(site.messages.find((hit) => hit.messageId === "reverse")?.snippet).toContain(late);
  expect(history.find((hit) => hit.messageId === "reverse")?.text).toContain(late);
  expect(readHistory(scope, actor, "reverse", query).find((hit) => hit.messageId === "reverse")?.text).toContain(late);
  await check("雾桥项目 C++", ["joined"]);
  await check("申请 -> 完成", ["joined"]);
  await check("plan b", ["spaced", "reverse"], true);
  await check('"plan b"', ["spaced"]);
  await check('""', []);
});

it("finds recent topics and uses inclusive local dates over the 23-hour DST day", async () => {
  const { actor, topicId, assistantId } = await seedChat("http://localhost");
  const scope = { topicId, assistantId, historyMessageIds: ["before", "start", "end", "after"], timeZone: "America/New_York" };
  for (const [id, at] of [["before", "2026-03-08T04:59:59Z"], ["start", "2026-03-08T05:00:00Z"],
    ["end", "2026-03-09T03:59:59Z"], ["after", "2026-03-09T04:00:00Z"]] as const) {
    insert(topicId, id, "DST event", { createdAt: new Date(at) });
  }
  const days = { from: "2026-03-08", to: "2026-03-08" };
  expect(searchHistory(scope, actor, days).map((hit) => hit.messageId)).toEqual(["end"]);
  expect(searchHistory(scope, actor, { ...days, query: "event DST" }).map((hit) => hit.messageId)).toEqual(["end", "start"]);
  expect(searchHistory(scope, actor, {}).map((hit) => hit.messageId)).toEqual(["after"]);
});
