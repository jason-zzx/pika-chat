// Minimal OpenAI-compatible endpoint: streams a long markdown answer in small
// chunks at a fixed cadence so the client sees a realistic token stream.
import http from "node:http";
import { assistantMarkdown } from "./content.mjs";

const PORT = 3199;
const CHUNK_MS = Number(process.env.CHUNK_MS ?? 25);
const CHUNK_CHARS = Number(process.env.CHUNK_CHARS ?? 6);

http
  .createServer(async (req, res) => {
    if (req.url.endsWith("/models")) {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ data: [{ id: "fake-model", object: "model" }] }));
      return;
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    const json = JSON.parse(body || "{}");
    const answer = json.stream
      ? assistantMarkdown(Number(process.env.ANSWER_SEED ?? 7), 2)
      : "Perf topic";
    const base = { id: "chatcmpl-x", object: "chat.completion.chunk", created: 1, model: "fake-model" };
    if (!json.stream) {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ...base, object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: answer }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }));
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
    send({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "" } }] });
    for (let i = 0; i < answer.length; i += CHUNK_CHARS) {
      if (res.destroyed) return;
      send({ ...base, choices: [{ index: 0, delta: { content: answer.slice(i, i + CHUNK_CHARS) } }] });
      await new Promise((r) => setTimeout(r, CHUNK_MS));
    }
    send({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 500, total_tokens: 600 } });
    res.write("data: [DONE]\n\n");
    res.end();
  })
  .listen(PORT, () => console.log(`fake llm on ${PORT}`));
