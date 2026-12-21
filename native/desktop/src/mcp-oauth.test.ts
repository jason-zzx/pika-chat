import assert from "node:assert/strict";
import { request } from "node:http";
import { describe, it } from "node:test";
import { createMcpOAuth } from "./mcp-oauth";

const input = { authorizationUrl: "https://authorize.example/consent?state=opaque", requestId: "_".repeat(43) };
const ticket = "-".repeat(43);
const path = `/mcp/oauth/return?ticket=${ticket}&requestId=${input.requestId}`;

function send(port: number, target = path, method = "GET", host = `127.0.0.1:${port}`) {
  return new Promise<{ status: number | undefined; text: string }>((resolve, reject) => {
    request({ host: "127.0.0.1", port, path: target, method, headers: { host }, agent: false }, (res) => {
      let text = "";
      res.on("data", (chunk) => { text += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, text }));
    }).on("error", reject).end();
  });
}

describe("desktop MCP OAuth return", () => {
  it("listens before start, ignores unrelated requests, delivers once and closes without reflecting credentials", async (t) => {
    const opened: string[] = [];
    const oauth = createMcpOAuth(async (url) => { opened.push(url); }, "Return to Pika Chat");
    t.after(oauth.cancel);
    const { port, kind } = await oauth.prepare();
    assert.equal(kind, "desktop");
    assert.ok(port >= 1024 && port <= 65535);
    assert.equal((await send(port)).status, 404);
    assert.deepEqual(opened, []);
    const returned = oauth.open(input);
    assert.deepEqual(opened, [input.authorizationUrl]);
    assert.equal((await send(port, path, "POST")).status, 404);
    assert.equal((await send(port, path, "GET", `example.org:${port}`)).status, 404);
    for (const invalid of [
      path.replace("/return", "/another"), path.replace(ticket, "short"), path.replace(input.requestId, "x".repeat(43)),
      `${path}&ticket=${ticket}`, `${path}&requestId=${input.requestId}`, `${path}&code=unused`,
    ]) assert.ok((await send(port, invalid)).status! >= 400);
    assert.deepEqual(await send(port), { status: 200, text: "Return to Pika Chat" });
    assert.deepEqual(await returned, { ticket, requestId: input.requestId });
    await assert.rejects(send(port), { code: "ECONNREFUSED" });
  });

  it("rejects unsafe URLs and invalid identifiers without opening any application", async (t) => {
    const oauth = createMcpOAuth(async () => assert.fail("should not launch"), "");
    t.after(oauth.cancel);
    for (const raw of [
      { ...input, requestId: "short" },
      ...["file:///tmp/file", "mailto:a@example.com", "custom:app", "https://user@site/", "https://site/#frag"]
        .map((authorizationUrl) => ({ ...input, authorizationUrl })),
    ]) {
      const { port } = await oauth.prepare();
      await assert.rejects(oauth.open(raw), /Invalid MCP OAuth request/);
      await assert.rejects(send(port), { code: "ECONNREFUSED" });
    }
  });

  it("cancels during preparation, before open and while waiting, including a late browser-launch failure", async (t) => {
    let failLaunch!: (error: Error) => void;
    const launch = new Promise<void>((_, reject) => { failLaunch = reject; });
    let launches = 0;
    const oauth = createMcpOAuth(() => ++launches === 1 ? launch : Promise.resolve(), "");
    t.after(oauth.cancel);
    const preparing = oauth.prepare();
    oauth.cancel();
    await assert.rejects(preparing);
    const prepared = await oauth.prepare();
    oauth.cancel();
    oauth.cancel();
    assert.equal(await oauth.open(input), null);
    assert.equal(launches, 0);
    await assert.rejects(send(prepared.port), { code: "ECONNREFUSED" });
    const first = await oauth.prepare();
    const canceled = oauth.open(input);
    const next = await oauth.prepare();
    assert.equal(await canceled, null);
    await assert.rejects(send(first.port), { code: "ECONNREFUSED" });
    const returned = oauth.open({ ...input, authorizationUrl: "http://127.0.0.1:38000/authorize" });
    failLaunch(new Error("private URL"));
    await send(next.port);
    assert.deepEqual(await returned, { ticket, requestId: input.requestId });
  });

  it("releases a failed launch and expires even if the browser never returns", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let fail = true;
    const oauth = createMcpOAuth(async () => { if (fail) throw new Error("private URL"); }, "");
    t.after(oauth.cancel);
    const first = await oauth.prepare();
    await assert.rejects(oauth.open(input), { message: "Could not open MCP OAuth page" });
    await assert.rejects(send(first.port), { code: "ECONNREFUSED" });
    fail = false;
    const second = await oauth.prepare();
    const waiting = oauth.open(input);
    t.mock.timers.tick(10 * 60_000);
    assert.equal(await waiting, null);
    await assert.rejects(send(second.port), { code: "ECONNREFUSED" });
  });
});
