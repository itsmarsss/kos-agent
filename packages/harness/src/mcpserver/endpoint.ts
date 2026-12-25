import type { IncomingMessage, ServerResponse } from "node:http";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

import type { Kernel } from "../kernel/kernel.js";
import type { Caller } from "../memory/callers.js";
import { callTool } from "./call.js";
import { TOOLS } from "./tools.js";

/**
 * KOS as an MCP server, for another program the owner gave a key and a
 * grant: streamable HTTP on the host's own listener, at /mcp.
 *
 * The key is the whole gate. It is a caller's (Settings, Other apps),
 * sent as a bearer, and it must carry a grant; the dashboard's token opens
 * nothing here, and nothing is concluded from the address a request comes
 * from (behind a proxy or a container's gateway it is not the client's).
 * A browser page is refused outright: a page has no business holding a key.
 *
 * Stateless: each request gets a server and a transport of its own and a
 * plain JSON answer, so nothing is kept between calls and a revoked key or
 * a changed grant holds from the very next one.
 */

export const MCP_PATH = "/mcp";
/** The most a request may send: a job's words, never a file. */
export const MCP_BODY_MAX = 1024 * 1024;

/** A request's body as the listener read it: parsed, or why not. */
export type ReadBody = () => Promise<{ body: unknown } | { status: number; error: string }>;

function answer(res: ServerResponse, status: number, error: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify({ error }));
}

function bearerOf(req: IncomingMessage): string | undefined {
  const auth = req.headers.authorization;
  return auth?.startsWith("Bearer ") ? auth.slice(7).trim() : undefined;
}

/** The tools, bound to one caller for one request. */
function serverFor(kernel: Kernel, caller: Caller): McpServer {
  const server = new McpServer({ name: "kos", version: "1.0.0" });
  for (const tool of TOOLS) {
    server.registerTool(tool.name, { description: tool.description, inputSchema: z.object(tool.input), annotations: { readOnlyHint: tool.kind === "read" } }, async (input: Record<string, unknown>) => {
      const { result, isError } = await callTool(kernel, caller, tool, input);
      return { content: [{ type: "text" as const, text: JSON.stringify(result) }], isError };
    });
  }
  return server;
}

export async function serveMcp(kernel: Kernel, req: IncomingMessage, res: ServerResponse, read: ReadBody): Promise<void> {
  if (req.headers.origin !== undefined) return answer(res, 403, "KOS's MCP endpoint is for programs, not for a page in a browser");
  const bearer = bearerOf(req);
  const caller = bearer ? kernel.callers.authenticate(bearer) : undefined;
  if (!caller) return answer(res, 401, "unauthorized", { "www-authenticate": "Bearer" });
  if (!caller.grant) return answer(res, 403, "this key shares memory only: it holds no grant to use KOS over MCP");
  // No stream is held open and no session kept, so only a call is answered.
  if (req.method !== "POST") return answer(res, 405, "POST only", { allow: "POST" });
  const sent = await read();
  if ("error" in sent) return answer(res, sent.status, sent.error);

  const server = serverFor(kernel, caller);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, sent.body);
}
