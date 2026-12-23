// Checks which turns the Tauri shell announces while its window is closed to the tray (Linux only).
// Usage: node notify-test.mjs <binary> <profileDir> <seed.json> <reports.jsonl>
// The last turn runs as long as the mock model's LONG_MS.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const [binary, profile, seedFile, reportsFile] = process.argv.slice(2);
const seed = JSON.parse(readFileSync(seedFile, "utf8"));
const call = async (method, path, body) => {
  const res = await fetch(seed.server + path, { method, headers: { origin: seed.server, cookie: seed.cookie, "content-type": "application/json" }, body: body && JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${path} ${res.status}: ${await res.text()}`);
  return res;
};
const step = async (name, modelId, extra) => {
  const created = await (await call("POST", "/api/assistants", { name: `${name} ${Date.now()}`, icon: "🔔", defaultProviderConfigId: seed.providerId, defaultModelId: modelId })).json();
  return { name, modelId, assistantId: (created.assistant ?? created).id, ...extra };
};
const steps = [await step("minimised", "mock-ok"), await step("failed", "mock-error"), await step("temporary", "mock-ok", { temporary: true }), await step("stopped", "mock-long"), await step("long", "mock-long")];
const other = await step("other device", "mock-ok");

const label = `notify-${Date.now()}`;
const dataDir = join(profile, "io.github.jason-zzx.pika-chat.spike");
mkdirSync(dataDir, { recursive: true });
const id = "00000000-0000-4000-8000-000000000003";
writeFileSync(join(dataDir, "config.json"), JSON.stringify({ servers: [{ id, url: seed.server }], last_server: id }));
const inject = join(profile, "inject.js");
writeFileSync(inject, `window.__PLAN__=${JSON.stringify({ label, steps, report: "http://localhost:3191/report" })};\n${readFileSync(new URL("notify-page.js", import.meta.url), "utf8")}`);

const notified = [];
const monitor = spawn("busctl", ["--user", "--json=short", "--match=type='method_call',interface='org.freedesktop.Notifications',member='Notify',arg0='Pika Chat Spike'", "monitor"], { stdio: ["ignore", "pipe", "ignore"] });
let buffer = "";
monitor.stdout.on("data", (chunk) => {
  buffer += chunk;
  const lines = buffer.split("\n");
  buffer = lines.pop();
  for (const line of lines.filter(Boolean)) {
    const message = JSON.parse(line);
    // GNOME forwards each call to its own daemon under a unique name; count the original only.
    if (message.destination === "org.freedesktop.Notifications") notified.push({ at: message["timestamp-realtime"] / 1000, title: message.payload.data[3], body: message.payload.data[4] });
  }
});
const app = spawn(binary, [], { env: { ...process.env, XDG_DATA_HOME: profile, SPIKE_INJECT: inject }, stdio: ["ignore", "inherit", "inherit"] });

const events = () => readFileSync(reportsFile, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((event) => event.label === label);
const active = async () => (await (await call("GET", "/api/chat/generations?active=true")).json()).generations;
const until = async (check, what, ms) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) {
    const error = events().find((event) => event.type === "error");
    if (error) throw new Error(JSON.stringify(error));
    const value = await check();
    if (value) return value;
  }
  throw new Error(`timeout: ${what}`);
};
const sent = (name) => events().find((event) => event.type === "sent" && event.name === name);
try {
  await until(() => sent("minimised"), "first send", 40_000);
  const remote = await call("POST", "/api/chat", { assistantId: other.assistantId, providerConfigId: seed.providerId, modelId: "mock-ok", message: { id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text: "Notify other device" }] } });
  void remote.text();
  await until(() => sent("stopped"), "stopped turn sent", 90_000);
  const running = (await active()).find((generation) => generation.assistantId === steps[3].assistantId);
  await call("POST", "/api/chat/stop", { streamId: running.id });
  await until(() => sent("long"), "long turn sent", 40_000);
  const long = (await active()).find((generation) => generation.assistantId === steps[4].assistantId);
  console.log(JSON.stringify({ phase: "all sent", hidden: events().filter((event) => event.type === "sent").map((event) => [event.name, event.visible]) }));
  await sleep(25_000);
  console.log(JSON.stringify({ phase: "short turns", notified }));
  const ended = await until(async () => {
    const { generation } = await (await call("GET", `/api/chat/generations/${long.id}`)).json();
    return generation.finishedAt && generation;
  }, "long turn", 20 * 60_000);
  await sleep(25_000);
  const last = notified.at(-1);
  console.log(JSON.stringify({ phase: "long turn", minutes: (new Date(ended.finishedAt) - new Date(ended.startedAt)) / 60_000, status: ended.status, notifiedAfterMs: Math.round(last.at - new Date(ended.finishedAt)), total: notified.length, notified }));
} finally {
  app.kill("SIGTERM");
  monitor.kill();
}
