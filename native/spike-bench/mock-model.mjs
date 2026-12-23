// OpenAI-compatible fake model with fixed output at a fixed rate, plus a sink for benchmark reports.
// Usage: node mock-model.mjs [port] [reportFile]
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { streamAnswer } from "./fixture.mjs";

const port = Number(process.argv[2] ?? 3191);
const reportFile = process.argv[3] ?? "reports.jsonl";
const CHUNK_MS = 20;
const LONG_MS = Number(process.env.LONG_MS ?? 12 * 60_000);

const readBody = async (req) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
};

createServer(async (req, res) => {
  res.setHeader("access-control-allow-origin", "*");
  if (req.url === "/report") {
    const body = await readBody(req);
    appendFileSync(reportFile, `${body}\n`);
    console.log("report", body.slice(0, 200));
    res.end();
    return;
  }
  if (req.url?.endsWith("/models")) {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ object: "list", data: ["mock-ok", "mock-error", "mock-long"].map((id) => ({ id, object: "model" })) }));
    return;
  }
  const input = JSON.parse(await readBody(req));
  console.log(new Date().toISOString(), input.model, input.stream ? "stream" : "single");
  if (!input.stream) {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({
      id: "mock", object: "chat.completion", created: 0, model: input.model,
      choices: [{ index: 0, message: { role: "assistant", content: "Mock title" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
    }));
    return;
  }
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const send = (delta, finish_reason = null) =>
    res.write(`data: ${JSON.stringify({ id: "mock", object: "chat.completion.chunk", created: 0, model: input.model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
  send({ role: "assistant", content: "" });
  if (input.model === "mock-long") {
    const end = Date.now() + LONG_MS;
    for (let i = 1; Date.now() < end && !res.destroyed; i += 1) {
      send({ content: `Line ${i}. ` });
      await sleep(1_000);
    }
  } else {
    const chunks = streamAnswer.match(/[\s\S]{1,12}/g);
    const stopAt = input.model === "mock-error" ? Math.floor(chunks.length / 4) : chunks.length;
    for (const chunk of chunks.slice(0, stopAt)) {
      if (res.destroyed) return;
      send({ content: chunk });
      await sleep(CHUNK_MS);
    }
    if (input.model === "mock-error") {
      res.write(`data: ${JSON.stringify({ error: { message: "mock failure", type: "server_error" } })}\n\n`);
      res.end();
      return;
    }
  }
  send({}, "stop");
  res.end("data: [DONE]\n\n");
}).listen(port, "0.0.0.0", () => console.log(`mock model on ${port}`));
