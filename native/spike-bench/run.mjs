// Launches one shell, drives bench-page.js in it and samples its process tree. Prints one JSON line.
// Usage: node run.mjs tauri|electron <binary> <profileDir> <seed.json> <reports.jsonl>
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { conversation } from "./fixture.mjs";

const [kind, binary, profile, seedFile, reportsFile] = process.argv.slice(2);
const seed = JSON.parse(readFileSync(seedFile, "utf8"));
const label = `${kind}-${Date.now()}`;
mkdirSync(profile, { recursive: true });

// A fresh copy per run: every run appends an answer, so a reused topic would keep growing.
const form = new FormData();
form.set("conversation", JSON.stringify(conversation));
const imported = await fetch(`${seed.server}/api/assistants/${seed.assistantId}/topics/import`, { method: "POST", headers: { cookie: seed.cookie, origin: seed.server }, body: form });
if (!imported.ok) throw new Error(`import ${imported.status}`);
const path = `/assistant/${seed.assistantId}/${(await imported.json()).topic.id}`;
const pageScript = `window.__BENCH__=${JSON.stringify({ label, path, report: "http://localhost:3191/report", quick: !!process.env.BENCH_QUICK, css: process.env.BENCH_CSS })};\n${readFileSync(new URL("bench-page.js", import.meta.url), "utf8")}`;

const tree = (root) => {
  const parents = readdirSync("/proc").filter((name) => /^\d+$/.test(name)).flatMap((pid) => {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      return [{ pid: Number(pid), ppid: Number(fields[1]), ticks: Number(fields[11]) + Number(fields[12]) }];
    } catch {
      return [];
    }
  });
  const found = new Set([root]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const { pid, ppid } of parents) if (found.has(ppid) && !found.has(pid)) grew = !!found.add(pid);
  }
  return parents.filter(({ pid }) => found.has(pid));
};
const usage = (root) => {
  const processes = tree(root);
  const pssKb = processes.reduce((sum, { pid }) => {
    try {
      return sum + Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, "utf8"))[1]);
    } catch {
      return sum;
    }
  }, 0);
  return { processes: processes.length, pssMb: Math.round(pssKb / 1024), cpuMs: processes.reduce((sum, { ticks }) => sum + ticks * 10, 0) };
};

const env = { ...process.env };
// Some terminals set this for themselves; inherited, it makes WebKitGTK paint everything on the CPU.
delete env.WEBKIT_DISABLE_DMABUF_RENDERER;
let args = [];
if (kind === "tauri") {
  const dataDir = join(profile, process.env.SPIKE_ID ?? "io.github.jason-zzx.pika-chat.spike");
  if (!existsSync(join(dataDir, "config.json"))) {
    mkdirSync(dataDir, { recursive: true });
    const id = "00000000-0000-4000-8000-000000000001";
    writeFileSync(join(dataDir, "config.json"), JSON.stringify({ servers: [{ id, url: seed.server }], last_server: id }));
  }
  const inject = join(profile, "inject.js");
  writeFileSync(inject, pageScript);
  Object.assign(env, { XDG_DATA_HOME: profile, SPIKE_INJECT: inject });
} else {
  // XDG_CONFIG_HOME moves the whole userData directory, so the user's real profile is never opened.
  const dataDir = join(profile, "Pika Chat");
  if (!existsSync(join(dataDir, "config.json"))) {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(dataDir, "config.json"), JSON.stringify({ servers: [{ id: "bench", name: "Bench", url: seed.server }], lastServerId: "bench", hotkey: null, closeAction: "quit" }));
  }
  Object.assign(env, { XDG_CONFIG_HOME: profile, XDG_CACHE_HOME: join(profile, "cache") });
  // basic: the default store would read the installed app's entry in the system keyring.
  args = ["--remote-debugging-port=9333", "--password-store=basic"];
}

const startedAt = Date.now();
const child = spawn(binary, args, { env, stdio: ["ignore", "inherit", "inherit"] });
const events = () => (existsSync(reportsFile) ? readFileSync(reportsFile, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((event) => event.label === label) : []);

// Electron has no injection hook in a release build, so evaluate over the DevTools protocol.
const evaluate = (target, expression) =>
  new Promise((resolve, reject) => {
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true } }));
    socket.onmessage = (message) => (socket.close(), resolve(JSON.parse(message.data).result));
    socket.onerror = reject;
  });
const driveElectron = async () => {
  const targets = await fetch("http://127.0.0.1:9333/json").then((res) => res.json()).catch(() => []);
  const page = targets.find((target) => target.type === "page" && target.url.startsWith(seed.server));
  if (page) await evaluate(page, pageScript).catch(() => undefined);
};

const samples = {};
const deadline = Date.now() + 80_000;
let done;
while (!done && Date.now() < deadline && child.exitCode === null) {
  if (kind === "electron") await driveElectron();
  for (const { type } of events()) samples[type] ??= usage(child.pid);
  done = events().find((event) => event.type === "result" || event.type === "error");
  await sleep(50);
}
const all = events();
const ready = all.find((event) => event.type === "ready");
const start = all.find((event) => event.type === "stream-start");
const end = all.find((event) => event.type === "stream-end");
child.kill("SIGTERM");
console.log(JSON.stringify({
  kind, label,
  coldStartMs: ready ? ready.at - startedAt : null,
  idle: samples.loaded, afterStream: samples["stream-end"],
  streamCpuPercent: start && end ? Math.round(((samples["stream-end"].cpuMs - samples["stream-start"].cpuMs) / (end.at - start.at)) * 100) : null,
  result: done ?? "no result", events: all.map((event) => event.type),
}));
