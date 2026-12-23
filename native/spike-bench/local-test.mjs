// Starts and quits the local package repeatedly and checks what each quit leaves behind (Linux only).
// Usage: node local-test.mjs <binary> <profileDir> <reports.jsonl> [runs=10]
// Odd runs quit from the tray menu; even runs kill the shell outright.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

const [binary, profile, reportsFile, runs = "10"] = process.argv.slice(2);
const dataDir = join(profile, "io.github.jason-zzx.pika-chat.spike-local");
mkdirSync(dataDir, { recursive: true });
writeFileSync(join(dataDir, "config.json"), JSON.stringify({ servers: [], last_server: "00000000-0000-0000-0000-000000000000" }));
const inject = join(profile, "inject.js");
const busctl = (...args) => execFileSync("busctl", ["--user", "--json=short", ...args], { encoding: "utf8" });

const quitFromTray = (pid) => {
  const names = JSON.parse(busctl("list")).filter((row) => row.pid === pid && row.name.startsWith(":")).map((row) => row.name);
  for (const name of names) {
    const menu = execFileSync("busctl", ["--user", "tree", "--list", name], { encoding: "utf8" }).split("\n").find((path) => path.endsWith("/Menu"));
    if (!menu) continue;
    const layout = JSON.parse(busctl("call", name, menu, "com.canonical.dbusmenu", "GetLayout", "iias", "--", "0", "-1", "0"));
    const items = layout.data[1][2].map((item) => item.data ?? item);
    const quit = items.find((item) => JSON.stringify(item[1]).includes('"Quit"'));
    busctl("call", name, menu, "com.canonical.dbusmenu", "Event", "isvu", String(quit[0]), "clicked", "s", "", "0");
    return;
  }
  throw new Error("tray menu not found on the session bus");
};
const alive = (pid) => existsSync(`/proc/${pid}`) && !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, "utf8"));
const childNode = (pid) =>
  readdirSync("/proc").filter((name) => /^\d+$/.test(name)).map(Number).find((candidate) => {
    try {
      const stat = readFileSync(`/proc/${candidate}/stat`, "utf8");
      return Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]) === pid && readFileSync(`/proc/${candidate}/cmdline`, "utf8").includes("server.js");
    } catch {
      return false;
    }
  });

for (let run = 1; run <= Number(runs); run += 1) {
  const label = `local-${Date.now()}`;
  writeFileSync(inject, `(() => {
    if (window !== window.top || !location.protocol.startsWith("http") || sessionStorage.reported) return;
    const timer = setInterval(() => {
      if (!document.querySelector("textarea") && !location.pathname.startsWith("/sign-in")) return;
      clearInterval(timer);
      sessionStorage.reported = "1";
      localStorage.starts = Number(localStorage.starts ?? 0) + 1;
      fetch("http://localhost:3191/report", { method: "POST", body: JSON.stringify({ label: ${JSON.stringify(label)}, at: Date.now(), path: location.pathname, port: location.port, starts: Number(localStorage.starts) }) });
    }, 20);
  })();`);
  const startedAt = Date.now();
  const app = spawn(binary, [], { env: { ...process.env, XDG_DATA_HOME: profile, SPIKE_INJECT: inject }, stdio: "ignore" });
  let ready;
  while (!ready && Date.now() - startedAt < 30_000) {
    await sleep(50);
    ready = readFileSync(reportsFile, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).find((event) => event.label === label);
  }
  const node = childNode(app.pid);
  const how = run % 2 ? "tray" : "kill -9";
  const quitAt = Date.now();
  if (run % 2) quitFromTray(app.pid);
  else app.kill("SIGKILL");
  while ((alive(node) || app.exitCode === null && app.signalCode === null) && Date.now() - quitAt < 10_000) await sleep(20);
  const dbFile = join(dataDir, "local", "pika-chat.db");
  const wal = existsSync(`${dbFile}-wal`) ? statSync(`${dbFile}-wal`).size : 0;
  const db = new DatabaseSync(dbFile, { readOnly: true });
  const integrity = Object.values(db.prepare("pragma integrity_check").get())[0];
  const sessions = Object.values(db.prepare("select count(*) from sessions").get())[0];
  db.close();
  console.log(JSON.stringify({ run, how, readyMs: ready ? ready.at - startedAt : null, path: ready?.path, port: ready?.port, starts: ready?.starts, quitMs: Date.now() - quitAt, nodeLeft: alive(node), appLeft: alive(app.pid), wal, integrity, sessions }));
}
