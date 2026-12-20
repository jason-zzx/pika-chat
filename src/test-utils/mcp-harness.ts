import { createServer, type IncomingHttpHeaders } from "node:http";

import type { McpTool } from "@/server/ai/mcp-client";

export const mcpTool = (name: string, readOnlyHint?: boolean): McpTool => ({
  name, inputSchema: { type: "object", properties: {} },
  ...(readOnlyHint === undefined ? {} : { annotations: { readOnlyHint } }),
});
export const call = (name: string, args: unknown = {}) => ({ name, arguments: JSON.stringify(args) });
export const search = (query: string) => call("searchMcpTools", { query });

type Params = { name: string; arguments: Record<string, unknown> };
const defaults = () => ({
  pages: [] as McpTool[][],
  requests: [] as { method: string; headers: IncomingHttpHeaders }[],
  calls: [] as Params[],
  failPage: -1,
  repeatCursor: false,
  modern: false,
  advertiseTools: true,
  callStatus: 0,
  requiredCallHeaders: new Headers(),
  endCallStream: false,
  redirect: "",
  onInitialize: () => {},
  respond: (({ name }: Params) => ({ content: [{ type: "text", text: name }] })) as (input: Params) => unknown,
});

/** Real Streamable HTTP, with a session and cursor. Only loopback, never a
 * hosted service. A null result simulates a lost response after a write. */
export async function startMcpServer() {
  const server = createServer(async (request, response) => {
    if (request.method !== "POST") {
      response.writeHead(request.method === "DELETE" ? 204 : 405).end();
      return;
    }
    let body = "";
    for await (const chunk of request) body += chunk;
    const { method, id, params } = JSON.parse(body);
    remote.requests.push({ method, headers: request.headers });
    if (remote.redirect) return response.writeHead(307, { location: remote.redirect }).end();
    const send = (result: unknown) => response.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    const fail = () => response.end(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "PRIVATE-protocol-error" } }));
    response.setHeader("content-type", "application/json");
    const capabilities = remote.advertiseTools ? { tools: {} } : {};
    switch (method) {
      case "server/discover":
        return remote.modern ? send({ resultType: "complete", supportedVersions: ["2026-07-28"], capabilities }) : fail();
      case "initialize":
        remote.onInitialize();
        response.setHeader("mcp-session-id", "session");
        return send({ protocolVersion: "2025-11-25", capabilities,
          serverInfo: { name: "Fixture", version: "1" }, instructions: "PRIVATE-initialize" });
      case "notifications/initialized": return response.writeHead(202).end();
      case "tools/list": {
        const page = Number(params?.cursor ?? 0);
        if (remote.failPage === page) return fail();
        const nextCursor = remote.repeatCursor ? "1" : remote.pages[page + 1] ? `${page + 1}` : undefined;
        return send({ resultType: remote.modern ? "complete" : undefined, tools: remote.pages[page] ?? [], nextCursor });
      }
      case "tools/call": {
        remote.calls.push(params);
        for (const [name, value] of remote.requiredCallHeaders) {
          if (request.headers[name] !== value) return response.writeHead(400).end();
        }
        if (remote.callStatus) return response.writeHead(remote.callStatus).end();
        if (remote.endCallStream) return response.writeHead(200, { "content-type": "text/event-stream" }).end(": open\n\n");
        const result = await remote.respond(params);
        if (result === null) return response.destroy();
        if (result === undefined) return fail();
        return send(result);
      }
      default: return fail();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test port");
  const remote = {
    ...defaults(), url: `http://127.0.0.1:${address.port}/mcp`,
    reset: () => Object.assign(remote, defaults()), close: () => server.close(),
  };
  return remote;
}
