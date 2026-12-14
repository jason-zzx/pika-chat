// Adds a quote part to the newest user message of the 100-turn topic, quoting
// an assistant message that sits outside the initial tail window.
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync(`${process.env.HOME}/.cache/pika-perf/data/pika.db`);
db.exec("PRAGMA busy_timeout = 5000");
db.function("casefold", { deterministic: true }, (t) => (t === null ? null : t.toLowerCase()));
db.function("search_index_text", { deterministic: true }, (parts) =>
  JSON.parse(parts).filter((p) => p.type === "text").map((p) => p.text).join(" "));
const topic = "tpc_perf0100";
const rows = db.prepare("select id, role, parts, created_at from chat_messages where topic_id = ? order by created_at asc").all(topic);
const target = rows[30]; // an assistant message deep in the hidden range (index 31 of 200)
const targetIdx = rows.findIndex((r) => r.id === target.id);
const asst = rows.find((r, i) => i >= 29 && r.role === "assistant");
const parts = JSON.parse(asst.parts);
const text = parts.find((p) => p.type === "text").text;
const line = text.split("\n").find((l) => /^[A-Za-z一-鿿][A-Za-z一-鿿 ,.，。]{40,}/.test(l));
const quoteText = line.slice(0, 30);
const lastUser = [...rows].reverse().find((r) => r.role === "user");
const lp = JSON.parse(lastUser.parts).filter((p) => p.type !== "data-quote");
lp.unshift({ type: "data-quote", data: { messageKey: asst.id, text: quoteText, offset: 0 } });
db.prepare("update chat_messages set parts = ? where id = ?").run(JSON.stringify(lp), lastUser.id);
console.log(JSON.stringify({ topic, quoteTarget: asst.id, quoteText, index: rows.findIndex((r) => r.id === asst.id), lastUser: lastUser.id, firstIds: rows.slice(0, 12).map((r) => r.id) }));
