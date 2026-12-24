// Stands in for a Pika Chat server while CI operates the packaged app, and prints what happens to its page.
// Usage: node smoke-server.mjs <path of the app's config.json>
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname } from "node:path";
import { text } from "node:stream/consumers";

const config = process.argv[2];
const id = "00000000-0000-4000-8000-00000000000a";
const servers = [
  { id, name: "Smoke", url: "http://localhost:3210" },
  { id: "00000000-0000-4000-8000-000000000002", name: "Other", url: "http://localhost:3211" },
];
mkdirSync(dirname(config), { recursive: true });
writeFileSync(config, JSON.stringify({ servers, lastServerId: id }));

const { version } = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));

/** For the cache of the web view. */
const large = Buffer.alloc(4 * 2 ** 20);

// The stripes reveal whether the shell view above this page is transparent.
const page = `<!doctype html>
<meta charset="utf-8" />
<meta name="theme-color" content="#ffffff" />
<style>
  body { margin: 0; height: 100vh; background: repeating-linear-gradient(#cc2222 0 50px, #2222cc 50px 100px); }
  button { position: fixed; left: 20px; top: 20px; width: 160px; height: 30px; }
</style>
<button>Servers</button>
<script>
  const log = (line) => fetch("/log", { method: "POST", body: line });
  const report = (name, promise) =>
    promise.then((value) => log(name + ": " + (value ?? "done")), (error) => log(name + ": " + (error.name ?? error.code ?? error)));
  const countTicks = async () => {
    let ticks = 0;
    for (const end = performance.now() + 3000; performance.now() < end; ticks++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    log("ticks " + ticks);
  };
  const clearCache = async () => {
    const before = await pikaNative.desktop.getStorageUsage();
    const after = await pikaNative.desktop.clearStorage("webCache");
    const isCleared = before.webCacheBytes - after.webCacheBytes >= 2 * ${large.length};
    return isCleared ? "cleared" : before.webCacheBytes + " -> " + after.webCacheBytes;
  };
  const actions = {
    1: () => open("/api/files/1"),
    2: () => {
      const href = URL.createObjectURL(new Blob(["exported"]));
      Object.assign(document.createElement("a"), { href, download: "export.md" }).click();
    },
    3: () => report("screen", navigator.mediaDevices.getDisplayMedia()),
    4: () => report("copy", navigator.clipboard.writeText("copied")),
    5: () => report("paste", navigator.clipboard.readText()),
    6: () => report("location", new Promise((...done) => navigator.geolocation.getCurrentPosition(...done))),
    7: () => report("notifications", Notification.requestPermission()),
    8: () => document.documentElement.requestFullscreen(),
    9: () => pikaNative.setTemporaryTopic("temporary"),
    k: () => report("cache", clearCache()),
    n: () => pikaNative.trackGeneration("reply"),
    o: async () => {
      const { port } = await pikaNative.mcpOAuth.prepare();
      const authorizationUrl = location.origin + "/authorize?port=" + port;
      report("signed in", pikaNative.mcpOAuth.open({ authorizationUrl, requestId: "r".repeat(43) }).then((result) => result?.ticket));
    },
    q: () => report("quit on close", pikaNative.desktop.setCloseAction("quit")),
    t: () => setTimeout(countTicks, 1000),
    v: () => report("tools", pikaNative.desktop.openDevTools()),
    w: () => pikaNative.desktop.setDeveloperMode(true).then(pikaNative.desktop.openDevTools),
  };
  log("loaded with bridge: " + typeof window.pikaNative);
  fetch("/large").then((response) => response.blob());
  document.querySelector("button").onclick = () => pikaNative.showServerMenu({ x: 20, y: 56 });
  addEventListener("keydown", (event) => {
    log("key " + event.key);
    actions[event.key]?.();
  });
  addEventListener("resize", () => log("size " + innerWidth + "x" + innerHeight));
</script>`;

let replyEnd;
const respond = async (request, response) => {
  if (request.url === "/log") {
    console.log(await text(request));
    response.end();
    return;
  }
  const cookies = (request.headers.cookie?.split("; ") ?? []).map((cookie) => cookie.split("=")[0]);
  console.log([request.method, request.url, ...cookies.sort()].join(" "));
  if (request.url === "/api/health") {
    response.setHeader("content-type", "application/json").end(JSON.stringify({ ok: true, version }));
    return;
  }
  if (request.url === "/large") {
    response.setHeader("cache-control", "max-age=3600").end(large);
    return;
  }
  if (request.url === "/api/files/1") {
    response.setHeader("content-disposition", "inline; filename*=UTF-8''%E6%8A%A5%E5%91%8A.txt").end("attachment");
    return;
  }
  if (request.url === "/api/chat/generations/reply") {
    // The app also asks when its window hides. An end by then would be one that the user has seen.
    replyEnd ??= Date.now() + 5000;
    const generation = { status: Date.now() < replyEnd ? "running" : "completed", topicId: "topic" };
    response.setHeader("content-type", "application/json").end(JSON.stringify({ generation }));
    return;
  }
  if (request.url === "/api/topics/topic") {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ title: "Smoke topic", assistantId: "assistant" }));
    return;
  }
  if (request.url.startsWith("/authorize?")) {
    const port = new URL(request.url, "http://localhost").searchParams.get("port");
    const query = `ticket=${"t".repeat(43)}&requestId=${"r".repeat(43)}`;
    response.writeHead(302, { location: `http://127.0.0.1:${port}/mcp/oauth/return?${query}` });
    // A user takes longer than the browser needs to open its window.
    setTimeout(() => response.end(), 3000);
    return;
  }
  response.setHeader("content-type", "text/html").setHeader("set-cookie", "session=1; Path=/; HttpOnly; Max-Age=3600").end(page);
};
for (const port of [3210, 3211]) createServer(respond).listen(port, "localhost");
