import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { z } from "zod";

const oauthId = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const openInput = z.strictObject({
  authorizationUrl: z.url({ protocol: /^https?$/, normalize: true }).refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password && !url.hash;
  }),
  requestId: oauthId,
});
const returnPath = "/mcp/oauth/return?";

type Result = { ticket: string; requestId: string } | null;
type Pending = {
  server: Server;
  controller: AbortController;
  timeout: NodeJS.Timeout;
  reply?: { requestId: string; resolve: (result: Result) => void };
};

// One channel per server view (and thus per Electron partition). The site callback, not this
// ephemeral listener, is the redirect URI registered with the authorization server.
export function createMcpOAuth(openExternal: (url: string) => Promise<void>, returnMessage: string) {
  let pending: Pending | undefined;

  function finish(result: Result) {
    if (!pending) return;
    const { server, controller, timeout, reply } = pending;
    pending = undefined;
    clearTimeout(timeout);
    controller.abort();
    server.close();
    if (!result) server.closeAllConnections();
    reply?.resolve(result);
  }
  const cancel = () => finish(null);

  async function prepare() {
    cancel();
    const server = createServer((req, res) => {
      res.setHeader("Connection", "close");
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      const reply = pending?.server === server && pending.reply;
      if (!reply || req.method !== "GET" || req.headers.host !== `127.0.0.1:${req.socket.localPort}` ||
          !req.url?.startsWith(returnPath)) {
        return res.writeHead(404).end();
      }
      const query = new URLSearchParams(req.url.slice(returnPath.length));
      const ticket = oauthId.safeParse(query.get("ticket"));
      if (query.size !== 2 || !ticket.success || query.get("requestId") !== reply.requestId) {
        return res.writeHead(400).end();
      }
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end(returnMessage, () => server.closeAllConnections());
      finish({ ticket: ticket.data, requestId: reply.requestId });
    });
    const controller = new AbortController();
    pending = { server, controller, timeout: setTimeout(cancel, 10 * 60_000) };
    server.listen(0, "127.0.0.1");
    await once(server, "listening", { signal: controller.signal }).catch(() => {
      if (pending?.server === server) cancel();
      throw new Error("Could not prepare MCP OAuth return");
    });
    return { kind: "desktop" as const, port: (server.address() as AddressInfo).port };
  }

  async function open(raw: unknown): Promise<Result> {
    const current = pending;
    if (!current?.server.listening || current.reply) return null;
    const input = openInput.safeParse(raw);
    if (!input.success) {
      cancel();
      throw new Error("Invalid MCP OAuth request");
    }
    return new Promise((resolve, reject) => {
      current.reply = { requestId: input.data.requestId, resolve };
      void openExternal(input.data.authorizationUrl).catch(() => {
        if (pending !== current) return;
        reject(new Error("Could not open MCP OAuth page"));
        cancel();
      });
    });
  }

  return { prepare, open, cancel };
}
