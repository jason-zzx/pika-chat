// Creates the admin + fake provider + assistant through the API, then bulk
// inserts topics of increasing size straight into SQLite.
import { DatabaseSync } from "node:sqlite";
import { writeFileSync } from "node:fs";
import { assistantMarkdown, reasoningText, userText } from "./content.mjs";

const BASE = "http://localhost:3101";
const DB = `${process.env.HOME}/.cache/pika-perf/data/pika.db`;
const SIZES = (process.env.SIZES ?? "10,25,50,100,200,400,800").split(",").map(Number);

let cookie = "";
async function api(path, body) {
  const res = await fetch(BASE + path, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE, cookie },
    body: JSON.stringify(body),
  });
  const set = res.headers.getSetCookie();
  if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
  const text = await res.text();
  if (!res.ok) throw new Error(`${path} ${res.status} ${text}`);
  return JSON.parse(text);
}

await api("/api/auth/sign-in/email", { email: "perf@example.com", password: "perf-password-1" });
const get = async (path) => (await fetch(BASE + path, { headers: { cookie } })).json();
const providers = await get("/api/providers");
const provider = providers.own.find((p) => p.name === "Fake");
const tree = await get("/api/assistants");
const assistant = tree.assistants.find((a) => a.name === "Perf");

const db = new DatabaseSync(DB);
db.exec("PRAGMA busy_timeout = 5000");
db.function("casefold", { deterministic: true }, (t) => (t === null ? null : t.toLowerCase()));
db.function("search_index_text", { deterministic: true }, (parts) =>
  JSON.parse(parts).filter((p) => p.type === "text").map((p) => p.text).join(" "));
const insTopic = db.prepare("insert into topics (id, assistant_id, title, created_at, updated_at) values (?, ?, ?, ?, ?)");
const insMsg = db.prepare(`insert into chat_messages
  (id, topic_id, role, parts, outcome, provider_config_id, model_id, reasoning_ms, usage, finish_reason, group_id, is_selected, created_at, group_created_at)
  values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`);

const topics = {};
let t0 = Date.now() - 1000 * 3600 * 24 * 30;
let seed = 1;
for (const turns of SIZES) {
  const topicId = `tpc_perf${String(turns).padStart(4, "0")}`;
  db.exec("begin");
  insTopic.run(topicId, assistant.id, `Perf ${turns} turns`, t0, t0 + turns);
  for (let i = 0; i < turns; i += 1) {
    seed += 1;
    const uid = crypto.randomUUID();
    t0 += 1000;
    insMsg.run(uid, topicId, "user", JSON.stringify([{ type: "text", text: userText(seed) }]), null, null, null, null, null, null, uid, t0, t0);
    const aid = crypto.randomUUID();
    t0 += 1000;
    const withReasoning = seed % 5 < 2;
    const parts = [
      { type: "step-start" },
      ...(withReasoning ? [{ type: "reasoning", text: reasoningText(seed), durationMs: 4200 }] : []),
      { type: "text", text: assistantMarkdown(seed) },
    ];
    insMsg.run(aid, topicId, "assistant", JSON.stringify(parts), "completed", provider.id, "fake-model", withReasoning ? 4200 : null,
      JSON.stringify({ inputTokens: 1200, outputTokens: 640, totalTokens: 1840 }), "stop", aid, t0, t0);
  }
  db.exec("commit");
  topics[turns] = topicId;
}
writeFileSync(new URL("./seeded.json", import.meta.url), JSON.stringify({ assistantId: assistant.id, providerId: provider.id, topics, cookie }, null, 2));
console.log({ assistantId: assistant.id, topics });
