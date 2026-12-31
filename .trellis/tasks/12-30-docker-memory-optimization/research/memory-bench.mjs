// Memory of the production image over one fixed workload: median and range of several fresh containers that run side by side.
//   node memory-bench.mjs <image> <office files> [memory limit, e.g. 512m, or -] [NODE_OPTIONS, or - for the image's own] [runs]     from the repository root
// <office files> is the output directory of gen-files.cjs from the task 12-30-office-extraction-streaming.
// The model is a mock in this process. Adding the model fetches the real catalog from models.dev.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";

const [image, officeDir, limit = "-", nodeOptions = "-", runs = "3"] = process.argv.slice(2);
const sharp = createRequire(`${process.cwd()}/package.json`)("sharp");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const podman = (...args) => execFileSync("podman", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

let largestRequest = 0;
let effectiveOptions;
const model = createServer(async (request, response) => {
  let size = 0;
  let stream = false;
  for await (const chunk of request) {
    size += chunk.length;
    stream ||= chunk.includes('"stream":true');
  }
  largestRequest = Math.max(largestRequest, size);
  const base = { id: "c", created: 1, model: "gpt-4o" };
  const usage = { prompt_tokens: 100, completion_tokens: 500, total_tokens: 600 };
  if (!stream) {
    response.setHeader("content-type", "application/json");
    return response.end(JSON.stringify({ ...base, object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: "Title" }, finish_reason: "stop" }], usage }));
  }
  response.writeHead(200, { "content-type": "text/event-stream" });
  const send = (delta, finish_reason = null) => response.write(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", choices: [{ index: 0, delta, finish_reason }], ...(finish_reason ? { usage } : {}) })}\n\n`);
  for (let i = 0; i < 150; i++) {
    send({ role: "assistant", content: `word ${i} and more ` });
    await sleep(2);
  }
  send({}, "stop");
  response.end("data: [DONE]\n\n");
}).listen(0, "127.0.0.1");
await new Promise((done) => model.once("listening", done));

