// Signs in to two servers on the same host, switches between them in one run, then restarts (Linux only).
// Usage: node isolation-test.mjs <binary> <profileDir> <identifier> <reports.jsonl> <serverA> <serverB>
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const [binary, profile, identifier, reportsFile, a, b] = process.argv.slice(2);
rmSync(profile, { recursive: true, force: true });
const dataDir = join(profile, identifier);
mkdirSync(dataDir, { recursive: true });
const servers = [a, b].map((url, index) => ({ id: `00000000-0000-4000-8000-00000000000${index + 1}`, url }));
writeFileSync(join(dataDir, "config.json"), JSON.stringify({ servers, last_server: null }));

// Each step: open this server from the list; `signIn` says whether the page is expected to ask for it.
const session = async (steps) => {
  const label = `isolation-${Date.now()}`;
  const seen = [];
  const inject = join(profile, "inject.js");
  const app = await (async () => {
    writeFileSync(inject, `(() => {
      const plan = ${JSON.stringify(steps)}, report = (data) => fetch("http://localhost:3191/report", { method: "POST", body: JSON.stringify({ label: ${JSON.stringify(label)}, at: Date.now(), ...data }) });
      const remote = location.protocol.startsWith("http") && location.hostname !== "tauri.localhost";
      if (window !== window.top || location.href === "about:blank") return;
      if (!remote) {
        // The list cannot reach the mock server (CSP), so the clicked button order comes from the window title count.
        const step = Number(window.__TAURI_INTERNALS__.metadata.currentWindow.label.split("-")[1]) / 2;
        const timer = setInterval(() => {
          const button = [...document.querySelectorAll("li button")].find((el) => el.textContent === plan[step]);
          if (button) { clearInterval(timer); button.click(); }
        }, 50);
        return;
      }
      let done = false;
      const timer = setInterval(async () => {
        if (done || (!document.querySelector("textarea") && !location.pathname.startsWith("/sign-in"))) return;
        done = true;
        clearInterval(timer);
        const asked = location.pathname.startsWith("/sign-in");
        if (asked) await fetch("/api/auth/sign-in/username", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "bench", password: "bench-password" }) });
        const user = (await (await fetch("/api/auth/get-session")).json())?.user?.id;
        await report({ origin: location.origin, askedToSignIn: asked, user });
        window.pikaNative.openServers("list");
      }, 50);
    })();`);
    return spawn(binary, [], { env: { ...process.env, XDG_DATA_HOME: profile, SPIKE_INJECT: inject }, stdio: "ignore" });
  })();
  const end = Date.now() + 25_000;
  while (seen.length < steps.length && Date.now() < end) {
    await sleep(100);
    seen.splice(0, seen.length, ...readFileSync(reportsFile, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((event) => event.label === label));
  }
  app.kill("SIGTERM");
  await new Promise((resolve) => app.exitCode === null && app.signalCode === null ? app.once("exit", resolve) : resolve());
  // Back to the list for the next start.
  writeFileSync(join(dataDir, "config.json"), JSON.stringify({ servers, last_server: null }));
  return seen.map(({ origin, askedToSignIn, user }) => ({ origin, askedToSignIn, user }));
};
console.log("first run  ", JSON.stringify(await session([a, b, a, b])));
console.log("after restart", JSON.stringify(await session([b, a])));
