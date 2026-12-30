// Uploads one file, or several at once (comma-separated), to a fresh container and reports whether the server survives.
//   node upload-bench.mjs <image> <file> <host port> [memory limit, e.g. 512m] [NODE_OPTIONS]
// Prints the HTTP result, the container state, VmHWM before/after and the slowest /api/health answer meanwhile.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";

const [image, list, port, memory, nodeOptions = ""] = process.argv.slice(2);
const files = list.split(",");
const MEDIA = {
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".epub": "application/epub+zip",
};
const podman = (...args) => execFileSync("podman", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const base = `http://localhost:${port}`;
const id = podman("run", "-d", ...(memory ? [`--memory=${memory}`, `--memory-swap=${memory}`] : []), "-p", `127.0.0.1:${port}:3000`,
  "-e", `APP_URL=${base}`, ...(nodeOptions ? ["-e", `NODE_OPTIONS=${nodeOptions}`] : []),
  "-e", "BETTER_AUTH_SECRET=bench-only-better-auth-secret-min-32-chars",
  "-e", "CREDENTIAL_ENCRYPTION_SECRET=bench-only-credential-secret-min-32-chars", image);
const peak = () => Math.trunc(Number(podman("exec", id, "cat", "/proc/1/status").match(/VmHWM:\s+(\d+)/)[1]) / 1024);
const health = () => fetch(`${base}/api/health`, { signal: AbortSignal.timeout(60_000) }).then((r) => r.ok, () => false);
try {
  while (!(await health())) await sleep(200);
  const setup = await fetch(`${base}/api/setup`, { method: "POST", headers: { origin: base, "content-type": "application/json" },
    body: JSON.stringify({ username: "bench", email: "bench@example.com", password: "bench-password-1" }) });
  const cookie = setup.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const before = peak();
  let busy = true;
  let slowest = 0;
  const started = Date.now();
  const upload = Promise.all(files.map((file) => {
    const form = new FormData();
    form.set("file", new File([readFileSync(file)], basename(file), { type: MEDIA[extname(file)] }));
    return fetch(`${base}/api/files`, { method: "POST", headers: { origin: base, cookie }, body: form, signal: AbortSignal.timeout(45_000) })
      .then(async (r) => `HTTP ${r.status} ${JSON.stringify((await r.json()).extraction)}`, (e) => `failed: ${e.cause?.code ?? e.name}`);
  })).then((results) => results.join(" ; ")).finally(() => { busy = false; });
  while (busy) {
    const t = Date.now();
    await Promise.race([health(), upload]);
    slowest = Math.max(slowest, Date.now() - t);
    await sleep(50);
  }
  const result = await upload;
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  await sleep(1000);
  const state = podman("inspect", id, "--format", "{{.State.Status}} exit={{.State.ExitCode}}");
  console.log(`${files.map((file) => basename(file)).join("+")} [${memory ?? "no limit"}] ${result} in ${seconds}s | ${state} | VmHWM ${before} -> ${state.startsWith("running") ? peak() : "gone"} MB | slowest health ${slowest} ms`);
} finally {
  podman("rm", "-f", "-t", "1", id);
}