const noise = (width) => sharp(randomBytes(width * width * 3), { raw: { width, height: width, channels: 3 } }).png().toBuffer();
/** One page of text; `padding` random bytes make up an image that the page never draws. */
function pdf(padding) {
  const text = "BT /F1 12 Tf 72 720 Td (Benchmark page) Tj ET";
  const objects = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${text.length}>>stream\n${text}\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"].map(Buffer.from);
  if (padding) objects.push(Buffer.concat([Buffer.from(`<</Length ${padding}>>stream\n`), randomBytes(padding), Buffer.from("\nendstream")]));
  const parts = [Buffer.from("%PDF-1.4\n")];
  const offsets = [];
  let at = parts[0].length;
  objects.forEach((object, i) => {
    offsets.push(at);
    const part = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), object, Buffer.from("\nendobj\n")]);
    parts.push(part);
    at += part.length;
  });
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${at}\n%%EOF`));
  return Buffer.concat(parts);
}
const O = "application/vnd.openxmlformats-officedocument.";
const office = [["doc-95.docx", `${O}wordprocessingml.document`], ["numbers-90.xlsx", `${O}spreadsheetml.sheet`], ["strings-90.xlsx", `${O}spreadsheetml.sheet`], ["deck-25.pptx", `${O}presentationml.presentation`], ["book-5.epub", "application/epub+zip"]]
  .map(([name, type]) => ({ name, type, data: readFileSync(join(officeDir, name)) }));
const small = [{ name: "a.png", type: "image/png", data: await noise(512) }, { name: "a.txt", type: "text/plain", data: Buffer.from("text ".repeat(2000)) }, { name: "a.pdf", type: "application/pdf", data: pdf(0) }];
const largePdf = { name: "large.pdf", type: "application/pdf", data: pdf(19 * 1024 * 1024) };
const largeImage = { name: "large.png", type: "image/png", data: await noise(1310) };

async function run(port) {
  const base = `http://127.0.0.1:${port}`;
  const env = { PORT: port, HOSTNAME: "127.0.0.1", APP_URL: base, ...(nodeOptions === "-" ? {} : { NODE_OPTIONS: nodeOptions }), BETTER_AUTH_SECRET: "bench-only-better-auth-secret-min-32-chars", CREDENTIAL_ENCRYPTION_SECRET: "bench-only-credential-secret-min-32-chars" };
  const id = podman("run", "-d", "--network=host", ...(limit === "-" ? [] : [`--memory=${limit}`, `--memory-swap=${limit}`]), ...Object.entries(env).flatMap(([key, value]) => ["-e", `${key}=${value}`]), image);
  const headers = { origin: base };
  const stages = {};
  /** Memory at the end of a stage and its highest value during it. */
  function record(stage) {
    const status = podman("exec", id, "sh", "-c", "cat /proc/1/status; echo 5 > /proc/1/clear_refs");
    const mb = (key) => Number(status.match(new RegExp(`${key}:\\s+(\\d+)`))[1]) / 1024;
    stages[stage] = { rss: mb("VmRSS"), peak: mb("VmHWM") };
  }
  async function call(path, body, method = body ? "POST" : "GET") {
    const isForm = body instanceof FormData;
    const response = await fetch(base + path, { method, headers: { ...headers, ...(body && !isForm ? { "content-type": "application/json" } : {}) }, body: isForm || !body ? body : JSON.stringify(body) });
    const text = await response.text();
    if (!response.ok) throw new Error(`${path}: ${response.status} ${text.slice(0, 200)}`);
    if (path === "/api/setup") headers.cookie = response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
    return text;
  }
  async function upload({ name, type, data }) {
    const form = new FormData();
    form.set("file", new File([data], name, { type }));
    const file = JSON.parse(await call("/api/files", form));
    if (["failed", "empty"].includes(file.extraction?.status)) throw new Error(`${name}: ${file.extraction.status}`);
    return { type: "file", url: file.url, mediaType: file.mediaType, filename: name };
  }
  try {
    const started = Date.now();
    while (!(await fetch(`${base}/api/health`).then((response) => response.ok, () => false))) {
      if (Date.now() - started > 30_000) throw new Error("no healthy server after 30 s");
      await sleep(50);
    }
    const bootMs = Date.now() - started;
    effectiveOptions = podman("exec", id, "sh", "-c", "tr '\\0' '\\n' < /proc/1/environ | sed -n s/^NODE_OPTIONS=//p");
    await sleep(1000);
    record("boot");

    await call("/setup");
    await call("/api/setup", { username: "bench", email: "bench@example.com", password: "bench-password-1" });
    for (const path of ["/", "/settings/general", "/settings/providers", "/settings/models", "/settings/extensions", "/settings/files", "/api/models", "/api/providers"]) await call(path);
    const assistantId = JSON.parse(await call("/api/assistants")).assistants[0].id;
    record("pages");

    const provider = JSON.parse(await call("/api/providers", { name: "Mock", baseUrl: `http://127.0.0.1:${model.address().port}/v1`, apiKey: "k" }));
    const source = JSON.parse(await call(`/api/providers/${provider.id}/models`, { modelId: "gpt-4o" })).metadataSource;
    if (source !== "catalog") throw new Error(`model metadata from ${source}, not from the catalog`);
    record("catalog");

    /** Sends a message and reads the answer to its end. */
    async function chat(topicId, text, files = []) {
      const events = await call("/api/chat", { assistantId, topicId, providerConfigId: provider.id, modelId: "gpt-4o", message: { id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text }, ...files] } });
      if (!events.includes("word 149")) throw new Error(`incomplete answer: ${events.slice(-300)}`);
      return events.match(/"topicId":"([^"]+)"/)[1];
    }
    for (let i = 0; i < 5; i++) {
      let topicId;
      for (let turn = 0; turn < 3; turn++) topicId = await chat(topicId, `Question ${turn} of conversation ${i}`);
    }
    record("chat");

    const parts = [];
    for (const file of small) parts.push(await upload(file));
    await call(`${parts[0].url}?thumb=1`);
    await chat(undefined, "Read these", parts);
    record("attachments");

    for (const file of [...office, largePdf]) await upload(file);
    record("large files");
    const pictures = [];
    for (let i = 0; i < 5; i++) pictures.push(await upload(largeImage));
    await chat(undefined, "Look at these", pictures);
    record("5 images");
    await Promise.all(Array.from({ length: 5 }, () => upload(office[1])));
    record("5 uploads");
    await sleep(20_000);
    record("idle 20 s");
    return { stages, bootMs };
  } catch (error) {
    const state = podman("inspect", id, "--format", "{{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}}");
    return { stages, error: `${error.message}${error.cause ? ` (${error.cause.code})` : ""} | ${state} | ${podman("logs", "--tail", "3", id).slice(-300)}` };
  } finally {
    podman("rm", "-f", "-t", "1", id);
  }
}

const results = await Promise.all(Array.from({ length: Number(runs) }, (_, i) => run(13300 + (process.pid % 1000) + i)));
model.close();
const summary = (values) => {
  const sorted = values.sort((a, b) => a - b).map(Math.round);
  return `${sorted[sorted.length >> 1]} (${sorted[0]}-${sorted.at(-1)})`;
};
console.log(`${image} | memory ${limit} | NODE_OPTIONS in effect "${effectiveOptions}" | ${runs} runs, median (range) in MB | largest model request ${(largestRequest / 1048576).toFixed(1)} MB`);
for (const stage of Object.keys(results[0].stages)) {
  const of = (key) => summary(results.flatMap(({ stages }) => stages[stage]?.[key] ?? []));
  console.log(`${stage.padEnd(12)} rss ${of("rss").padEnd(16)} peak ${of("peak")}`);
}
console.log(`overall peak ${summary(results.map(({ stages }) => Math.max(...Object.values(stages).map(({ peak }) => peak))))}; boot ms ${summary(results.flatMap(({ bootMs }) => bootMs ?? []))}`);
for (const { error } of results) if (error) console.log("FAILED", error);
